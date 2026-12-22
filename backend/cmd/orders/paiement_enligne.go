package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
	"github.com/theb20/rosera/backend/internal/httpx"
)

// Paiement en ligne par GeniusPay.
//
// Ce fichier est la couture annoncée dans paiements.go: le registre
// `payments` ne change pas de rôle — il reste ce qui a été réellement
// encaissé — et ce qui s'ajoute ici est l'avant du registre, la tentative.
//
// Trois faits commandent la forme de tout ce qui suit, et chacun vient de
// la passerelle, pas d'un choix de style :
//
//  1. GeniusPay ne connaît aucune idempotence. Pas d'en-tête
//     « Idempotency-Key », pas de référence fournie par le marchand, pas de
//     déduplication. Un POST de création qui expire en réseau laisse donc
//     sans réponse ET sans savoir si la transaction existe. On ne rejoue
//     jamais une création: on inscrit d'abord notre propre clé dans
//     `payment_intents`, on appelle ensuite, et le doute se lève en relisant
//     chez eux, jamais en réessayant.
//
//  2. Un webhook n'est pas une preuve de paiement. Sa signature prouve
//     l'origine du message, pas la réalité de l'encaissement. Rien n'entre
//     donc au registre sur la foi d'un rappel: on relit le paiement par
//     l'API, et c'est cette lecture-là qui décide.
//
//  3. Le retour du client sur la page de succès ne prouve rien du tout. Il
//     n'est même pas consulté ici.
//
// Un principe de paiements.go traverse ce fichier sans changer: on n'invente
// jamais un encaissement. Dans le doute, la commande reste impayée et un
// humain est prévenu.

// États d'une intention. Ils reprennent exactement la contrainte CHECK de
// la migration 28.
const (
	intentionCreation  = "creation"  // la ligne existe, l'appel n'est pas parti
	intentionIncertain = "incertain" // l'appel est parti, la réponse s'est perdue
	intentionEnCours   = "en-cours"  // la passerelle a ouvert le paiement
	intentionAbouti    = "abouti"
	intentionEchoue    = "echoue"
	intentionExpire    = "expire"
	intentionAnnule    = "annule"
)

const fournisseurGeniusPay = "geniuspay"

// ageAvantReconciliation est le délai au-delà duquel une intention restée
// ouverte mérite qu'on aille voir chez le prestataire. Assez long pour
// qu'un client lent ait fini de payer, assez court pour qu'un encaissement
// perdu ne dorme pas une journée.
const ageAvantReconciliation = 10 * time.Minute

// passerelle est ce que ce fichier attend d'un prestataire. L'interface
// existe pour que les tests puissent répondre à la place de GeniusPay sans
// toucher au réseau; *geniuspay.Client la satisfait.
type passerelle interface {
	Creer(ctx context.Context, demande geniuspay.Demande) (geniuspay.Paiement, error)
	Lire(ctx context.Context, reference string) (geniuspay.Paiement, error)
	Retrouver(ctx context.Context, intentID string) (geniuspay.Paiement, bool, error)
	Verifier(corps []byte, signature, horodatage string, maintenant time.Time) error
	Configuration() geniuspay.Configuration
}

// paiementEnLigneDisponible dit si la passerelle peut encaisser.
//
// Deux cas se confondent volontairement ici: aucune passerelle construite
// (le binaire a démarré sans clé) et une passerelle inactive. Du point de
// vue de la cliente devant la page, c'est la même chose — il n'y a pas de
// bouton — et distinguer les deux n'apprendrait rien à personne d'autre
// que l'exploitant, qui le lit déjà dans le back-office.
func paiementEnLigneDisponible(pass passerelle) bool {
	return pass != nil && pass.Configuration().Active()
}

type demarrageRequest struct {
	// Methode vide laisse GeniusPay présenter sa propre page, qui couvre
	// Wave, Orange Money et MTN. C'est le cas normal: la boutique ne touche
	// alors aucune donnée de paiement.
	Methode string `json:"method"`
}

type demarrageResponse struct {
	IntentID    string `json:"intentId"`
	Reference   string `json:"reference,omitempty"`
	CheckoutURL string `json:"checkoutUrl"`
	Amount      int64  `json:"amount"`
	Currency    string `json:"currency"`
	Status      string `json:"status"`
	ExpiresAt   string `json:"expiresAt,omitempty"`
	// Rejoue dit que cette réponse rend une intention déjà ouverte plutôt
	// que d'en avoir créé une. Le client n'a rien à en faire; c'est pour
	// qu'un incident se lise dans les journaux.
	Rejoue bool `json:"replayed,omitempty"`
}

// intention est une ligne de payment_intents.
type intention struct {
	ID          string
	Cle         string
	OrderID     string
	Reference   string
	Montant     int64
	Devise      string
	CheckoutURL string
	Statut      string
	Tentatives  int
	CodeErreur  string
}

