package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// courrier rend l'envoyeur de ce service.
//
// Il ne tourne pas ici : ce service ne fait que déposer dans la file, que le
// service notifications dépile. Ce qu'il lui faut du paquet, c'est le rendu
// des gabarits et l'écriture en base.
var courrier = mailer.Nouveau(nil, mailer.BoutiqueDepuisEnv(), mailer.Journal{}, mailer.SecretDepuisEnv())

// mettreEnFileBienvenue dépose l'e-mail d'inscription dans la boîte d'envoi.
//
// Appelé dans la transaction qui crée le compte, et volontairement : si
// l'inscription échoue au dernier moment, aucun message de bienvenue ne part
// pour un compte qui n'existe pas. L'inverse — envoyer d'abord, créer
// ensuite — produit exactement cette incohérence.
//
// Une erreur ici n'interrompt jamais l'inscription. Ne pas recevoir son
// e-mail est désagréable ; se voir refuser la création de son compte parce
// qu'un gabarit ne compile pas serait absurde.
func mettreEnFileBienvenue(ctx context.Context, tx *sql.Tx, clientID, email, prenom string) {
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		// La clé porte l'identifiant du compte : réessayer une inscription
		// interrompue ne produit pas un second message de bienvenue.
		Cle:            "bienvenue:" + clientID,
		Gabarit:        "bienvenue",
		A:              email,
		Nom:            prenom,
		Objet:          "Votre compte " + courrier.Boutique().Nom + " est ouvert",
		Transactionnel: true,
		Donnees: mailer.DonneesBienvenue{
			Prenom:      prenom,
			ActionURL:   site + "/compte",
			ActionLabel: "Voir mon espace",
			// Titre court : il est rendu en Georgia italique 44 px au-dessus
			// d'une colonne de 520 px. Le nom de la boutique est déjà dans
			// l'en-tête du message, le répéter ici le ferait passer à la ligne.
			Titre:     "Bienvenue",
			SousTitre: "Votre espace est prêt. Vos commandes, vos favoris et vos informations de livraison vous y attendent, au même endroit.",
			Preheader: "Votre espace est ouvert : commandes, adresses et favoris au même endroit.",
			Image:     "/imgs/mail/accueil.jpg",
			// Visuels secondaires. Un nom manquant n'est pas une erreur : le
			// gabarit saute le bloc entier plutôt que d'afficher un cadre vide.
			Images: map[string]string{
				"univers":    "/imgs/mail/univers.jpg",
				"collection": "/imgs/mail/collection.jpg",
			},
		},
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("e-mail de bienvenue non mis en file pour %s: %v", clientID, err)
	}
}

// mettreEnFileMotDePasseOublie dépose le lien de réinitialisation.
//
// La clé porte l'identifiant de la demande, pas celui du compte: deux
// demandes successives sont deux messages, chacun avec son lien, sinon la
// seconde ne partirait jamais.
func mettreEnFileMotDePasseOublie(ctx context.Context, tx *sql.Tx, resetID, email, prenom, jeton string) {
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		Cle:            "mot-de-passe-oublie:" + resetID,
		Gabarit:        "mot-de-passe-oublie",
		A:              email,
		Nom:            prenom,
		Objet:          "Réinitialiser votre mot de passe " + courrier.Boutique().Nom,
		Transactionnel: true,
		Donnees: mailer.DonneesSecurite{
			Prenom:    prenom,
			Titre:     "Nouveau mot de passe",
			SousTitre: "Vous avez demandé à en choisir un nouveau.",
			Preheader: "Votre lien de réinitialisation, valable une heure.",
			Message: "suivez le lien ci-dessous pour choisir un nouveau mot de passe. " +
				"Tant que vous ne l’aurez pas fait, l’ancien reste valable.",
			ActionURL:   site + "/mot-de-passe/nouveau?jeton=" + jeton,
			ActionLabel: "Choisir un mot de passe",
			Validite:    "une heure",
			SiCeNestPasVous: "Si vous n’avez pas demandé ce changement, ignorez ce message : " +
				"votre mot de passe actuel reste en place et personne n’a eu accès à votre compte. " +
				"Si cela se répète, écrivez-nous.",
		},
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("lien de réinitialisation non mis en file: %v", err)
	}
}

