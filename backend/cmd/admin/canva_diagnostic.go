package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

/*
 * Diagnostic de l'import Canva.
 *
 * Un import qui échoue ne disait jusqu'ici qu'une chose : « Canva n'a pas pu
 * fournir un export exploitable ». Six étapes se cachaient derrière ce
 * message, et rien ne permettait de savoir laquelle avait lâché — ni depuis le
 * back-office, ni depuis les journaux, qui ne gardaient qu'une ligne.
 *
 * Ce diagnostic rejoue la chaîne complète et rend l'état de chaque étape. Deux
 * choix comptent autant que le rapport lui-même :
 *
 *   - il s'exécute sur un contexte détaché de la requête. Fermer l'onglet
 *     tuait l'import en cours (« context canceled » dans les journaux, sans
 *     rien de plus) ; le diagnostic, lui, va au bout ;
 *   - le rapport est journalisé avant d'être renvoyé. Même si le navigateur
 *     abandonne, la trace reste lisible côté serveur.
 *
 * Il ne modifie rien : aucun modèle n'est enregistré, c'est une lecture.
 */

const canvaDiagnosticDuree = 90 * time.Second

type canvaEtapeDiagnostic struct {
	Etape   int    `json:"etape"`
	Libelle string `json:"libelle"`
	Etat    string `json:"etat"`
	Detail  string `json:"detail"`
	DureeMS int64  `json:"dureeMs"`
}

type canvaRapportDiagnostic struct {
	TemplateID string                 `json:"templateId"`
	DesignID   string                 `json:"designId"`
	Etapes     []canvaEtapeDiagnostic `json:"etapes"`
	Conclusion string                 `json:"conclusion"`
	Reussi     bool                   `json:"reussi"`
	ASuivre    string                 `json:"aSuivre"`
	// Fidelite dit ce que le nettoyage a retiré, et si c'était voulu.
	Fidelite *canvaFidelite `json:"fidelite,omitempty"`
	// Les deux HTML permettent la comparaison visuelle côte à côte dans le
	// back-office : c'est le seul moyen de voir un écart de rendu.
	ExportHTML string `json:"exportHtml,omitempty"`
	EmailHTML  string `json:"emailHtml,omitempty"`
}

// canvaDiagnosticMaxHTML borne ce que le rapport transporte : au-delà, la
// comparaison visuelle n'apporte plus rien et la réponse devient lourde.
const canvaDiagnosticMaxHTML = 400 * 1024

func tronquerHTML(valeur string) string {
	if len(valeur) <= canvaDiagnosticMaxHTML {
		return valeur
	}
	return valeur[:canvaDiagnosticMaxHTML] + "\n<!-- tronqué pour l’affichage -->"
}

// journal rend le rapport sur une ligne par étape, pour les journaux Railway.
func (r canvaRapportDiagnostic) journal() string {
	var b strings.Builder
	fmt.Fprintf(&b, "diagnostic Canva modèle=%s design=%s réussi=%t", r.TemplateID, r.DesignID, r.Reussi)
	for _, etape := range r.Etapes {
		fmt.Fprintf(&b, "\n  %d. [%s] %s (%d ms)", etape.Etape, etape.Etat, etape.Libelle, etape.DureeMS)
		if etape.Detail != "" {
			fmt.Fprintf(&b, " — %s", etape.Detail)
		}
	}
	if r.Fidelite != nil {
		fmt.Fprintf(&b, "\n  fidélité : %s", r.Fidelite.Resume)
		for _, perte := range r.Fidelite.AVerifier {
			fmt.Fprintf(&b, "\n    ! %s : %s", perte.Categorie, perte.Libelle)
		}
	}
	if r.Conclusion != "" {
		fmt.Fprintf(&b, "\n  → %s", r.Conclusion)
	}
	return b.String()
}

// executeur enchaîne les étapes et s'arrête à la première qui échoue.
type canvaDiagnosticExecuteur struct {
	rapport *canvaRapportDiagnostic
	arrete  bool
}

/*
 * etape exécute une étape et enregistre son issue.
 *
 * `action` rend un détail lisible et une erreur. Un détail est utile même
 * quand l'étape réussit : « 48 Ko reçus » ou « 7 calques convertis » disent
 * tout de suite si le contenu est plausible.
 */
