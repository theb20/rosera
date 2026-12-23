package mailer

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"log"
	"net/url"
	"os"
	"strings"
	"time"
)

// Envoyeur tient la file : il rend, dépile, envoie et reprend.
type Envoyeur struct {
	db           *sql.DB
	boutique     Boutique
	transporteur Transporteur
	secret       []byte
	// Nombre de messages traités par tour. Monter ce chiffre et lancer
	// plusieurs envoyeurs sont les deux façons d'accélérer ; la réservation
	// étant atomique, deux envoyeurs ne prennent jamais le même message.
	lot int
}

func Nouveau(db *sql.DB, boutique Boutique, transporteur Transporteur, secret []byte) *Envoyeur {
	return &Envoyeur{db: db, boutique: boutique, transporteur: transporteur, secret: secret, lot: 20}
}

// SecretDepuisEnv lit la clé qui signe les liens de désabonnement.
//
// Sans elle, un lien de désabonnement serait une simple adresse en clair
// dans une URL : n'importe qui pourrait désabonner n'importe qui, et les
// robots qui suivent les liens des messages le feraient sans le vouloir.
func SecretDepuisEnv() []byte {
	if v := strings.TrimSpace(os.Getenv("MAIL_SECRET")); v != "" {
		return []byte(v)
	}
	return nil
}

/* ------------------------------------------------------------------ */
/* Désabonnement                                                       */
/* ------------------------------------------------------------------ */

