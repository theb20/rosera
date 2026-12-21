package jasmin

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func baseSMS(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func numeroOuEchec(t *testing.T, saisie string) Numero {
	t.Helper()
	numero, err := Normaliser(saisie, "225", false)
	if err != nil {
		t.Fatal(err)
	}
	return numero
}

/*
 * L'issue d'un envoi doit être écrite, succès comme échec.
 *
 * Un échec muet laisserait la ligne « en attente » pour toujours, et l'écran
 * annoncerait un envoi en cours qui n'aura jamais lieu.
 */
func TestLIssueDUnEnvoiEstEcriteDansLeRegistre(t *testing.T) {
	db := baseSMS(t)
	client := passerelle(t, http.StatusOK, `Success "jasmin-42"`)

	identifiant, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:essai-1", Destinataire: numeroOuEchec(t, "+2250712345678"),
		Contenu: "Bonjour", Nature: NatureManuel, Auteur: "awa@example.test",
		Transactionnel: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	message, err := client.Transmettre(context.Background(), db, identifiant)
	if err != nil {
		t.Fatal(err)
	}
	if message.Statut != StatutEnvoye {
		t.Errorf("statut = %q, attendu %q", message.Statut, StatutEnvoye)
	}
	if message.IdentifiantDistant != "jasmin-42" {
		t.Errorf("identifiant distant = %q", message.IdentifiantDistant)
	}
	if message.EnvoyePar != "awa@example.test" {
		t.Errorf("envoyé par = %q; un envoi facturé sans auteur n’est assumé par personne",
			message.EnvoyePar)
	}
	if message.DestinataireMasque == message.Destinataire {
		t.Error("le masque et le numéro complet sont identiques")
	}
}

func TestUnEchecEstEnregistreAvecSonCode(t *testing.T) {
	db := baseSMS(t)
	client := passerelle(t, http.StatusPreconditionFailed, `Error "No route found"`)

	identifiant, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:essai-2", Destinataire: numeroOuEchec(t, "+2250712345678"),
		Contenu: "Bonjour", Nature: NatureManuel, Transactionnel: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	message, err := client.Transmettre(context.Background(), db, identifiant)
	if err != nil {
		t.Fatal(err)
	}
	if message.Statut != StatutEchoue {
		t.Errorf("statut = %q, attendu %q", message.Statut, StatutEchoue)
	}
	if message.CodeErreur != CodeAucuneRoute {
		t.Errorf("code = %q, attendu %q", message.CodeErreur, CodeAucuneRoute)
	}
	if message.DetailErreur == "" {
		t.Error("le détail est vide: rien ne dira quoi corriger")
	}
}

// Le mode test range en « simulé » plutôt qu'en « envoyé »: sans ce statut,
// un essai de développement gonflerait le compteur des messages réellement
// partis.
func TestLeModeTestSeRangeEnSimule(t *testing.T) {
	db := baseSMS(t)
	client := Nouveau(Configuration{ModeTest: true, MaxSegments: 4, PaysParDefaut: "225"})

	identifiant, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:essai-3", Destinataire: numeroOuEchec(t, "+2250712345678"),
		Contenu: "Bonjour", Nature: NatureTest, Transactionnel: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	message, err := client.Transmettre(context.Background(), db, identifiant)
	if err != nil {
		t.Fatal(err)
	}
	if message.Statut != StatutSimule {
		t.Errorf("statut = %q, attendu %q", message.Statut, StatutSimule)
	}

	stats, err := Statistiser(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if stats.SegmentsEnvoyes != 0 {
		t.Errorf("segments facturés = %d; un message simulé ne coûte rien", stats.SegmentsEnvoyes)
	}
}

/*
 * La clé d'idempotence protège du double clic et du rejeu.
 *
 * Deux appels avec la même clé doivent rendre le même identifiant, et la
 * seconde transmission ne doit pas rappeler la passerelle: ce serait un
 * second SMS à la même personne.
 */
func TestLaCleDIdempotenceEmpecheLeDoublon(t *testing.T) {
	db := baseSMS(t)
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
		_, _ = w.Write([]byte(`Success "jasmin-1"`))
	}))
	defer serveur.Close()
	client := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "r", MotDePasse: "s",
		MaxSegments: 4, Delai: time.Second, MaxEssais: 1,
	})

	demande := Demande{
		Cle: "commande-confirmee:RO-2026-0042", Destinataire: numeroOuEchec(t, "+2250712345678"),
		Contenu: "Bonjour", Nature: NatureAutomatique, Transactionnel: true,
	}
	premier, err := Enregistrer(context.Background(), db, demande)
	if err != nil {
		t.Fatal(err)
	}
	second, err := Enregistrer(context.Background(), db, demande)
	if err != nil {
		t.Fatal(err)
	}
	if premier != second {
		t.Fatalf("deux identifiants pour la même clé: %q et %q", premier, second)
	}

	if _, err := client.Transmettre(context.Background(), db, premier); err != nil {
		t.Fatal(err)
	}
	if _, err := client.Transmettre(context.Background(), db, second); err != nil {
		t.Fatal(err)
	}
	if appels != 1 {
		t.Errorf("%d appel(s) à la passerelle pour une seule demande", appels)
	}
}

