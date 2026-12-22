package mailer

import (
	"bytes"
	"embed"
	"fmt"
	htmltemplate "html/template"
	"os"
	"strings"
	texttemplate "text/template"
)

//go:embed templates/*.html templates/*.txt
var gabarits embed.FS

// Boutique rassemble ce qui ne dépend pas du message : l'identité qui
// apparaît dans chaque e-mail.
//
// Les coordonnées peuvent être vides. Les gabarits les omettent alors
// plutôt que d'afficher un numéro inventé — c'est une information sur
// laquelle une cliente s'appuie.
type Boutique struct {
	Nom     string
	SiteURL string
	// Adresse publique de l'API, pour les liens qu'un webmail appelle
	// directement — le désabonnement en un clic, notamment. En
	// développement elle se confond avec le site, que Vite proxyfie ; en
	// production ce sont deux domaines, et un lien bâti sur le site
	// tomberait sur la page d'accueil de la boutique.
	APIURL string
	// Racine des images employées dans les messages. Une image d'e-mail doit
	// vivre sur une adresse publique et stable : un client de messagerie la
	// charge des semaines plus tard, depuis n'importe où.
	AssetsURL string
	// Logo de l'en-tête, relatif à AssetsURL ou absolu. Les clients de
	// messagerie n'affichent pas le SVG : c'est une image matricielle,
	// aplatie sur le fond de l'en-tête plutôt que transparente.
	Logo           string
	Expediteur     string // « ROSERA <bonjour@rosera.ci> »
	ContactEmail   string
	ContactPhone   string
	AdressePostale string
}

// contexte est ce que voient les gabarits.
type contexte struct {
	ShopName       string
	SiteURL        string
	Subject        string
	Preheader      string
	HeroTitle      string
	HeroSubtitle   string
	ActionURL      string
	ActionLabel    string
	FirstName      string
	ContactEmail   string
	ContactPhone   string
	PostalAddress  string
	UnsubscribeURL string
	LogoURL        string
	HeroImage      string
	// Visuels secondaires du message, adresses déjà absolues, rangés par
	// nom : « {{ index .Images "univers" }} ». Une clé absente rend la
	// chaîne vide, et le gabarit saute le bloc — mieux qu'un cadre brisé.
	Images        map[string]string
	Transactional bool
	// Données propres au message, pour les gabarits qui en demandent.
	Data any
}

// Rendu est un message mis en forme, prêt à être rangé en file.
type Rendu struct {
	Objet string
	HTML  string
	Texte string
}

// DonneesBienvenue alimente le gabarit d'inscription.
type DonneesBienvenue struct {
	Prenom      string
	ActionURL   string
	ActionLabel string
	Titre       string
	SousTitre   string
	Preheader   string
	// Chemin de l'image d'ouverture, relatif à MAIL_ASSETS_URL. Vide, le
	// bloc garde son seul dégradé : mieux vaut pas d'image qu'un cadre vide
	// chez qui les bloque.
	Image string
	// Visuels secondaires, par nom, chemins relatifs à MAIL_ASSETS_URL.
	Images map[string]string
}

// Rendre produit les deux versions du message, HTML et texte.
//
// Les deux, toujours : un e-mail sans version texte est noté comme suspect
// par les filtres, et illisible pour qui lit son courrier en texte brut.
func (e *Envoyeur) Rendre(message Message) (Rendu, error) {
	ctx, err := e.contexteMessage(message)
	if err != nil {
		return Rendu{}, err
	}

	enveloppe := message.Gabarit + "-layout.html"
	html, err := htmltemplate.New(enveloppe).ParseFS(gabarits,
		"templates/"+enveloppe, "templates/"+message.Gabarit+".html")
	if err != nil {
		return Rendu{}, fmt.Errorf("gabarit HTML %q: %w", message.Gabarit, err)
	}
	var corpsHTML bytes.Buffer
	if err := html.ExecuteTemplate(&corpsHTML, enveloppe, ctx); err != nil {
		return Rendu{}, fmt.Errorf("rendu HTML %q: %w", message.Gabarit, err)
	}

	texte, err := texttemplate.New(message.Gabarit+".txt").ParseFS(gabarits,
		"templates/"+message.Gabarit+".txt")
	if err != nil {
		return Rendu{}, fmt.Errorf("gabarit texte %q: %w", message.Gabarit, err)
	}
	var corpsTexte bytes.Buffer
	if err := texte.ExecuteTemplate(&corpsTexte, message.Gabarit+".txt", ctx); err != nil {
		return Rendu{}, fmt.Errorf("rendu texte %q: %w", message.Gabarit, err)
	}

	return Rendu{
		Objet: message.Objet,
		HTML:  corpsHTML.String(),
		Texte: strings.TrimSpace(corpsTexte.String()) + "\n",
	}, nil
}

func (e *Envoyeur) RendreCanva(message Message, htmlContent, textContent string) (Rendu, error) {
	ctx, err := e.contexteMessage(message)
	if err != nil {
		return Rendu{}, err
	}
	html, err := htmltemplate.New("canva-email").Parse(htmlContent)
	if err != nil {
		return Rendu{}, fmt.Errorf("parse Canva HTML for %q: %w", message.Gabarit, err)
	}
	var htmlBody bytes.Buffer
	if err := html.Execute(&htmlBody, ctx); err != nil {
		return Rendu{}, fmt.Errorf("render Canva HTML for %q: %w", message.Gabarit, err)
	}
	text, err := texttemplate.New("canva-email-text").Parse(textContent)
	if err != nil {
		return Rendu{}, fmt.Errorf("parse Canva text for %q: %w", message.Gabarit, err)
	}
	var textBody bytes.Buffer
	if err := text.Execute(&textBody, ctx); err != nil {
		return Rendu{}, fmt.Errorf("render Canva text for %q: %w", message.Gabarit, err)
	}
	if strings.TrimSpace(textBody.String()) == "" {
		return Rendu{}, fmt.Errorf("Canva text for %q is empty", message.Gabarit)
	}
	return Rendu{Objet: message.Objet, HTML: htmlBody.String(), Texte: strings.TrimSpace(textBody.String()) + "\n"}, nil
}

