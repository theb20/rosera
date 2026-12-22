package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

/*
Photos d'avis et vote d'utilité.

Les deux tiennent dans le même fichier parce qu'ils partagent la même
difficulté : ce sont les deux seuls gestes d'avis qu'une visiteuse peut faire
sans être administratrice, et chacun doit donc porter sa propre preuve.

Pour la photo, la preuve est le jeton de commande — le même que pour écrire
l'avis. Pour le vote, il n'y en a pas : voter n'engage rien et n'expose
rien, exiger une commande reviendrait à n'avoir aucun vote. On se contente
d'empêcher la répétition.
*/

const reviewPhotoDossier = "avis"

// cheminPhotoAvis reconnaît une URL produite par ce service, et elle seule.
// Sans ce garde-fou, l'avis pourrait pointer vers n'importe quelle adresse
// et la fiche produit afficherait l'image d'un tiers.
var cheminPhotoAvis = regexp.MustCompile(
	`^` + regexp.QuoteMeta(mediaPath+"/"+reviewPhotoDossier+"/") + `\d{4}-\d{2}/[0-9a-f]{24}\.(jpg|png|webp|avif|gif)$`)

/*
Dépôt des photos qui accompagneront un avis.

Les fichiers sont écrits avant que l'avis n'existe : le formulaire a besoin
de montrer un aperçu, et l'acheteuse doit pouvoir retirer une photo avant
d'envoyer son texte. Une image déposée puis abandonnée reste donc sur le
disque sans avis pour la porter. C'est voulu : quelques kilo-octets orphelins
coûtent moins cher qu'un envoi qui échoue parce que l'avis et l'image
devaient arriver ensemble.
*/
func reviewPhotoUpload(db *database.DB, w http.ResponseWriter, r *http.Request, productID string) {
	if r.Method != http.MethodPost {
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	// La taille est bornée avant toute lecture : autrement, refuser un envoi
	// de 400 Mo obligerait d'abord à le recevoir en entier.
	r.Body = http.MaxBytesReader(w, r.Body, reviewPhotosMax*reviewPhotoTaille+(1<<20))
	if err := r.ParseMultipartForm(reviewPhotoTaille); err != nil {
		httpx.Error(w, http.StatusBadRequest, "the images could not be read, or they are too large")
		return
	}
	defer r.MultipartForm.RemoveAll()

	numero := strings.TrimSpace(r.FormValue("orderNumber"))
	if numero == "" {
		httpx.Error(w, http.StatusBadRequest, "order number is required")
		return
	}
	// Le droit de déposer une photo est exactement le droit d'écrire l'avis :
	// une commande livrée, prouvée par son jeton, contenant ce produit.
	if !peutEcrireSurCeProduit(db, w, r, productID, numero) {
		return
	}

	fichiers := r.MultipartForm.File["photos"]
	if len(fichiers) == 0 {
		httpx.Error(w, http.StatusBadRequest, "no photo received")
		return
	}
	if len(fichiers) > reviewPhotosMax {
		httpx.Error(w, http.StatusBadRequest,
			fmt.Sprintf("%d photos at most for one review", reviewPhotosMax))
		return
	}

	mois := time.Now().UTC().Format("2006-01")
	dossier := filepath.Join(mediaRacine(), reviewPhotoDossier, mois)
	if err := os.MkdirAll(dossier, 0o755); err != nil {
		log.Printf("create review photo directory: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not store the photo")
		return
	}

	urls := make([]string, 0, len(fichiers))
	for _, entete := range fichiers {
		if entete.Size > reviewPhotoTaille {
			httpx.Error(w, http.StatusRequestEntityTooLarge,
				fmt.Sprintf("%s is larger than 5 MB", entete.Filename))
			return
		}
		source, err := entete.Open()
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "the photo could not be read")
			return
		}
		octets, err := io.ReadAll(io.LimitReader(source, reviewPhotoTaille))
		source.Close()
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "the photo could not be read")
			return
		}
		// Le type vient des octets, jamais du nom ni du Content-Type : tous
		// deux se forgent, et un SVG accepté porterait du script.
		extension, ok := extensionImage(octets)
		if !ok {
			httpx.Error(w, http.StatusUnsupportedMediaType,
				fmt.Sprintf("%s is not a JPEG, PNG, WebP, AVIF or GIF image", entete.Filename))
			return
		}
		nom, err := nomDeFichier(extension)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not store the photo")
			return
		}
		if err := os.WriteFile(filepath.Join(dossier, nom), octets, 0o644); err != nil {
			log.Printf("write review photo: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not store the photo")
			return
		}
		urls = append(urls, mediaPath+"/"+reviewPhotoDossier+"/"+mois+"/"+nom)
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{"photos": urls})
}

