package mailer

// Courrier de décision sur un catalogue marchand.
//
// Un marchand qui a soumis son catalogue attend deux choses : savoir que
// quelqu'un a tranché, et savoir pourquoi quand la réponse est non. Le
// portail les montre déjà, mais il faut y aller ; l'e-mail, lui, arrive.
//
// Le motif n'est donc pas un ornement : c'est la raison d'être du message
// de refus, et le serveur l'exige déjà avant d'enregistrer un rejet.

// DonneesCatalogueMarchand alimente les gabarits « catalogue-marchand-* ».
type DonneesCatalogueMarchand struct {
	// Nom de l'enseigne, employé en tête du message.
	Nom string

	Titre     string
	SousTitre string
	Preheader string
	Message   string

	// Numéro de la version concernée, tel qu'il s'affiche dans le portail.
	// Deux interlocuteurs qui parlent de la même version s'entendent plus
	// vite qu'en décrivant « le catalogue envoyé la semaine dernière ».
	Version int

	// Motif du refus, repris mot pour mot de la note de contrôle. Vide pour
	// une publication : il n'y a rien à justifier quand on dit oui.
	Motif string

	// Nombre de produits concernés, affiché pour une publication.
	Produits int

	ActionURL   string
	ActionLabel string
}
