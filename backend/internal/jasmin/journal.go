package jasmin

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
)

/*
 * Le registre des SMS.
 *
 * Un SMS n'a pas de rebond: une fois parti, rien ne revient dire qu'il est
 * arrivé — sauf accusé de réception, et encore faut-il l'avoir demandé. Le
 * registre est donc la seule mémoire de ce que la boutique a envoyé, à qui,
 * quand, par qui, et pour quel coût en segments.
 *
 * Il est écrit AVANT l'appel à la passerelle, pas après. Un enregistrement
 * postérieur perdrait tout message dont l'appel aboutit mais dont le serveur
 * s'arrête avant d'écrire: un SMS facturé, reçu par la cliente, et dont la
 * boutique n'aurait aucune trace. L'ordre inverse n'a que l'inconvénient
 * d'une ligne « en attente » quand le serveur tombe au mauvais moment, ce qui
 * se voit et se corrige.
 */

// Les statuts du registre.
const (
	StatutEnAttente = "en-attente"
	StatutEnvoye    = "envoye"
	StatutLivre     = "livre"
	StatutEchoue    = "echoue"
	StatutSimule    = "simule"
)

// Les natures d'envoi.
const (
	NatureManuel      = "manuel"
	NatureTest        = "test"
	NatureAutomatique = "automatique"
)

// ErrSupprime signale un numéro auquel la boutique n'écrit plus.
var ErrSupprime = errors.New("numéro en liste de suppression")

// ErrTropDEnvois signale que la cadence d'envoi est dépassée.
var ErrTropDEnvois = errors.New("trop d’envois dans un court intervalle")

// Message est une ligne du registre, telle que le back-office la lit.
type Message struct {
	ID                 string `json:"id"`
	Destinataire       string `json:"destinataire"`
	DestinataireMasque string `json:"destinataireMasque"`
	Contenu            string `json:"contenu"`
	Segments           int    `json:"segments"`
	Statut             string `json:"statut"`
	Nature             string `json:"nature"`
	Service            string `json:"service"`
	IdentifiantDistant string `json:"identifiantDistant,omitempty"`
	CodeErreur         string `json:"codeErreur,omitempty"`
	DetailErreur       string `json:"detailErreur,omitempty"`
	EnvoyePar          string `json:"envoyePar"`
	CreeLe             string `json:"creeLe"`
	ModifieLe          string `json:"modifieLe"`
}

// Base couvre une base comme une transaction: un déclencheur met en registre
// dans la transaction de l'étape de commande qui le provoque.
type Base interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

/*
 * Demande est un envoi à enregistrer puis à transmettre.
 *
 * `Cle` est la clé d'idempotence. Elle est obligatoire et c'est délibéré: un
 * déclencheur rejoué — une étape de commande réexécutée, un double clic sur
 * le bouton d'envoi — ne doit pas produire un second SMS. Pour un envoi
 * manuel, l'appelant tire une clé au hasard; pour un déclencheur, il la
 * compose de l'événement (« commande-confirmee:RO-2026-0042 »), ce qui rend
 * le rejeu inoffensif par construction.
 *
 * `Transactionnel` décide si la liste de suppression s'applique. Un message
 * qui accompagne un acte de la cliente — « votre commande est expédiée » —
 * part malgré un STOP, parce qu'il relève du contrat et non de la prospection.
 * Un message commercial, jamais. Se tromper de sens est soit un envoi
 * indésirable, soit une commande livrée sans prévenir personne.
 */
type Demande struct {
	Cle            string
	Destinataire   Numero
	Contenu        string
	Nature         string
	Auteur         string
	Transactionnel bool
}

/*
 * Enregistrer dépose la demande dans le registre et rend son identifiant.
 *
 * Elle ne transmet rien: c'est Transmettre qui appelle la passerelle. Les
 * deux sont séparées pour qu'un déclencheur puisse enregistrer dans la
 * transaction de l'étape qui le provoque — une commande annulée ne doit pas
 * avoir prévenu la cliente — sans tenir un appel HTTP ouvert pendant ce temps.
 */
