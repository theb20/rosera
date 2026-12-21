package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
	"github.com/theb20/rosera/backend/internal/httpx"
)

// Réconciliation des paiements restés en l'air.
//
// Elle existe parce que les deux autres chemins peuvent manquer à l'appel.
// Le client peut fermer son navigateur avant de revenir, et le webhook peut
// ne jamais arriver — DNS, coupure, panne chez le prestataire, erreur 500 de
// notre côté pendant toute la fenêtre de réémission. Sans ce filet, un
// client aurait payé et la boutique le relancerait.
//
// Elle est aussi la seule issue du cas « incertain »: une création dont la
// réponse s'est perdue. On ne rejoue pas la création — GeniusPay n'a aucune
// idempotence —, on vient voir si elle a eu lieu, par notre identifiant
// rangé dans les métadonnées.
//
// Le travail est volontairement petit et borné: un lot à chaque appel, les
// plus anciennes d'abord. Mieux vaut repasser souvent que tenir la base
// pendant cent appels réseau.

const lotReconciliation = 50

type ligneReconciliation struct {
	IntentID  string `json:"intentId"`
	Reference string `json:"reference,omitempty"`
	Statut    string `json:"status"`
	Issue     string `json:"outcome"`
	Erreur    string `json:"error,omitempty"`
}

type rapportReconciliation struct {
	Examinees  int                   `json:"examined"`
	Encaissees int                   `json:"collected"`
	Lignes     []ligneReconciliation `json:"items"`
}

// reconcilierPaiements sert la réconciliation à la demande.
//
// Réservée à l'administration, et appelable sans danger autant de fois
// qu'on veut: chaque intention est traitée par les mêmes fonctions que le
// webhook, avec les mêmes déduplications.
func reconcilierPaiements(db *database.DB, pass passerelle, w http.ResponseWriter, r *http.Request) {
	if pass == nil || !pass.Configuration().Active() {
		httpx.Error(w, http.StatusServiceUnavailable, "online payment is not available")
		return
	}
	rapport, err := reconcilier(r.Context(), db, pass)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.JSON(w, http.StatusOK, rapport)
}

// reconcilier est le travail lui-même, sans HTTP.
//
// Il est appelé par le bouton du back-office et par l'horloge, et c'est la
// même chose dans les deux cas: la seule différence entre « la gérante
// clique » et « il est deux heures du matin » ne doit pas être une
// différence de code.
func reconcilier(ctx context.Context, db *database.DB, pass passerelle) (rapportReconciliation, error) {

	// Une intention jeune n'est pas en retard: le client est peut-être en
	// train de taper son code sur son téléphone.
	avant := time.Now().UTC().Add(-ageAvantReconciliation).Format(time.RFC3339Nano)
	rows, err := db.QueryContext(ctx,
		`SELECT id,idempotency_key,order_id,provider_reference,amount,currency,checkout_url,
		 status,attempts,error_code
		 FROM payment_intents
		 WHERE provider=? AND status IN (?,?,?) AND created_at < ?
		 ORDER BY created_at
		 LIMIT ?`,
		fournisseurGeniusPay, intentionCreation, intentionIncertain, intentionEnCours,
		avant, lotReconciliation)
	if err != nil {
		return rapportReconciliation{}, errors.New("could not list open payment attempts")
	}
	var ouvertes []intention
	for rows.Next() {
		var i intention
		if err := rows.Scan(&i.ID, &i.Cle, &i.OrderID, &i.Reference, &i.Montant, &i.Devise,
			&i.CheckoutURL, &i.Statut, &i.Tentatives, &i.CodeErreur); err != nil {
			rows.Close()
			return rapportReconciliation{}, errors.New("could not read open payment attempts")
		}
		ouvertes = append(ouvertes, i)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return rapportReconciliation{}, errors.New("could not read open payment attempts")
	}

	rapport := rapportReconciliation{Lignes: []ligneReconciliation{}}
	for _, inten := range ouvertes {
		rapport.Examinees++
		ligne := ligneReconciliation{IntentID: inten.ID, Reference: inten.Reference}

		paiement, trouve, err := releverIntention(ctx, pass, inten)
		if err != nil {
			ligne.Statut = inten.Statut
			ligne.Issue = "injoignable"
			ligne.Erreur = err.Error()
			rapport.Lignes = append(rapport.Lignes, ligne)
			continue
		}
		if !trouve {
			// Aucune trace chez eux. Pour une intention restée en
			// « creation » ou « incertain », cela signifie que la création
			// n'a jamais abouti: on peut la clore sans risque, puisqu'il
			// n'y a rien à encaisser.
			issue := "sans-trace"
			if inten.Statut == intentionCreation || inten.Statut == intentionIncertain {
				if err := marquerIntention(ctx, db, inten.ID, intentionEchoue,
					"", "", "sans-trace", "aucun paiement correspondant chez le prestataire"); err != nil {
					log.Printf("close payment intent %s: %v", inten.ID, err)
				}
				issue = "close"
			}
			ligne.Statut = intentionEchoue
			ligne.Issue = issue
			rapport.Lignes = append(rapport.Lignes, ligne)
			continue
		}

		issue, err := appliquerPaiementTrouve(ctx, db, inten, paiement)
		if err != nil {
			log.Printf("reconcile payment intent %s: %v", inten.ID, err)
			ligne.Statut = inten.Statut
			ligne.Issue = "erreur"
			ligne.Erreur = err.Error()
			rapport.Lignes = append(rapport.Lignes, ligne)
			continue
		}
		ligne.Reference = paiement.Reference
		ligne.Statut = statutIntention(paiement.Statut)
		ligne.Issue = issue
		if issue == issueEncaisse {
			rapport.Encaissees++
		}
		rapport.Lignes = append(rapport.Lignes, ligne)
	}
	return rapport, nil
}

