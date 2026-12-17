package apercu

import (
	"os"
	"testing"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// TestEcrireApercu écrit le message rendu dans le dossier de travail, pour
// le regarder dans un navigateur. Ce n'est pas un contrôle : c'est l'œil.
func TestEcrireApercu(t *testing.T) {
	if os.Getenv("APERCU_MAIL") == "" {
		t.Skip("mettre APERCU_MAIL=1 pour écrire l'aperçu")
	}
	envoyeur := mailer.Nouveau(nil, mailer.Boutique{
		Nom:            "ROSERA",
		SiteURL:        "https://rosera.ci",
		AssetsURL:      valeurApercu("MAIL_ASSETS_URL", "."),
		Logo:           "/imgs/mail/logo.png",
		ContactEmail:   "bonjour@rosera.ci",
		ContactPhone:   "+225 07 00 11 22 33",
		AdressePostale: "Cocody Riviera 3, Abidjan, Côte d’Ivoire",
	}, mailer.Journal{}, []byte("apercu"))

	rendu, err := envoyeur.Rendre(mailer.Message{
		Cle: "apercu", Gabarit: "bienvenue", A: "awa@exemple.test",
		Objet: "Votre compte ROSERA est ouvert", Transactionnel: true,
		Donnees: mailer.DonneesBienvenue{
			Prenom: "Awa", ActionURL: "https://rosera.ci/compte", ActionLabel: "Voir mon espace",
			Titre:     "Bienvenue",
			SousTitre: "Votre espace est prêt. Vos commandes, vos favoris et vos informations de livraison vous y attendent, au même endroit.",
			Preheader: "Votre espace est ouvert : commandes, adresses et favoris au même endroit.",
			Image:     "/imgs/mail/accueil.jpg",
			Images: map[string]string{
				"univers":    "/imgs/mail/univers.jpg",
				"collection": "/imgs/mail/collection.jpg",
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile("/private/tmp/claude-501/s/399741479363/scratchpad/mail-bienvenue.html", []byte(rendu.HTML), 0o644)
	_ = os.WriteFile("/private/tmp/claude-501/s/399741479363/scratchpad/mail-bienvenue.txt", []byte(rendu.Texte), 0o644)
	t.Logf("objet: %s | html %d octets | texte %d octets", rendu.Objet, len(rendu.HTML), len(rendu.Texte))
}

// valeurApercu permet de viser le site réel : MAIL_ASSETS_URL=https://…
func valeurApercu(cle, defaut string) string {
	if v := os.Getenv(cle); v != "" {
		return v
	}
	return defaut
}