func (e *Envoyeur) signature(adresse string) string {
	mac := hmac.New(sha256.New, e.secret)
	mac.Write([]byte(strings.ToLower(strings.TrimSpace(adresse))))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// LienDesabonnement rend l'URL à un clic, signée.
func (e *Envoyeur) LienDesabonnement(adresse string) string {
	if len(e.secret) == 0 {
		return strings.TrimRight(e.boutique.SiteURL, "/") + "/compte"
	}
	valeurs := url.Values{}
	valeurs.Set("email", strings.ToLower(strings.TrimSpace(adresse)))
	valeurs.Set("signature", e.signature(adresse))
	base := e.boutique.APIURL
	if strings.TrimSpace(base) == "" {
		base = e.boutique.SiteURL
	}
	return strings.TrimRight(base, "/") + "/v1/notifications/desabonnement?" + valeurs.Encode()
}

// VerifierDesabonnement contrôle la signature d'un lien.
func (e *Envoyeur) VerifierDesabonnement(adresse, signature string) bool {
	if len(e.secret) == 0 || adresse == "" || signature == "" {
		return false
	}
	// Comparaison à temps constant : une comparaison ordinaire s'arrête au
	// premier octet différent, ce qui laisse deviner la signature essai
	// après essai.
	return hmac.Equal([]byte(e.signature(adresse)), []byte(signature))
}

// Supprimer cesse d'écrire à une adresse.
func (e *Envoyeur) Supprimer(ctx context.Context, adresse, motif, detail string) error {
	_, err := e.db.ExecContext(ctx, `INSERT INTO email_suppressions(email,reason,detail)
		VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET reason=excluded.reason,detail=excluded.detail`,
		strings.ToLower(strings.TrimSpace(adresse)), motif, detail)
	return err
}

func (e *Envoyeur) estSupprime(ctx context.Context, adresse string) (bool, error) {
	var compte int
	err := e.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM email_suppressions WHERE email=?`,
		strings.ToLower(strings.TrimSpace(adresse))).Scan(&compte)
	return compte > 0, err
}

/* ------------------------------------------------------------------ */
/* Dépilage                                                            */
/* ------------------------------------------------------------------ */

type enFile struct {
	id             string
	gabarit        string
	destinataire   string
	nom            string
	objet          string
	html           string
	texte          string
	tentatives     int
	transactionnel bool
	repondreA      string
}

// Tour traite un lot de messages dus et rend combien sont partis.
//
// Les messages sont d'abord réservés par un UPDATE qui repousse leur
// prochaine tentative, puis envoyés. Deux envoyeurs qui tournent ensemble ne
// peuvent donc pas prendre le même message : SQLite sérialise l'écriture, et
// le second ne voit plus rien de dû.
func (e *Envoyeur) Tour(ctx context.Context) (int, error) {
	maintenant := time.Now().UTC()
	rows, err := e.db.QueryContext(ctx, `
		UPDATE email_outbox
		SET attempts = attempts + 1,
		    next_attempt_at = ?,
		    updated_at = CURRENT_TIMESTAMP
		WHERE id IN (
			SELECT id FROM email_outbox
			WHERE status = ? AND next_attempt_at <= ?
			ORDER BY next_attempt_at
			LIMIT ?
		)
		RETURNING id, template, recipient, recipient_name, subject, html, text, attempts, transactional, reply_to`,
		maintenant.Add(delai(1)).Format(time.RFC3339), StatutEnAttente,
		maintenant.Format(time.RFC3339), e.lot)
	if err != nil {
		return 0, err
	}

	var lot []enFile
	for rows.Next() {
		var m enFile
		if err := rows.Scan(&m.id, &m.gabarit, &m.destinataire, &m.nom, &m.objet, &m.html, &m.texte,
			&m.tentatives, &m.transactionnel, &m.repondreA); err != nil {
			rows.Close()
			return 0, err
		}
		lot = append(lot, m)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	partis := 0
	for _, message := range lot {
		if e.traiter(ctx, message) {
			partis++
		}
	}
	return partis, nil
}

func (e *Envoyeur) traiter(ctx context.Context, message enFile) bool {
	if message.gabarit == "mot-de-passe-oublie" {
		html, err := e.dechiffrer(message.html)
		if err != nil {
			e.conclure(ctx, message.id, StatutAbandonne, "", err.Error())
			log.Printf("mailer: e-mail de réinitialisation %s illisible: %v", message.id, err)
			return false
		}
		texte, err := e.dechiffrer(message.texte)
		if err != nil {
			e.conclure(ctx, message.id, StatutAbandonne, "", err.Error())
			log.Printf("mailer: e-mail de réinitialisation %s illisible: %v", message.id, err)
			return false
		}
		message.html = html
		message.texte = texte
	}

	supprime, err := e.estSupprime(ctx, message.destinataire)
	if err != nil {
		log.Printf("mailer: liste de suppression illisible: %v", err)
		return false
	}
	// Un message transactionnel part malgré un désabonnement aux nouveautés :
	// une cliente qui s'est désinscrite de la lettre attend tout de même la
	// confirmation de sa commande. Un rebond ou une plainte, en revanche,
	// arrêtent tout.
	if supprime {
		var motif string
		_ = e.db.QueryRowContext(ctx, `SELECT reason FROM email_suppressions WHERE email=?`,
			strings.ToLower(message.destinataire)).Scan(&motif)
		if !message.transactionnel || motif != "desabonnement" {
			e.conclure(ctx, message.id, StatutAbandonne, "", "adresse en liste de suppression ("+motif+")")
			return false
		}
	}

	envoi := Envoi{
		De:             e.boutique.Expediteur,
		A:              message.destinataire,
		Nom:            message.nom,
		Objet:          message.objet,
		HTML:           message.html,
		Texte:          message.texte,
		Transactionnel: message.transactionnel,
		RepondreA:      message.repondreA,
	}
	if !message.transactionnel {
		envoi.Desabonnement = e.LienDesabonnement(message.destinataire)
	}

	idFournisseur, err := e.transporteur.Envoyer(ctx, envoi)
	if err == nil {
		e.conclure(ctx, message.id, StatutEnvoye, idFournisseur, "")
		return true
	}

	var refus *ErreurFournisseur
	definitif := errors.As(err, &refus) && refus.Definitif
	if definitif || message.tentatives >= MaxTentatives {
		e.conclure(ctx, message.id, StatutAbandonne, "", err.Error())
		log.Printf("mailer: abandon de %s → %s: %v", message.id, message.destinataire, err)
		return false
	}

	prochaine := time.Now().UTC().Add(delai(message.tentatives))
	if _, err := e.db.ExecContext(ctx, `UPDATE email_outbox
		SET next_attempt_at=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		prochaine.Format(time.RFC3339), err.Error(), message.id); err != nil {
		log.Printf("mailer: reprise non programmée pour %s: %v", message.id, err)
	}
	return false
}

func (e *Envoyeur) conclure(ctx context.Context, id, statut, idFournisseur, erreur string) {
	if _, err := e.db.ExecContext(ctx, `UPDATE email_outbox
		SET status=?, provider_id=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		statut, idFournisseur, erreur, id); err != nil {
		log.Printf("mailer: statut non enregistré pour %s: %v", id, err)
	}
}

// Tourner fait tourner l'envoyeur jusqu'à l'arrêt du contexte.
func (e *Envoyeur) Tourner(ctx context.Context, intervalle time.Duration) {
	horloge := time.NewTicker(intervalle)
	defer horloge.Stop()
	log.Printf("mailer: envoyeur démarré (transporteur %s, toutes les %s)", e.transporteur.Nom(), intervalle)
	for {
		select {
		case <-ctx.Done():
			return
		case <-horloge.C:
			if _, err := e.Tour(ctx); err != nil && !errors.Is(err, context.Canceled) {
				log.Printf("mailer: tour interrompu: %v", err)
			}
		}
	}
}

// Boutique rend l'identité employée par les gabarits.
func (e *Envoyeur) Boutique() Boutique { return e.boutique }
