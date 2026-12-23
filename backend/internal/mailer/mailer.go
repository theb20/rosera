// Package mailer rend, met en file et envoie les e-mails de la boutique.
//
// Le découpage tient en une phrase : *ce qui déclenche un e-mail l'écrit en
// base, un envoyeur s'occupe du reste.* Une inscription n'attend donc jamais
// un serveur distant, et aucun message ne se perd parce qu'un appel HTTP a
// échoué dans un handler qui a déjà répondu 201.
//
// Pour monter en charge, ce qu'il faut changer est connu d'avance : lancer
// plusieurs envoyeurs (la réservation des lots est atomique), ou remplacer
// Resend par un autre transporteur (l'interface Transporteur ne demande
// qu'une méthode). Le reste — gabarits, file, reprises, désabonnements —
// ne bouge pas.
package mailer

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// Execer est ce dont la mise en file a besoin : une base ou une transaction.
//
// Prendre l'interface plutôt que *sql.DB est ce qui permet d'écrire l'e-mail
// dans la transaction qui crée le compte. Si l'inscription échoue, le message
// n'existe pas ; si elle réussit, il est déjà en file. Aucun entre-deux.
type Execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

type QueryExecer interface {
	Execer
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Message est un e-mail prêt à partir.
type Message struct {
	// Clé d'idempotence : deux appels de même clé ne produisent qu'un envoi.
	// Par exemple « bienvenue:<id client> ».
	Cle string
	// Nom du gabarit, sans extension (« bienvenue »).
	Gabarit string
	A       string
	Nom     string
	Objet   string
	// Adresse a laquelle part une reponse. Vide, c'est l'expediteur de la
	// boutique : le cas de tous les messages qu'elle ecrit elle-meme.
	RepondreA string
	// Données passées au gabarit, en plus du contexte de la boutique.
	Donnees any
	// Un message transactionnel part même sans abonnement aux nouveautés :
	// il accompagne un acte de la cliente (inscription, commande). Un message
	// de marketing, non : il respecte le désabonnement.
	Transactionnel bool
	// Confidentiel chiffre le HTML et le texte dans la file d'attente. Le
	// transporteur les déchiffre juste avant l'envoi.
	Confidentiel bool
	// Envoi différé. Zéro signifie « dès que possible ».
	PasAvant time.Time
}

var (
	// ErrSupprime signale une adresse à laquelle on a cessé d'écrire.
	ErrSupprime = errors.New("adresse en liste de suppression")
	// ErrDejaEnFile signale une clé d'idempotence déjà employée. Ce n'est pas
	// une panne : c'est la preuve que la garantie fonctionne.
	ErrDejaEnFile = errors.New("message déjà en file")
)

const (
	StatutEnAttente = "en-attente"
	StatutEnvoye    = "envoye"
	StatutAbandonne = "abandonne"

	contenuChiffrePrefixe = "rosera-encrypted:v1:"
)

// MaxTentatives borne les reprises.
//
// Six essais couvrent, avec la progression ci-dessous, un peu plus de deux
// heures de panne du fournisseur. Au-delà, insister n'arrange rien et finit
// par peser sur la réputation du domaine : le message est abandonné, visible,
// et le gérant décide.
const MaxTentatives = 6

// delai donne l'attente avant la n-ième reprise : 1, 4, 9, 16, 25 minutes.
//
// Progression quadratique plutôt qu'exponentielle : assez douce pour qu'une
// coupure brève se rattrape vite, assez ferme pour ne pas marteler un
// fournisseur en difficulté.
func delai(tentative int) time.Duration {
	if tentative < 1 {
		tentative = 1
	}
	return time.Duration(tentative*tentative) * time.Minute
}

// Enqueue rend le message et l'écrit dans la boîte d'envoi.
//
// Le rendu a lieu ici, et non au moment de l'envoi, pour une raison de
// fidélité : l'e-mail est figé tel qu'il devait partir. Si un gabarit change
// demain, les messages déjà en file ne s'en trouvent pas réécrits.
func (e *Envoyeur) Enqueue(ctx context.Context, db QueryExecer, message Message) (string, error) {
	if err := validerMessage(message); err != nil {
		return "", err
	}

	var publishedVersion int
	var htmlContent, textContent sql.NullString
	err := db.QueryRowContext(ctx, `SELECT t.published_version,v.html_content,v.text_content
		FROM email_templates t
		LEFT JOIN email_template_versions v ON v.template_id=t.id AND v.version=t.published_version
		WHERE t.source_template_id=? AND t.is_active=1 AND t.status='brouillon'`,
		message.Gabarit).Scan(&publishedVersion, &htmlContent, &textContent)
	var rendu Rendu
	if err == nil {
		if publishedVersion < 1 || !htmlContent.Valid || !textContent.Valid ||
			strings.TrimSpace(htmlContent.String) == "" || strings.TrimSpace(textContent.String) == "" {
			return "", fmt.Errorf("published Canva template for %q has no complete version", message.Gabarit)
		}
		rendu, err = e.RendreCanva(message, htmlContent.String, textContent.String)
	} else if errors.Is(err, sql.ErrNoRows) {
		rendu, err = e.Rendre(message)
	} else {
		return "", fmt.Errorf("load published Canva template for %q: %w", message.Gabarit, err)
	}
	if err != nil {
		return "", err
	}
	return e.EnqueueRendu(ctx, db, message, rendu)
}

// EnqueueRendu met en file un rendu produit par un générateur de confiance.
// Les appels ordinaires passent par Enqueue et les gabarits embarqués.
func (e *Envoyeur) EnqueueRendu(ctx context.Context, db Execer, message Message, rendu Rendu) (string, error) {
	if err := validerMessage(message); err != nil {
		return "", err
	}
	if strings.TrimSpace(rendu.HTML) == "" || strings.TrimSpace(rendu.Texte) == "" {
		return "", fmt.Errorf("rendu HTML et texte requis")
	}
	if rendu.Objet == "" {
		rendu.Objet = message.Objet
	}

	if message.Confidentiel {
		var err error
		rendu.HTML, err = e.chiffrer(rendu.HTML)
		if err != nil {
			return "", fmt.Errorf("chiffrer le HTML confidentiel: %w", err)
		}
		rendu.Texte, err = e.chiffrer(rendu.Texte)
		if err != nil {
			return "", fmt.Errorf("chiffrer le texte confidentiel: %w", err)
		}
	}

	id, err := identifiant()
	if err != nil {
		return "", err
	}
	quand := message.PasAvant
	if quand.IsZero() {
		quand = time.Now().UTC()
	}

	result, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO email_outbox
		(id,idempotency_key,template,recipient,recipient_name,subject,html,text,transactional,status,next_attempt_at,reply_to)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, message.Cle, message.Gabarit, strings.ToLower(strings.TrimSpace(message.A)), message.Nom,
		rendu.Objet, rendu.HTML, rendu.Texte, message.Transactionnel, StatutEnAttente, quand.Format(time.RFC3339),
		strings.TrimSpace(message.RepondreA))
	if err != nil {
		return "", err
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return "", ErrDejaEnFile
	}
	return id, nil
}