// releverIntention va chercher l'état d'une intention chez le prestataire,
// par le chemin le plus sûr dont elle dispose.
//
// Avec une référence, la lecture est directe. Sans référence — le cas
// « incertain » —, il faut passer par la liste et notre identifiant dans les
// métadonnées, ce qui est le seul moyen offert par GeniusPay de savoir si
// une création sans réponse a tout de même eu lieu.
func releverIntention(ctx context.Context, pass passerelle, inten intention) (geniuspay.Paiement, bool, error) {
	if strings.TrimSpace(inten.Reference) != "" {
		paiement, err := pass.Lire(ctx, inten.Reference)
		if err == nil {
			return paiement, true, nil
		}
		// « Introuvable » est une réponse, pas une panne: le paiement
		// n'existe pas chez eux, et l'intention peut être close.
		if estCode(err, geniuspay.CodeIntrouvable) {
			return geniuspay.Paiement{}, false, nil
		}
		return geniuspay.Paiement{}, false, err
	}
	paiement, trouve, err := pass.Retrouver(ctx, inten.ID)
	if err != nil {
		return geniuspay.Paiement{}, false, err
	}
	return paiement, trouve, nil
}

func estCode(err error, code string) bool {
	var erreurGateway geniuspay.Erreur
	return errors.As(err, &erreurGateway) && erreurGateway.CodeErreur == code
}

// appliquerPaiementTrouve applique une lecture de paiement hors du chemin
// des webhooks: réconciliation, ou reprise d'une intention douteuse au
// moment où le client redemande son lien.
func appliquerPaiementTrouve(ctx context.Context, db *database.DB, inten intention,
	paiement geniuspay.Paiement) (string, error) {

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	// On relit l'intention sous verrou: un webhook a pu la traiter entre la
	// liste et ici, et encaisser deux fois serait pire que ne rien faire.
	var statut string
	if err := tx.QueryRowContext(ctx,
		`SELECT status FROM payment_intents WHERE id=?`, inten.ID).Scan(&statut); err != nil {
		return "", err
	}
	if statut == intentionAbouti {
		return issueDejaInscrit, tx.Commit()
	}
	inten.Statut = statut

	issue, err := appliquerALIntention(ctx, tx, inten, paiement)
	if err != nil {
		return "", err
	}
	return issue, tx.Commit()
}

// TournerReconciliation fait repasser la réconciliation à intervalle fixe.
//
// Elle existe parce qu'un filet qu'il faut penser à tendre n'est pas un
// filet. Les deux autres chemins — le retour de la cliente, le rappel du
// prestataire — peuvent manquer à l'appel tous les deux, et dans ce cas
// personne n'est là pour cliquer: la boutique relancerait une cliente qui a
// payé, et c'est précisément ce qu'on ne veut jamais.
//
// Elle tourne dans le service des commandes, à côté de l'API, comme
// l'envoyeur d'e-mails tourne dans le service des notifications: une seule
// boucle à surveiller, la même base.
func TournerReconciliation(ctx context.Context, db *database.DB, pass passerelle, intervalle time.Duration) {
	if pass == nil || !pass.Configuration().Active() {
		log.Print("paiements: réconciliation désactivée (aucune clé GeniusPay)")
		return
	}
	if intervalle <= 0 {
		log.Print("paiements: réconciliation désactivée (intervalle nul)")
		return
	}
	horloge := time.NewTicker(intervalle)
	defer horloge.Stop()
	log.Printf("paiements: réconciliation démarrée (toutes les %s)", intervalle)
	for {
		select {
		case <-ctx.Done():
			return
		case <-horloge.C:
			rapport, err := reconcilier(ctx, db, pass)
			if err != nil {
				if !errors.Is(err, context.Canceled) {
					log.Printf("paiements: réconciliation interrompue: %v", err)
				}
				continue
			}
			// On ne journalise que ce qui s'est passé. Une boucle qui dit
			// « rien à faire » toutes les dix minutes finit par être
			// ignorée, et le jour où elle dit autre chose, personne ne lit.
			if rapport.Examinees > 0 {
				log.Printf("paiements: %d tentative(s) examinée(s), %d encaissée(s)",
					rapport.Examinees, rapport.Encaissees)
			}
			for _, ligne := range rapport.Lignes {
				if ligne.Issue != issueEncaisse && ligne.Issue != "close" && ligne.Issue != issueEnAttente {
					log.Printf("paiements: tentative %s → %s (%s)", ligne.IntentID, ligne.Issue, ligne.Erreur)
				}
			}
		}
	}
}
