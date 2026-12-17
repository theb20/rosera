package mailer

// Données des e-mails de sécurité du compte.
//
// Ils ne ressemblent pas aux autres : pas de visuel, pas d'invitation à
// acheter, un seul geste possible. Un message qui porte un lien de
// réinitialisation doit se lire en trois secondes et ne rien proposer
// d'autre — tout ce qui distrait sert l'hameçonneur, qui compte justement
// sur l'habitude de cliquer sans lire.
type DonneesSecurite struct {
	Prenom string

	Titre     string
	SousTitre string
	Preheader string
	Message   string

	// Lien unique du message. Il n'y en a jamais deux.
	ActionURL   string
	ActionLabel string

	// Durée de validité, en toutes lettres (« une heure »). Une cliente
	// doit savoir si elle peut y revenir ce soir.
	Validite string

	// Ce qu'il faut faire si l'on n'est pas à l'origine de la demande.
	// Jamais vide dans un message de sécurité : c'est la seule phrase utile
	// à qui vient de recevoir un message qu'il n'a pas demandé.
	SiCeNestPasVous string
}

// DonneesAvis alimente les messages de modération.
//
// Type distinct de DonneesSecurite, dont les gabarits d'avis étaient
// d'abord une copie : un avis n'a ni durée de validité, ni lien à usage
// unique, ni phrase « si ce n'est pas vous ». Partager le type aurait
// conservé ces champs comme des pièges — un jour quelqu'un les aurait
// remplis, et un refus d'avis aurait annoncé un lien périssable.
type DonneesAvis struct {
	Prenom string

	Titre     string
	SousTitre string
	Preheader string
	Message   string

	// Motif du refus, encadré sous le message. Vide pour une publication :
	// il n'y a rien à justifier quand on dit oui.
	Motif string

	// Lien vers la fiche produit. Public et durable, contrairement au lien
	// d'un message de sécurité.
	ActionURL   string
	ActionLabel string
}
