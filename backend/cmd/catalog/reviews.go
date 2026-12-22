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
	// Réponse de la maison. Publique, contrairement à la note de modération.
	Reply   string `json:"reply,omitempty"`
	ReplyAt string `json:"replyAt,omitempty"`
	Helpful int    `json:"helpful"`
	// Toujours une liste, jamais `null` : un `null` oblige chaque page à se
	// demander si le champ existe avant de boucler dessus.
	Photos []string `json:"photos"`
}

type reviewInput struct {
	OrderNumber string `json:"orderNumber"`
	Author      string `json:"author"`
	Rating      int    `json:"rating"`
	Title       string `json:"title"`
	Body        string `json:"body"`
	// Adresses rendues par le dépôt de photos. Vérifiées une à une : le
	// client pourrait en inventer.
	Photos         []string `json:"photos"`
	TurnstileToken string   `json:"turnstileToken"`
}

type reviewDecision struct {
	Status string `json:"status"`
	Note   string `json:"moderationNote"`
	// Pointeur : absent, la réponse existante est conservée. Une chaîne
	// vide, elle, est une demande explicite de l'effacer.
	Reply *string `json:"reply"`
}

/*
Tris proposés sur la fiche publique.

« utile » n'a de sens qu'avec du volume : sur un produit qui compte trois
avis, il range trois lignes dont personne n'a voté l'utilité. Il reste
offert, mais le défaut est « recent » — c'est le seul tri qui informe dès le
premier avis.

Le second critère est toujours la date : sans lui, deux avis à égalité
changeraient d'ordre d'un appel à l'autre, et la pagination sauterait des
lignes.
*/
var triAvis = map[string]string{
	"recent":   `r.created_at DESC, r.id`,
	"utile":    `r.helpful DESC, r.created_at DESC, r.id`,
	"meilleur": `r.rating DESC, r.created_at DESC, r.id`,
	"severe":   `r.rating ASC, r.created_at DESC, r.id`,
	"photos":   `(json_array_length(r.photos_json) > 0) DESC, r.created_at DESC, r.id`,
}

const (
	avisParPageDefaut = 10
	avisParPageMax    = 50
	// Trois photos : assez pour montrer une teinte sous deux lumières,
	// assez peu pour que la modération reste tenable.
	reviewPhotosMax   = 3
	reviewPhotoTaille = 5 << 20
	reviewReplyMax    = 1000
)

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
	requete := r.URL.Query()

	tri := strings.TrimSpace(requete.Get("tri"))
	if tri == "" {
		tri = "recent"
	}
	ordre, connu := triAvis[tri]
	if !connu {
		httpx.Error(w, http.StatusBadRequest, "unknown sort order")
		return
	}

	// Filtre par note. Absent, on prend tout; présent, il doit être une
	// étoile valide — « ?note=7 » est une erreur d'appel, pas un filtre vide.
	note := 0
	if brut := strings.TrimSpace(requete.Get("note")); brut != "" {
		valeur, err := strconv.Atoi(brut)
		if err != nil || valeur < 1 || valeur > 5 {
			httpx.Error(w, http.StatusBadRequest, "note must be between 1 and 5")
			return
		}
		note = valeur
	}
	avecPhotos := requete.Get("photos") == "1"

	limite := avisParPageDefaut
	if brut := strings.TrimSpace(requete.Get("limit")); brut != "" {
		valeur, err := strconv.Atoi(brut)
		if err != nil || valeur < 1 || valeur > avisParPageMax {
			httpx.Error(w, http.StatusBadRequest, "limit must be between 1 and 50")
			return
		}
		limite = valeur
	}
	page := 1
	if brut := strings.TrimSpace(requete.Get("page")); brut != "" {
		valeur, err := strconv.Atoi(brut)
		if err != nil || valeur < 1 {
			httpx.Error(w, http.StatusBadRequest, "page must be 1 or more")
			return
		}
		page = valeur
	}

	conditions := []string{`r.product_id=?`, `r.status=?`}
	args := []any{productID, reviewPublished}
	if note > 0 {
		conditions = append(conditions, `r.rating=?`)
		args = append(args, note)
	}
	if avecPhotos {
		conditions = append(conditions, `json_array_length(r.photos_json) > 0`)
	}
	ou := strings.Join(conditions, " AND ")

	// Le total porte sur le filtre courant : c'est lui qui dit à la page
	// s'il reste quelque chose à charger. Les compteurs d'ensemble, eux,
	// viennent de la répartition plus bas.
	var filtres int
	if err := db.QueryRowContext(r.Context(),
		`SELECT count(*) FROM product_reviews r WHERE `+ou, args...).Scan(&filtres); err != nil {
		log.Printf("count product reviews: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load reviews")
		return
	}

	rows, err := db.QueryContext(r.Context(),
		`SELECT r.id,r.author_name,r.rating,r.title,r.body,r.created_at,COALESCE(r.published_at,''),
			r.reply,r.reply_at,r.helpful,r.photos_json
		 FROM product_reviews r WHERE `+ou+` ORDER BY `+ordre+` LIMIT ? OFFSET ?`,
		append(args, limite, (page-1)*limite)...)
	if err != nil {
		log.Printf("list product reviews: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load reviews")
		return
	}
	defer rows.Close()

	items := make([]reviewRecord, 0)
	for rows.Next() {
		var item reviewRecord
		var photos string
		if err := rows.Scan(&item.ID, &item.Author, &item.Rating, &item.Title, &item.Body,
			&item.CreatedAt, &item.PublishedAt, &item.Reply, &item.ReplyAt, &item.Helpful,
			&photos); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
			return
		}
		item.Status = reviewPublished
		item.Photos = photosDepuisJSON(photos)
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
		// Répartition par note, calculée sur tous les avis publiés et non
		// sur la page courante : un histogramme qui ne décrirait que les
		// dix avis affichés mentirait sur le produit.
		"distribution": distributionAvis(r, db, productID),
		"matching":     filtres,
		"page":         page,
		"limit":        limite,
		"hasMore":      page*limite < filtres,
	})
}

