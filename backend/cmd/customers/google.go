package main

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

/*
Vérification d'un jeton d'identité Firebase.

La boutique envoie le jeton que Firebase lui a remis après la connexion Google.
Ce jeton ne vaut rien tant qu'il n'est pas vérifié ici: un jeton se fabrique,
et croire sur parole celui que le navigateur présente reviendrait à laisser
entrer qui prétend être qui il veut. Tout se joue donc côté serveur.

La vérification est écrite à la main plutôt qu'en ajoutant le SDK Admin, qui
tirerait une centaine de dépendances pour cette seule tâche. Elle suit à la
lettre les règles publiées par Firebase:

  - en-tête: alg = RS256, et un kid qui désigne un certificat connu de Google;
  - signature RSA-SHA256 valide sur « en-tête.charge »;
  - exp dans le futur, iat et auth_time dans le passé;
  - aud = identifiant du projet;
  - iss = https://securetoken.google.com/<identifiant du projet>;
  - sub non vide.

Omettre l'une d'elles suffit à ouvrir la porte: un jeton signé pour un autre
projet, ou expiré, passerait.
*/

const (
	googleCertsURL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
	// Tolérance d'horloge: les serveurs ne sont jamais exactement à l'heure,
	// et un refus pour une seconde d'écart serait incompréhensible.
	clockSkew = 2 * time.Minute
)

// identite est ce que le jeton apprend sur la personne connectée.
type identite struct {
	Subject       string
	Email         string
	EmailVerified bool
	Name          string
	Provider      string
}

type certCache struct {
	// url est l'endroit où recharger le trousseau. C'est un champ, et non une
	// constante lue au fond de l'appel, pour qu'un test puisse viser son
	// propre serveur: sans cela, vérifier un jeton en test partirait chercher
	// les vrais certificats de Google sur le réseau.
	url     string
	mu      sync.Mutex
	certs   map[string]*rsa.PublicKey
	expires time.Time
}

func newCertCache(url string) *certCache {
	return &certCache{url: url, certs: make(map[string]*rsa.PublicKey)}
}

// cle rend la clé publique correspondant au kid, en rechargeant le trousseau
// de Google quand il a expiré. Google fait tourner ses certificats: les figer
// au démarrage ferait tomber la connexion quelques jours plus tard.
func (c *certCache) cle(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	c.mu.Lock()
	if key, ok := c.certs[kid]; ok && time.Now().Before(c.expires) {
		c.mu.Unlock()
		return key, nil
	}
	c.mu.Unlock()

	certs, expires, err := fetchGoogleCertsFrom(ctx, c.url)
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	c.certs = certs
	c.expires = expires
	key, ok := certs[kid]
	c.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("unknown signing key %q", kid)
	}
	return key, nil
}

func fetchGoogleCertsFrom(ctx context.Context, url string) (map[string]*rsa.PublicKey, time.Time, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, time.Time{}, err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("contact google certificates: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, time.Time{}, fmt.Errorf("google certificates returned %d", response.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return nil, time.Time{}, err
	}
	var encoded map[string]string
	if err := json.Unmarshal(raw, &encoded); err != nil {
		return nil, time.Time{}, fmt.Errorf("decode google certificates: %w", err)
	}

	certs := make(map[string]*rsa.PublicKey, len(encoded))
	for kid, pemText := range encoded {
		block, _ := pem.Decode([]byte(pemText))
		if block == nil {
			continue
		}
		certificate, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}
		if key, ok := certificate.PublicKey.(*rsa.PublicKey); ok {
			certs[kid] = key
		}
	}
	if len(certs) == 0 {
		return nil, time.Time{}, errors.New("no usable google certificate")
	}
	// La durée de vie annoncée par Google est lue dans Cache-Control; à défaut,
	// une heure, assez court pour suivre la rotation.
	expires := time.Now().Add(time.Hour)
	if maxAge := cacheMaxAge(response.Header.Get("Cache-Control")); maxAge > 0 {
		expires = time.Now().Add(maxAge)
	}
	return certs, expires, nil
}

func cacheMaxAge(header string) time.Duration {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if !strings.HasPrefix(part, "max-age=") {
			continue
		}
		var seconds int
		if _, err := fmt.Sscanf(part, "max-age=%d", &seconds); err == nil && seconds > 0 {
			return time.Duration(seconds) * time.Second
		}
	}
	return 0
}

// verifierJeton applique toutes les règles. Il rend une erreur dès que l'une
// échoue, sans dire laquelle à l'appelant: la boutique n'a pas à savoir si le
// jeton est expiré ou destiné à un autre projet.
func verifierJeton(ctx context.Context, certs *certCache, projectID, token string) (identite, error) {
	var vide identite
	if projectID == "" {
		return vide, errors.New("no firebase project configured")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return vide, errors.New("malformed token")
	}

	headerRaw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return vide, errors.New("malformed token header")
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := json.Unmarshal(headerRaw, &header); err != nil {
		return vide, errors.New("malformed token header")
	}
	// « alg: none » et les algorithmes symétriques sont la faille classique des
	// vérifications de jetons: seul RS256 est accepté, sans négociation.
	if header.Alg != "RS256" || header.Kid == "" {
		return vide, errors.New("unexpected token algorithm")
	}

	payloadRaw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return vide, errors.New("malformed token payload")
	}
	var claims struct {
		Issuer        string `json:"iss"`
		Audience      string `json:"aud"`
		Subject       string `json:"sub"`
		Expiry        int64  `json:"exp"`
		IssuedAt      int64  `json:"iat"`
		AuthTime      int64  `json:"auth_time"`
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
		Name          string `json:"name"`
		Firebase      struct {
			SignInProvider string `json:"sign_in_provider"`
		} `json:"firebase"`
	}
	if err := json.Unmarshal(payloadRaw, &claims); err != nil {
		return vide, errors.New("malformed token payload")
	}

	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return vide, errors.New("malformed token signature")
	}
	key, err := certs.cle(ctx, header.Kid)
	if err != nil {
		return vide, err
	}
	digest := sha256Sum(parts[0] + "." + parts[1])
	if err := rsa.VerifyPKCS1v15(key, crypto.SHA256, digest, signature); err != nil {
		return vide, errors.New("invalid token signature")
	}

	now := time.Now()
	if claims.Audience != projectID {
		return vide, errors.New("token issued for another project")
	}
	if claims.Issuer != "https://securetoken.google.com/"+projectID {
		return vide, errors.New("unexpected token issuer")
	}
	if claims.Subject == "" {
		return vide, errors.New("token without subject")
	}
	if claims.Expiry <= 0 || now.After(time.Unix(claims.Expiry, 0).Add(clockSkew)) {
		return vide, errors.New("expired token")
	}
	if claims.IssuedAt <= 0 || now.Add(clockSkew).Before(time.Unix(claims.IssuedAt, 0)) {
		return vide, errors.New("token issued in the future")
	}
	if claims.AuthTime > 0 && now.Add(clockSkew).Before(time.Unix(claims.AuthTime, 0)) {
		return vide, errors.New("token authenticated in the future")
	}

	return identite{
		Subject:       claims.Subject,
		Email:         strings.ToLower(strings.TrimSpace(claims.Email)),
		EmailVerified: claims.EmailVerified,
		Name:          strings.TrimSpace(claims.Name),
		Provider:      claims.Firebase.SignInProvider,
	}, nil
}

func sha256Sum(value string) []byte {
	sum := sha256.Sum256([]byte(value))
	return sum[:]
}
