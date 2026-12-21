// Package kundello transmet à Kundello les clientes à qui demander un avis.
//
// Kundello est un service tiers : la boutique lui remet la cliente et ce
// qu'elle a acheté, lui envoie la demande d'avis — sur la boutique et sur
// chaque produit — puis héberge les réponses. Le délai entre l'achat et la
// demande, ainsi que les relances, se règlent chez Kundello et non ici.
//
// Deux choix de conception méritent d'être expliqués.
//
// La transmission passe par une file (`review_invitations`), écrite dans la
// même transaction que l'étape de commande qui la déclenche, et rejouée
// jusqu'à aboutir. Appeler Kundello directement depuis le handler aurait deux
// défauts : un service injoignable ferait échouer le passage en « livrée », et
// une transaction annulée aurait déjà demandé un avis sur une livraison qui
// n'a pas eu lieu.
//
// Les produits sont figés à la mise en file. Les relire dans le catalogue au
// moment de l'envoi donnerait le nom d'aujourd'hui, pas celui de ce qui a été
// acheté.
package kundello

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

const (
	StatutEnAttente = "en-attente"
	StatutEnvoye    = "envoye"
	StatutAbandonne = "abandonne"

	// MaxTentatives borne l'acharnement. Six essais, en intervalles
	// croissants, couvrent plus de deux heures de panne : au-delà, insister
	// n'apporte plus rien et la demande est abandonnée avec son motif.
	MaxTentatives = 6

	// URLParDefaut est le point d'entrée documenté par Kundello.
	URLParDefaut = "https://app.kundello.com/rest-api/automaticInvite/"
)

// ErrDejaEnFile signale une clé déjà employée. Ce n'est pas une panne : c'est
// l'idempotence qui joue son rôle.
var ErrDejaEnFile = errors.New("invitation déjà en file")

// Produit décrit un article tel que Kundello l'attend.
type Produit struct {
	SKU   string `json:"sku"`
	Nom   string `json:"name"`
	Photo string `json:"photo,omitempty"`
}

// Invitation est une demande d'avis à transmettre.
type Invitation struct {
	Cle      string
	Email    string
	Prenom   string
	Nom      string
	Commande string
	Produits []Produit
}

/*
 * Configuration : l'identifiant d'accès, et rien d'autre en dur.
 *
 * `KUNDELLO_AUTH` porte la valeur complète de l'en-tête « Authorization:
 * Basic … » fournie par Kundello. Elle n'est ni écrite dans le code ni rangée
 * en base : c'est un secret, et il est de surcroît lié au mot de passe du
 * compte Kundello — le changer là-bas oblige à le remplacer ici.
 *
 * Sans cette variable, le service reste inactif : il ne met rien en file et
 * n'appelle rien. Une boutique qui n'a pas souscrit ne doit pas voir sa file
 * se remplir d'invitations qui ne partiront jamais.
 */
type Configuration struct {
	Autorisation string
	URL          string
}

func ConfigurationDepuisEnv() Configuration {
	url := strings.TrimSpace(os.Getenv("KUNDELLO_URL"))
	if url == "" {
		url = URLParDefaut
	}
	return Configuration{
		Autorisation: strings.TrimSpace(os.Getenv("KUNDELLO_AUTH")),
		URL:          url,
	}
}

// Active dit si la boutique a de quoi parler à Kundello.
func (c Configuration) Active() bool { return c.Autorisation != "" }

