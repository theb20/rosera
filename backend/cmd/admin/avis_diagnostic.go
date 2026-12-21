package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/kundello"
)

/*
 * Diagnostic de l'envoi des demandes d'avis.
 *
 * La file disait « kundello a répondu 500 » et s'arrêtait là. Un 500 au corps
 * vide ne dit pas quel champ dérange : il fallait essayer des variantes, à la
 * main, depuis le serveur, avec l'identifiant sous les yeux.
 *
 * Ce diagnostic le fait à notre place. Il vérifie d'abord ce qui ne coûte
 * rien — l'identifiant est-il présent, bien formé, accepté ? — puis il joue
 * des charges utiles successives, en ne changeant qu'une chose à la fois. La
 * première qui passe désigne le champ coupable.
 *
 * Trois précautions, parce qu'il parle à un service tiers :
 *
 *   - l'adresse de test vaut `essai@example.com` par défaut. `example.com`
 *     est un domaine réservé : personne ne peut y recevoir de courrier, donc
 *     aucune cliente réelle n'est sollicitée par un diagnostic ;
 *   - chaque étape emploie un numéro de commande unique, sinon la deuxième
 *     serait refusée comme doublon et on conclurait de travers ;
 *   - l'identifiant n'est jamais rendu, même partiellement. Le rapport dit
 *     s'il est bien formé, pas ce qu'il contient.
 *
 * Il ne touche ni à la file ni au statut d'une demande réelle, et emprunte la
 * même fonction d'appel que l'envoi : un diagnostic qui passerait par un autre
 * chemin ne prouverait rien sur l'envoi.
 */

const (
	avisDiagnosticDuree  = 60 * time.Second
	avisAdresseParDefaut = "essai@example.com"
)

type avisEtapeDiagnostic struct {
	Etape   int    `json:"etape"`
	Libelle string `json:"libelle"`
	Etat    string `json:"etat"`
	Detail  string `json:"detail"`
	Code    int    `json:"code,omitempty"`
	DureeMS int64  `json:"dureeMs"`
}

type avisRapportDiagnostic struct {
	Adresse    string                `json:"adresse"`
	Etapes     []avisEtapeDiagnostic `json:"etapes"`
	Conclusion string                `json:"conclusion"`
	ASuivre    string                `json:"aSuivre"`
	Reussi     bool                  `json:"reussi"`
}

func avisDiagnosticHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		var demande struct {
			Adresse string `json:"adresse"`
		}
		_ = lireCorps(r, &demande)
		adresse := strings.ToLower(strings.TrimSpace(demande.Adresse))
		if adresse == "" {
			adresse = avisAdresseParDefaut
		}
		if !strings.Contains(adresse, "@") {
			httpx.Error(w, http.StatusBadRequest, "adresse de test invalide")
			return
		}

		// Contexte détaché de la requête: fermer l'onglet ne doit pas couper
		// un diagnostic à mi-chemin et laisser un verdict partiel.
		ctx, arreter := context.WithTimeout(context.WithoutCancel(r.Context()), avisDiagnosticDuree)
		defer arreter()

		rapport := diagnostiquerAvis(ctx, kundello.ConfigurationDepuisEnv(), adresse)
		// Journalisé avant d'être rendu: même si le navigateur abandonne, la
		// trace reste lisible côté serveur.
		log.Printf("diagnostic avis: %s", rapport.Conclusion)
		httpx.JSON(w, http.StatusOK, rapport)
	}
}