/*
 * Un STOP vaut pour la boutique entière.
 *
 * Un message commercial passe par la liste de suppression; un message
 * transactionnel — « votre commande est expédiée » — part malgré le STOP,
 * parce qu'il relève du contrat et non de la prospection.
 */
func TestLaListeDeSuppressionArreteLeCommercialEtPasLeTransactionnel(t *testing.T) {
	db := baseSMS(t)
	numero := numeroOuEchec(t, "+2250712345678")
	if err := Supprimer(context.Background(), db, numero.E164, "stop", "réponse STOP"); err != nil {
		t.Fatal(err)
	}

	_, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:commercial", Destinataire: numero, Contenu: "Promo",
		Nature: NatureAutomatique, Transactionnel: false,
	})
	if !errors.Is(err, ErrSupprime) {
		t.Errorf("un message commercial est passé malgré le STOP: %v", err)
	}

	if _, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:transactionnel", Destinataire: numero, Contenu: "Commande expediee",
		Nature: NatureAutomatique, Transactionnel: true,
	}); err != nil {
		t.Errorf("un message transactionnel a été bloqué par le STOP: %v", err)
	}
}

/*
 * La cadence borne les envois par numéro.
 *
 * Du point de vue de celle qui le reçoit, un SMS répété est du harcèlement,
 * quelle qu'en soit la cause technique.
 */