// demarrerPaiementEnLigne ouvre — ou rouvre — un paiement pour une commande.
//
// La fonction est volontairement découpée en deux temps séparés par un
// commit: on réserve la clé d'idempotence en base, puis seulement on appelle
// la passerelle. L'ordre inverse perdrait la trace d'une création partie
// mais sans réponse, et c'est exactement l'accident qui fait payer deux fois.
func demarrerPaiementEnLigne(db *database.DB, pass passerelle, w http.ResponseWriter, r *http.Request, number string) {
	if pass == nil || !pass.Configuration().Active() {
		// Ni simulation, ni contournement: sans clés, il n'y a pas de
		// paiement en ligne, et le dire franchement vaut mieux qu'une
		// redirection vers une page qui n'existe pas.
		httpx.Error(w, http.StatusServiceUnavailable, "online payment is not available")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 2<<10)
	var input demarrageRequest
	if r.Body != nil {
		// Un corps vide est le cas normal: il vaut « laisse GeniusPay
		// présenter ses moyens de paiement ».
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil && !errors.Is(err, io.EOF) {
			httpx.Error(w, http.StatusBadRequest, "invalid payment JSON")
			return
		}
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start payment transaction")
		return
	}
	defer tx.Rollback()

	var orderID, pricingStatus, payload, devise, jetonStocke string
	var total int64
	err = tx.QueryRowContext(r.Context(),
		`SELECT id,pricing_status,payload_json,currency,total,lookup_token_hash FROM orders WHERE number=?`, number).
		Scan(&orderID, &pricingStatus, &payload, &devise, &total, &jetonStocke)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if !accesCommandeAutorise(w, r, jetonStocke) {
		return
	}
	// Payer un prix que personne n'a arrêté, c'est débiter un montant que
	// la boutique ne saura pas justifier.
	if pricingStatus != "confirmed" {
		httpx.Error(w, http.StatusConflict, "the order price is not confirmed yet")
		return
	}

	solde, err := lireSolde(r.Context(), tx, orderID, total, devise)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the payment ledger")
		return
	}
	if solde.Reste <= 0 {
		httpx.Error(w, http.StatusConflict, "this order is already settled")
		return
	}
	if solde.Reste < geniuspay.MontantMinimum {
		httpx.Error(w, http.StatusConflict, fmt.Sprintf(
			"the online payment minimum is %d %s", geniuspay.MontantMinimum, devise))
		return
	}
	montant := solde.Reste

	// La clé d'idempotence. Celle du client si elle est fournie — un
	// navigateur qui réémet sa requête garde la même —, sinon une clé
	// dérivée de la commande et du montant dû, pour qu'un double clic
	// retombe sur la même intention plutôt que d'en ouvrir deux.
	cle := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if len(cle) > 200 {
		httpx.Error(w, http.StatusBadRequest, "the idempotency key is too long")
		return
	}
	if cle == "" {
		cle = cleDerivee(orderID, montant)
	}

	existante, trouvee, err := lireIntentionParCle(r.Context(), tx, cle)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the payment attempt")
		return
	}

	if trouvee {
		// Une clé déjà vue avec un autre montant ou une autre commande
		// n'est pas un rejeu: c'est une confusion, et la laisser passer
		// ferait payer le mauvais montant.
		if existante.OrderID != orderID || existante.Montant != montant {
			httpx.Error(w, http.StatusConflict, "this idempotency key was used for another payment")
			return
		}
		switch existante.Statut {
		case intentionAbouti:
			httpx.Error(w, http.StatusConflict, "this payment attempt already succeeded")
			return
		case intentionEchoue, intentionExpire, intentionAnnule:
			// Une tentative close ne se rouvre pas: GeniusPay engendre une
			// nouvelle référence pour chaque paiement, donc réessayer veut
			// dire une nouvelle intention, avec une nouvelle clé.
			httpx.Error(w, http.StatusConflict, "this payment attempt is closed, start a new one")
			return
		case intentionEnCours:
			if existante.CheckoutURL != "" {
				if err := tx.Commit(); err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not record the payment attempt")
					return
				}
				httpx.JSON(w, http.StatusOK, demarrageResponse{
					IntentID: existante.ID, Reference: existante.Reference,
					CheckoutURL: existante.CheckoutURL, Amount: existante.Montant,
					Currency: existante.Devise, Status: existante.Statut, Rejoue: true,
				})
				return
			}
		}
	}

	if !trouvee {
		nouvelle, err := creerIntention(r.Context(), tx, orderID, cle, montant, devise, input.Methode)
		if err != nil {
			log.Printf("create payment intent for %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not record the payment attempt")
			return
		}
		existante = nouvelle
	}

	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
		return
	}
	// Le commit précède l'appel: à partir d'ici, quoi qu'il arrive au
	// réseau, la trace de la tentative existe.
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the payment attempt")
		return
	}

	// Une intention retrouvée dans un état douteux ne se recrée pas: on va
	// d'abord voir si le paiement existe déjà chez le prestataire.
	if trouvee && (existante.Statut == intentionIncertain || existante.Statut == intentionCreation) {
		if paiement, ok, err := pass.Retrouver(r.Context(), existante.ID); err == nil && ok {
			issue, err := appliquerPaiementTrouve(r.Context(), db, existante, paiement)
			if err != nil {
				log.Printf("apply recovered payment %s for order %s: %v",
					paiement.Reference, number, err)
				httpx.Error(w, http.StatusInternalServerError, "could not record the payment attempt")
				return
			}
			log.Printf("payment intent %s recovered for order %s: %s", existante.ID, number, issue)
			httpx.JSON(w, http.StatusOK, demarrageResponse{
				IntentID: existante.ID, Reference: paiement.Reference,
				CheckoutURL: paiement.URLAPayer(), Amount: existante.Montant,
				Currency: existante.Devise, Status: statutIntention(paiement.Statut),
				ExpiresAt: paiement.Expire, Rejoue: true,
			})
			return
		}
		// Rien retrouvé: la création n'a jamais abouti chez eux, on peut
		// l'ouvrir sans risque de doublon.
	}

	demande := geniuspay.Demande{
		Reference:   existante.ID,
		NumeroOrdre: number,
		Montant:     montant,
		Devise:      devise,
		Description: "Commande " + number,
		ClientNom:   strings.TrimSpace(order.Contact.FirstName + " " + order.Contact.LastName),
		ClientEmail: strings.TrimSpace(order.Contact.Email),
		ClientTel:   strings.TrimSpace(order.Contact.Phone),
		Methode:     strings.TrimSpace(input.Methode),
	}
	paiement, err := pass.Creer(r.Context(), demande)
	if err != nil {
		statut, code, lisible := classerEchecCreation(err)
		marquerIntention(r.Context(), db, existante.ID, statut, "", "", code, err.Error())
		if statut == intentionIncertain {
			log.Printf("payment intent %s left uncertain for order %s: %v", existante.ID, number, err)
			// 502 et non 500: le client ne doit pas reposter. La
			// réconciliation tranchera, ou le webhook arrivera.
			httpx.Error(w, http.StatusBadGateway, lisible)
			return
		}
		httpx.Error(w, http.StatusBadGateway, lisible)
		return
	}

	if err := marquerIntention(r.Context(), db, existante.ID, intentionEnCours,
		paiement.Reference, paiement.URLAPayer(), "", ""); err != nil {
		// Le paiement est ouvert chez eux et nous ne savons plus le relier:
		// c'est le pire cas, et il doit laisser une trace criante.
		log.Printf("ALERTE: payment %s opened for order %s but not recorded: %v",
			paiement.Reference, number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not record the payment attempt")
		return
	}

	httpx.JSON(w, http.StatusCreated, demarrageResponse{
		IntentID: existante.ID, Reference: paiement.Reference,
		CheckoutURL: paiement.URLAPayer(), Amount: montant, Currency: devise,
		Status: intentionEnCours, ExpiresAt: paiement.Expire,
	})
}