// mettreEnFileMotDePasseModifie confirme le changement.
//
// Ce message n'est pas une politesse: c'est le seul moyen qu'a une personne
// de découvrir qu'on a changé son mot de passe sans elle. Il part donc même
// quand tout s'est bien passé, et dit combien de sessions ont été fermées.
func mettreEnFileMotDePasseModifie(ctx context.Context, tx *sql.Tx, clientID, email, prenom string, sessions int64) {
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	message := "votre mot de passe vient d’être modifié."
	if sessions > 0 {
		message += " Par sécurité, toutes les connexions en cours ont été fermées : " +
			"vous devrez vous reconnecter sur chacun de vos appareils."
	}
	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		// L'horodatage dans la clé: un second changement doit produire un
		// second avis, sans quoi le plus important passerait inaperçu.
		Cle:            "mot-de-passe-modifie:" + clientID + ":" + time.Now().UTC().Format(time.RFC3339Nano),
		Gabarit:        "mot-de-passe-modifie",
		A:              email,
		Nom:            prenom,
		Objet:          "Votre mot de passe a été modifié",
		Transactionnel: true,
		Donnees: mailer.DonneesSecurite{
			Prenom:      prenom,
			Titre:       "Mot de passe modifié",
			SousTitre:   "Le changement a bien été enregistré.",
			Preheader:   "Votre mot de passe vient d’être modifié.",
			Message:     message,
			ActionURL:   site + "/login",
			ActionLabel: "Me connecter",
			SiCeNestPasVous: "Si ce n’est pas vous qui avez fait ce changement, écrivez-nous " +
				"immédiatement : quelqu’un d’autre a pu accéder à votre boîte de courrier.",
		},
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("avis de changement de mot de passe non mis en file: %v", err)
	}
}

// mettreEnFileChangementStatut prévient d'un blocage ou d'une réouverture.
//
// Un compte bloqué sans un mot est la pire des situations: la cliente
// découvre à la connexion qu'elle n'entre plus, sans savoir pourquoi ni à
// qui s'adresser. Le motif part donc avec, et il est obligatoire côté
// serveur précisément pour cela.
func mettreEnFileChangementStatut(ctx context.Context, tx *sql.Tx, clientID, email, prenom, statut, raison string) {
	if strings.TrimSpace(email) == "" {
		return
	}
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	contact := courrier.Boutique().ContactEmail

	var gabarit, objet string
	donnees := mailer.DonneesSecurite{Prenom: prenom}
	switch statut {
	case statutBloque:
		gabarit, objet = "compte-bloque", "Votre compte a été suspendu"
		donnees.Titre = "Compte suspendu"
		donnees.SousTitre = "Vous ne pouvez plus vous connecter pour le moment."
		donnees.Preheader = "Votre compte a été suspendu."
		donnees.Message = "votre compte a été suspendu et vos connexions en cours ont été fermées. " +
			"Le motif est indiqué ci-dessous. Vos commandes passées ne sont pas affectées."
		donnees.SiCeNestPasVous = "Motif : " + raison +
			". Si cela vous paraît être une erreur, répondez à ce message"
		if contact != "" {
			donnees.SiCeNestPasVous += " ou écrivez-nous à " + contact
		}
		donnees.SiCeNestPasVous += " : nous reprendrons le dossier."
	case statutActif:
		gabarit, objet = "compte-reactive", "Votre compte est de nouveau actif"
		donnees.Titre = "Compte rouvert"
		donnees.SousTitre = "Vous pouvez vous reconnecter."
		donnees.Preheader = "Votre compte est de nouveau actif."
		donnees.Message = "votre compte est de nouveau actif. Vous devrez vous reconnecter, " +
			"les sessions précédentes ayant été fermées."
		donnees.ActionURL = site + "/login"
		donnees.ActionLabel = "Me connecter"
	default:
		return
	}

	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		// L'horodatage: un compte bloqué puis rouvert puis rebloqué doit
		// produire trois avis, pas un.
		Cle:            gabarit + ":" + clientID + ":" + time.Now().UTC().Format(time.RFC3339Nano),
		Gabarit:        gabarit,
		A:              email,
		Nom:            prenom,
		Objet:          objet,
		Transactionnel: true,
		Donnees:        donnees,
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("avis de changement de statut non mis en file pour %s: %v", clientID, err)
	}
}