func (e *canvaDiagnosticExecuteur) etape(libelle string, action func() (string, error)) {
	numero := len(e.rapport.Etapes) + 1
	if e.arrete {
		e.rapport.Etapes = append(e.rapport.Etapes, canvaEtapeDiagnostic{
			Etape: numero, Libelle: libelle, Etat: "ignore",
			Detail: "non exécutée : une étape précédente a échoué",
		})
		return
	}
	debut := time.Now()
	detail, err := action()
	duree := time.Since(debut).Milliseconds()
	if err != nil {
		e.arrete = true
		e.rapport.Etapes = append(e.rapport.Etapes, canvaEtapeDiagnostic{
			Etape: numero, Libelle: libelle, Etat: "echec",
			Detail: canvaDetailLisible(err), DureeMS: duree,
		})
		return
	}
	e.rapport.Etapes = append(e.rapport.Etapes, canvaEtapeDiagnostic{
		Etape: numero, Libelle: libelle, Etat: "ok", Detail: detail, DureeMS: duree,
	})
}

/*
 * canvaDetailLisible traduit une erreur technique en cause probable.
 *
 * C'est le cœur de l'intérêt du diagnostic : « HTTP 401 » n'aide personne,
 * « Canva refuse les identifiants » envoie directement au bon écran.
 */
func canvaDetailLisible(err error) string {
	var defaut *canvaLayoutError
	if errors.As(err, &defaut) {
		return "maquette non convertible — " + strings.Join(defaut.Problemes, " ; ")
	}
	switch {
	case errors.Is(err, errCanvaNotConfigured):
		return "les variables CANVA_* manquent ou sont invalides sur le serveur"
	case errors.Is(err, errCanvaNotConnected):
		return "aucun compte Canva n’est connecté ; utilisez « Connecter Canva »"
	case errors.Is(err, errCanvaReconnect):
		return "Canva a refusé le jeton. Si l’écran d’autorisation affiche « L’ID du client " +
			"n’est pas valide », c’est CANVA_CLIENT_ID qui ne correspond à aucune intégration " +
			"active dans le portail développeur Canva — recopiez l’ID et le secret de " +
			"l’intégration, puis reconnectez le compte : " + err.Error()
	case errors.Is(err, context.DeadlineExceeded):
		return "Canva n’a pas répondu dans le temps imparti"
	case errors.Is(err, context.Canceled):
		return "la requête a été interrompue avant la fin"
	}
	return err.Error()
}

// canvaDiagnosticHandler rejoue l'import sans rien enregistrer.
func canvaDiagnosticHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		record, err := loadEmailTemplate(r.Context(), db.DB, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if err != nil {
			log.Printf("load template for Canva diagnostic: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email template")
			return
		}

		// Détaché de la requête : fermer l'onglet ne doit plus effacer la
		// seule trace de ce qui s'est passé.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), canvaDiagnosticDuree)
		defer cancel()

		rapport := executerDiagnosticCanva(ctx, db, record)
		log.Print(rapport.journal())
		httpx.JSON(w, http.StatusOK, rapport)
	}
}

