package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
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

// Avis produit : dépôt par une acheteuse, modération par la maison.
//
// Trois règles portent tout le reste, et aucune n'est négociable côté
// serveur — un contrôle qui ne vit que dans le navigateur n'en est pas un :
//
//  1. Seul un achat livré donne le droit d'écrire. Sans cela, le premier
//     venu note les produits, et les bonnes notes ne valent plus rien non
//     plus : une moyenne que n'importe qui peut remplir n'informe personne.
//  2. Un achat, un avis. La clé unique (commande, produit) l'impose.
//  3. Rien ne s'affiche avant d'avoir été lu. Un avis arrive « en attente ».
//
// La note moyenne du produit est recalculée à partir des seuls avis
// publiés : tant qu'elle se saisissait à la main, elle pouvait annoncer
// 4,8 quand les avis disent 3,2.

const reviewsPath = "/v1/catalog/reviews"

const (
	reviewPending   = "pending"
	reviewPublished = "published"
	reviewRejected  = "rejected"
)

const (
	reviewBodyMin   = 20
	reviewBodyMax   = 2000
	reviewTitleMax  = 120
	reviewAuthorMax = 60
	reviewNoteMax   = 500
)

type reviewRecord struct {
	ID string `json:"id"`
	// Le produit et la commande, pour la modération.
	ProductID   string `json:"productId"`
	ProductName string `json:"productName,omitempty"`
	OrderNumber string `json:"orderNumber,omitempty"`
	// Jamais renvoyé au public : la modération seule en a besoin.
	CustomerEmail string `json:"customerEmail,omitempty"`
	Author        string `json:"author"`
	Rating        int    `json:"rating"`
	Title         string `json:"title,omitempty"`
	Body          string `json:"body"`
	Status        string `json:"status"`
	Note          string `json:"moderationNote,omitempty"`
	CreatedAt     string `json:"createdAt"`
	PublishedAt   string `json:"publishedAt,omitempty"`
}

type reviewInput struct {
	OrderNumber    string `json:"orderNumber"`
	Author         string `json:"author"`
	Rating         int    `json:"rating"`
	Title          string `json:"title"`
	Body           string `json:"body"`
	TurnstileToken string `json:"turnstileToken"`
}

type reviewDecision struct {
	Status string `json:"status"`
	Note   string `json:"moderationNote"`
}

