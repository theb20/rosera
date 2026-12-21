package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

// Rappels de GeniusPay, et entrée de l'argent au registre.
//
// La règle qui gouverne ce fichier tient en une phrase: un webhook dit où
// regarder, pas quoi croire. Sa signature prouve que le message vient de
// GeniusPay; elle ne prouve pas qu'un client a payé. Entre le rappel et
// l'écriture au registre, il y a donc toujours une relecture par l'API, et
// c'est elle qui décide.
//
// Cela paraît excessif tant que l'on n'a pas vu le cas: un rappel
// « payment.success » légitime peut précéder un paiement qui sera finalement
// annulé par l'opérateur mobile. Le registre de la boutique ne doit pas
// s'ouvrir sur une promesse.

// Issues possibles du traitement d'un rappel. Elles sont stockées telles
// quelles dans payment_webhook_events.outcome et servent au dépannage.
const (
	issueEncaisse    = "encaisse"
	issueDejaInscrit = "deja-inscrit"
	issueIgnore      = "ignore"
	issueEnAttente   = "en-attente"
	issueClos        = "clos"
	issueInconnue    = "intention-inconnue"
	issueDivergence  = "montant-divergent"
	issueDepassement = "depassement"
	issuePrixOuvert  = "prix-non-confirme"
)

type execContext interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// recevoirRappelGeniusPay sert le point d'entrée des webhooks.
//
// Il est public par nécessité — GeniusPay n'a pas de session chez nous — et
// c'est donc la signature, et elle seule, qui tient lieu d'authentification.
func recevoirRappelGeniusPay(db *database.DB, pass passerelle) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		corps, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "could not read the webhook body")
			return
		}

		// La vérification porte sur le corps BRUT, octets inchangés: tout
		// re-encodage casserait la signature, et c'est précisément le piège
		// de l'exemple PHP de la documentation.
		err = pass.Verifier(corps, r.Header.Get(geniuspay.EnteteSignature),
			r.Header.Get(geniuspay.EnteteHorodatage), time.Now())
		if errors.Is(err, geniuspay.ErrSecretAbsent) {
			// Sans secret, on ne peut rien prouver, donc on n'accepte rien.
			log.Print("geniuspay webhook received but no webhook secret is configured")
			httpx.Error(w, http.StatusServiceUnavailable, "webhooks are not configured")
			return
		}
		if err != nil {
			// Le motif part au journal, jamais au réseau: dire à un
			// attaquant si c'est l'horodatage ou la signature qui a failli
			// lui apprendrait quelque chose.
			log.Printf("geniuspay webhook rejected: %v", err)
			httpx.Error(w, http.StatusUnauthorized, "invalid webhook signature")
			return
		}

		rappel, err := geniuspay.LireRappel(corps)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid webhook JSON")
			return
		}
		evenementID := identifiantEvenement(rappel, r, corps)

		// Un rappel se réémet: la signature prouve l'origine, pas
		// l'unicité. Un événement déjà traité ne l'est pas deux fois.
		var traiteLe, issuePrecedente string
		err = db.QueryRowContext(r.Context(),
			`SELECT processed_at,outcome FROM payment_webhook_events WHERE id=?`, evenementID).
			Scan(&traiteLe, &issuePrecedente)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusInternalServerError, "could not read the webhook ledger")
			return
		}
		if err == nil && traiteLe != "" {
			httpx.JSON(w, http.StatusOK, map[string]string{
				"status": "duplicate", "outcome": issuePrecedente,
			})
			return
		}

		if !rappel.Interessant() {
			// Un webhook.test, ou un rappel sans référence: rien à relire.
			if err := inscrireEvenement(r.Context(), db, evenementID, rappel, corps, issueIgnore); err != nil {
				log.Printf("record webhook %s: %v", evenementID, err)
			}
			httpx.JSON(w, http.StatusOK, map[string]string{"status": issueIgnore})
			return
		}

		// La relecture. C'est ici, et nulle part ailleurs, que l'on
		// apprend si de l'argent est arrivé.
		paiement, err := pass.Lire(r.Context(), rappel.Donnees.Reference)
		if err != nil {
			// On ne marque pas l'événement traité: en rendant une erreur,
			// on obtient une réémission, qui réparera d'elle-même le cas
			// fréquent d'une référence pas encore propagée. La
			// réconciliation est le filet pour les autres.
			log.Printf("read geniuspay payment %s: %v", rappel.Donnees.Reference, err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not verify the payment, retry later")
			return
		}

		issue, err := traiterPaiement(r.Context(), db, rappel, paiement, evenementID, corps)
		if err != nil {
			log.Printf("apply geniuspay payment %s: %v", rappel.Donnees.Reference, err)
			httpx.Error(w, http.StatusInternalServerError, "could not apply the payment")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]string{"status": issue})
	}
}