func Enregistrer(ctx context.Context, db Base, demande Demande) (string, error) {
	if strings.TrimSpace(demande.Cle) == "" {
		return "", fmt.Errorf("clé d’idempotence requise")
	}
	if demande.Destinataire.E164 == "" {
		return "", ErreurNumero{Motif: "le destinataire n’a pas été normalisé"}
	}
	nature := demande.Nature
	switch nature {
	case NatureManuel, NatureTest, NatureAutomatique:
	default:
		nature = NatureManuel
	}

	if !demande.Transactionnel {
		supprime, motif, err := Supprime(ctx, db, demande.Destinataire.E164)
		if err != nil {
			return "", err
		}
		if supprime {
			return "", fmt.Errorf("%w (%s)", ErrSupprime, motif)
		}
	}

	segments, _ := Segments(demande.Contenu)
	if segments < 1 {
		segments = 1
	}
	identifiant, err := identifiantAleatoire()
	if err != nil {
		return "", err
	}
	resultat, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO sms_messages
		(id,idempotency_key,service,recipient,recipient_hint,content,segments,status,kind,sent_by)
		VALUES(?,?,'jasmin',?,?,?,?,?,?,?)`,
		identifiant, demande.Cle, demande.Destinataire.E164, demande.Destinataire.Masque,
		demande.Contenu, segments, StatutEnAttente, nature, strings.TrimSpace(demande.Auteur))
	if err != nil {
		return "", err
	}
	if lignes, _ := resultat.RowsAffected(); lignes == 0 {
		// La clé a déjà servi. Rendre l'identifiant existant plutôt qu'une
		// erreur: l'appelant voulait qu'un message existe, il existe.
		var existant string
		if err := db.QueryRowContext(ctx,
			`SELECT id FROM sms_messages WHERE idempotency_key=?`, demande.Cle).Scan(&existant); err != nil {
			return "", err
		}
		return existant, nil
	}
	return identifiant, nil
}

/*
 * Transmettre appelle la passerelle pour un message déjà enregistré, puis
 * écrit l'issue.
 *
 * L'issue est écrite dans tous les cas, succès comme échec. Un échec muet
 * laisserait la ligne « en attente » pour toujours, et l'écran annoncerait un
 * envoi en cours qui n'aura jamais lieu.
 *
 * Un délai dépassé est rangé en « échoué » avec son code propre, et non en
 * « envoyé »: l'issue est inconnue, et la seule chose honnête à afficher est
 * « incertain ». Voir la règle 2 de Client.Envoyer.
 */
func (c *Client) Transmettre(ctx context.Context, db Base, identifiant string) (Message, error) {
	var message Message
	err := db.QueryRowContext(ctx,
		`SELECT id,recipient,recipient_hint,content,segments,status,kind,sent_by
		 FROM sms_messages WHERE id=?`, identifiant).
		Scan(&message.ID, &message.Destinataire, &message.DestinataireMasque, &message.Contenu,
			&message.Segments, &message.Statut, &message.Nature, &message.EnvoyePar)
	if err != nil {
		return Message{}, err
	}
	if message.Statut != StatutEnAttente {
		// Déjà conclu: ne pas rejouer. C'est ce qui protège d'un double clic
		// quand la clé d'idempotence a rendu l'identifiant existant.
		return c.relire(ctx, db, identifiant)
	}

	resultat, erreurEnvoi := c.Envoyer(ctx, Envoi{
		Destinataire: Numero{E164: message.Destinataire, Masque: message.DestinataireMasque},
		Contenu:      message.Contenu,
		Reference:    message.ID,
	})

	statut, code, detail, distant := StatutEnvoye, "", "", resultat.IdentifiantDistant
	switch {
	case erreurEnvoi != nil:
		statut = StatutEchoue
		code = CodeDe(erreurEnvoi)
		detail = detailTechnique(erreurEnvoi)
	case resultat.Simule:
		statut = StatutSimule
	}

	if _, err := db.ExecContext(ctx, `UPDATE sms_messages
		SET status=?,remote_id=?,error_code=?,error_detail=?,updated_at=CURRENT_TIMESTAMP
		WHERE id=?`, statut, distant, code, detail, identifiant); err != nil {
		// Le message est peut-être parti: ne pas le taire.
		log.Printf("sms: issue non enregistrée pour %s (statut %s): %v", identifiant, statut, err)
		return Message{}, err
	}

	/*
	 * Journal: le numéro masqué, jamais le texte du message.
	 *
	 * Le contenu d'un SMS est par nature personnel — une adresse de
	 * livraison, un code, un nom — et un journal d'hébergeur n'est pas
	 * l'endroit où le conserver. Le registre, lui, le garde: il est en base,
	 * derrière une session administrateur, et c'est précisément son rôle.
	 */
	log.Printf("sms %s → %s: %s (%d segment(s), %d ms)%s",
		identifiant, message.DestinataireMasque, statut, message.Segments, resultat.DureeMs,
		suffixeErreur(code))

	return c.relire(ctx, db, identifiant)
}

func suffixeErreur(code string) string {
	if code == "" {
		return ""
	}
	return " [" + code + "]"
}

// detailTechnique extrait la part journalisable d'une erreur. Elle est déjà
// expurgée par le client; ce qui est rangé ici ne doit pas la contredire.
func detailTechnique(err error) string {
	var jasmin ErreurJasmin
	if errors.As(err, &jasmin) {
		detail := jasmin.Technique
		if detail == "" {
			detail = jasmin.Lisible
		}
		if jasmin.HTTP != 0 {
			detail = fmt.Sprintf("HTTP %d: %s", jasmin.HTTP, detail)
		}
		return tronquer(detail, 400)
	}
	return tronquer(err.Error(), 400)
}

func tronquer(valeur string, maximum int) string {
	if len(valeur) <= maximum {
		return valeur
	}
	return valeur[:maximum] + "…"
}

func (c *Client) relire(ctx context.Context, db Base, identifiant string) (Message, error) {
	var message Message
	err := db.QueryRowContext(ctx, `SELECT id,service,recipient,recipient_hint,content,segments,
		status,kind,remote_id,error_code,error_detail,sent_by,created_at,updated_at
		FROM sms_messages WHERE id=?`, identifiant).
		Scan(&message.ID, &message.Service, &message.Destinataire, &message.DestinataireMasque,
			&message.Contenu, &message.Segments, &message.Statut, &message.Nature,
			&message.IdentifiantDistant, &message.CodeErreur, &message.DetailErreur,
			&message.EnvoyePar, &message.CreeLe, &message.ModifieLe)
	return message, err
}

/*
 * Supprime dit si l'on n'écrit plus à ce numéro.
 *
 * Un STOP vaut pour la boutique entière, pas pour une campagne: le vérifier
 * ailleurs qu'ici, au seul passage obligé, reviendrait à l'oublier au premier
 * déclencheur ajouté.
 */
func Supprime(ctx context.Context, db Base, e164 string) (bool, string, error) {
	var motif string
	err := db.QueryRowContext(ctx,
		`SELECT reason FROM sms_suppressions WHERE phone=?`, e164).Scan(&motif)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", nil
	}
	if err != nil {
		return false, "", err
	}
	return true, motif, nil
}

// Supprimer inscrit un numéro en liste de suppression. Le motif est contraint
// par le schéma: 'stop', 'plainte' ou 'invalide'.
func Supprimer(ctx context.Context, db Base, e164, motif, detail string) error {
	_, err := db.ExecContext(ctx, `INSERT INTO sms_suppressions(phone,reason,detail)
		VALUES(?,?,?) ON CONFLICT(phone) DO UPDATE SET reason=excluded.reason,detail=excluded.detail`,
		e164, motif, tronquer(detail, 200))
	return err
}

/*
 * Cadence borne les envois, et sur deux axes, parce que les deux dérapages
 * n'ont rien à voir l'un avec l'autre.
 *
 * Par numéro: un même destinataire ne doit pas recevoir dix messages en
 * quelques minutes. C'est la protection de la personne, et la plus
 * importante: du point de vue de celle qui le reçoit, un SMS répété est du
 * harcèlement, quelle qu'en soit la cause technique.
 *
 * Au global: la boutique entière ne doit pas dépasser un débit, quel que soit
 * le nombre de destinataires. C'est la protection de la facture — une boucle
 * fautive dans un déclencheur viderait le crédit en une nuit — et celle du
 * fournisseur, qui coupe l'accès d'un compte dont le débit s'emballe.
 *
 * Les bornes sont volontairement généreuses: elles arrêtent l'emballement, pas
 * l'usage. Une opératrice qui envoie trois messages de suite ne doit pas se
 * heurter à un refus.
 */
type Cadence struct {
	ParNumero  int
	ParNumeroF time.Duration
	Global     int
	GlobalF    time.Duration
}

// CadenceParDefaut: 3 messages par numéro en 10 minutes, 60 en tout par heure.
func CadenceParDefaut() Cadence {
	return Cadence{
		ParNumero:  3,
		ParNumeroF: 10 * time.Minute,
		Global:     60,
		GlobalF:    time.Hour,
	}
}

/*
 * VerifierCadence rend ErrTropDEnvois si la borne est atteinte.
 *
 * Le compte exclut les échecs: une passerelle en panne ne doit pas, en plus,
 * fermer la porte pendant dix minutes le temps que le compteur retombe. Le
 * mode simulé est exclu lui aussi — il ne coûte rien et ne dérange personne.
 */
func VerifierCadence(ctx context.Context, db Base, e164 string, cadence Cadence) error {
	comptables := `status IN ('en-attente','envoye','livre')`

	if cadence.ParNumero > 0 {
		var nombre int
		depuis := time.Now().UTC().Add(-cadence.ParNumeroF).Format("2006-01-02 15:04:05")
		if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sms_messages
			WHERE recipient=? AND `+comptables+` AND created_at >= ?`, e164, depuis).Scan(&nombre); err != nil {
			return err
		}
		if nombre >= cadence.ParNumero {
			return fmt.Errorf("%w: %d message(s) déjà envoyé(s) à ce numéro depuis %s",
				ErrTropDEnvois, nombre, cadence.ParNumeroF)
		}
	}

	if cadence.Global > 0 {
		var nombre int
		depuis := time.Now().UTC().Add(-cadence.GlobalF).Format("2006-01-02 15:04:05")
		if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sms_messages
			WHERE `+comptables+` AND created_at >= ?`, depuis).Scan(&nombre); err != nil {
			return err
		}
		if nombre >= cadence.Global {
			return fmt.Errorf("%w: %d message(s) envoyés par la boutique depuis %s",
				ErrTropDEnvois, nombre, cadence.GlobalF)
		}
	}
	return nil
}

/*
 * Filtre décrit une lecture du registre.
 *
 * `Recherche` porte sur le numéro ou sur le texte. Elle est appliquée en SQL
 * avec des paramètres liés, jamais par concaténation: le registre contient
 * des textes saisis à la main, et c'est exactement la matière d'une injection.
 */
type Filtre struct {
	Statut    string
	Nature    string
	Recherche string
	Limite    int
	Decalage  int
}

// Page est une tranche du registre, avec de quoi paginer.
type Page struct {
	Messages []Message `json:"messages"`
	Total    int       `json:"total"`
	Limite   int       `json:"limite"`
	Decalage int       `json:"decalage"`
}

// StatutsConnus garde la liste des statuts acceptés en filtre au même endroit
// que leur définition: un filtre inconnu doit être refusé, pas ignoré, sinon
// une faute de frappe rendrait la liste entière en prétendant l'avoir filtrée.
func StatutsConnus() []string {
	return []string{StatutEnAttente, StatutEnvoye, StatutLivre, StatutEchoue, StatutSimule}
}

func StatutConnu(statut string) bool {
	for _, connu := range StatutsConnus() {
		if statut == connu {
			return true
		}
	}
	return false
}

// Lister rend une page du registre.
func Lister(ctx context.Context, db Base, filtre Filtre) (Page, error) {
	page := Page{Messages: []Message{}, Limite: filtre.Limite, Decalage: filtre.Decalage}
	if page.Limite <= 0 || page.Limite > 100 {
		page.Limite = 25
	}
	if page.Decalage < 0 {
		page.Decalage = 0
	}

	conditions := []string{"1=1"}
	arguments := []any{}
	if filtre.Statut != "" {
		conditions = append(conditions, "status = ?")
		arguments = append(arguments, filtre.Statut)
	}
	if filtre.Nature != "" {
		conditions = append(conditions, "kind = ?")
		arguments = append(arguments, filtre.Nature)
	}
	if recherche := strings.TrimSpace(filtre.Recherche); recherche != "" {
		// `instr` sur deux colonnes plutôt que LIKE: pas d'échappement de
		// `%` ni de `_` à prévoir, et un numéro saisi avec des espaces ne
		// correspondrait de toute façon pas à la forme E.164 rangée.
		conditions = append(conditions,
			"(instr(recipient, ?) > 0 OR instr(lower(content), lower(?)) > 0)")
		arguments = append(arguments, chiffresSeuls(recherche), recherche)
	}
	ou := strings.Join(conditions, " AND ")

	if err := db.QueryRowContext(ctx,
		`SELECT count(*) FROM sms_messages WHERE `+ou, arguments...).Scan(&page.Total); err != nil {
		return page, err
	}

	rows, err := db.QueryContext(ctx, `SELECT id,service,recipient,recipient_hint,content,segments,
		status,kind,remote_id,error_code,error_detail,sent_by,created_at,updated_at
		FROM sms_messages WHERE `+ou+`
		ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
		append(arguments, page.Limite, page.Decalage)...)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var message Message
		if err := rows.Scan(&message.ID, &message.Service, &message.Destinataire,
			&message.DestinataireMasque, &message.Contenu, &message.Segments, &message.Statut,
			&message.Nature, &message.IdentifiantDistant, &message.CodeErreur,
			&message.DetailErreur, &message.EnvoyePar, &message.CreeLe, &message.ModifieLe); err != nil {
			return page, err
		}
		page.Messages = append(page.Messages, message)
	}
	return page, rows.Err()
}