/*
peutEcrireSurCeProduit refait, pour le dépôt de photo, la vérification que
`createReview` fait pour le texte.

Elle est volontairement dupliquée plutôt que partagée avec l'insertion :
celle-ci travaille dans une transaction et a besoin des identifiants qu'elle
lit, là où le dépôt de photo n'a besoin que d'un oui ou d'un non.
*/
func peutEcrireSurCeProduit(db *database.DB, w http.ResponseWriter, r *http.Request,
	productID, numero string) bool {
	jeton := r.Header.Get("X-Order-Access-Token")
	if jeton == "" {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return false
	}

	var orderID, statut, empreinte string
	err := db.QueryRowContext(r.Context(),
		`SELECT id,status,COALESCE(lookup_token_hash,'') FROM orders WHERE number=?`, numero).
		Scan(&orderID, &statut, &empreinte)
	if errors.Is(err, sql.ErrNoRows) {
		// Même réponse qu'un jeton faux : confirmer l'existence d'une
		// commande à qui ne peut pas la prouver renseigne déjà trop.
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return false
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return false
	}
	if empreinte == "" || !hmac.Equal([]byte(reviewTokenHash(jeton)), []byte(empreinte)) {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return false
	}
	if statut != "livree" {
		httpx.Error(w, http.StatusConflict, "reviews are available once the order has been delivered")
		return false
	}

	var achete int
	if err := db.QueryRowContext(r.Context(),
		`SELECT count(*) FROM order_items WHERE order_id=? AND product_id=?`, orderID, productID).
		Scan(&achete); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not verify purchase")
		return false
	}
	if achete == 0 {
		httpx.Error(w, http.StatusConflict, "this product is not part of the order")
		return false
	}
	return true
}

/*
validerPhotos retient les adresses que ce service a lui-même fabriquées et
dont le fichier est réellement là.

Une adresse bien formée mais sans fichier donnerait une image cassée sur la
fiche produit, ce qui est pire qu'une absence de photo.
*/
func validerPhotos(urls []string) ([]string, error) {
	if len(urls) > reviewPhotosMax {
		return nil, fmt.Errorf("%d photos at most for one review", reviewPhotosMax)
	}
	retenues := make([]string, 0, len(urls))
	vues := map[string]bool{}
	for _, url := range urls {
		url = strings.TrimSpace(url)
		if url == "" || vues[url] {
			continue
		}
		if !cheminPhotoAvis.MatchString(url) {
			return nil, errors.New("a photo address was not produced by this shop")
		}
		chemin, err := cheminSur(strings.TrimPrefix(url, mediaPath+"/"))
		if err != nil {
			return nil, errors.New("a photo address was not produced by this shop")
		}
		if infos, err := os.Stat(chemin); err != nil || infos.IsDir() {
			return nil, errors.New("a photo is missing from the shop's storage")
		}
		vues[url] = true
		retenues = append(retenues, url)
	}
	return retenues, nil
}