func TestLaCadenceBorneLesEnvoisAuMemeNumero(t *testing.T) {
	db := baseSMS(t)
	numero := numeroOuEchec(t, "+2250712345678")
	cadence := Cadence{ParNumero: 2, ParNumeroF: 10 * time.Minute, Global: 100, GlobalF: time.Hour}

	for essai := 1; essai <= 2; essai++ {
		if err := VerifierCadence(context.Background(), db, numero.E164, cadence); err != nil {
			t.Fatalf("essai %d refusé trop tôt: %v", essai, err)
		}
		if _, err := Enregistrer(context.Background(), db, Demande{
			Cle:          "sms:cadence-" + string(rune('a'+essai)),
			Destinataire: numero, Contenu: "Bonjour", Transactionnel: true,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := VerifierCadence(context.Background(), db, numero.E164, cadence); !errors.Is(err, ErrTropDEnvois) {
		t.Errorf("le troisième envoi n’a pas été borné: %v", err)
	}

	// Un autre numéro n'est pas concerné: la borne est par destinataire.
	autre := numeroOuEchec(t, "+2250798765432")
	if err := VerifierCadence(context.Background(), db, autre.E164, cadence); err != nil {
		t.Errorf("un autre numéro a été bloqué: %v", err)
	}
}

// Une passerelle en panne ne doit pas, en plus, fermer la porte le temps que
// le compteur retombe: les échecs ne comptent pas dans la cadence.
func TestLesEchecsNeComptentPasDansLaCadence(t *testing.T) {
	db := baseSMS(t)
	numero := numeroOuEchec(t, "+2250712345678")
	client := passerelle(t, http.StatusInternalServerError, `Error "Cannot send submit_sm"`)
	cadence := Cadence{ParNumero: 1, ParNumeroF: 10 * time.Minute}

	identifiant, err := Enregistrer(context.Background(), db, Demande{
		Cle: "sms:echec", Destinataire: numero, Contenu: "Bonjour", Transactionnel: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.Transmettre(context.Background(), db, identifiant); err != nil {
		t.Fatal(err)
	}
	if err := VerifierCadence(context.Background(), db, numero.E164, cadence); err != nil {
		t.Errorf("un échec a consommé le quota: %v", err)
	}
}

func registre(t *testing.T, db *database.DB, lignes int) {
	t.Helper()
	for index := 0; index < lignes; index++ {
		statut := StatutEnvoye
		if index%3 == 0 {
			statut = StatutEchoue
		}
		if _, err := db.ExecContext(context.Background(), `INSERT INTO sms_messages
			(id,idempotency_key,recipient,recipient_hint,content,segments,status,kind,sent_by,created_at)
			VALUES(?,?,?,?,?,1,?, 'manuel','admin@example.test',?)`,
			"m"+string(rune('a'+index)), "cle-"+string(rune('a'+index)),
			"+22507123456"+string(rune('0'+index%10))+"0",
			"+225•••••"+string(rune('0'+index%10))+"0",
			"Message numero "+string(rune('0'+index%10)), statut,
			time.Now().UTC().Add(-time.Duration(index)*time.Minute).Format("2006-01-02 15:04:05"),
		); err != nil {
			t.Fatal(err)
		}
	}
}

// La pagination doit rendre une tranche et le total entier: sans le total,
// l'écran ne sait pas s'il reste des pages.
func TestLaPaginationRendUneTrancheEtLeTotal(t *testing.T) {
	db := baseSMS(t)
	registre(t, db, 12)

	premiere, err := Lister(context.Background(), db, Filtre{Limite: 5, Decalage: 0})
	if err != nil {
		t.Fatal(err)
	}
	if len(premiere.Messages) != 5 || premiere.Total != 12 {
		t.Fatalf("%d message(s) sur %d, attendu 5 sur 12", len(premiere.Messages), premiere.Total)
	}
	seconde, err := Lister(context.Background(), db, Filtre{Limite: 5, Decalage: 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(seconde.Messages) != 5 {
		t.Fatalf("%d message(s) sur la seconde page", len(seconde.Messages))
	}
	// Les deux pages ne doivent pas se recouvrir: un tri instable ferait
	// réapparaître les mêmes lignes et en masquerait d'autres.
	for _, premierMessage := range premiere.Messages {
		for _, secondMessage := range seconde.Messages {
			if premierMessage.ID == secondMessage.ID {
				t.Errorf("le message %s figure sur les deux pages", premierMessage.ID)
			}
		}
	}
	derniere, err := Lister(context.Background(), db, Filtre{Limite: 5, Decalage: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(derniere.Messages) != 2 {
		t.Errorf("%d message(s) sur la dernière page, attendu 2", len(derniere.Messages))
	}
}

// Le filtre par statut est appliqué en SQL, et le total suit le filtre.
func TestLeFiltreParStatutReduitLaListeEtLeTotal(t *testing.T) {
	db := baseSMS(t)
	registre(t, db, 12)

	echoues, err := Lister(context.Background(), db, Filtre{Statut: StatutEchoue, Limite: 50})
	if err != nil {
		t.Fatal(err)
	}
	if echoues.Total != 4 {
		t.Fatalf("total des échecs = %d, attendu 4", echoues.Total)
	}
	for _, message := range echoues.Messages {
		if message.Statut != StatutEchoue {
			t.Errorf("le message %s (%s) est passé au travers du filtre", message.ID, message.Statut)
		}
	}
}

/*
 * La recherche retrouve un numéro saisi comme on le lit.
 *
 * Le registre range du E.164; une opératrice tape « 07 12 ». Sans la
 * réduction aux chiffres, la recherche ne trouverait jamais rien et on
 * conclurait que le message n'est pas parti.
 */
func TestLaRechercheRetrouveUnNumeroEtUnTexte(t *testing.T) {
	db := baseSMS(t)
	if _, err := db.ExecContext(context.Background(), `INSERT INTO sms_messages
		(id,idempotency_key,recipient,recipient_hint,content,segments,status,kind)
		VALUES('m1','c1','+2250712345678','+225•••••78','Votre colis arrive demain',1,'envoye','manuel')`); err != nil {
		t.Fatal(err)
	}

	for _, recherche := range []string{"0712345678", "07 12 34 56 78", "+2250712345678", "colis", "COLIS"} {
		page, err := Lister(context.Background(), db, Filtre{Recherche: recherche, Limite: 10})
		if err != nil {
			t.Fatal(err)
		}
		if page.Total != 1 {
			t.Errorf("recherche %q: %d résultat(s), attendu 1", recherche, page.Total)
		}
	}
	page, err := Lister(context.Background(), db, Filtre{Recherche: "introuvable", Limite: 10})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 0 {
		t.Errorf("une recherche sans correspondance rend %d résultat(s)", page.Total)
	}
}

// Une recherche ne doit jamais pouvoir être interprétée comme du SQL.
func TestLaRechercheNEstJamaisInterpreteeCommeDuSQL(t *testing.T) {
	db := baseSMS(t)
	registre(t, db, 3)
	for _, injection := range []string{
		"' OR 1=1 --",
		"'; DROP TABLE sms_messages; --",
		"%",
		"_",
	} {
		page, err := Lister(context.Background(), db, Filtre{Recherche: injection, Limite: 10})
		if err != nil {
			t.Fatalf("%q: %v", injection, err)
		}
		if page.Total != 0 {
			t.Errorf("%q rend %d résultat(s): la chaîne a été interprétée", injection, page.Total)
		}
	}
	// La table doit toujours exister après coup.
	if page, err := Lister(context.Background(), db, Filtre{Limite: 10}); err != nil || page.Total != 3 {
		t.Errorf("le registre a été abîmé: %d ligne(s), %v", page.Total, err)
	}
}

/*
 * Les statistiques comptent les segments, pas seulement les messages.
 *
 * C'est la seule mesure qui corresponde à la facture: cent messages de trois
 * segments coûtent le prix de trois cents.
 */
func TestLesStatistiquesComptentLesSegmentsFactures(t *testing.T) {
	db := baseSMS(t)
	if _, err := db.ExecContext(context.Background(), `INSERT INTO sms_messages
		(id,idempotency_key,recipient,content,segments,status,kind) VALUES
		('m1','c1','+2250712345678','long',3,'envoye','manuel'),
		('m2','c2','+2250712345678','long',3,'livre','manuel'),
		('m3','c3','+2250712345678','long',3,'echoue','manuel'),
		('m4','c4','+2250712345678','long',3,'simule','test')`); err != nil {
		t.Fatal(err)
	}
	stats, err := Statistiser(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Total != 4 {
		t.Errorf("total = %d, attendu 4", stats.Total)
	}
	// Seuls « envoye » et « livre » sont facturés: 3 + 3.
	if stats.SegmentsEnvoyes != 6 {
		t.Errorf("segments facturés = %d, attendu 6", stats.SegmentsEnvoyes)
	}
	if stats.ParStatut[StatutEchoue] != 1 || stats.ParStatut[StatutLivre] != 1 {
		t.Errorf("par statut = %+v", stats.ParStatut)
	}
	// Les statuts sans message doivent valoir zéro et non manquer: une carte
	// vide affiche « 0 », pas un blanc.
	if _, present := stats.ParStatut[StatutEnAttente]; !present {
		t.Error("le statut « en attente » est absent des compteurs")
	}
}

/*
 * L'accusé de réception sépare « envoyé » de « livré ».
 *
 * Un message accepté par l'opérateur puis non remis est un échec, même si
 * l'envoi, lui, avait réussi. C'est la seule distinction qui intéresse
 * vraiment la boutique.
 */
func TestLAccuseDeReceptionDistingueEnvoyeDeLivre(t *testing.T) {
	db := baseSMS(t)
	if _, err := db.ExecContext(context.Background(), `INSERT INTO sms_messages
		(id,idempotency_key,recipient,content,segments,status,kind,remote_id) VALUES
		('m1','c1','+2250712345678','a',1,'envoye','manuel','jasmin-1'),
		('m2','c2','+2250712345678','a',1,'envoye','manuel','jasmin-2'),
		('m3','c3','+2250712345678','a',1,'envoye','manuel','jasmin-3')`); err != nil {
		t.Fatal(err)
	}

	for distant, etat := range map[string]string{
		"jasmin-1": "DELIVRD",
		"jasmin-2": "UNDELIV",
		"jasmin-3": "ENROUTE",
	} {
		if err := NoterAccuse(context.Background(), db, distant, etat); err != nil {
			t.Fatalf("%s: %v", distant, err)
		}
	}

	for identifiant, attendu := range map[string]string{
		"m1": StatutLivre,
		"m2": StatutEchoue,
		"m3": StatutEnvoye, // en chemin: rien à changer
	} {
		message, err := Relire(context.Background(), db, identifiant)
		if err != nil {
			t.Fatal(err)
		}
		if message.Statut != attendu {
			t.Errorf("%s: statut = %q, attendu %q", identifiant, message.Statut, attendu)
		}
	}
}

// Un accusé sans identifiant de message ne peut être rattaché à rien: le
// refus vaut mieux qu'une mise à jour au hasard.
func TestUnAccuseSansIdentifiantEstRefuse(t *testing.T) {
	if err := NoterAccuse(context.Background(), baseSMS(t), "  ", "DELIVRD"); err == nil {
		t.Error("un accusé sans identifiant a été accepté")
	}
}

/*
 * Les déclencheurs sont éteints, et Declencher doit le dire.
 *
 * Le refus est une erreur et non un silence: un service qui croit prévenir
 * ses clientes doit l'apprendre au premier test plutôt qu'au premier
 * reproche.
 */
func TestLesDeclencheursSontEteintsEtLeDisent(t *testing.T) {
	db := baseSMS(t)
	numero := numeroOuEchec(t, "+2250712345678")
	for _, declencheur := range Declencheurs() {
		if declencheur.Actif {
			t.Errorf("le déclencheur %q est actif: aucun ne doit l’être sans demande explicite",
				declencheur.Cle)
		}
		_, err := Declencher(context.Background(), db, declencheur.Cle, numero,
			map[string]string{"numero": "RO-2026-0042"}, 4)
		if err == nil {
			t.Errorf("le déclencheur %q a enregistré un envoi alors qu’il est éteint", declencheur.Cle)
		}
	}
	if _, err := Declencher(context.Background(), db, "inexistant", numero, nil, 4); err == nil {
		t.Error("un déclencheur inconnu a été accepté")
	}
}

// Une marque absente reste visible plutôt que d'être vidée: « votre commande
// {numero} » saute aux yeux, « votre commande  » ressemble à un message
// normal et partirait sans que personne le remarque.
func TestUneMarqueAbsenteResteVisible(t *testing.T) {
	rendu := Rendre("Commande {numero} est {statut}", map[string]string{"numero": "RO-1"})
	if rendu != "Commande RO-1 est {statut}" {
		t.Errorf("rendu = %q", rendu)
	}
}

// Les gabarits doivent tenir dans un segment, sans accent hors alphabet GSM:
// c'est ce qui divise la facture par trois.
func TestLesGabaritsTiennentDansUnSegment(t *testing.T) {
	for _, declencheur := range Declencheurs() {
		nombre, unicode := Segments(declencheur.Gabarit)
		if unicode {
			t.Errorf("le gabarit %q bascule en UCS-2: la facture triple", declencheur.Cle)
		}
		if nombre > 1 {
			t.Errorf("le gabarit %q occupe %d segments avant même substitution",
				declencheur.Cle, nombre)
		}
	}
}

// Le seul gabarit commercial doit porter la mention STOP: un message
// commercial sans moyen de refus est irrégulier.
func TestLeGabaritCommercialPorteLaMentionStop(t *testing.T) {
	campagne, trouve := DeclencheurParCle("campagne")
	if !trouve {
		t.Fatal("le déclencheur de campagne a disparu")
	}
	if campagne.Transactionnel {
		t.Error("une campagne est annoncée transactionnelle: la liste de suppression serait ignorée")
	}
	if !strings.Contains(campagne.Gabarit, "STOP") {
		t.Errorf("le gabarit de campagne ne mentionne pas STOP: %q", campagne.Gabarit)
	}
}
