package main

import (
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

/*
Avis sur l'achat, par opposition à l'avis sur le produit.

Un avis produit dit si la crème tient ses promesses. Il ne dit rien du
délai, de l'emballage, ni de ce que la maison a répondu quand la commande
s'est mal passée — c'est pourtant ce qu'une visiteuse cherche avant un
premier achat sur une boutique qu'elle ne connaît pas. D'où une table et un
formulaire distincts plutôt qu'un produit fictif nommé « la boutique ».

Les trois règles des avis produit valent ici sans changement :

 1. Seul un achat livré donne le droit d'écrire.
 2. Un achat, un avis — l'index unique sur la commande l'impose.
 3. Rien ne s'affiche avant d'avoir été lu.

La preuve du droit d'écrire diffère, en revanche. L'avis produit s'appuie
sur le jeton de suivi, que la cliente a reçu à la commande. Celui-ci n'est
rendu qu'une fois et n'est conservé que haché : impossible de le réécrire
dans le courrier de livraison, des semaines plus tard. L'invitation porte
donc son propre jeton, tiré au passage en « livrée », dont seule
l'empreinte est gardée. Le lien est unique, il ne vaut que pour cette
commande, et il reste valable tant que l'avis n'est pas déposé.

Ce fichier est dans le service catalogue, et non dans celui des commandes,
pour que les deux familles d'avis partagent un seul écran de modération et
une seule grammaire d'états.
*/

const shopReviewsPath = "/v1/catalog/shop-reviews"

const (
	shopReviewBodyMin = 20
	shopReviewBodyMax = 2000
	// Par défaut la page d'accueil n'en montre qu'une poignée ; la borne
	// haute empêche qu'une adresse forgée rapatrie toute la table.
	shopReviewsParDefaut = 12
	shopReviewsMax       = 50
)

type shopReviewRecord struct {
	ID string `json:"id"`
	// Jamais rendus au public : la modération seule en a besoin.
	OrderNumber   string `json:"orderNumber,omitempty"`
	CustomerEmail string `json:"customerEmail,omitempty"`

	Author      string `json:"author"`
	Rating      int    `json:"rating"`
	Title       string `json:"title,omitempty"`
	Body        string `json:"body"`
	Status      string `json:"status,omitempty"`
	Note        string `json:"moderationNote,omitempty"`
	CreatedAt   string `json:"createdAt"`
	PublishedAt string `json:"publishedAt,omitempty"`
	// Réponse de la maison. Publique, contrairement à la note de modération.
	Reply   string `json:"reply,omitempty"`
	ReplyAt string `json:"replyAt,omitempty"`
}

type shopReviewInput struct {
	OrderNumber    string `json:"orderNumber"`
	Author         string `json:"author"`
	Rating         int    `json:"rating"`
	Title          string `json:"title"`
	Body           string `json:"body"`
	TurnstileToken string `json:"turnstileToken"`
}

// shopReviews aiguille les quatre usages de la ressource.
func shopReviews(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reste := strings.Trim(strings.TrimPrefix(r.URL.Path, shopReviewsPath), "/")
		switch {
		case reste == "" && r.Method == http.MethodGet:
			listerAvisBoutiquePublies(db, w, r)
		case reste == "" && r.Method == http.MethodPost:
			deposerAvisBoutique(db, w, r)
		case reste == "invitation" && r.Method == http.MethodGet:
			etatInvitation(db, w, r)
		case reste == "moderation" && r.Method == http.MethodGet:
			if !requireAdmin(w, r) {
				return
			}
			listerAvisBoutiquePourModeration(db, w, r)
		case strings.HasPrefix(reste, "moderation/") && r.Method == http.MethodPatch:
			if !requireAdmin(w, r) {
				return
			}
			deciderAvisBoutique(db, w, r, strings.TrimPrefix(reste, "moderation/"))
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

/*
Lecture publique : la note globale et les témoignages.

La moyenne et le compte sont calculés sur les seuls avis publiés, et dans
la même requête que la liste : deux requêtes séparées afficheraient
« 4,8 sur 5 — 12 avis » au-dessus de treize témoignages, l'écart étant né
entre les deux lectures.
*/
func listerAvisBoutiquePublies(db *database.DB, w http.ResponseWriter, r *http.Request) {
	limite := shopReviewsParDefaut
	if brut := strings.TrimSpace(r.URL.Query().Get("limit")); brut != "" {
		valeur, err := strconv.Atoi(brut)
		if err != nil || valeur < 1 || valeur > shopReviewsMax {
			httpx.Error(w, http.StatusBadRequest, "limit must be between 1 and 50")
			return
		}
		limite = valeur
	}

	var total int
	var moyenne sql.NullFloat64
	if err := db.QueryRowContext(r.Context(),
		`SELECT COUNT(*), AVG(rating) FROM shop_reviews WHERE status=?`, reviewPublished).
		Scan(&total, &moyenne); err != nil {
		log.Printf("shop reviews summary: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
		return
	}

	distribution := map[string]int{"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
	rows, err := db.QueryContext(r.Context(),
		`SELECT rating, COUNT(*) FROM shop_reviews WHERE status=? GROUP BY rating`, reviewPublished)
	if err != nil {
		log.Printf("shop reviews distribution: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
		return
	}
	for rows.Next() {
		var note, compte int
		if err := rows.Scan(&note, &compte); err != nil {
			rows.Close()
			httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
			return
		}
		distribution[strconv.Itoa(note)] = compte
	}
	rows.Close()

	liste, err := lireAvisBoutique(db, r,
		`SELECT id,author_name,rating,title,body,created_at,COALESCE(published_at,''),reply,COALESCE(reply_at,'')
		 FROM shop_reviews WHERE status=? ORDER BY COALESCE(published_at, created_at) DESC LIMIT ?`,
		reviewPublished, limite)
	if err != nil {
		log.Printf("shop reviews list: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
		return
	}

	// La moyenne est arrondie au dixième : la boutique annonce « 4,8 », pas
	// « 4,7999999 », et le même nombre doit sortir du JSON-LD et de la page.
	note := 0.0
	if moyenne.Valid {
		note = float64(int(moyenne.Float64*10+0.5)) / 10
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"average":      note,
		"count":        total,
		"distribution": distribution,
		"items":        liste,
	})
}

func lireAvisBoutique(db *database.DB, r *http.Request, requete string, args ...any) ([]shopReviewRecord, error) {
	rows, err := db.QueryContext(r.Context(), requete, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	// Jamais `nil` : un `null` obligerait chaque page à se demander si le
	// champ existe avant de boucler dessus.
	liste := []shopReviewRecord{}
	for rows.Next() {
		var avis shopReviewRecord
		if err := rows.Scan(&avis.ID, &avis.Author, &avis.Rating, &avis.Title, &avis.Body,
			&avis.CreatedAt, &avis.PublishedAt, &avis.Reply, &avis.ReplyAt); err != nil {
			return nil, err
		}
		liste = append(liste, avis)
	}
	return liste, rows.Err()
}

/*
État de l'invitation, pour la page qui porte le lien unique.

Sans elle, la page ne pourrait qu'afficher le formulaire et laisser la
cliente écrire trois paragraphes avant d'apprendre que son avis existe
déjà. Elle répond toujours 200 : la raison du refus est dans le corps, car
un 403 ne permet pas de distinguer « lien faux » de « déjà répondu », et
c'est précisément ce que la page doit dire.
*/
func etatInvitation(db *database.DB, w http.ResponseWriter, r *http.Request) {
	numero := strings.TrimSpace(r.URL.Query().Get("commande"))
	jeton := r.Header.Get("X-Order-Review-Token")

	refus := func(motif string) {
		httpx.JSON(w, http.StatusOK, map[string]any{"eligible": false, "reason": motif})
	}
	if numero == "" || jeton == "" {
		refus("lien-invalide")
		return
	}

	orderID, statut, _, ok := commandeDepuisJetonAvis(db, r, numero, jeton)
	if !ok {
		refus("lien-invalide")
		return
	}
	if statut != "livree" {
		refus("non-livree")
		return
	}
	var deja int
	if err := db.QueryRowContext(r.Context(),
		`SELECT COUNT(*) FROM shop_reviews WHERE order_id=?`, orderID).Scan(&deja); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not check existing review")
		return
	}
	if deja > 0 {
		refus("deja-donne")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"eligible": true, "orderNumber": numero})
}

/*
commandeDepuisJetonAvis vérifie le lien unique.

La comparaison est à temps constant, comme pour le jeton de suivi : un
`==` sur des empreintes laisse mesurer où elles divergent. Une commande
inconnue et un jeton faux rendent la même chose — dire « cette commande
existe » à qui ne peut pas le prouver renseigne déjà trop.
*/
func commandeDepuisJetonAvis(db *database.DB, r *http.Request, numero, jeton string) (id, statut, snapshot string, ok bool) {
	var empreinte string
	err := db.QueryRowContext(r.Context(),
		`SELECT id,status,COALESCE(review_token_hash,''),customer_snapshot FROM orders WHERE number=?`,
		numero).Scan(&id, &statut, &empreinte, &snapshot)
	if errors.Is(err, sql.ErrNoRows) || err != nil {
		return "", "", "", false
	}
	if empreinte == "" || subtle.ConstantTimeCompare([]byte(reviewTokenHash(jeton)), []byte(empreinte)) != 1 {
		return "", "", "", false
	}
	return id, statut, snapshot, true
}

func deposerAvisBoutique(db *database.DB, w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input shopReviewInput
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid review")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid review")
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "shop-review") {
		return
	}

	input.OrderNumber = strings.TrimSpace(input.OrderNumber)
	input.Author = strings.TrimSpace(input.Author)
	input.Title = strings.TrimSpace(input.Title)
	input.Body = strings.TrimSpace(input.Body)

	if input.Rating < 1 || input.Rating > 5 {
		httpx.Error(w, http.StatusBadRequest, "rating must be between 1 and 5")
		return
	}
	// Longueurs comptées en caractères, pas en octets : « é » pèse deux
	// octets et ne doit pas consommer deux places.
	if n := utf8.RuneCountInString(input.Body); n < shopReviewBodyMin || n > shopReviewBodyMax {
		httpx.Error(w, http.StatusBadRequest, "review body must be between 20 and 2000 characters")
		return
	}
	if utf8.RuneCountInString(input.Title) > reviewTitleMax {
		httpx.Error(w, http.StatusBadRequest, "review title must be 120 characters or fewer")
		return
	}
	if input.Author == "" || utf8.RuneCountInString(input.Author) > reviewAuthorMax {
		httpx.Error(w, http.StatusBadRequest, "author name is required and must be 60 characters or fewer")
		return
	}

	jeton := r.Header.Get("X-Order-Review-Token")
	if input.OrderNumber == "" || jeton == "" {
		httpx.Error(w, http.StatusUnauthorized, "valid review token required")
		return
	}
	orderID, statut, snapshot, ok := commandeDepuisJetonAvis(db, r, input.OrderNumber, jeton)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "valid review token required")
		return
	}
	if statut != "livree" {
		httpx.Error(w, http.StatusConflict, "reviews are available once the order has been delivered")
		return
	}

	id, err := reviewID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create review identifier")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	// `INSERT` simple plutôt qu'un test préalable : l'index unique sur la
	// commande tranche sans fenêtre de course entre deux envois simultanés.
	_, err = db.ExecContext(r.Context(),
		`INSERT INTO shop_reviews(id,order_id,customer_email,author_name,rating,title,body,status,created_at,updated_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?)`,
		id, orderID, emailFromSnapshot(snapshot), input.Author, input.Rating,
		input.Title, input.Body, reviewPending, now, now)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			httpx.Error(w, http.StatusConflict, "a review already exists for this order")
			return
		}
		log.Printf("insert shop review: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save review")
		return
	}

	httpx.JSON(w, http.StatusAccepted, map[string]any{
		"id":     id,
		"status": reviewPending,
		// La cliente doit savoir que son texte n'est pas encore en ligne :
		// le chercher en vain sur l'accueil fait écrire deux fois.
		"message": "Merci. Votre avis a été transmis et sera publié après relecture.",
	})
}