// Enqueue dépose une invitation dans la file.
//
// Elle est volontairement silencieuse sur les doublons : l'appelant met en
// file dans la transaction d'une étape de commande, et une étape rejouée ne
// doit pas produire une seconde demande.
func Enqueue(ctx context.Context, db Execer, invitation Invitation) (string, error) {
	adresse := strings.ToLower(strings.TrimSpace(invitation.Email))
	if adresse == "" || !strings.Contains(adresse, "@") {
		return "", fmt.Errorf("adresse destinataire invalide")
	}
	if strings.TrimSpace(invitation.Cle) == "" {
		return "", fmt.Errorf("clé d'idempotence requise")
	}
	produits := invitation.Produits
	if produits == nil {
		produits = []Produit{}
	}
	charge, err := json.Marshal(produits)
	if err != nil {
		return "", err
	}
	id, err := identifiant()
	if err != nil {
		return "", err
	}
	resultat, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO review_invitations
		(id,idempotency_key,service,email,first_name,last_name,order_number,products_json,status,next_attempt_at)
		VALUES(?,?,'kundello',?,?,?,?,?,?,?)`,
		id, invitation.Cle, adresse, strings.TrimSpace(invitation.Prenom), strings.TrimSpace(invitation.Nom),
		invitation.Commande, string(charge), StatutEnAttente, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return "", err
	}
	if n, _ := resultat.RowsAffected(); n == 0 {
		return "", ErrDejaEnFile
	}
	return id, nil
}

// Execer couvre aussi bien une base qu'une transaction en cours.
type Execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// Envoyeur dépile la file et appelle Kundello.
type Envoyeur struct {
	db     *sql.DB
	config Configuration
	client *http.Client
	lot    int
}

func Nouveau(db *sql.DB, config Configuration) *Envoyeur {
	return &Envoyeur{
		db:     db,
		config: config,
		client: &http.Client{Timeout: 15 * time.Second},
		lot:    20,
	}
}

type enFile struct {
	id         string
	email      string
	prenom     string
	nom        string
	commande   string
	produits   string
	tentatives int
}

// delai espace les reprises : 1, 4, 9, 16… minutes.
func delai(tentative int) time.Duration {
	if tentative < 1 {
		tentative = 1
	}
	return time.Duration(tentative*tentative) * time.Minute
}

// Tour traite ce qui est dû maintenant et rend le nombre d'envois aboutis.
//
// La réservation est atomique : l'UPDATE … RETURNING incrémente le compteur
// d'essais en même temps qu'il prend le lot, donc deux envoyeurs ne
// transmettent jamais la même invitation.
func (e *Envoyeur) Tour(ctx context.Context) (int, error) {
	if !e.config.Active() {
		return 0, nil
	}
	maintenant := time.Now().UTC()
	rows, err := e.db.QueryContext(ctx, `
		UPDATE review_invitations
		SET attempts = attempts + 1,
		    next_attempt_at = ?,
		    updated_at = CURRENT_TIMESTAMP
		WHERE id IN (
			SELECT id FROM review_invitations
			WHERE status = ? AND next_attempt_at <= ?
			ORDER BY next_attempt_at
			LIMIT ?
		)
		RETURNING id, email, first_name, last_name, order_number, products_json, attempts`,
		maintenant.Add(delai(1)).Format(time.RFC3339), StatutEnAttente,
		maintenant.Format(time.RFC3339), e.lot)
	if err != nil {
		return 0, err
	}
	var lot []enFile
	for rows.Next() {
		var invitation enFile
		if err := rows.Scan(&invitation.id, &invitation.email, &invitation.prenom, &invitation.nom,
			&invitation.commande, &invitation.produits, &invitation.tentatives); err != nil {
			rows.Close()
			return 0, err
		}
		lot = append(lot, invitation)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	transmises := 0
	for _, invitation := range lot {
		if e.traiter(ctx, invitation) {
			transmises++
		}
	}
	return transmises, nil
}

func (e *Envoyeur) traiter(ctx context.Context, invitation enFile) bool {
	// Une adresse qui a rebondi, s'est plainte ou s'est désabonnée ne doit pas
	// être remise à un tiers qui lui écrira : le désabonnement vaut pour la
	// boutique, pas seulement pour un expéditeur.
	if supprime, motif, err := e.estSupprime(ctx, invitation.email); err != nil {
		log.Printf("kundello: liste de suppression illisible: %v", err)
	} else if supprime {
		e.conclure(ctx, invitation.id, StatutAbandonne, "adresse en liste de suppression ("+motif+")")
		return false
	}

	err := e.transmettre(ctx, invitation)
	if err == nil {
		e.conclure(ctx, invitation.id, StatutEnvoye, "")
		return true
	}
	if invitation.tentatives >= MaxTentatives {
		e.conclure(ctx, invitation.id, StatutAbandonne, err.Error())
		log.Printf("kundello: invitation %s abandonnée après %d essais: %v",
			invitation.id, invitation.tentatives, err)
		return false
	}
	prochaine := time.Now().UTC().Add(delai(invitation.tentatives))
	if _, err := e.db.ExecContext(ctx, `UPDATE review_invitations
		SET next_attempt_at=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		prochaine.Format(time.RFC3339), err.Error(), invitation.id); err != nil {
		log.Printf("kundello: reprise non programmée pour %s: %v", invitation.id, err)
	}
	return false
}