// identifiantEvenement choisit la clé de déduplication.
//
// L'identifiant d'événement de GeniusPay d'abord, son identifiant de
// livraison ensuite, et en dernier recours l'empreinte du corps. Ce dernier
// cas déduplique un peu trop — deux rappels identiques au même instant n'en
// feraient qu'un — mais c'est très préférable à ne pas dédupliquer du tout.
func identifiantEvenement(rappel geniuspay.Rappel, r *http.Request, corps []byte) string {
	if id := strings.TrimSpace(rappel.ID); id != "" {
		return id
	}
	if id := strings.TrimSpace(r.Header.Get(geniuspay.EnteteLivraison)); id != "" {
		return "livraison:" + id
	}
	somme := sha256.Sum256(corps)
	return "corps:" + hex.EncodeToString(somme[:])
}

// inscrireEvenement range un rappel sans rien encaisser.
func inscrireEvenement(ctx context.Context, e execContext, id string,
	rappel geniuspay.Rappel, corps []byte, issue string) error {

	maintenant := time.Now().UTC().Format(time.RFC3339Nano)
	_, err := e.ExecContext(ctx, `INSERT INTO payment_webhook_events
		(id,provider,event,provider_reference,payload_json,received_at,processed_at,outcome)
		VALUES(?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET processed_at=excluded.processed_at,outcome=excluded.outcome`,
		id, fournisseurGeniusPay, rappel.Evenement, rappel.Donnees.Reference,
		chargeValide(corps), maintenant, maintenant, issue)
	return err
}

// chargeValide garantit la contrainte json_valid de la table. Un corps qui
// a passé la signature est du JSON, mais la contrainte vaut pour tous les
// chemins d'écriture, y compris ceux qu'on ajoutera plus tard.
func chargeValide(corps []byte) string {
	if json.Valid(corps) {
		return string(corps)
	}
	return "{}"
}

// traiterPaiement applique une lecture de paiement à l'intention et, si
// l'argent est acquis, au registre. Tout se fait dans une seule
// transaction: l'événement est marqué traité exactement quand son effet est
// écrit, jamais avant.
func traiterPaiement(ctx context.Context, db *database.DB, rappel geniuspay.Rappel,
	paiement geniuspay.Paiement, evenementID string, corps []byte) (string, error) {

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	// Seconde vérification de doublon, sous verrou cette fois: deux
	// réémissions simultanées ne doivent pas encaisser deux fois.
	var traiteLe, issuePrecedente string
	err = tx.QueryRowContext(ctx,
		`SELECT processed_at,outcome FROM payment_webhook_events WHERE id=?`, evenementID).
		Scan(&traiteLe, &issuePrecedente)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if err == nil && traiteLe != "" {
		return issuePrecedente, nil
	}

	inten, trouvee, err := lireIntentionParReference(ctx, tx,
		paiement.Reference, rappel.IntentID())
	if err != nil {
		return "", err
	}
	if !trouvee {
		// Un paiement sans intention chez nous: soit il vient d'un autre
		// système, soit la trace a été perdue. On ne devine pas la commande
		// à laquelle il se rapporte, on appelle un humain.
		if err := alerterAdministration(ctx, tx, "paiement-sans-intention",
			"Paiement GeniusPay sans intention connue",
			"Le paiement "+paiement.Reference+" ("+paiement.Statut+") n’a pas pu être relié "+
				"à une tentative enregistrée. Vérifiez chez le prestataire avant toute action."); err != nil {
			return "", err
		}
		if err := inscrireEvenement(ctx, tx, evenementID, rappel, corps, issueInconnue); err != nil {
			return "", err
		}
		return issueInconnue, tx.Commit()
	}

	issue, err := appliquerALIntention(ctx, tx, inten, paiement)
	if err != nil {
		return "", err
	}
	if err := inscrireEvenement(ctx, tx, evenementID, rappel, corps, issue); err != nil {
		return "", err
	}
	return issue, tx.Commit()
}

