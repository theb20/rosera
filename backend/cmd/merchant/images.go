package main

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gen2brain/avif"
	"github.com/theb20/rosera/backend/internal/httpx"
	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
)

const (
	merchantMaxImageSize      = 8 << 20
	merchantMaxImagePixels    = 16_000_000
	merchantMaxImageDimension = 12_000
	merchantMaxAVIFSize       = 16 << 20
	merchantImageAVIFQuality  = 78
	merchantImageAVIFSpeed    = 8
)

var merchantImageConversionSlots = make(chan struct{}, 1)

var (
	errInvalidMerchantImage     = errors.New("image illisible")
	errUnsupportedMerchantImage = errors.New("format image non pris en charge")
	errMerchantImageDimensions  = errors.New("dimensions image trop grandes")
	errMerchantAVIFSize         = errors.New("image AVIF convertie trop volumineuse")
)

func supportedMerchantImageFormat(format string) bool {
	switch format {
	case "jpeg", "png", "gif", "webp", "avif", "bmp", "tiff":
		return true
	default:
		return false
	}
}

func validateMerchantImageConfig(config image.Config) error {
	if config.Width <= 0 || config.Height <= 0 ||
		config.Width > merchantMaxImageDimension || config.Height > merchantMaxImageDimension ||
		config.Width > merchantMaxImagePixels/config.Height {
		return errMerchantImageDimensions
	}
	return nil
}

func normalizeMerchantImage(data []byte) ([]byte, error) {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, errUnsupportedMerchantImage
	}
	if !supportedMerchantImageFormat(format) {
		return nil, errUnsupportedMerchantImage
	}
	if err := validateMerchantImageConfig(config); err != nil {
		return nil, err
	}

	decoded, decodedFormat, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errInvalidMerchantImage, err)
	}
	if decodedFormat != format || decoded.Bounds().Dx() != config.Width || decoded.Bounds().Dy() != config.Height {
		return nil, errInvalidMerchantImage
	}

	var output merchantAVIFBuffer
	if err := avif.Encode(&output, decoded, avif.Options{
		Quality: merchantImageAVIFQuality,
		Speed:   merchantImageAVIFSpeed,
	}); err != nil {
		if errors.Is(err, errMerchantAVIFSize) {
			return nil, err
		}
		return nil, fmt.Errorf("encode AVIF: %w", err)
	}
	return output.Bytes(), nil
}

type merchantAVIFBuffer struct {
	bytes.Buffer
}

func (buffer *merchantAVIFBuffer) Write(data []byte) (int, error) {
	if len(data) > merchantMaxAVIFSize-buffer.Len() {
		return 0, errMerchantAVIFSize
	}
	return buffer.Buffer.Write(data)
}

func validMerchantImageStorage(id, storageKey, contentType string) bool {
	legacyTypes := map[string]string{
		".avif": "image/avif",
		".gif":  "image/gif",
		".jpg":  "image/jpeg",
		".png":  "image/png",
		".webp": "image/webp",
	}
	extension := filepath.Ext(storageKey)
	return legacyTypes[extension] == contentType && storageKey == id+extension
}

func (s *service) imagesHandler(w http.ResponseWriter, r *http.Request) {
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	switch r.Method {
	case http.MethodPost:
		s.uploadMerchantImage(w, r, identity)
	case http.MethodGet:
		httpx.Error(w, http.StatusBadRequest, "identifiant d'image requis")
	default:
		w.Header().Set("Allow", "GET, POST")
		httpx.Error(w, http.StatusMethodNotAllowed, "méthode non autorisée")
	}
}