func (e *Envoyeur) transmettre(ctx context.Context, invitation enFile) error {
	champs := map[string]string{
		"email":      invitation.email,
		"first_name": invitation.prenom,
		"last_name":  invitation.nom,
		"order_id":   invitation.commande,
	}
	// `products` absent signifie « pas de demande d'avis produit ». On ne
	// l'envoie donc que s'il y a des produits, plutôt qu'un tableau vide dont
	// le sens dépendrait de l'interprétation du service.
	if strings.TrimSpace(invitation.produits) != "" && invitation.produits != "[]" {
		champs["products"] = invitation.produits
	}
	code, corps, err := Appeler(ctx, e.config, e.client, champs)
	if err != nil {
		return err
	}
	if code < 200 || code >= 300 {
		return fmt.Errorf("kundello a répondu %d: %s", code, corps)
	}
	return nil
}

/*
 * Appeler poste un formulaire au service et rend sa réponse brute.
 *
 * Elle est séparée de `transmettre` pour que le diagnostic puisse jouer des
 * variantes de charge utile sans toucher ni à la file ni au statut d'une
 * demande réelle. Les deux chemins partagent donc exactement le même code
 * d'appel : un diagnostic qui n'emprunterait pas la même route que l'envoi
 * ne prouverait rien sur l'envoi.
 *
 * Le corps est lu borné et rendu tel quel : sans lui, un refus se résumerait
 * à un code et resterait indiagnosticable.
 */
func Appeler(ctx context.Context, config Configuration, client *http.Client,
	champs map[string]string) (int, string, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	var corps bytes.Buffer
	formulaire := multipart.NewWriter(&corps)
	// Les champs sont écrits dans un ordre stable: deux appels identiques
	// doivent produire deux requêtes identiques, sinon comparer leurs
	// réponses ne veut rien dire.
	noms := make([]string, 0, len(champs))
	for nom := range champs {
		noms = append(noms, nom)
	}
	sort.Strings(noms)
	for _, nom := range noms {
		if err := formulaire.WriteField(nom, champs[nom]); err != nil {
			return 0, "", err
		}
	}
	if err := formulaire.Close(); err != nil {
		return 0, "", err
	}

	requete, err := http.NewRequestWithContext(ctx, http.MethodPost, config.URL, &corps)
	if err != nil {
		return 0, "", err
	}
	requete.Header.Set("Authorization", config.Autorisation)
	requete.Header.Set("Content-Type", formulaire.FormDataContentType())
	requete.Header.Set("Cache-Control", "no-cache")

	reponse, err := client.Do(requete)
	if err != nil {
		return 0, "", err
	}
	defer reponse.Body.Close()
	extrait, _ := io.ReadAll(io.LimitReader(reponse.Body, 2<<10))
	return reponse.StatusCode, strings.TrimSpace(string(extrait)), nil
}