// chiffresSeuls ramène une recherche à ses chiffres, pour qu'un numéro saisi
// « 07 12 34 56 78 » retrouve « +2250712345678 ».
func chiffresSeuls(saisie string) string {
	var chiffres strings.Builder
	for _, caractere := range saisie {
		if caractere >= '0' && caractere <= '9' {
			chiffres.WriteRune(caractere)
		}
	}
	if chiffres.Len() == 0 {
		return saisie
	}
	return chiffres.String()
}

// Relire rend un message du registre par son identifiant.
func Relire(ctx context.Context, db Base, identifiant string) (Message, error) {
	var message Message
	err := db.QueryRowContext(ctx, `SELECT id,service,recipient,recipient_hint,content,segments,
		status,kind,remote_id,error_code,error_detail,sent_by,created_at,updated_at
		FROM sms_messages WHERE id=?`, identifiant).
		Scan(&message.ID, &message.Service, &message.Destinataire, &message.DestinataireMasque,
			&message.Contenu, &message.Segments, &message.Statut, &message.Nature,
			&message.IdentifiantDistant, &message.CodeErreur, &message.DetailErreur,
			&message.EnvoyePar, &message.CreeLe, &message.ModifieLe)
	return message, err
}

/*
 * Statistiques — ce que les cartes du back-office affichent.
 *
 * Les segments sont comptés en plus des messages, et c'est la seule mesure
 * qui corresponde à la facture: cent messages de trois segments coûtent le
 * prix de trois cents. Afficher le seul nombre de messages laisserait croire
 * à une dépense trois fois moindre.
 */