func listerAvisBoutiquePourModeration(db *database.DB, w http.ResponseWriter, r *http.Request) {
	statut := strings.TrimSpace(r.URL.Query().Get("status"))
	if statut != "" && !validReviewStatus(statut) {
		httpx.Error(w, http.StatusBadRequest, "unknown review status")
		return
	}
	requete := `SELECT a.id,COALESCE(o.number,''),a.customer_email,a.author_name,a.rating,a.title,a.body,
			a.status,a.moderation_note,a.created_at,COALESCE(a.published_at,''),a.reply,COALESCE(a.reply_at,'')
		FROM shop_reviews a LEFT JOIN orders o ON o.id=a.order_id`
	args := []any{}
	if statut != "" {
		requete += ` WHERE a.status=?`
		args = append(args, statut)
	}
	requete += ` ORDER BY a.created_at DESC LIMIT 200`

	rows, err := db.QueryContext(r.Context(), requete, args...)
	if err != nil {
		log.Printf("shop reviews moderation: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
		return
	}
	defer rows.Close()
	liste := []shopReviewRecord{}
	for rows.Next() {
		var avis shopReviewRecord
		if err := rows.Scan(&avis.ID, &avis.OrderNumber, &avis.CustomerEmail, &avis.Author, &avis.Rating,
			&avis.Title, &avis.Body, &avis.Status, &avis.Note, &avis.CreatedAt, &avis.PublishedAt,
			&avis.Reply, &avis.ReplyAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load shop reviews")
			return
		}
		liste = append(liste, avis)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read shop reviews")
		return
	}

	// Les compteurs portent sur toute la table, pas sur le filtre courant :
	// sans cela, l'onglet « Publiés » ne dirait plus combien de textes
	// attendent encore, et la relecture s'oublierait.
	compteurs := map[string]int{reviewPending: 0, reviewPublished: 0, reviewRejected: 0}
	if totaux, err := db.QueryContext(r.Context(), `SELECT status,count(*) FROM shop_reviews GROUP BY status`); err == nil {
		defer totaux.Close()
		for totaux.Next() {
			var cle string
			var n int
			if err := totaux.Scan(&cle, &n); err == nil {
				compteurs[cle] = n
			}
		}
	}

	httpx.JSON(w, http.StatusOK, map[string]any{"items": liste, "counts": compteurs})
}

/*
Décision de la maison.

Refuser ne supprime pas : le motif est consigné. Un texte qui disparaît
sans trace empêche de répondre à la cliente qui demande pourquoi.
*/
func deciderAvisBoutique(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var decision reviewDecision
	if err := json.NewDecoder(r.Body).Decode(&decision); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid decision")
		return
	}
	decision.Status = strings.TrimSpace(decision.Status)
	if !validReviewStatus(decision.Status) {
		httpx.Error(w, http.StatusBadRequest, "unknown review status")
		return
	}
	if utf8.RuneCountInString(decision.Note) > reviewNoteMax {
		httpx.Error(w, http.StatusBadRequest, "moderation note is too long")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	// `published_at` n'est posé qu'à la première publication : le
	// réécrire ferait remonter en tête un avis simplement corrigé.
	requete := `UPDATE shop_reviews SET status=?, moderation_note=?, updated_at=?,
			published_at=CASE WHEN ?=? AND published_at IS NULL THEN ? ELSE published_at END`
	args := []any{decision.Status, decision.Note, now, decision.Status, reviewPublished, now}
	if decision.Reply != nil {
		reponse := strings.TrimSpace(*decision.Reply)
		if utf8.RuneCountInString(reponse) > reviewBodyMax {
			httpx.Error(w, http.StatusBadRequest, "reply is too long")
			return
		}
		requete += `, reply=?, reply_at=CASE WHEN ?='' THEN NULL ELSE ? END`
		args = append(args, reponse, reponse, now)
	}
	requete += ` WHERE id=?`
	args = append(args, id)

	resultat, err := db.ExecContext(r.Context(), requete, args...)
	if err != nil {
		log.Printf("decide shop review: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not update review")
		return
	}
	if touchees, _ := resultat.RowsAffected(); touchees == 0 {
		httpx.Error(w, http.StatusNotFound, "review not found")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"id": id, "status": decision.Status})
}