/*
Avis d'un produit, pour la fiche publique.

Seuls les avis publiés sortent d'ici, et sans adresse e-mail ni numéro de
commande : ce sont les données de l'acheteuse, elles n'ont rien à faire sur
une page publique.
*/
func productReviews(db *database.DB, w http.ResponseWriter, r *http.Request, productID string) {
	switch r.Method {
	case http.MethodGet:
		listPublishedReviews(db, w, r, productID)
	case http.MethodPost:
		createReview(db, w, r, productID)
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func listPublishedReviews(db *database.DB, w http.ResponseWriter, r *http.Request, productID string) {
	rows, err := db.QueryContext(r.Context(),
		`SELECT id,author_name,rating,title,body,created_at,COALESCE(published_at,'')
		 FROM product_reviews WHERE product_id=? AND status=? ORDER BY created_at DESC LIMIT 200`,
		productID, reviewPublished)
	if err != nil {
		log.Printf("list product reviews: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load reviews")
		return
	}
	defer rows.Close()

	items := make([]reviewRecord, 0)
	for rows.Next() {
		var item reviewRecord
		if err := rows.Scan(&item.ID, &item.Author, &item.Rating, &item.Title, &item.Body,
			&item.CreatedAt, &item.PublishedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
			return
		}
		item.Status = reviewPublished
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
		return
	}

	average, count := reviewSummary(r, db, productID)
	httpx.JSON(w, http.StatusOK, map[string]any{
		"items":   items,
		"count":   count,
		"average": average,
	})
}

/*
Dépôt d'un avis.

Le droit d'écrire se prouve avec le jeton d'accès de la commande, le même
que pour le suivi et les demandes de retour : il n'y a pas de compte client,
et demander une adresse e-mail seule laisserait n'importe qui écrire au nom
de n'importe qui.
*/
func createReview(db *database.DB, w http.ResponseWriter, r *http.Request, productID string) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input reviewInput
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid review")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid review")
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "review") {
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
	if n := utf8.RuneCountInString(input.Body); n < reviewBodyMin || n > reviewBodyMax {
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
	if input.OrderNumber == "" {
		httpx.Error(w, http.StatusBadRequest, "order number is required")
		return
	}

	token := r.Header.Get("X-Order-Access-Token")
	if token == "" {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start review transaction")
		return
	}
	defer tx.Rollback()

	var active int
	if err := tx.QueryRowContext(r.Context(), `SELECT active FROM products WHERE id=?`, productID).
		Scan(&active); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "product not found")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load product")
		return
	}

	var orderID, orderStatus, storedHash, snapshot string
	if err := tx.QueryRowContext(r.Context(),
		`SELECT id,status,COALESCE(lookup_token_hash,''),customer_snapshot FROM orders WHERE number=?`,
		input.OrderNumber).Scan(&orderID, &orderStatus, &storedHash, &snapshot); errors.Is(err, sql.ErrNoRows) {
		// Même réponse que pour un jeton faux : dire « cette commande
		// existe » à qui ne peut pas le prouver renseigne déjà trop.
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if storedHash == "" || subtle.ConstantTimeCompare([]byte(reviewTokenHash(token)), []byte(storedHash)) != 1 {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return
	}
	if orderStatus != "livree" {
		httpx.Error(w, http.StatusConflict, "reviews are available once the order has been delivered")
		return
	}

	var bought int
	if err := tx.QueryRowContext(r.Context(),
		`SELECT count(*) FROM order_items WHERE order_id=? AND product_id=?`, orderID, productID).
		Scan(&bought); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not verify purchase")
		return
	}
	if bought == 0 {
		httpx.Error(w, http.StatusConflict, "this product is not part of the order")
		return
	}

	var already int
	if err := tx.QueryRowContext(r.Context(),
		`SELECT count(*) FROM product_reviews WHERE order_id=? AND product_id=?`, orderID, productID).
		Scan(&already); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not check existing reviews")
		return
	}
	if already > 0 {
		httpx.Error(w, http.StatusConflict, "a review already exists for this product and order")
		return
	}

	id, err := reviewID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create review identifier")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := tx.ExecContext(r.Context(),
		`INSERT INTO product_reviews(id,product_id,order_id,customer_email,author_name,rating,title,body,status,created_at,updated_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		id, productID, orderID, emailFromSnapshot(snapshot), input.Author, input.Rating,
		input.Title, input.Body, reviewPending, now, now); err != nil {
		log.Printf("insert product review: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save review")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save review")
		return
	}

	httpx.JSON(w, http.StatusAccepted, map[string]any{
		"id":     id,
		"status": reviewPending,
		// La cliente doit savoir que son texte n'est pas encore en ligne :
		// chercher en vain son avis sur la fiche fait écrire deux fois.
		"message": "Votre avis a été transmis. Il sera publié après relecture.",
	})
}

/*
File de modération et décision, réservées à la maison.

Une décision n'efface pas l'avis : refuser consigne le motif. Un texte qui
disparaît sans trace empêche de répondre à la cliente qui demande pourquoi.
*/
func reviewsAdmin(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := strings.Trim(strings.TrimPrefix(r.URL.Path, reviewsPath), "/")
		if !requireAdmin(w, r) {
			return
		}
		switch {
		case id == "" && r.Method == http.MethodGet:
			listReviewsForModeration(db, w, r)
		case id != "" && r.Method == http.MethodPatch:
			decideReview(db, w, r, id)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func listReviewsForModeration(db *database.DB, w http.ResponseWriter, r *http.Request) {
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	if status != "" && !validReviewStatus(status) {
		httpx.Error(w, http.StatusBadRequest, "unknown review status")
		return
	}
	query := `SELECT r.id,r.product_id,COALESCE(p.name,''),COALESCE(o.number,''),r.customer_email,
			r.author_name,r.rating,r.title,r.body,r.status,r.moderation_note,r.created_at,COALESCE(r.published_at,'')
		FROM product_reviews r
		LEFT JOIN products p ON p.id=r.product_id
		LEFT JOIN orders o ON o.id=r.order_id`
	args := []any{}
	if status != "" {
		query += ` WHERE r.status=?`
		args = append(args, status)
	}
	// En attente d'abord, puis du plus ancien au plus récent : une file de
	// modération se traite dans l'ordre d'arrivée, sinon les premiers avis
	// attendent indéfiniment derrière les nouveaux.
	query += ` ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at ASC LIMIT 500`

	rows, err := db.QueryContext(r.Context(), query, args...)
	if err != nil {
		log.Printf("list reviews for moderation: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load reviews")
		return
	}
	defer rows.Close()

	items := make([]reviewRecord, 0)
	counts := map[string]int{reviewPending: 0, reviewPublished: 0, reviewRejected: 0}
	for rows.Next() {
		var item reviewRecord
		if err := rows.Scan(&item.ID, &item.ProductID, &item.ProductName, &item.OrderNumber,
			&item.CustomerEmail, &item.Author, &item.Rating, &item.Title, &item.Body,
			&item.Status, &item.Note, &item.CreatedAt, &item.PublishedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
		return
	}

	// Les compteurs portent sur toute la table, pas sur le filtre courant :
	// c'est ce qui permet d'afficher « 3 en attente » depuis n'importe quel
	// onglet.
	totals, err := db.QueryContext(r.Context(), `SELECT status,count(*) FROM product_reviews GROUP BY status`)
	if err == nil {
		defer totals.Close()
		for totals.Next() {
			var key string
			var n int
			if err := totals.Scan(&key, &n); err == nil {
				counts[key] = n
			}
		}
	}

	httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "counts": counts})
}

func decideReview(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input reviewDecision
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid review decision")
		return
	}
	input.Status = strings.TrimSpace(input.Status)
	input.Note = strings.TrimSpace(input.Note)
	if input.Status != reviewPublished && input.Status != reviewRejected && input.Status != reviewPending {
		httpx.Error(w, http.StatusBadRequest, "status must be pending, published or rejected")
		return
	}
	if utf8.RuneCountInString(input.Note) > reviewNoteMax {
		httpx.Error(w, http.StatusBadRequest, "moderation note must be 500 characters or fewer")
		return
	}
	// Un refus sans motif est une impasse : personne ne saura quoi répondre
	// à la cliente qui demande pourquoi son avis n'est pas en ligne.
	if input.Status == reviewRejected && input.Note == "" {
		httpx.Error(w, http.StatusBadRequest, "a reason is required to reject a review")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start moderation transaction")
		return
	}
	defer tx.Rollback()

	var productID, current, auteurEmail, auteurNom string
	var produitNom string
	if err := tx.QueryRowContext(r.Context(),
		`SELECT r.product_id,r.status,r.customer_email,r.author_name,COALESCE(p.name,'')
		 FROM product_reviews r LEFT JOIN products p ON p.id=r.product_id WHERE r.id=?`, id).
		Scan(&productID, &current, &auteurEmail, &auteurNom, &produitNom); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "review not found")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load review")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	published := any(nil)
	if input.Status == reviewPublished {
		published = now
	}
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE product_reviews SET status=?,moderation_note=?,updated_at=?,published_at=? WHERE id=?`,
		input.Status, input.Note, now, published, id); err != nil {
		log.Printf("update product review: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not update review")
		return
	}
	if err := refreshProductRating(r, tx, productID); err != nil {
		log.Printf("refresh product rating: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not refresh product rating")
		return
	}
	// Dans la transaction qui tranche: un avis annoncé publié dont la
	// publication échoue enverrait la cliente chercher ce qui n'existe pas.
	mettreEnFileDecisionAvis(r.Context(), tx, id, input.Status, input.Note,
		auteurEmail, auteurNom, productID, produitNom)
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update review")
		return
	}
	invalidateProductListCache(db)

	httpx.JSON(w, http.StatusOK, map[string]any{"id": id, "status": input.Status, "from": current})
}