// mettreEnFileEmailModifie prévient du changement d'adresse.
//
// Le message part à l'ANCIENNE adresse, et c'est tout l'intérêt: la
// nouvelle est entre les mains de celui qui a fait le changement, légitime
// ou non. Seule l'ancienne permet à la personne de s'apercevoir qu'on lui
// a pris son compte.
func mettreEnFileEmailModifie(ctx context.Context, tx *sql.Tx, clientID, ancienne, nouvelle, prenom string) {
	if strings.TrimSpace(ancienne) == "" || strings.EqualFold(ancienne, nouvelle) {
		return
	}
	contact := courrier.Boutique().ContactEmail
	alerte := "Si ce n’est pas vous qui avez demandé ce changement, écrivez-nous immédiatement"
	if contact != "" {
		alerte += " à " + contact
	}
	alerte += " : ce message est le seul envoyé à votre ancienne adresse."

	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		Cle:            "email-modifie:" + clientID + ":" + time.Now().UTC().Format(time.RFC3339Nano),
		Gabarit:        "email-modifie",
		A:              ancienne,
		Nom:            prenom,
		Objet:          "L’adresse de votre compte a été modifiée",
		Transactionnel: true,
		Donnees: mailer.DonneesSecurite{
			Prenom:    prenom,
			Titre:     "Adresse modifiée",
			SousTitre: "Votre compte utilise désormais une autre adresse.",
			Preheader: "L’adresse de votre compte a changé.",
			Message: "l’adresse de votre compte a été remplacée par " + nouvelle +
				". Les prochains messages partiront là-bas.",
			SiCeNestPasVous: alerte,
		},
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("avis de changement d'adresse non mis en file pour %s: %v", clientID, err)
	}
}

// mettreEnFileConnexionNouvelAppareil prévient d'une connexion inhabituelle.
//
// Ce message n'est pas un refus et ne demande rien : quelqu'un qui change
// de téléphone recevra la même chose, et il ne faut pas que ce soit
// inquiétant. Le ton est donc celui d'un relevé, et la consigne n'apparaît
// qu'au dernier bloc, pour qui en a besoin.
//
// Aucune adresse réseau ni ville n'y figure. Une adresse n'apprend rien à
// une cliente, et désigne un lieu si souvent faux qu'elle inquiète pour
// rien ; elle renseigne en revanche quiconque lit la boîte par-dessus son
// épaule.
func mettreEnFileConnexionNouvelAppareil(ctx context.Context, tx *sql.Tx,
	clientID, email, prenom, appareil string, quand time.Time) {

	if strings.TrimSpace(email) == "" {
		return
	}
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	contact := courrier.Boutique().ContactEmail

	alerte := "Si ce n’est pas vous, changez votre mot de passe sans attendre : " +
		"cela fermera du même coup toutes les connexions en cours, y compris celle-ci"
	if contact != "" {
		alerte += ", puis écrivez-nous à " + contact
	}
	alerte += "."

	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		// L'empreinte n'entre pas dans la clé: elle ne doit pas se
		// retrouver dans une colonne que d'autres écrans lisent. L'instant
		// suffit à distinguer deux connexions.
		Cle:            "connexion:" + clientID + ":" + quand.UTC().Format(time.RFC3339Nano),
		Gabarit:        "connexion-nouvel-appareil",
		A:              email,
		Nom:            prenom,
		Objet:          "Nouvelle connexion à votre compte",
		Transactionnel: true,
		Donnees: mailer.DonneesSecurite{
			Prenom:    prenom,
			Titre:     "Nouvelle connexion",
			SousTitre: "Depuis un appareil que nous ne connaissions pas.",
			Preheader: "Quelqu’un vient de se connecter depuis " + appareil + ".",
			Message: "votre compte vient d’être ouvert depuis " + appareil +
				", un appareil que nous n’avions encore jamais vu. Si c’est vous — " +
				"un nouveau téléphone, un autre navigateur —, il n’y a rien à faire.",
			ActionURL:       site + "/compte",
			ActionLabel:     "Voir mon espace",
			SiCeNestPasVous: alerte,
		},
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("avis de connexion non mis en file pour %s: %v", clientID, err)
	}
}