// appliquerALIntention est le cœur commun du webhook et de la
// réconciliation: étant donné ce que dit la passerelle, mettre l'intention
// à jour et, si c'est acquis, inscrire l'encaissement.
func appliquerALIntention(ctx context.Context, tx *sql.Tx, inten intention,
	paiement geniuspay.Paiement) (string, error) {

	statut := statutIntention(paiement.Statut)
	reference := strings.TrimSpace(paiement.Reference)

	if !geniuspay.Acquis(paiement.Statut) {
		if err := marquerIntention(ctx, tx, inten.ID, statut,
			reference, paiement.URLAPayer(), "", ""); err != nil {
			return "", err
		}
		if statut == intentionEnCours {
			return issueEnAttente, nil
		}
		return issueClos, nil
	}

	issue, err := inscrireEncaissementPrestataire(ctx, tx, inten, paiement)
	if err != nil {
		return "", err
	}
	// L'intention passe à « abouti » même quand le registre n'a rien
	// inscrit — doublon, divergence, dépassement: le paiement a bien eu
	// lieu chez eux, et laisser l'intention ouverte ferait revenir la
	// réconciliation indéfiniment sur un cas qu'un humain doit trancher.
	if err := marquerIntention(ctx, tx, inten.ID, intentionAbouti,
		reference, "", issueTechnique(issue), ""); err != nil {
		return "", err
	}
	return issue, nil
}

// issueTechnique ne garde dans error_code que ce qui mérite un regard.
func issueTechnique(issue string) string {
	switch issue {
	case issueEncaisse, issueDejaInscrit:
		return ""
	default:
		return issue
	}
}

func lireIntentionParReference(ctx context.Context, tx *sql.Tx, reference, intentID string) (intention, bool, error) {
	const colonnes = `SELECT id,idempotency_key,order_id,provider_reference,amount,currency,
		checkout_url,status,attempts,error_code FROM payment_intents `

	lire := func(requete string, argument string) (intention, bool, error) {
		var i intention
		err := tx.QueryRowContext(ctx, requete, argument).
			Scan(&i.ID, &i.Cle, &i.OrderID, &i.Reference, &i.Montant, &i.Devise,
				&i.CheckoutURL, &i.Statut, &i.Tentatives, &i.CodeErreur)
		if errors.Is(err, sql.ErrNoRows) {
			return intention{}, false, nil
		}
		if err != nil {
			return intention{}, false, err
		}
		return i, true, nil
	}

	if reference = strings.TrimSpace(reference); reference != "" {
		if i, ok, err := lire(colonnes+`WHERE provider_reference=?`, reference); err != nil || ok {
			return i, ok, err
		}
	}
	// Chemin de secours: notre propre identifiant, qui a voyagé dans les
	// métadonnées. Il sert quand la référence ne nous est jamais parvenue —
	// le cas « incertain » d'une création sans réponse.
	if intentID = strings.TrimSpace(intentID); intentID != "" {
		i, ok, err := lire(colonnes+`WHERE id=?`, intentID)
		if err != nil || !ok {
			return i, ok, err
		}
		// On recolle la référence manquante, pour que la prochaine lecture
		// passe par le chemin direct.
		if i.Reference == "" && reference != "" {
			if _, err := tx.ExecContext(ctx,
				`UPDATE payment_intents SET provider_reference=?,updated_at=? WHERE id=?`,
				reference, time.Now().UTC().Format(time.RFC3339Nano), i.ID); err != nil {
				return intention{}, false, err
			}
			i.Reference = reference
		}
		return i, true, nil
	}
	return intention{}, false, nil
}