// photosDepuisJSON lit la colonne `photos_json` sans jamais rendre `nil`.
func photosDepuisJSON(brut string) []string {
	photos := []string{}
	if strings.TrimSpace(brut) == "" {
		return photos
	}
	if err := json.Unmarshal([]byte(brut), &photos); err != nil {
		log.Printf("review photos unreadable: %v", err)
		return []string{}
	}
	return photos
}

/*
Répartition des notes d'un produit.

Rendue avec les cinq clés toujours présentes, même à zéro: une barre
manquante et une barre vide ne se dessinent pas pareil, et c'est à
l'affichage de décider, pas à l'absence de donnée.
*/
func distributionAvis(r *http.Request, db *database.DB, productID string) map[string]int {
	repartition := map[string]int{"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
	rows, err := db.QueryContext(r.Context(),
		`SELECT rating,count(*) FROM product_reviews WHERE product_id=? AND status=? GROUP BY rating`,
		productID, reviewPublished)
	if err != nil {
		log.Printf("review distribution: %v", err)
		return repartition
	}
	defer rows.Close()
	for rows.Next() {
		var note, total int
		if err := rows.Scan(&note, &total); err == nil && note >= 1 && note <= 5 {
			repartition[strconv.Itoa(note)] = total
		}
	}
	return repartition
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

	photos, err := validerPhotos(input.Photos)
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	photosJSON, err := json.Marshal(photos)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the photos")
		return
	}

	id, err := reviewID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create review identifier")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := tx.ExecContext(r.Context(),
		`INSERT INTO product_reviews(id,product_id,order_id,customer_email,author_name,rating,title,body,status,photos_json,created_at,updated_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, productID, orderID, emailFromSnapshot(snapshot), input.Author, input.Rating,
		input.Title, input.Body, reviewPending, string(photosJSON), now, now); err != nil {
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
			r.author_name,r.rating,r.title,r.body,r.status,r.moderation_note,r.created_at,COALESCE(r.published_at,''),
			r.reply,r.reply_at,r.helpful,r.photos_json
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
		var photos string
		if err := rows.Scan(&item.ID, &item.ProductID, &item.ProductName, &item.OrderNumber,
			&item.CustomerEmail, &item.Author, &item.Rating, &item.Title, &item.Body,
			&item.Status, &item.Note, &item.CreatedAt, &item.PublishedAt,
			&item.Reply, &item.ReplyAt, &item.Helpful, &photos); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read reviews")
			return
		}
		item.Photos = photosDepuisJSON(photos)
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
	if input.Reply != nil {
		*input.Reply = strings.TrimSpace(*input.Reply)
		if utf8.RuneCountInString(*input.Reply) > reviewReplyMax {
			httpx.Error(w, http.StatusBadRequest, "reply must be 1000 characters or fewer")
			return
		}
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
	// La réponse de la maison s'écrit dans la même transaction que la
	// décision : publier un avis et lui répondre est souvent un seul geste,
	// et deux appels laisseraient un instant où l'avis est en ligne sans sa
	// réponse. La date n'est posée que s'il y a un texte — un horodatage sur
	// une réponse effacée ferait afficher « répondu » sous un vide.
	if input.Reply != nil {
		dateReponse := ""
		if *input.Reply != "" {
			dateReponse = now
		}
		if _, err := tx.ExecContext(r.Context(),
			`UPDATE product_reviews SET reply=?,reply_at=? WHERE id=?`,
			*input.Reply, dateReponse, id); err != nil {
			log.Printf("update review reply: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not update review")
			return
		}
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