func (s *service) uploadMerchantImage(w http.ResponseWriter, r *http.Request, identity merchantIdentity) {
	r.Body = http.MaxBytesReader(w, r.Body, merchantMaxImageSize+(1<<20))
	if err := r.ParseMultipartForm(merchantMaxImageSize); err != nil {
		httpx.Error(w, http.StatusBadRequest, "image illisible ou trop volumineuse")
		return
	}
	defer r.MultipartForm.RemoveAll()
	file, fileHeader, err := r.FormFile("file")
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "fichier image requis")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, merchantMaxImageSize+1))
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "image illisible")
		return
	}
	if len(data) == 0 || len(data) > merchantMaxImageSize {
		httpx.Error(w, http.StatusRequestEntityTooLarge, "image limitée à 8 Mio")
		return
	}
	select {
	case merchantImageConversionSlots <- struct{}{}:
		defer func() { <-merchantImageConversionSlots }()
	default:
		w.Header().Set("Retry-After", "2")
		httpx.Error(w, http.StatusTooManyRequests, "conversion d'image occupée, réessayez")
		return
	}
	converted, err := normalizeMerchantImage(data)
	switch {
	case errors.Is(err, errUnsupportedMerchantImage):
		httpx.Error(w, http.StatusUnsupportedMediaType, "format image non pris en charge; SVG désactivé")
		return
	case errors.Is(err, errMerchantImageDimensions), errors.Is(err, errMerchantAVIFSize):
		httpx.Error(w, http.StatusRequestEntityTooLarge, "dimensions ou taille image trop importantes")
		return
	case errors.Is(err, errInvalidMerchantImage):
		httpx.Error(w, http.StatusBadRequest, "fichier image invalide ou endommagé")
		return
	case err != nil:
		log.Printf("convert merchant image to AVIF: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "impossible de convertir l'image")
		return
	}
	if len(converted) == 0 {
		log.Print("convert merchant image to AVIF: encoder returned an empty image")
		httpx.Error(w, http.StatusInternalServerError, "impossible de convertir l'image")
		return
	}
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de préparer le stockage de l'image")
		return
	}
	id := hex.EncodeToString(random)
	storageKey := id + ".avif"
	path := filepath.Join(s.mediaDir, storageKey)
	if err := os.WriteFile(path, converted, 0o600); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de stocker l'image")
		return
	}
	if _, err := s.db.ExecContext(r.Context(), `INSERT INTO merchant_images
		(id, merchant_id, storage_key, content_type) VALUES ($1, $2, $3, $4)`,
		id, identity.ID, storageKey, "image/avif"); err != nil {
		if removeErr := os.Remove(path); removeErr != nil {
			httpx.Error(w, http.StatusInternalServerError, "image stockée mais enregistrement impossible")
			return
		}
		httpx.Error(w, http.StatusInternalServerError, "impossible d'enregistrer l'image")
		return
	}
	name := filepath.Base(strings.ReplaceAll(fileHeader.Filename, `\`, "/"))
	if name == "." || name == "" {
		name = "image.avif"
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{
		"id": id, "url": "/v1/merchant/catalog/images/" + id, "name": name,
	})
}

func (s *service) imageHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	id := r.PathValue("id")
	if !isMerchantImageID(id) {
		httpx.Error(w, http.StatusNotFound, "image introuvable")
		return
	}
	var storageKey, contentType string
	err := s.db.QueryRowContext(r.Context(), `SELECT storage_key, content_type FROM merchant_images
		WHERE id = $1 AND merchant_id = $2`, id, identity.ID).Scan(&storageKey, &contentType)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "image introuvable")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger l'image")
		return
	}
	if !validMerchantImageStorage(id, storageKey, contentType) {
		httpx.Error(w, http.StatusInternalServerError, "métadonnées d'image invalides")
		return
	}
	file, err := os.Open(filepath.Join(s.mediaDir, storageKey))
	if err != nil {
		httpx.Error(w, http.StatusNotFound, "image introuvable")
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || info.IsDir() {
		httpx.Error(w, http.StatusNotFound, "image introuvable")
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, fmt.Sprintf("%s%s", id, filepath.Ext(storageKey)), info.ModTime().UTC().Truncate(time.Second), file)
}