/*
Vote « cet avis m'a été utile ».

Il n'y a pas de compte client sur la boutique, donc pas de votant
identifiable. Deux voies étaient possibles : n'offrir le vote qu'aux
acheteuses — ce qui réduirait les votes à presque rien, alors que l'intérêt
du dispositif est justement de faire remonter ce qui aide celles qui
hésitent — ou accepter tout le monde en empêchant la répétition. C'est la
seconde qui est retenue.

L'empreinte est celle du couple (adresse IP, navigateur). L'adresse n'est
jamais écrite en clair : seul son condensé l'est, et il ne permet pas de
remonter à la personne sans déjà connaître son adresse.

Le vote ne se retire pas. Un bouton qui s'annule invite à l'essayer, et le
compteur se mettrait à battre; ici on vote une fois, et c'est tout.
*/
func voteReviewHelpful(db *database.DB, w http.ResponseWriter, r *http.Request, productID, reviewID string) {
	if r.Method != http.MethodPost {
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	empreinte := empreinteVotant(reviewID, r)

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start vote transaction")
		return
	}
	defer tx.Rollback()

	// L'avis doit exister, être publié, et appartenir à ce produit : sans
	// ce dernier point, l'adresse d'un produit servirait à voter sur l'avis
	// d'un autre.
	var statut string
	err = tx.QueryRowContext(r.Context(),
		`SELECT status FROM product_reviews WHERE id=? AND product_id=?`, reviewID, productID).Scan(&statut)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "review not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load review")
		return
	}
	if statut != reviewPublished {
		httpx.Error(w, http.StatusNotFound, "review not found")
		return
	}

	resultat, err := tx.ExecContext(r.Context(),
		`INSERT OR IGNORE INTO review_helpful_votes(review_id,voter_hash) VALUES(?,?)`,
		reviewID, empreinte)
	if err != nil {
		log.Printf("insert review vote: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not record the vote")
		return
	}
	inseres, _ := resultat.RowsAffected()

	// Le compteur est recalculé depuis la table des votes, jamais incrémenté
	// à l'aveugle : un `helpful = helpful + 1` qui se rejouerait laisserait
	// un compteur plus haut que le nombre de votes réels.
	if inseres > 0 {
		if _, err := tx.ExecContext(r.Context(),
			`UPDATE product_reviews SET helpful =
				(SELECT count(*) FROM review_helpful_votes WHERE review_id=?) WHERE id=?`,
			reviewID, reviewID); err != nil {
			log.Printf("refresh review helpful count: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not record the vote")
			return
		}
	}

	var total int
	if err := tx.QueryRowContext(r.Context(),
		`SELECT helpful FROM product_reviews WHERE id=?`, reviewID).Scan(&total); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the vote count")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the vote")
		return
	}

	// Un second vote n'est pas une erreur : la page voulait que l'avis soit
	// compté utile, il l'est. Répondre 409 ferait afficher un échec pour un
	// état déjà conforme à ce qui était demandé.
	httpx.JSON(w, http.StatusOK, map[string]any{
		"id":      reviewID,
		"helpful": total,
		"counted": inseres > 0,
	})
}

var (
	secretVoteUneFois sync.Once
	secretVote        []byte
)

/*
empreinteVotant fabrique l'identifiant d'un votant.

Le secret vient de REVIEW_VOTE_SECRET. Sans lui, l'empreinte reste un
condensé — elle empêche toujours de voter deux fois — mais l'espace des
adresses IP est assez petit pour qu'un lecteur de la base puisse les
retrouver par essais. Poser ce secret en production n'est donc pas
facultatif si l'on tient à ce que la base ne révèle pas qui a voté.
*/
func empreinteVotant(reviewID string, r *http.Request) string {
	secretVoteUneFois.Do(func() {
		secretVote = []byte(env("REVIEW_VOTE_SECRET", ""))
		if len(secretVote) == 0 {
			log.Print("REVIEW_VOTE_SECRET absent : les empreintes de vote sont de simples condensés")
		}
	})

	// Le navigateur entre dans l'empreinte en plus de l'adresse : derrière
	// une connexion partagée, deux appareils différents gardent chacun leur
	// voix.
	matiere := reviewID + "|" + clientIPPourVote(r) + "|" + r.UserAgent()
	if len(secretVote) > 0 {
		mac := hmac.New(sha256.New, secretVote)
		mac.Write([]byte(matiere))
		return hex.EncodeToString(mac.Sum(nil))
	}
	somme := sha256.Sum256([]byte(matiere))
	return hex.EncodeToString(somme[:])
}

// clientIPPourVote prend la première adresse de X-Forwarded-For, posée par
// la passerelle, et retombe sur l'adresse de la connexion.
func clientIPPourVote(r *http.Request) string {
	if transmis := r.Header.Get("X-Forwarded-For"); transmis != "" {
		if premiere, _, ok := strings.Cut(transmis, ","); ok {
			return strings.TrimSpace(premiere)
		}
		return strings.TrimSpace(transmis)
	}
	if hote, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return hote
	}
	return r.RemoteAddr
}
