package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	gopath "path"
	"path/filepath"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/httpx"
)

/*
Dépôt des images du catalogue.

Les fichiers sont rangés sous DATA_DIR/media et servis par ce service. Ce
choix plutôt qu'un stockage tiers: il fonctionne sans abonnement ni clé, les
visuels restent là où sont déjà les données, et une sauvegarde du dossier
suffit à tout emporter.

Trois règles, parce qu'un point de téléversement ouvert est une porte:

  - l'administration seule y accède;
  - le type est déterminé par les octets du fichier, jamais par son nom ni
    par le Content-Type annoncé — l'un et l'autre se forgent;
  - le nom de fichier est fabriqué ici. Celui fourni par le navigateur n'est
    jamais réutilisé: « ../../etc/passwd » est un nom de fichier valide.
*/

const (
	mediaPath    = "/v1/catalog/media"
	maxImageSize = 8 << 20 // 8 Mio: au-delà, c'est une image à retailler avant publication.
)

// typesImage associe la signature binaire d'un format à son extension.
// Seuls ces formats sont acceptés: un SVG, par exemple, peut porter du script.
var typesImage = []struct {
	mime      string
	extension string
	detecte   func([]byte) bool
}{
	{"image/jpeg", ".jpg", func(b []byte) bool {
		return len(b) > 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF
	}},
	{"image/png", ".png", func(b []byte) bool {
		return len(b) > 8 && string(b[:8]) == "\x89PNG\r\n\x1a\n"
	}},
	{"image/webp", ".webp", func(b []byte) bool {
		return len(b) > 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP"
	}},
	{"image/avif", ".avif", func(b []byte) bool {
		return len(b) > 12 && string(b[4:8]) == "ftyp" &&
			(string(b[8:12]) == "avif" || string(b[8:12]) == "avis")
	}},
	{"image/gif", ".gif", func(b []byte) bool {
		return len(b) > 6 && (string(b[:6]) == "GIF87a" || string(b[:6]) == "GIF89a")
	}},
}

func mediaRacine() string {
	return filepath.Join(env("DATA_DIR", "./data"), "media")
}

// media sert le téléversement (POST) et la lecture (GET) des images.
func media(db interface{}) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPost:
			if !requireAdmin(w, r) {
				return
			}
			televerser(w, r)
		case http.MethodGet:
			servirImage(w, r)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func televerser(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxImageSize+(1<<20))
	if err := r.ParseMultipartForm(maxImageSize); err != nil {
		httpx.Error(w, http.StatusBadRequest, "the image could not be read, or it is too large")
		return
	}
	defer r.MultipartForm.RemoveAll()

	fichiers := r.MultipartForm.File["fichiers"]
	if len(fichiers) == 0 {
		httpx.Error(w, http.StatusBadRequest, "no file received")
		return
	}
	if len(fichiers) > 40 {
		httpx.Error(w, http.StatusBadRequest, "40 images at most in one go")
		return
	}

	// Le dossier porte le mois: quelques milliers de visuels dans un seul
	// répertoire rendent toute inspection pénible.
	dossier := filepath.Join(mediaRacine(), time.Now().UTC().Format("2006-01"))
	if err := os.MkdirAll(dossier, 0o755); err != nil {
		log.Printf("create media directory: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not store the image")
		return
	}

	type resultat struct {
		Nom string `json:"nom"`
		URL string `json:"url"`
	}
	resultats := make([]resultat, 0, len(fichiers))

	for _, entete := range fichiers {
		if entete.Size > maxImageSize {
			httpx.Error(w, http.StatusRequestEntityTooLarge,
				fmt.Sprintf("%s is larger than 8 MB", entete.Filename))
			return
		}
		source, err := entete.Open()
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "the image could not be read")
			return
		}

		octets, err := io.ReadAll(io.LimitReader(source, maxImageSize))
		source.Close()
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "the image could not be read")
			return
		}
		extension, ok := extensionImage(octets)
		if !ok {
			httpx.Error(w, http.StatusUnsupportedMediaType,
				fmt.Sprintf("%s is not a JPEG, PNG, WebP, AVIF or GIF image", entete.Filename))
			return
		}

		nom, err := nomDeFichier(extension)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not store the image")
			return
		}
		if err := os.WriteFile(filepath.Join(dossier, nom), octets, 0o644); err != nil {
			log.Printf("write media file: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not store the image")
			return
		}
		resultats = append(resultats, resultat{
			Nom: entete.Filename,
			URL: mediaPath + "/" + time.Now().UTC().Format("2006-01") + "/" + nom,
		})
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{"items": resultats, "total": len(resultats)})
}

func servirImage(w http.ResponseWriter, r *http.Request) {
	reste := strings.TrimPrefix(r.URL.Path, mediaPath+"/")
	chemin, err := cheminSur(reste)
	if err != nil {
		httpx.Error(w, http.StatusNotFound, "image not found")
		return
	}
	fichier, err := os.Open(chemin)
	if err != nil {
		httpx.Error(w, http.StatusNotFound, "image not found")
		return
	}
	defer fichier.Close()
	infos, err := fichier.Stat()
	if err != nil || infos.IsDir() {
		httpx.Error(w, http.StatusNotFound, "image not found")
		return
	}
	// Le nom est fabriqué par le serveur et ne change jamais de contenu:
	// une mise en cache longue est sans risque.
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, infos.Name(), infos.ModTime(), fichier)
}

// cheminSur refuse tout ce qui sortirait du dossier des médias. La traversée
// par « .. » est la faille classique du service de fichiers.
func cheminSur(reste string) (string, error) {
	if reste == "" || strings.Contains(reste, "\x00") {
		return "", errors.New("empty path")
	}
	racine, err := filepath.Abs(mediaRacine())
	if err != nil {
		return "", err
	}
	candidat, err := filepath.Abs(filepath.Join(racine, filepath.FromSlash(gopath.Clean("/"+reste))))
	if err != nil {
		return "", err
	}
	if candidat != racine && !strings.HasPrefix(candidat, racine+string(os.PathSeparator)) {
		return "", errors.New("path escapes the media directory")
	}
	return candidat, nil
}

func extensionImage(octets []byte) (string, bool) {
	for _, type_ := range typesImage {
		if type_.detecte(octets) {
			return type_.extension, true
		}
	}
	return "", false
}

func nomDeFichier(extension string) (string, error) {
	brut := make([]byte, 12)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return hex.EncodeToString(brut) + extension, nil
}