type Statistiques struct {
	ParStatut       map[string]int `json:"parStatut"`
	Total           int            `json:"total"`
	SegmentsEnvoyes int            `json:"segmentsEnvoyes"`
	Sur7Jours       int            `json:"sur7Jours"`
	Suppressions    int            `json:"suppressions"`
}

func Statistiser(ctx context.Context, db Base) (Statistiques, error) {
	stats := Statistiques{ParStatut: map[string]int{}}
	for _, statut := range StatutsConnus() {
		stats.ParStatut[statut] = 0
	}

	rows, err := db.QueryContext(ctx,
		`SELECT status,count(*),COALESCE(sum(segments),0) FROM sms_messages GROUP BY status`)
	if err != nil {
		return stats, err
	}
	defer rows.Close()
	for rows.Next() {
		var statut string
		var nombre, segments int
		if err := rows.Scan(&statut, &nombre, &segments); err != nil {
			return stats, err
		}
		stats.ParStatut[statut] = nombre
		stats.Total += nombre
		// Seuls les messages réellement remis comptent dans la dépense. Un
		// échec n'est pas facturé, un simulé encore moins.
		if statut == StatutEnvoye || statut == StatutLivre {
			stats.SegmentsEnvoyes += segments
		}
	}
	if err := rows.Err(); err != nil {
		return stats, err
	}

	depuis := time.Now().UTC().AddDate(0, 0, -7).Format("2006-01-02 15:04:05")
	if err := db.QueryRowContext(ctx,
		`SELECT count(*) FROM sms_messages WHERE created_at >= ?`, depuis).Scan(&stats.Sur7Jours); err != nil {
		return stats, err
	}
	if err := db.QueryRowContext(ctx,
		`SELECT count(*) FROM sms_suppressions`).Scan(&stats.Suppressions); err != nil {
		return stats, err
	}
	return stats, nil
}

