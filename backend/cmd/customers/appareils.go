package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/http"
	"strings"
	"time"
)

// Reconnaissance des appareils, au seul service de l'avis de connexion.
//
// Le but est étroit, et il faut s'y tenir : prévenir une cliente qu'on
// vient d'entrer dans son compte depuis un endroit qu'elle n'a jamais
// utilisé. Avec l'avis de changement de mot de passe, c'est son seul moyen
// de s'apercevoir d'un vol de compte.
//
// Ce n'est pas une mesure de sécurité, et il ne faut pas lui demander de
// l'être : une empreinte se contrefait en changeant un en-tête. Rien ici
// ne bloque, ne note ni ne décide — on prévient, c'est tout. Un dispositif
// qui refuserait une connexion sur cette base enfermerait dehors des
// clientes légitimes qui ont simplement changé de navigateur.
//
// Et ce n'est pas du pistage : l'empreinte est salée avec l'identifiant de
// la cliente, donc une même machine n'est pas reconnaissable d'un compte à
// l'autre, et rien n'en sort jamais — ni vers un écran, ni vers un tiers.

// empreinteAppareil réduit une requête à une empreinte stable.
//
// L'agent utilisateur et le début de l'adresse réseau, rien de plus. Le
// réseau entier changerait à chaque bascule entre Wi-Fi et données
// mobiles, et chaque trajet en taxi deviendrait une alerte : on ne garde
// donc que le préfixe, qui bouge rarement.
func empreinteAppareil(r *http.Request, clientID string) (empreinte, etiquette string) {
	agent := strings.TrimSpace(r.UserAgent())
	somme := sha256.Sum256([]byte(clientID + "\x00" + agent + "\x00" + prefixeReseau(r)))
	return hex.EncodeToString(somme[:]), etiquetteAppareil(agent)
}

// prefixeReseau rend les deux premiers groupes de l'adresse.
func prefixeReseau(r *http.Request) string {
	adresse := adresseAppelante(r)
	if strings.Contains(adresse, ":") {
		// IPv6: les quatre premiers groupes désignent le réseau.
		groupes := strings.Split(adresse, ":")
		if len(groupes) > 4 {
			groupes = groupes[:4]
		}
		return strings.Join(groupes, ":")
	}
	groupes := strings.Split(adresse, ".")
	if len(groupes) > 2 {
		groupes = groupes[:2]
	}
	return strings.Join(groupes, ".")
}

// etiquetteAppareil rend un nom que la cliente puisse reconnaître.
//
// « Chrome sur Android », et rien d'autre : ni numéro de version, ni
// adresse réseau, ni ville. Un numéro de version ne l'aiderait pas à
// reconnaître son téléphone, et renseignerait quiconque lit sa boîte.
func etiquetteAppareil(agent string) string {
	if strings.TrimSpace(agent) == "" {
		return "Appareil inconnu"
	}
	navigateur := "Un navigateur"
	switch {
	// L'ordre compte : Edge et Opera se présentent aussi comme Chrome, et
	// Chrome comme Safari. Le plus spécifique d'abord.
	case strings.Contains(agent, "Edg/"):
		navigateur = "Edge"
	case strings.Contains(agent, "OPR/"), strings.Contains(agent, "Opera"):
		navigateur = "Opera"
	case strings.Contains(agent, "Firefox"):
		navigateur = "Firefox"
	case strings.Contains(agent, "Chrome"):
		navigateur = "Chrome"
	case strings.Contains(agent, "Safari"):
		navigateur = "Safari"
	}
	systeme := ""
	switch {
	case strings.Contains(agent, "Android"):
		systeme = "Android"
	case strings.Contains(agent, "iPhone"):
		systeme = "iPhone"
	case strings.Contains(agent, "iPad"):
		systeme = "iPad"
	case strings.Contains(agent, "Windows"):
		systeme = "Windows"
	case strings.Contains(agent, "Mac OS X"), strings.Contains(agent, "Macintosh"):
		systeme = "Mac"
	case strings.Contains(agent, "Linux"):
		systeme = "Linux"
	}
	if systeme == "" {
		return navigateur
	}
	return navigateur + " sur " + systeme
}

// noterAppareil enregistre l'appareil et dit s'il était inconnu.
//
// Le tout premier appareil d'un compte ne compte jamais comme nouveau :
// c'est celui avec lequel on vient de créer le compte ou de se connecter
// pour la première fois, et prévenir quelqu'un de sa propre arrivée
// n'apprend rien tout en usant l'attention qu'on voudra avoir le jour où
// l'alerte comptera.
func noterAppareil(ctx context.Context, tx *sql.Tx, clientID, empreinte, etiquette string,
	maintenant time.Time) (nouveau bool, err error) {

	var connus, celuiCi int
	if err := tx.QueryRowContext(ctx,
		`SELECT count(*), COALESCE(sum(device_hash=?),0) FROM customer_devices WHERE customer_id=?`,
		empreinte, clientID).Scan(&connus, &celuiCi); err != nil {
		return false, err
	}
	horodate := maintenant.UTC().Format(time.RFC3339Nano)
	if _, err := tx.ExecContext(ctx, `INSERT INTO customer_devices
		(customer_id,device_hash,device_label,first_seen_at,last_seen_at) VALUES(?,?,?,?,?)
		ON CONFLICT(customer_id,device_hash) DO UPDATE SET last_seen_at=excluded.last_seen_at,
		device_label=excluded.device_label`,
		clientID, empreinte, etiquette, horodate, horodate); err != nil {
		return false, err
	}
	return connus > 0 && celuiCi == 0, nil
}
