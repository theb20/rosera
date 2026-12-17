package main

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func pngValide() []byte {
	// En-tête PNG suivi de remplissage : seuls les premiers octets sont lus.
	return append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{0}, 64)...)
}

func envoiImage(t *testing.T, nom string, contenu []byte, admin bool) *httptest.ResponseRecorder {
	t.Helper()
	corps := &bytes.Buffer{}
	formulaire := multipart.NewWriter(corps)
	partie, err := formulaire.CreateFormFile("fichiers", nom)
	if err != nil {
		t.Fatal(err)
	}
	partie.Write(contenu)
	formulaire.Close()

	request := httptest.NewRequest(http.MethodPost, mediaPath, corps)
	request.Header.Set("Content-Type", formulaire.FormDataContentType())
	if admin {
		request.Header.Set("Authorization", "Bearer valid-test-token")
	}
	response := httptest.NewRecorder()
	media(nil)(response, request)
	return response
}

func dossierMedia(t *testing.T) {
	t.Helper()
	racine := t.TempDir()
	t.Setenv("DATA_DIR", racine)
}

func TestImageUploadRequiresAdmin(t *testing.T) {
	testAuth(t)
	dossierMedia(t)
	if code := envoiImage(t, "photo.png", pngValide(), false).Code; code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", code)
	}
}

func TestImageUploadStoresTheFile(t *testing.T) {
	testAuth(t)
	dossierMedia(t)
	response := envoiImage(t, "photo.png", pngValide(), true)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), mediaPath+"/") {
		t.Fatalf("no url in the answer: %s", response.Body.String())
	}
	// Le nom d'origine ne doit pas servir de nom de fichier.
	if strings.Contains(response.Body.String(), `"url":"`+mediaPath+`/photo.png"`) {
		t.Fatal("the browser-supplied name became the file name")
	}
}

// Un fichier qui n'est pas une image doit être refusé sur ses octets, même
// quand son nom et son type annoncé disent le contraire.
func TestNonImageIsRefusedWhateverItsName(t *testing.T) {
	testAuth(t)
	dossierMedia(t)
	cas := map[string][]byte{
		"script déguisé en png": []byte("<?php system($_GET['c']); ?>"),
		"html déguisé en png":   []byte("<html><script>alert(1)</script></html>"),
		"svg":                   []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`),
		"fichier vide":          {},
	}
	for nom, contenu := range cas {
		response := envoiImage(t, "innocent.png", contenu, true)
		if response.Code != http.StatusUnsupportedMediaType {
			t.Errorf("%s : status = %d, want 415", nom, response.Code)
		}
	}
}

// Le nom fourni par le navigateur ne doit jamais désigner où écrire.
func TestTraversalFileNamesCannotEscape(t *testing.T) {
	testAuth(t)
	racine := t.TempDir()
	t.Setenv("DATA_DIR", racine)

	for _, nom := range []string{"../../evade.png", "..\\..\\evade.png", "/etc/evade.png"} {
		response := envoiImage(t, nom, pngValide(), true)
		if response.Code != http.StatusCreated {
			t.Fatalf("%s : status = %d, %s", nom, response.Code, response.Body.String())
		}
	}
	// Rien ne doit exister hors du dossier des médias.
	hors := 0
	filepath.Walk(racine, func(chemin string, infos os.FileInfo, err error) error {
		if err != nil || infos.IsDir() {
			return nil
		}
		if !strings.HasPrefix(chemin, filepath.Join(racine, "media")) {
			hors++
		}
		return nil
	})
	if hors != 0 {
		t.Fatalf("%d fichiers écrits hors du dossier des médias", hors)
	}
}

// La lecture ne doit pas permettre de remonter l'arborescence.
func TestServingCannotEscapeTheMediaDirectory(t *testing.T) {
	racine := t.TempDir()
	t.Setenv("DATA_DIR", racine)
	if err := os.MkdirAll(filepath.Join(racine, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Un fichier sensible, à côté du dossier des médias.
	if err := os.WriteFile(filepath.Join(racine, "secret.txt"), []byte("mot de passe"), 0o644); err != nil {
		t.Fatal(err)
	}

	for _, chemin := range []string{
		mediaPath + "/../secret.txt",
		mediaPath + "/../../secret.txt",
		mediaPath + "/..%2Fsecret.txt",
		mediaPath + "/a/../../secret.txt",
	} {
		request := httptest.NewRequest(http.MethodGet, chemin, nil)
		response := httptest.NewRecorder()
		media(nil)(response, request)
		if strings.Contains(response.Body.String(), "mot de passe") {
			t.Fatalf("%s a servi un fichier hors du dossier des médias", chemin)
		}
	}
}

func TestStoredImageIsServedBack(t *testing.T) {
	testAuth(t)
	dossierMedia(t)
	envoi := envoiImage(t, "photo.png", pngValide(), true)
	if envoi.Code != http.StatusCreated {
		t.Fatalf("upload status = %d", envoi.Code)
	}
	debut := strings.Index(envoi.Body.String(), mediaPath+"/")
	fin := strings.Index(envoi.Body.String()[debut:], `"`) + debut
	url := envoi.Body.String()[debut:fin]

	request := httptest.NewRequest(http.MethodGet, url, nil)
	response := httptest.NewRecorder()
	media(nil)(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("serving %s gave %d", url, response.Code)
	}
	if !bytes.Equal(response.Body.Bytes(), pngValide()) {
		t.Fatal("the served bytes differ from the stored ones")
	}
	if response.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Error("nosniff header missing: the browser could reinterpret the file")
	}
}