// inscrireEncaissementPrestataire fait entrer l'argent au registre.
//
// C'est le pendant automatique d'enregistrerMouvement, et il tient les
// mêmes invariants: un reçu n'est attribué qu'à un encaissement constaté,
// un trop-perçu est refusé plutôt qu'absorbé, et l'état de paiement de la
// commande est recalculé à partir du registre, jamais déduit du rappel.
//
// La différence tient au contexte: il n'y a ici aucun humain pour corriger
// une saisie. Tout ce qui sort de l'ordinaire n'écrit donc rien et appelle
// l'administration.
func inscrireEncaissementPrestataire(ctx context.Context, tx *sql.Tx, inten intention,
	paiement geniuspay.Paiement) (string, error) {

	var number, statutCommande, pricingStatus, payload, devise string
	var total int64
	err := tx.QueryRowContext(ctx,
		`SELECT number,status,pricing_status,payload_json,currency,total FROM orders WHERE id=?`,
		inten.OrderID).
		Scan(&number, &statutCommande, &pricingStatus, &payload, &devise, &total)
	if err != nil {
		return "", err
	}

	// Déduplication par la référence du prestataire. Deux rappels portant
	// des identifiants d'événement différents pour le même paiement — cela
	// arrive quand le prestataire réémet après un changement de statut —
	// ne doivent pas donner deux encaissements.
	var deja int
	if err := tx.QueryRowContext(ctx,
		`SELECT count(*) FROM payments WHERE provider=? AND provider_reference=? AND kind=?`,
		fournisseurGeniusPay, paiement.Reference, mouvementEncaissement).Scan(&deja); err != nil {
		return "", err
	}
	if deja > 0 {
		return issueDejaInscrit, nil
	}

	if pricingStatus != "confirmed" {
		if err := alerterAdministration(ctx, tx, "paiement-prix-ouvert",
			"Paiement reçu sur une commande au prix non confirmé",
			"Le paiement "+paiement.Reference+" porte sur la commande "+number+
				", dont le prix n’est pas confirmé. Rien n’a été inscrit au registre."); err != nil {
			return "", err
		}
		return issuePrixOuvert, nil
	}

	montant := montantEntier(paiement.Montant)
	if montant != inten.Montant {
		// Un montant qui ne correspond pas à ce qu'on a demandé est soit un
		// changement chez eux, soit une erreur de rapprochement. Dans les
		// deux cas, inscrire le montant reçu ferait un registre faux.
		if err := alerterAdministration(ctx, tx, "paiement-montant-divergent",
			"Montant encaissé différent du montant demandé",
			"Le paiement "+paiement.Reference+" sur la commande "+number+" annonce "+
				mailer.Montant(montant, devise)+" alors que la tentative portait sur "+
				mailer.Montant(inten.Montant, devise)+". Rien n’a été inscrit au registre."); err != nil {
			return "", err
		}
		return issueDivergence, nil
	}

	avant, err := lireSolde(ctx, tx, inten.OrderID, total, devise)
	if err != nil {
		return "", err
	}
	if avant.Encaisse+montant > total {
		if err := alerterAdministration(ctx, tx, "paiement-depassement",
			"Encaissement supérieur au total de la commande",
			"Le paiement "+paiement.Reference+" porterait le total encaissé de la commande "+
				number+" au-delà de son montant. Rien n’a été inscrit au registre."); err != nil {
			return "", err
		}
		return issueDepassement, nil
	}

	mouvementID, err := randomHex(16)
	if err != nil {
		return "", err
	}
	recu, err := prochainRecu(ctx, tx)
	if err != nil {
		return "", err
	}
	note := "Paiement en ligne " + strings.TrimSpace(paiement.Methode)
	if strings.TrimSpace(paiement.Methode) == "" {
		note = "Paiement en ligne GeniusPay"
	}
	maintenant := time.Now().UTC()
	if _, err := tx.ExecContext(ctx, `INSERT INTO payments
		(id,order_id,provider,provider_reference,status,amount,currency,payload_json,created_at,
		 kind,recorded_by,note,receipt_number)
		VALUES(?,?,?,?,'paid',?,?,'{}',?,?,?,?,?)`,
		mouvementID, inten.OrderID, fournisseurGeniusPay, paiement.Reference,
		montant, devise, maintenant.Format(time.RFC3339Nano), mouvementEncaissement,
		fournisseurGeniusPay, note, recu); err != nil {
		return "", err
	}

	apres, err := lireSolde(ctx, tx, inten.OrderID, total, devise)
	if err != nil {
		return "", err
	}

	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		return "", err
	}
	order.PricingStatus = pricingStatus
	order.Status = statutCommande
	order.PaymentStatus = apres.Etat
	nouveauPayload, err := marshalOrder(order)
	if err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE orders SET payload_json=? WHERE id=?`, nouveauPayload, inten.OrderID); err != nil {
		return "", err
	}

	// Le client reçoit le même message que pour un encaissement constaté à
	// la main: de son point de vue, rien ne distingue les deux.
	mettreEnFilePaiement(ctx, tx, order, apres, mouvementEncaissement, "paid", montant, recu, note)

	if err := createInternalNotificationCtx(ctx, tx, "commande-paiement",
		"Commande "+number+" : encaissement en ligne",
		"Encaissement de "+mailer.Montant(montant, devise)+" reçu par GeniusPay (réf. "+
			paiement.Reference+").", number, maintenant); err != nil {
		return "", err
	}
	return issueEncaisse, nil
}

// alerterAdministration pose une notification interne pour un cas qu'aucune
// règle automatique ne doit trancher.
func alerterAdministration(ctx context.Context, tx *sql.Tx, evenement, objet, corps string) error {
	return createInternalNotificationCtx(ctx, tx, evenement, objet, corps, "", time.Now().UTC())
}