func diagnostiquerAvis(ctx context.Context, config kundello.Configuration, adresse string) avisRapportDiagnostic {
	rapport := avisRapportDiagnostic{Adresse: adresse, Etapes: []avisEtapeDiagnostic{}}
	numero := 0
	ajouter := func(libelle, etat, detail string, code int, debut time.Time) {
		numero++
		rapport.Etapes = append(rapport.Etapes, avisEtapeDiagnostic{
			Etape: numero, Libelle: libelle, Etat: etat, Detail: detail, Code: code,
			DureeMS: time.Since(debut).Milliseconds(),
		})
	}

	// 1. L'identifiant est-il là ?
	debut := time.Now()
	if !config.Active() {
		ajouter("Identifiant configuré", "echec",
			"KUNDELLO_AUTH est absente du serveur. Rien ne peut être transmis tant qu’elle manque.", 0, debut)
		rapport.Conclusion = "Aucun identifiant Kundello n’est configuré."
		rapport.ASuivre = "Posez KUNDELLO_AUTH dans les variables du service, avec la valeur fournie par Kundello."
		return rapport
	}
	ajouter("Identifiant configuré", "ok", "KUNDELLO_AUTH est présente.", 0, debut)

	// 2. Est-il bien formé ? Vérifié sans jamais rendre sa valeur.
	debut = time.Now()
	if etat, detail := formeIdentifiant(config.Autorisation); etat != "ok" {
		ajouter("Forme de l’identifiant", etat, detail, 0, debut)
		rapport.Conclusion = "L’identifiant est mal formé."
		rapport.ASuivre = detail
		return rapport
	} else {
		ajouter("Forme de l’identifiant", "ok", detail, 0, debut)
	}

	// 3. Le service répond-il, et distingue-t-il l'absence d'identifiant ?
	//    Sans cette étape, un 500 pourrait venir d'un service en panne pour
	//    tout le monde, et on chercherait un coupable dans notre charge utile.
	debut = time.Now()
	codeSansJeton, _, err := kundello.Appeler(ctx,
		kundello.Configuration{URL: config.URL}, nil,
		map[string]string{"email": adresse, "order_id": referenceDiagnostic("joignable")})
	switch {
	case err != nil:
		ajouter("Service joignable", "echec", "Le service n’a pas répondu: "+err.Error(), 0, debut)
		rapport.Conclusion = "Le service Kundello est injoignable depuis le serveur."
		rapport.ASuivre = "Vérifiez la sortie réseau de l’hébergeur, puis réessayez."
		return rapport
	case codeSansJeton == http.StatusUnauthorized:
		ajouter("Service joignable", "ok",
			"Sans identifiant, le service répond 401 comme attendu.", codeSansJeton, debut)
	default:
		ajouter("Service joignable", "alerte",
			fmt.Sprintf("Sans identifiant, le service répond %d au lieu de 401. Ses réponses sont donc "+
				"difficiles à interpréter.", codeSansJeton), codeSansJeton, debut)
	}

	// 4 et suivantes: les variantes, une seule chose change à chaque fois.
	produitSansPhoto := `[{"sku":"diagnostic","name":"Produit de diagnostic"}]`
	produitAvecPhoto := `[{"sku":"diagnostic","name":"Produit de diagnostic","photo":"https://example.com/photo.jpg"}]`
	base := func(reference string) map[string]string {
		return map[string]string{
			"email":      adresse,
			"first_name": "Diagnostic",
			"last_name":  "ROSERA",
			"order_id":   referenceDiagnostic(reference),
		}
	}
	avec := func(champs map[string]string, cle, valeur string) map[string]string {
		champs[cle] = valeur
		return champs
	}

	variantes := []struct {
		libelle string
		champs  map[string]string
		verdict string
	}{
		{
			"Charge minimale (boutique seule)",
			base("minimal"),
			"Seule la demande d’avis boutique passe. Le champ `products` est ce qui dérange le service.",
		},
		{
			"Avec produits, sans photo — ce que la boutique envoie",
			avec(base("sans-photo"), "products", produitSansPhoto),
			"La charge réellement envoyée par la boutique est acceptée: la panne n’est pas dans sa forme.",
		},
		{
			"Avec produits et photo",
			avec(base("avec-photo"), "products", produitAvecPhoto),
			"Le champ `photo` est en réalité obligatoire, malgré la documentation qui le dit facultatif.",
		},
		{
			"Avec produits, photo et nps=0",
			avec(avec(base("avec-nps"), "products", produitAvecPhoto), "nps", "0"),
			"Le champ `nps` est en réalité obligatoire, malgré la documentation qui le dit facultatif.",
		},
	}

	premierSucces := ""
	for _, variante := range variantes {
		debut = time.Now()
		code, corps, err := kundello.Appeler(ctx, config, nil, variante.champs)
		switch {
		case err != nil:
			ajouter(variante.libelle, "echec", "Appel impossible: "+err.Error(), 0, debut)
		case code >= 200 && code < 300:
			ajouter(variante.libelle, "ok", "Acceptée par Kundello.", code, debut)
			if premierSucces == "" {
				premierSucces = variante.verdict
			}
		default:
			detail := fmt.Sprintf("Refusée: %d", code)
			if corps != "" {
				detail += " — " + corps
			} else {
				detail += " — réponse vide, le service ne dit pas pourquoi."
			}
			ajouter(variante.libelle, "echec", detail, code, debut)
		}
	}

	if premierSucces != "" {
		rapport.Reussi = true
		rapport.Conclusion = premierSucces
		rapport.ASuivre = "Alignez la charge envoyée par la boutique sur la première variante acceptée."
		return rapport
	}
	rapport.Conclusion = "Aucune variante n’est acceptée: l’identifiant passe, mais le service refuse toutes " +
		"les charges utiles, y compris la plus simple."
	rapport.ASuivre = "La panne est du côté de Kundello, ou liée à ce compte. Transmettez-leur ce rapport: " +
		"il montre que l’authentification réussit et que même un appel minimal échoue."
	return rapport
}

/*
 * formeIdentifiant dit si l'en-tête ressemble à ce que Kundello attend.
 *
 * Elle ne rend jamais la valeur, ni un extrait: un rapport affiché dans un
 * navigateur, copié dans un message de support, ne doit pas emporter le
 * secret avec lui. Elle ne rend que des constats.
 */
func formeIdentifiant(autorisation string) (string, string) {
	if !strings.HasPrefix(autorisation, "Basic ") {
		return "echec", "La valeur doit commencer par « Basic » suivi d’une espace, puis la chaîne fournie par Kundello."
	}
	brut := strings.TrimSpace(strings.TrimPrefix(autorisation, "Basic "))
	decode, err := base64.StdEncoding.DecodeString(brut)
	if err != nil {
		return "echec", "La partie après « Basic » n’est pas du base64 valide: la valeur a probablement été tronquée à la copie."
	}
	if !strings.Contains(string(decode), ":") {
		return "echec", "Une fois décodée, la valeur ne contient pas le séparateur « : » attendu entre l’identifiant et le secret."
	}
	return "ok", "Préfixe correct, décodage cohérent."
}

// referenceDiagnostic donne un numéro unique par essai: réemployer le même
// ferait refuser le second comme doublon, et on conclurait de travers.
func referenceDiagnostic(suffixe string) string {
	return fmt.Sprintf("DIAG-%d-%s", time.Now().UnixNano(), suffixe)
}
