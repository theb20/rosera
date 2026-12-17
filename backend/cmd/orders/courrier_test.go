package main

import (
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// commandeDessai bâtit une commande complète, prix confirmé.
func commandeDessai() Order {
	return Order{
		Number:        "ROS-1042",
		Status:        "confirmee",
		PricingStatus: "confirmed",
		Currency:      "XOF",
		Contact:       Contact{FirstName: "Awa", LastName: "Koné", Email: "awa@example.test", Phone: "+225 07 00 00 01"},
		ShippingAddress: &Address{
			Address: "Rue des Jardins, Cocody", City: "Abidjan", Landmark: "En face de la pharmacie",
		},
		ShippingMethod: &Method{ID: "domicile", Label: "Livraison à domicile"},
		PaymentMethod:  &Method{ID: "especes", Label: "Espèces à la livraison"},
		Items: []OrderItem{
			{ProductID: "p1", Name: "Eau de parfum Oud", Qty: 2, UnitPrice: 45000, VariantLabel: "50 ml"},
			{ProductID: "p2", Name: "Crème de jour", Qty: 1, UnitPrice: 12000, Shade: "Peaux sèches"},
		},
		Totals:   Totals{Subtotal: 102000, Shipping: 2000, Total: 104000},
		PlacedAt: time.Now(),
	}
}

// Chaque étape doit produire un message lisible, dans les deux versions, et
// porter ce qui permet à la cliente de s'y retrouver: son numéro, ses
// articles, son total.
func TestEveryOrderStageRendersBothVersions(t *testing.T) {
	envoyeur := mailer.Nouveau(nil, mailer.Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.ci", AssetsURL: "https://rosera.ci",
		ContactEmail: "bonjour@rosera.ci",
	}, mailer.Journal{}, nil)

	for statut, pas := range etapes {
		order := commandeDessai()
		order.Status = statut
		rendu, err := envoyeur.Rendre(mailer.Message{
			Gabarit: pas.gabarit, A: order.Contact.Email, Objet: pas.objet,
			Transactionnel: true, Donnees: donneesCommande(order, pas, ""),
		})
		if err != nil {
			t.Fatalf("rendu de %q: %v", pas.gabarit, err)
		}
		for version, corps := range map[string]string{"HTML": rendu.HTML, "texte": rendu.Texte} {
			for _, attendu := range []string{
				"ROS-1042",          // le numéro, partout
				"Eau de parfum Oud", // les articles
				"Crème de jour",
				"104 000 FCFA", // le total, au format de la boutique
				"Abidjan",      // l'adresse de livraison
				"Livraison à domicile",
			} {
				if !strings.Contains(corps, attendu) {
					t.Errorf("%s (%s) ne contient pas %q", pas.gabarit, version, attendu)
				}
			}
			if strings.Contains(corps, "{{") || strings.Contains(corps, "<no value>") {
				t.Errorf("%s (%s) laisse un reste de gabarit", pas.gabarit, version)
			}
		}
		if rendu.Texte == "" || !strings.HasSuffix(rendu.Texte, "\n") {
			t.Errorf("%s: version texte vide ou sans fin de ligne", pas.gabarit)
		}
	}
}

func TestConfirmedOrderEmailUsesEditorialLayoutAndBrandImage(t *testing.T) {
	order := commandeDessai()
	data := donneesCommande(order, etapes["confirmee"], "")
	if data.Image == "" {
		t.Fatal("la confirmation doit inclure son visuel de marque")
	}

	envoyeur := mailer.Nouveau(nil, mailer.Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.test", AssetsURL: "https://rosera.test",
		Logo: "/imgs/mail/logo.png",
	}, mailer.Journal{}, nil)
	rendu, err := envoyeur.Rendre(mailer.Message{
		Gabarit: "commande-confirmee", A: order.Contact.Email, Objet: "Votre commande est confirmée",
		Transactionnel: true, Donnees: data,
	})
	if err != nil {
		t.Fatal(err)
	}

	for _, attendu := range []string{
		`alt="ROSERA"`,
		`src="https://rosera.test/imgs/mail/collection.jpg"`,
		"Les prochaines étapes",
		"Préparation avec soin",
		"Accéder au suivi de commande",
		"Votre récapitulatif",
		"104 000 FCFA",
	} {
		if !strings.Contains(rendu.HTML, attendu) {
			t.Errorf("le courriel de confirmation ne contient pas %q", attendu)
		}
	}
}

// Tant que le prix n'est pas arrêté, aucun total ne doit être annoncé: un
// montant provisoire présenté comme une facture est pire qu'aucun montant.
func TestNoTotalIsAnnouncedBeforeThePriceIsSettled(t *testing.T) {
	envoyeur := mailer.Nouveau(nil, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://rosera.ci"}, mailer.Journal{}, nil)
	order := commandeDessai()
	order.PricingStatus = "awaiting_confirmation"
	pas := etapes["en-attente"]
	rendu, err := envoyeur.Rendre(mailer.Message{
		Gabarit: pas.gabarit, A: order.Contact.Email, Objet: pas.objet,
		Transactionnel: true, Donnees: donneesCommande(order, pas, ""),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, corps := range []string{rendu.HTML, rendu.Texte} {
		if strings.Contains(corps, "104 000") || strings.Contains(corps, "Total") {
			t.Error("un total est annoncé alors que le prix n'est pas confirmé")
		}
		// Les articles, eux, restent: la cliente doit pouvoir vérifier ce
		// qu'elle a demandé.
		if !strings.Contains(corps, "Eau de parfum Oud") {
			t.Error("les articles demandés ne sont pas rappelés")
		}
	}
}

// Une commande sans adresse e-mail ne doit pas faire échouer l'étape: elle a
// pu être prise au téléphone. Il n'y a simplement personne à qui écrire.
func TestAnOrderWithoutAnEmailQueuesNothing(t *testing.T) {
	order := commandeDessai()
	order.Contact.Email = "  "
	// Sans transaction: si la fonction tentait d'écrire, elle paniquerait.
	mettreEnFileEtape(t.Context(), nil, order, "confirmee", "")
}

// Un statut sans message ne doit rien produire, et surtout pas une erreur.
func TestAnUnknownStageQueuesNothing(t *testing.T) {
	mettreEnFileEtape(t.Context(), nil, commandeDessai(), "statut-inconnu", "")
}

// Le motif d'annulation doit arriver jusqu'à la cliente: une annulation
// sans raison est la plus mauvaise façon d'annuler.
func TestTheCancellationReasonReachesTheCustomer(t *testing.T) {
	envoyeur := mailer.Nouveau(nil, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://rosera.ci"}, mailer.Journal{}, nil)
	pas := etapes["annulee"]
	rendu, err := envoyeur.Rendre(mailer.Message{
		Gabarit: pas.gabarit, A: "awa@example.test", Objet: pas.objet, Transactionnel: true,
		Donnees: donneesCommande(commandeDessai(), pas, "Article indisponible chez le fournisseur."),
	})
	if err != nil {
		t.Fatal(err)
	}
	for version, corps := range map[string]string{"HTML": rendu.HTML, "texte": rendu.Texte} {
		if !strings.Contains(corps, "Article indisponible chez le fournisseur.") {
			t.Errorf("le motif d'annulation manque dans la version %s", version)
		}
	}
}
