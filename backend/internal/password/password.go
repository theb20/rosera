// Package password centralise le hachage des mots de passe du back-end.
//
// Clientes et administrateurs partagent désormais le même schéma: PBKDF2-
// HMAC-SHA256, 600 000 itérations, sel de 16 octets tiré au hasard pour
// chaque compte. Le nombre d'itérations est stocké à côté de l'empreinte,
// afin de pouvoir le relever plus tard sans invalider les comptes existants.
package password

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
)

const (
	// Iterations est la valeur recommandée par l'OWASP pour PBKDF2-HMAC-SHA256.
	Iterations = 600_000
	KeyLength  = 32
	SaltLength = 16

	// Un mot de passe court se devine; une règle de composition, elle, ne fait
	// que produire « Motdepasse1! ». La longueur est la seule exigence qui
	// résiste vraiment, alors c'est la seule posée ici.
	MinLength = 10
	MaxLength = 200
)

// Hash tire un sel neuf et renvoie l'empreinte et le sel, tous deux en
// hexadécimal, prêts à être stockés.
func Hash(motDePasse string) (hash, salt string, err error) {
	raw := make([]byte, SaltLength)
	if _, err := rand.Read(raw); err != nil {
		return "", "", err
	}
	key, err := pbkdf2.Key(sha256.New, motDePasse, raw, Iterations, KeyLength)
	if err != nil {
		return "", "", err
	}
	return hex.EncodeToString(key), hex.EncodeToString(raw), nil
}

// Verify recalcule l'empreinte et la compare en temps constant. Elle renvoie
// aussi l'empreinte calculée, ce qui permet à l'appelant de réécrire le
// stockage quand le nombre d'itérations a changé.
func Verify(motDePasse, salt string, iterations int, expected string) (ok bool, computed string, err error) {
	rawSalt, err := hex.DecodeString(salt)
	if err != nil {
		return false, "", err
	}
	if iterations <= 0 {
		iterations = Iterations
	}
	key, err := pbkdf2.Key(sha256.New, motDePasse, rawSalt, iterations, KeyLength)
	if err != nil {
		return false, "", err
	}
	computed = hex.EncodeToString(key)
	return subtle.ConstantTimeCompare([]byte(computed), []byte(expected)) == 1, computed, nil
}

// VerifyDummy effectue un calcul de rejet sur un compte inexistant. Sans lui,
// une adresse inconnue répondrait bien plus vite qu'une adresse connue, ce qui
// permettrait d'énumérer les comptes au chronomètre.
func VerifyDummy(motDePasse string) {
	_, _, _ = Verify(motDePasse, hex.EncodeToString(make([]byte, SaltLength)), Iterations,
		hex.EncodeToString(make([]byte, KeyLength)))
}