func (e *Envoyeur) contexteMessage(message Message) (contexte, error) {
	ctx := contexte{
		ShopName:      e.boutique.Nom,
		SiteURL:       strings.TrimRight(e.boutique.SiteURL, "/"),
		Subject:       message.Objet,
		ContactEmail:  e.boutique.ContactEmail,
		ContactPhone:  e.boutique.ContactPhone,
		PostalAddress: e.boutique.AdressePostale,
		LogoURL:       e.image(e.boutique.Logo),
		Transactional: message.Transactionnel,
		Data:          message.Donnees,
	}
	if !message.Transactionnel {
		ctx.UnsubscribeURL = e.LienDesabonnement(message.A)
	}

	switch donnees := message.Donnees.(type) {
	case DonneesBienvenue:
		ctx.FirstName = donnees.Prenom
		ctx.ActionURL = donnees.ActionURL
		ctx.ActionLabel = donnees.ActionLabel
		ctx.HeroTitle = donnees.Titre
		ctx.HeroSubtitle = donnees.SousTitre
		ctx.Preheader = donnees.Preheader
		ctx.HeroImage = e.image(donnees.Image)
		ctx.Images = e.images(donnees.Images)
	case DonneesCommande:
		ctx.FirstName = donnees.Prenom
		ctx.HeroTitle = donnees.Titre
		ctx.HeroSubtitle = donnees.SousTitre
		ctx.Preheader = donnees.Preheader
		ctx.ActionURL = donnees.ActionURL
		ctx.ActionLabel = donnees.ActionLabel
		ctx.HeroImage = e.image(donnees.Image)
	case DonneesAvis:
		ctx.FirstName = donnees.Prenom
		ctx.HeroTitle = donnees.Titre
		ctx.HeroSubtitle = donnees.SousTitre
		ctx.Preheader = donnees.Preheader
		ctx.ActionURL = donnees.ActionURL
		ctx.ActionLabel = donnees.ActionLabel
	case DonneesCatalogueMarchand:
		ctx.FirstName = donnees.Nom
		ctx.HeroTitle = donnees.Titre
		ctx.HeroSubtitle = donnees.SousTitre
		ctx.Preheader = donnees.Preheader
		ctx.ActionURL = donnees.ActionURL
		ctx.ActionLabel = donnees.ActionLabel
	case DonneesSecurite:
		ctx.FirstName = donnees.Prenom
		ctx.HeroTitle = donnees.Titre
		ctx.HeroSubtitle = donnees.SousTitre
		ctx.Preheader = donnees.Preheader
		ctx.ActionURL = donnees.ActionURL
		ctx.ActionLabel = donnees.ActionLabel
	case nil:
	default:
		return contexte{}, fmt.Errorf("données inattendues pour le gabarit %q", message.Gabarit)
	}
	if ctx.Preheader == "" {
		ctx.Preheader = message.Objet
	}
	return ctx, nil
}

// BoutiqueDepuisEnv lit l'identité de la boutique dans l'environnement.
func BoutiqueDepuisEnv() Boutique {
	return Boutique{
		Nom:            valeur("SHOP_NAME", "ROSERA"),
		SiteURL:        valeur("SHOP_URL", "https://rosera-by-skignas.web.app"),
		APIURL:         valeur("MAIL_API_URL", valeur("SHOP_URL", "https://rosera-by-skignas.web.app")),
		AssetsURL:      valeur("MAIL_ASSETS_URL", valeur("SHOP_URL", "https://rosera-by-skignas.web.app")),
		Logo:           valeur("MAIL_LOGO", "/imgs/mail/logo.png"),
		Expediteur:     valeur("MAIL_FROM", "ROSERA <onboarding@resend.dev>"),
		ContactEmail:   os.Getenv("SHOP_CONTACT_EMAIL"),
		ContactPhone:   os.Getenv("SHOP_CONTACT_PHONE"),
		AdressePostale: os.Getenv("SHOP_POSTAL_ADDRESS"),
	}
}

func valeur(cle, defaut string) string {
	if v := strings.TrimSpace(os.Getenv(cle)); v != "" {
		return v
	}
	return defaut
}

// image rend l'adresse absolue d'un visuel de message.
func (e *Envoyeur) image(chemin string) string {
	chemin = strings.TrimSpace(chemin)
	if chemin == "" {
		return ""
	}
	if strings.HasPrefix(chemin, "http://") || strings.HasPrefix(chemin, "https://") {
		return chemin
	}
	return strings.TrimRight(e.boutique.AssetsURL, "/") + "/" + strings.TrimLeft(chemin, "/")
}

// images rend absolue chaque adresse d'un lot de visuels.
func (e *Envoyeur) images(chemins map[string]string) map[string]string {
	if len(chemins) == 0 {
		return nil
	}
	absolues := make(map[string]string, len(chemins))
	for nom, chemin := range chemins {
		absolues[nom] = e.image(chemin)
	}
	return absolues
}