func executerDiagnosticCanva(ctx context.Context, db *database.DB, record EmailTemplateRecord) canvaRapportDiagnostic {
	rapport := canvaRapportDiagnostic{TemplateID: record.ID, DesignID: record.CanvaDesignID}
	executeur := &canvaDiagnosticExecuteur{rapport: &rapport}
	var exporte, converti string

	executeur.etape("Configuration du serveur", func() (string, error) {
		config, err := canvaConfiguration()
		if err != nil {
			return "", err
		}
		// Aucune valeur secrète n'est rendue : seulement de quoi repérer une
		// redirection qui ne correspond pas à celle déclarée chez Canva.
		return "variables présentes · redirection " + config.RedirectURI, nil
	})

	executeur.etape("Compte Canva connecté", func() (string, error) {
		var expiresAt string
		err := db.QueryRowContext(ctx,
			`SELECT expires_at FROM canva_connections WHERE id=1`).Scan(&expiresAt)
		if errors.Is(err, sql.ErrNoRows) {
			return "", errCanvaNotConnected
		}
		if err != nil {
			return "", err
		}
		expire, err := time.Parse(time.RFC3339, expiresAt)
		if err != nil {
			return "", fmt.Errorf("date d’expiration illisible en base : %w", err)
		}
		if reste := time.Until(expire); reste > 0 {
			return fmt.Sprintf("jeton valable encore %s", reste.Round(time.Minute)), nil
		}
		return "jeton expiré ; il sera rafraîchi à l’étape suivante", nil
	})

	executeur.etape("Jeton accepté par Canva", func() (string, error) {
		if _, err := canvaAccessToken(ctx, db); err != nil {
			return "", err
		}
		return "Canva accepte le jeton d’accès", nil
	})

	executeur.etape("Design lié au modèle", func() (string, error) {
		if strings.TrimSpace(record.CanvaDesignID) == "" {
			return "", errors.New("aucun design Canva n’est associé à ce modèle ; créez-le depuis l’onglet Canva")
		}
		return "design " + record.CanvaDesignID, nil
	})

	executeur.etape("Export HTML récupéré depuis Canva", func() (string, error) {
		html, err := exportCanvaEmailHTML(ctx, db, record.CanvaDesignID)
		if err != nil {
			return "", err
		}
		exporte = html
		return fmt.Sprintf("%d Ko reçus · %d calques positionnés détectés",
			len(html)/1024, strings.Count(html, "position:absolute")+strings.Count(html, "position: absolute")), nil
	})

	executeur.etape("Conversion en structure d’e-mail", func() (string, error) {
		etapes, err := convertirCanvaEmailHTML(exporte)
		if err != nil {
			return "", err
		}
		converti = etapes.Nettoye
		fidelite := analyserFideliteCanva(etapes)
		rapport.Fidelite = &fidelite
		rapport.ExportHTML = tronquerHTML(exporte)
		rapport.EmailHTML = tronquerHTML(etapes.Nettoye)
		return fmt.Sprintf("%d Ko produits · %d cellules de tableau · %s",
			len(etapes.Nettoye)/1024, strings.Count(etapes.Nettoye, "<td"), fidelite.Resume), nil
	})

	executeur.etape("Texte de repli extrait", func() (string, error) {
		texte, err := canvaHTMLToText(converti)
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(texte) == "" {
			return "", errors.New("le design ne contient aucun texte ; un e-mail doit avoir une version texte")
		}
		return fmt.Sprintf("%d caractères", len(strings.TrimSpace(texte))), nil
	})

	executeur.etape("Comparaison avec le modèle enregistré", func() (string, error) {
		switch {
		case record.HTMLContent == "":
			return "aucun HTML enregistré : le premier import reste à faire", nil
		case record.HTMLContent == converti:
			return "le modèle enregistré est déjà à jour", nil
		default:
			return fmt.Sprintf(
				"le modèle enregistré DIFFÈRE de ce que Canva renvoie aujourd’hui "+
					"(%d Ko enregistrés contre %d Ko convertis) — relancez l’import pour l’actualiser",
				len(record.HTMLContent)/1024, len(converti)/1024), nil
		}
	})

	rapport.Reussi = !executeur.arrete
	rapport.Conclusion, rapport.ASuivre = conclureDiagnosticCanva(rapport)
	return rapport
}

// conclureDiagnosticCanva résume le rapport et dit quoi faire ensuite.
func conclureDiagnosticCanva(rapport canvaRapportDiagnostic) (string, string) {
	for _, etape := range rapport.Etapes {
		if etape.Etat != "echec" {
			continue
		}
		return fmt.Sprintf("Blocage à l’étape %d — %s.", etape.Etape, etape.Libelle), etape.Detail
	}
	if rapport.Fidelite != nil && len(rapport.Fidelite.AVerifier) > 0 {
		return "La conversion aboutit, mais elle perd des éléments de la maquette.",
			"Regardez la liste « Pertes inattendues » ci-dessous : chaque ligne est un écart " +
				"réel entre le design Canva et l’e-mail produit."
	}
	for _, etape := range rapport.Etapes {
		if strings.Contains(etape.Detail, "DIFFÈRE") {
			return "La chaîne fonctionne, mais le modèle enregistré est périmé.",
				"Lancez « Importer depuis Canva » : tant que l’import n’a pas abouti, " +
					"l’aperçu et les e-mails continuent d’utiliser l’ancienne version."
		}
	}
	return "La chaîne d’import fonctionne de bout en bout.",
		"Le modèle enregistré correspond au design Canva actuel."
}