func validerMessage(message Message) error {
	adresse := strings.TrimSpace(strings.ToLower(message.A))
	if adresse == "" || !strings.Contains(adresse, "@") {
		return fmt.Errorf("adresse destinataire invalide")
	}
	if strings.TrimSpace(message.Cle) == "" {
		return fmt.Errorf("clé d'idempotence requise")
	}
	return nil
}

func (e *Envoyeur) chiffrer(texte string) (string, error) {
	aead, err := e.chiffrement()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	contenu := aead.Seal(nonce, nonce, []byte(texte), []byte(contenuChiffrePrefixe))
	return contenuChiffrePrefixe + base64.RawStdEncoding.EncodeToString(contenu), nil
}

func (e *Envoyeur) dechiffrer(texte string) (string, error) {
	if !strings.HasPrefix(texte, contenuChiffrePrefixe) {
		return "", errors.New("contenu confidentiel non chiffré")
	}
	aead, err := e.chiffrement()
	if err != nil {
		return "", err
	}
	contenu, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(texte, contenuChiffrePrefixe))
	if err != nil {
		return "", errors.New("contenu confidentiel invalide")
	}
	if len(contenu) < aead.NonceSize() {
		return "", errors.New("contenu confidentiel invalide")
	}
	nonce, chiffre := contenu[:aead.NonceSize()], contenu[aead.NonceSize():]
	dechiffre, err := aead.Open(nil, nonce, chiffre, []byte(contenuChiffrePrefixe))
	if err != nil {
		return "", errors.New("impossible de déchiffrer le contenu confidentiel")
	}
	return string(dechiffre), nil
}

func (e *Envoyeur) chiffrement() (cipher.AEAD, error) {
	if len(e.secret) < 32 {
		return nil, errors.New("MAIL_SECRET doit contenir au moins 32 octets pour chiffrer les e-mails confidentiels")
	}
	matiere := append([]byte("rosera-email-encryption-v1:"), e.secret...)
	cle := sha256.Sum256(matiere)
	bloc, err := aes.NewCipher(cle[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(bloc)
}

func identifiant() (string, error) {
	brut := make([]byte, 12)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return hex.EncodeToString(brut), nil
}
