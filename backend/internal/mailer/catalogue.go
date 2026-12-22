package mailer

import (
	"fmt"
	"io/fs"
	"sort"
	"strings"
)

// GabaritCatalogue décrit un gabarit transactionnel embarqué dans les services.
type GabaritCatalogue struct {
	ID                   string            `json:"id"`
	Categorie            string            `json:"category"`
	Declencheur          string            `json:"trigger"`
	Destinataire         string            `json:"recipient"`
	Objet                string            `json:"subject"`
	FichierHTML          string            `json:"htmlFile"`
	FichierTexte         string            `json:"textFile"`
	MiseEnPage           string            `json:"layoutFile"`
	VariablesDisponibles []VariableGabarit `json:"availableVariables"`
}

type VariableGabarit struct {
	Tag         string `json:"tag"`
	Description string `json:"description"`
}

// CatalogueGabarits retourne les e-mails réellement embarqués, avec leurs
// fichiers HTML, texte et mise en page. Les métadonnées métier viennent des
// points d'envoi qui déterminent les sujets et destinataires.
func CatalogueGabarits() ([]GabaritCatalogue, error) {
	items := []GabaritCatalogue{
		{ID: "bienvenue", Categorie: "Compte", Declencheur: "Création réussie d’un compte client", Destinataire: "Adresse du nouveau compte", Objet: "Votre compte {nom de la boutique} est ouvert"},
		{ID: "mot-de-passe-oublie", Categorie: "Sécurité du compte", Declencheur: "Demande de réinitialisation du mot de passe", Destinataire: "Adresse du compte concerné", Objet: "Réinitialiser votre mot de passe {nom de la boutique}"},
		{ID: "mot-de-passe-modifie", Categorie: "Sécurité du compte", Declencheur: "Mot de passe modifié", Destinataire: "Adresse du compte", Objet: "Votre mot de passe a été modifié"},
		{ID: "compte-bloque", Categorie: "Sécurité du compte", Declencheur: "Compte suspendu par l’administration", Destinataire: "Adresse du compte", Objet: "Votre compte a été suspendu"},
		{ID: "compte-reactive", Categorie: "Sécurité du compte", Declencheur: "Compte réactivé par l’administration", Destinataire: "Adresse du compte", Objet: "Votre compte est de nouveau actif"},
		{ID: "email-modifie", Categorie: "Sécurité du compte", Declencheur: "Adresse du compte modifiée", Destinataire: "Ancienne adresse du compte", Objet: "L’adresse de votre compte a été modifiée"},
		{ID: "connexion-nouvel-appareil", Categorie: "Sécurité du compte", Declencheur: "Connexion depuis un nouvel appareil", Destinataire: "Adresse du compte", Objet: "Nouvelle connexion à votre compte"},
		{ID: "commande-en-attente", Categorie: "Commande", Declencheur: "Commande enregistrée en attente de confirmation", Destinataire: "Adresse fournie pour la commande", Objet: "Nous avons reçu votre commande — {numéro de commande}"},
		{ID: "commande-confirmee", Categorie: "Commande", Declencheur: "Commande confirmée", Destinataire: "Adresse fournie pour la commande", Objet: "Votre commande est confirmée — {numéro de commande}"},
		{ID: "commande-expediee", Categorie: "Commande", Declencheur: "Commande marquée comme expédiée", Destinataire: "Adresse fournie pour la commande", Objet: "Votre commande est partie — {numéro de commande}"},
		{ID: "commande-livree", Categorie: "Commande", Declencheur: "Commande marquée comme livrée", Destinataire: "Adresse fournie pour la commande", Objet: "Votre commande est livrée — {numéro de commande}"},
		{ID: "commande-annulee", Categorie: "Commande", Declencheur: "Commande annulée", Destinataire: "Adresse fournie pour la commande", Objet: "Votre commande a été annulée — {numéro de commande}"},
		{ID: "paiement-confirme", Categorie: "Paiement", Declencheur: "Paiement total ou acompte enregistré comme reçu", Destinataire: "Adresse fournie pour la commande", Objet: "Votre paiement est bien reçu ou votre acompte est bien reçu — {numéro de commande}"},
		{ID: "paiement-echoue", Categorie: "Paiement", Declencheur: "Paiement marqué comme échoué", Destinataire: "Adresse fournie pour la commande", Objet: "Votre paiement n’a pas abouti — {numéro de commande}"},
		{ID: "remboursement-emis", Categorie: "Remboursement", Declencheur: "Remboursement total émis", Destinataire: "Adresse fournie pour la commande", Objet: "Votre remboursement est émis — {numéro de commande}"},
		{ID: "remboursement-partiel", Categorie: "Remboursement", Declencheur: "Remboursement partiel émis", Destinataire: "Adresse fournie pour la commande", Objet: "Un remboursement partiel vous a été émis — {numéro de commande}"},
		{ID: "avis-publie", Categorie: "Avis produit", Declencheur: "Avis approuvé et publié", Destinataire: "Adresse associée à l’avis", Objet: "Votre avis est en ligne"},
		{ID: "avis-refuse", Categorie: "Avis produit", Declencheur: "Avis refusé lors de la modération", Destinataire: "Adresse associée à l’avis", Objet: "Votre avis n’a pas été publié"},
		{ID: "catalogue-marchand-refuse", Categorie: "Catalogue marchand", Declencheur: "Révision de catalogue refusée lors du contrôle", Destinataire: "Adresse du compte marchand", Objet: "Votre catalogue n’a pas été validé — version {numéro}"},
		{ID: "catalogue-marchand-publie", Categorie: "Catalogue marchand", Declencheur: "Révision de catalogue publiée sur la boutique", Destinataire: "Adresse du compte marchand", Objet: "Votre catalogue est en ligne — version {numéro}"},
	}

	declares := make(map[string]struct{}, len(items))
	for i := range items {
		item := &items[i]
		declares[item.ID] = struct{}{}
		item.FichierHTML = item.ID + ".html"
		item.FichierTexte = item.ID + ".txt"
		item.MiseEnPage = item.ID + "-layout.html"
		item.VariablesDisponibles = variablesPourGabarit(item.ID)
		for _, path := range []string{
			"templates/" + item.FichierHTML,
			"templates/" + item.FichierTexte,
			"templates/" + item.MiseEnPage,
		} {
			if _, err := fs.Stat(gabarits, path); err != nil {
				return nil, fmt.Errorf("fichier de gabarit manquant %q: %w", path, err)
			}
		}
	}

	files, err := fs.ReadDir(gabarits, "templates")
	if err != nil {
		return nil, fmt.Errorf("lire les gabarits embarqués: %w", err)
	}
	for _, file := range files {
		name := file.Name()
		if strings.HasSuffix(name, ".html") && !strings.HasSuffix(name, "-layout.html") {
			id := strings.TrimSuffix(name, ".html")
			if _, declared := declares[id]; !declared {
				return nil, fmt.Errorf("gabarit HTML %q absent du catalogue", name)
			}
		}
		if strings.HasSuffix(name, ".txt") {
			id := strings.TrimSuffix(name, ".txt")
			if _, declared := declares[id]; !declared {
				return nil, fmt.Errorf("gabarit texte %q absent du catalogue", name)
			}
		}
	}

	// L'ordre d'affichage est stable entre les chargements et les exports.
	sort.Slice(items, func(i, j int) bool {
		if items[i].Categorie == items[j].Categorie {
			return items[i].ID < items[j].ID
		}
		return strings.Compare(items[i].Categorie, items[j].Categorie) < 0
	})
	return items, nil
}