/*
 * NoterAccuse enregistre un accusé de réception de Jasmin.
 *
 * Il arrive plus tard, par une requête que Jasmin adresse à `dlr-url`, et ne
 * connaît que son propre identifiant de message — d'où la recherche par
 * `remote_id`.
 *
 * Seul `DELIVRD` fait passer en « livré ». Les autres états terminaux
 * (`UNDELIV`, `EXPIRED`, `REJECTD`) font passer en « échoué » avec leur code:
 * un message accepté par l'opérateur puis non remis est un échec, même si
 * l'envoi, lui, avait réussi. C'est la distinction entre « envoyé » et
 * « livré », et c'est la seule qui intéresse vraiment la boutique.
 */
func NoterAccuse(ctx context.Context, db Base, identifiantDistant, etat string) error {
	if strings.TrimSpace(identifiantDistant) == "" {
		return fmt.Errorf("accusé sans identifiant de message")
	}
	etat = strings.ToUpper(strings.TrimSpace(etat))
	switch etat {
	case "DELIVRD":
		_, err := db.ExecContext(ctx, `UPDATE sms_messages
			SET status=?,error_code='',error_detail='',updated_at=CURRENT_TIMESTAMP
			WHERE remote_id=? AND status IN (?,?)`,
			StatutLivre, identifiantDistant, StatutEnvoye, StatutEnAttente)
		return err
	case "UNDELIV", "EXPIRED", "REJECTD", "DELETED", "UNKNOWN":
		_, err := db.ExecContext(ctx, `UPDATE sms_messages
			SET status=?,error_code=?,error_detail=?,updated_at=CURRENT_TIMESTAMP
			WHERE remote_id=? AND status IN (?,?)`,
			StatutEchoue, CodeRefus, "accusé de réception: "+etat,
			identifiantDistant, StatutEnvoye, StatutEnAttente)
		return err
	default:
		// ENROUTE, ACCEPTD: le message est en chemin. Rien à changer.
		return nil
	}
}

func identifiantAleatoire() (string, error) {
	brut := make([]byte, 12)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return hex.EncodeToString(brut), nil
}