// accesCommandeAutorise laisse passer l'administration et le porteur du
// jeton de la commande, et personne d'autre. Le client paie sa commande
// sans compte, donc le jeton remis à la création est son seul titre.
func accesCommandeAutorise(w http.ResponseWriter, r *http.Request, jetonStocke string) bool {
	if ok, err := authz.Admin(r); err != nil {
		log.Printf("admin authentication check: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return false
	} else if ok {
		return true
	}
	jeton := r.Header.Get("X-Order-Access-Token")
	if jeton == "" || jetonStocke == "" ||
		subtle.ConstantTimeCompare([]byte(tokenHash(jeton)), []byte(jetonStocke)) != 1 {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return false
	}
	return true
}

// cleDerivee rend une clé stable pour une commande et un montant. Le hachage
// évite d'exposer l'identifiant interne de la commande dans une colonne que
// l'on pourrait un jour exporter.
func cleDerivee(orderID string, montant int64) string {
	somme := sha256.Sum256([]byte(fmt.Sprintf("rosera:%s:%d", orderID, montant)))
	return "auto-" + hex.EncodeToString(somme[:16])
}

func lireIntentionParCle(ctx context.Context, q *sql.Tx, cle string) (intention, bool, error) {
	var i intention
	err := q.QueryRowContext(ctx,
		`SELECT id,idempotency_key,order_id,provider_reference,amount,currency,checkout_url,
		 status,attempts,error_code FROM payment_intents WHERE idempotency_key=?`, cle).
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

func creerIntention(ctx context.Context, tx *sql.Tx, orderID, cle string,
	montant int64, devise, methode string) (intention, error) {

	id, err := randomHex(16)
	if err != nil {
		return intention{}, err
	}
	maintenant := time.Now().UTC().Format(time.RFC3339Nano)
	_, err = tx.ExecContext(ctx, `INSERT INTO payment_intents
		(id,idempotency_key,order_id,provider,provider_reference,amount,currency,method,
		 checkout_url,status,attempts,payload_json,created_at,updated_at)
		VALUES(?,?,?,?,'',?,?,?,'',?,1,'{}',?,?)`,
		id, cle, orderID, fournisseurGeniusPay, montant, devise,
		strings.TrimSpace(methode), intentionCreation, maintenant, maintenant)
	if err != nil {
		return intention{}, err
	}
	return intention{ID: id, Cle: cle, OrderID: orderID, Montant: montant,
		Devise: devise, Statut: intentionCreation, Tentatives: 1}, nil
}

// marquerIntention écrit l'issue d'un appel. Hors transaction: elle suit un
// appel réseau, et tenir un verrou d'écriture pendant un appel réseau est
// la meilleure façon de bloquer toute la boutique.
func marquerIntention(ctx context.Context, e execContext, id, statut, reference, url, code, detail string) error {
	if len(detail) > 400 {
		detail = detail[:400]
	}
	_, err := e.ExecContext(ctx, `UPDATE payment_intents
		SET status=?,
		    provider_reference=CASE WHEN ?<>'' THEN ? ELSE provider_reference END,
		    checkout_url=CASE WHEN ?<>'' THEN ? ELSE checkout_url END,
		    error_code=?, error_detail=?, updated_at=?
		WHERE id=?`,
		statut, reference, reference, url, url, code, detail,
		time.Now().UTC().Format(time.RFC3339Nano), id)
	return err
}

// classerEchecCreation sépare ce qui est tranché de ce qui est douteux.
//
// C'est la décision la plus importante du fichier. Un refus explicite de
// GeniusPay est une réponse: la tentative est close. Un délai dépassé ou une
// coupure n'est pas une réponse: le paiement existe peut-être. Confondre les
// deux, c'est soit perdre un encaissement, soit en créer un second.
func classerEchecCreation(err error) (statut, code, lisible string) {
	var erreurGateway geniuspay.Erreur
	if !errors.As(err, &erreurGateway) {
		return intentionIncertain, geniuspay.CodeInattendu,
			"the payment could not be confirmed, please check back in a moment"
	}
	switch erreurGateway.CodeErreur {
	case geniuspay.CodeDelai, geniuspay.CodeInjoignable:
		return intentionIncertain, erreurGateway.CodeErreur,
			"the payment could not be confirmed, please check back in a moment"
	case geniuspay.CodeIdentifiants, geniuspay.CodeCompte, geniuspay.CodeNonConfigure:
		// La demande n'est jamais arrivée à destination: rien n'a été
		// ouvert, et la tentative peut être close sans risque.
		return intentionEchoue, erreurGateway.CodeErreur,
			"online payment is misconfigured, please use another method"
	case geniuspay.CodeInattendu:
		return intentionIncertain, erreurGateway.CodeErreur,
			"the payment could not be confirmed, please check back in a moment"
	default:
		return intentionEchoue, erreurGateway.CodeErreur, erreurGateway.Lisible
	}
}

// statutIntention traduit un statut de GeniusPay en état d'intention.
//
// Un statut inconnu laisse l'intention « en-cours », jamais close: on
// préfère la relire une fois de trop que clore un paiement qui aboutissait.
func statutIntention(statut string) string {
	switch strings.ToLower(strings.TrimSpace(statut)) {
	case geniuspay.StatutAbouti:
		return intentionAbouti
	case geniuspay.StatutRembourse:
		// Le paiement a bien eu lieu; le remboursement est un mouvement du
		// registre, pas un échec de la tentative.
		return intentionAbouti
	case geniuspay.StatutEchoue:
		return intentionEchoue
	case geniuspay.StatutAnnule:
		return intentionAnnule
	case geniuspay.StatutExpire:
		return intentionExpire
	default:
		return intentionEnCours
	}
}

// montantEntier ramène un montant de la passerelle en francs entiers.
//
// Le franc CFA n'a pas de décimale, mais la réponse est un nombre JSON:
// 15000 peut revenir « 15000.0000001 ». On arrondit, et on refuse de
// deviner au-delà.
func montantEntier(valeur float64) int64 {
	return int64(math.Round(valeur))
}