func variablesPourGabarit(id string) []VariableGabarit {
	var specifique []VariableGabarit
	switch {
	case id == "bienvenue":
		specifique = []VariableGabarit{
			{Tag: "{{.Data.Prenom}}", Description: "Prénom transmis au message."},
			{Tag: "{{.Data.Titre}}", Description: "Titre d’accueil."},
			{Tag: "{{.Data.SousTitre}}", Description: "Sous-titre d’accueil."},
			{Tag: "{{.Data.Preheader}}", Description: "Texte d’aperçu affiché par la messagerie."},
			{Tag: "{{.Data.ActionURL}}", Description: "Lien d’action du message."},
			{Tag: "{{.Data.ActionLabel}}", Description: "Libellé du bouton d’action."},
			{Tag: "{{.Data.Image}}", Description: "Image principale facultative."},
			{Tag: "{{index .Images \"univers\"}}", Description: "Image secondaire par nom, lorsqu’elle est fournie."},
		}
	case strings.HasPrefix(id, "commande-"), strings.HasPrefix(id, "paiement-"), strings.HasPrefix(id, "remboursement-"):
		specifique = []VariableGabarit{
			{Tag: "{{.Data.Numero}}", Description: "Numéro de commande."},
			{Tag: "{{.Data.Prenom}}", Description: "Prénom transmis avec la commande."},
			{Tag: "{{.Data.Titre}}", Description: "Titre de l’e-mail."},
			{Tag: "{{.Data.SousTitre}}", Description: "Sous-titre de l’e-mail."},
			{Tag: "{{.Data.Preheader}}", Description: "Texte d’aperçu affiché par la messagerie."},
			{Tag: "{{.Data.Message}}", Description: "Texte principal propre à l’étape."},
			{Tag: "{{.Data.Lignes}}", Description: "Articles; chaque ligne expose Nom, Variante, Quantite, PrixUnitaire et Total."},
			{Tag: "{{.Data.Totaux}}", Description: "Totaux; chaque ligne expose Libelle, Valeur et Fort."},
			{Tag: "{{.Data.Adresse}}", Description: "Lignes de l’adresse de livraison."},
			{Tag: "{{.Data.ModeLivraison}}", Description: "Mode de livraison choisi."},
			{Tag: "{{.Data.ModePaiement}}", Description: "Mode de paiement choisi."},
			{Tag: "{{.Data.Transporteur}}", Description: "Transporteur du colis, si renseigné."},
			{Tag: "{{.Data.NumeroSuivi}}", Description: "Numéro de suivi, si renseigné."},
			{Tag: "{{.Data.SuiviURL}}", Description: "Lien de suivi, si renseigné."},
			{Tag: "{{.Data.Motif}}", Description: "Motif fourni pour l’annulation, l’échec ou le remboursement."},
			{Tag: "{{.Data.ActionURL}}", Description: "Lien d’action ou de suivi de commande."},
			{Tag: "{{.Data.ActionLabel}}", Description: "Libellé du bouton d’action."},
			{Tag: "{{.Data.Image}}", Description: "Image principale facultative."},
		}
	case strings.HasPrefix(id, "catalogue-marchand-"):
		specifique = []VariableGabarit{
			{Tag: "{{.Data.Nom}}", Description: "Nom de l’enseigne marchande."},
			{Tag: "{{.Data.Titre}}", Description: "Titre de l’e-mail."},
			{Tag: "{{.Data.SousTitre}}", Description: "Sous-titre de l’e-mail."},
			{Tag: "{{.Data.Preheader}}", Description: "Texte d’aperçu affiché par la messagerie."},
			{Tag: "{{.Data.Message}}", Description: "Message de décision."},
			{Tag: "{{.Data.Version}}", Description: "Numéro de la version de catalogue concernée."},
			{Tag: "{{.Data.Motif}}", Description: "Note de contrôle justifiant le refus, le cas échéant."},
			{Tag: "{{.Data.Produits}}", Description: "Nombre de produits publiés, le cas échéant."},
			{Tag: "{{.Data.ActionURL}}", Description: "Lien vers le portail marchand."},
			{Tag: "{{.Data.ActionLabel}}", Description: "Libellé du lien vers le portail marchand."},
		}
	case strings.HasPrefix(id, "avis-"):
		specifique = []VariableGabarit{
			{Tag: "{{.Data.Prenom}}", Description: "Prénom transmis avec l’avis."},
			{Tag: "{{.Data.Titre}}", Description: "Titre de l’e-mail."},
			{Tag: "{{.Data.SousTitre}}", Description: "Sous-titre de l’e-mail."},
			{Tag: "{{.Data.Preheader}}", Description: "Texte d’aperçu affiché par la messagerie."},
			{Tag: "{{.Data.Message}}", Description: "Message de modération."},
			{Tag: "{{.Data.Motif}}", Description: "Motif du refus, le cas échéant."},
			{Tag: "{{.Data.ActionURL}}", Description: "Lien vers le produit."},
			{Tag: "{{.Data.ActionLabel}}", Description: "Libellé du lien vers le produit."},
		}
	default:
		specifique = []VariableGabarit{
			{Tag: "{{.Data.Prenom}}", Description: "Prénom transmis avec le message."},
			{Tag: "{{.Data.Titre}}", Description: "Titre de l’e-mail."},
			{Tag: "{{.Data.SousTitre}}", Description: "Sous-titre de l’e-mail."},
			{Tag: "{{.Data.Preheader}}", Description: "Texte d’aperçu affiché par la messagerie."},
			{Tag: "{{.Data.Message}}", Description: "Message de sécurité."},
			{Tag: "{{.Data.ActionURL}}", Description: "Lien sécurisé ou lien vers le compte, si applicable."},
			{Tag: "{{.Data.ActionLabel}}", Description: "Libellé du bouton d’action, si applicable."},
			{Tag: "{{.Data.Validite}}", Description: "Durée de validité du lien, si applicable."},
			{Tag: "{{.Data.SiCeNestPasVous}}", Description: "Consigne si la personne n’est pas à l’origine de l’action."},
		}
	}

	return append(append([]VariableGabarit(nil), variablesCommunes...), specifique...)
}