func (e *Envoyeur) estSupprime(ctx context.Context, adresse string) (bool, string, error) {
	var motif string
	err := e.db.QueryRowContext(ctx,
		`SELECT reason FROM email_suppressions WHERE email=?`, adresse).Scan(&motif)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", nil
	}
	if err != nil {
		return false, "", err
	}
	return true, motif, nil
}

func (e *Envoyeur) conclure(ctx context.Context, id, statut, erreur string) {
	if _, err := e.db.ExecContext(ctx, `UPDATE review_invitations
		SET status=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		statut, erreur, id); err != nil {
		log.Printf("kundello: statut non enregistré pour %s: %v", id, err)
	}
}

// Tourner fait tourner l'envoyeur jusqu'à l'arrêt du contexte.
func (e *Envoyeur) Tourner(ctx context.Context, intervalle time.Duration) {
	if !e.config.Active() {
		log.Print("kundello: KUNDELLO_AUTH absente, demandes d'avis désactivées")
		return
	}
	horloge := time.NewTicker(intervalle)
	defer horloge.Stop()
	log.Printf("kundello: envoyeur démarré (toutes les %s)", intervalle)
	for {
		select {
		case <-ctx.Done():
			return
		case <-horloge.C:
			if _, err := e.Tour(ctx); err != nil && !errors.Is(err, context.Canceled) {
				log.Printf("kundello: tour interrompu: %v", err)
			}
		}
	}
}

func identifiant() (string, error) {
	brut := make([]byte, 12)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return hex.EncodeToString(brut), nil
}

// Querier couvre une base comme une transaction en cours.
type Querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

/*
 * ProduitsDeLaCommande relit les articles d'une commande et leur photo.
 *
 * Elle vit ici, et non dans le service des commandes, parce que deux endroits
 * en ont besoin : la mise en file à la livraison, et la relance d'une demande
 * depuis le back-office. Deux implémentations finiraient par diverger, et le
 * jour où elles divergent, une demande relancée ne vaudrait plus la demande
 * d'origine sans que rien ne le signale.
 *
 * Les règles, toutes au même endroit :
 *
 *   - le `sku` est l'identifiant catalogue du produit, seul identifiant que
 *     porte une ligne de commande et seul à rester stable quand un nom change;
 *   - un produit acheté deux fois ne donne qu'une entrée, sinon la cliente
 *     recevrait deux fois la même demande;
 *   - la photo est obligatoire — Kundello la documente comme facultative mais
 *     refuse la requête sans elle — et doit être une URL HTTPS absolue, seule
 *     forme exploitable par un tiers qui ignore le domaine de la boutique;
 *   - un produit sans photo utilisable est écarté plutôt qu'envoyé avec une
 *     image de remplacement : montrer la photo d'autre chose ferait noter le
 *     mauvais produit. La demande part quand même pour les autres, et si
 *     aucun n'en a, seule la demande d'avis boutique part.
 */
func ProduitsDeLaCommande(ctx context.Context, q Querier, numero string) ([]Produit, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT json_extract(article.value,'$.productId'),
		       json_extract(article.value,'$.name'),
		       json_extract(p.payload_json,'$.images[0]')
		FROM orders o, json_each(o.payload_json,'$.items') AS article
		LEFT JOIN products p ON p.id = json_extract(article.value,'$.productId')
		WHERE o.number = ?`, numero)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	produits := []Produit{}
	vus := map[string]struct{}{}
	for rows.Next() {
		var sku, nom, photo sql.NullString
		if err := rows.Scan(&sku, &nom, &photo); err != nil {
			return nil, err
		}
		identifiant := strings.TrimSpace(sku.String)
		libelle := strings.TrimSpace(nom.String)
		image := strings.TrimSpace(photo.String)
		if identifiant == "" || libelle == "" || !strings.HasPrefix(image, "https://") {
			continue
		}
		if _, deja := vus[identifiant]; deja {
			continue
		}
		vus[identifiant] = struct{}{}
		produits = append(produits, Produit{SKU: identifiant, Nom: libelle, Photo: image})
	}
	return produits, rows.Err()
}