/*
Note moyenne et nombre d'avis du produit, recalculés depuis les avis publiés.

Écrits dans le produit lui-même parce que la boutique lit le catalogue en un
seul appel : recompter les avis à chaque carte de la grille coûterait une
requête par produit.

Aucun avis publié ne remet pas la note à zéro : « 0/5 » se lit comme une
note détestable, alors que c'est l'absence de note. Le produit retrouve 0
avis, et la fiche sait l'afficher.
*/
func refreshProductRating(r *http.Request, tx *sql.Tx, productID string) error {
	var count int
	var average sql.NullFloat64
	if err := tx.QueryRowContext(r.Context(),
		`SELECT count(*),avg(rating) FROM product_reviews WHERE product_id=? AND status=?`,
		productID, reviewPublished).Scan(&count, &average); err != nil {
		return err
	}

	var raw string
	if err := tx.QueryRowContext(r.Context(), `SELECT payload_json FROM products WHERE id=?`, productID).
		Scan(&raw); err != nil {
		return err
	}
	payload := map[string]any{}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return err
	}
	rounded := 0.0
	if count > 0 && average.Valid {
		// Une décimale : la deuxième ne dit rien de plus et donne une fausse
		// impression de précision sur douze avis.
		rounded, _ = strconv.ParseFloat(strconv.FormatFloat(average.Float64, 'f', 1, 64), 64)
	}
	payload["rating"] = rounded
	payload["reviews"] = count

	encoded, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	// La note et le nombre d'avis vivent dans `payload_json`, servi tel
	// quel à la boutique : la table `products` n'a pas de colonnes pour eux.
	_, err = tx.ExecContext(r.Context(),
		`UPDATE products SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		string(encoded), productID)
	return err
}

func reviewSummary(r *http.Request, db *database.DB, productID string) (float64, int) {
	var count int
	var average sql.NullFloat64
	if err := db.QueryRowContext(r.Context(),
		`SELECT count(*),avg(rating) FROM product_reviews WHERE product_id=? AND status=?`,
		productID, reviewPublished).Scan(&count, &average); err != nil {
		return 0, 0
	}
	if count == 0 || !average.Valid {
		return 0, 0
	}
	rounded, _ := strconv.ParseFloat(strconv.FormatFloat(average.Float64, 'f', 1, 64), 64)
	return rounded, count
}

func validReviewStatus(status string) bool {
	return status == reviewPending || status == reviewPublished || status == reviewRejected
}

// Identifiant d'avis : seize octets tirés au sort. Un compteur dirait
// combien d'avis la boutique a reçus, ce qui ne regarde personne.
func reviewID() (string, error) {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		return "", err
	}
	return hex.EncodeToString(buffer), nil
}

func reviewTokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// L'adresse de la commande, gardée pour la modération : c'est elle qui
// permet de répondre à l'autrice d'un avis refusé.
func emailFromSnapshot(snapshot string) string {
	var contact struct {
		Email string `json:"email"`
	}
	if err := json.Unmarshal([]byte(snapshot), &contact); err != nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(contact.Email))
}