var variablesCommunes = []VariableGabarit{
	{Tag: "{{.FirstName}}", Description: "Prénom de la cliente, s’il est connu."},
	{Tag: "{{.ShopName}}", Description: "Nom de la boutique."},
	{Tag: "{{.SiteURL}}", Description: "Adresse du site de la boutique."},
	{Tag: "{{.ContactEmail}}", Description: "Adresse e-mail de contact, si configurée."},
	{Tag: "{{.ContactPhone}}", Description: "Téléphone de contact, si configuré."},
	{Tag: "{{.PostalAddress}}", Description: "Adresse postale, si configurée."},
	{Tag: "{{.Subject}}", Description: "Objet de l’e-mail."},
	{Tag: "{{.Preheader}}", Description: "Texte d’aperçu de l’e-mail."},
	{Tag: "{{.ActionURL}}", Description: "Lien d’action principal, si défini."},
	{Tag: "{{.ActionLabel}}", Description: "Libellé de l’action principale."},
	{Tag: "{{.LogoURL}}", Description: "Adresse du logo de la boutique."},
	{Tag: "{{.HeroTitle}}", Description: "Titre du bandeau principal, si défini."},
	{Tag: "{{.HeroSubtitle}}", Description: "Sous-titre du bandeau principal, si défini."},
	{Tag: "{{.HeroImage}}", Description: "Adresse de l’image principale, si définie."},
}
