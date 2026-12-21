package jasmin

import (
	"strings"
	"testing"
)

/*
 * Les formes de saisie convergent — mais pas toutes vers le même numéro, et
 * la nuance est le cœur de Normaliser.
 *
 * Une saisie DÉJÀ internationale est prise telle quelle: qui écrit
 * « +225 07 12 34 56 78 » a écrit le numéro entier, zéro compris. Une saisie
 * nationale, elle, passe par la règle du zéro de service. Confondre les deux
 * reviendrait à retirer un chiffre à un numéro qu'on nous a donné complet.
 */
func TestLesFormesInternationalesSontPrisesTellesQuelles(t *testing.T) {
	for _, saisie := range []string{
		"+225 07 12 34 56 78",
		"00225 0712345678",
		"+2250712345678",
		"(+225) 07-12-34-56-78",
		"2250712345678",
	} {
		numero, err := Normaliser(saisie, "225", false)
		if err != nil {
			t.Fatalf("%q: %v", saisie, err)
		}
		if numero.E164 != "+2250712345678" {
			t.Errorf("%q → %q, attendu +2250712345678", saisie, numero.E164)
		}
	}
}

// Un « + » au milieu des chiffres n'est plus une forme de saisie: c'est une
// faute, et elle doit être refusée.
func TestUnPlusAuMilieuDesChiffresEstRefuse(t *testing.T) {
	if _, err := Normaliser("0712+345678", "225", false); err == nil {
		t.Error("un « + » intercalé a été accepté")
	}
}

// Le zéro national est tantôt un zéro de service, tantôt une partie du numéro.
// La boutique décide; le code ne devine pas.
func TestLeZeroNationalSuitLaConfiguration(t *testing.T) {
	sans, err := Normaliser("0712345678", "225", false)
	if err != nil {
		t.Fatal(err)
	}
	if sans.E164 != "+225712345678" {
		t.Errorf("sans conservation = %q", sans.E164)
	}
	avec, err := Normaliser("0712345678", "225", true)
	if err != nil {
		t.Fatal(err)
	}
	if avec.E164 != "+2250712345678" {
		t.Errorf("avec conservation = %q", avec.E164)
	}
}

func TestNormaliserRefuseLesSaisiesInvalides(t *testing.T) {
	for saisie, raison := range map[string]string{
		"":                   "vide",
		"   ":                "espaces seuls",
		"appeler Awa":        "des lettres",
		"07 12":              "trop court",
		"+22507123456789012": "trop long",
		"+0712345678":        "commence par zéro après le +",
	} {
		if _, err := Normaliser(saisie, "225", false); err == nil {
			t.Errorf("%q (%s) a été accepté", saisie, raison)
		} else if _, ok := err.(ErreurNumero); !ok {
			t.Errorf("%q: erreur de type %T, attendu ErreurNumero", saisie, err)
		}
	}
}

// Un numéro national sans indicatif configuré ne peut pas être deviné: le
// refus vaut mieux qu'un envoi vers le mauvais pays.
func TestUnNumeroNationalSansIndicatifEstRefuse(t *testing.T) {
	if _, err := Normaliser("0712345678", "", false); err == nil {
		t.Error("un numéro national a été accepté sans indicatif pays")
	}
}

// Une configuration fautive est une panne de serveur, pas une faute de
// saisie: elle ne doit pas être imputée à l'opératrice.
func TestUnIndicatifConfigureInvalideNEstPasUneErreurDeSaisie(t *testing.T) {
	_, err := Normaliser("0712345678", "CI", false)
	if err == nil {
		t.Fatal("un indicatif non numérique a été accepté")
	}
	if _, ok := err.(ErreurNumero); ok {
		t.Error("une configuration fautive est rendue comme une faute de saisie")
	}
}

/*
 * Le masque garde l'indicatif et les deux derniers chiffres, et rien d'autre.
 *
 * Un journal d'application est lu, copié, exporté et conservé longtemps: y
 * écrire des numéros entiers y constitue un fichier de coordonnées que
 * personne n'a voulu créer.
 */
func TestLeMasqueNeLaissePasReconstituerLeNumero(t *testing.T) {
	masque := Masquer("+2250712345678")
	if strings.Contains(masque, "1234") {
		t.Fatalf("le masque %q laisse voir le corps du numéro", masque)
	}
	if !strings.HasPrefix(masque, "+225") || !strings.HasSuffix(masque, "78") {
		t.Errorf("masque = %q, attendu +225…78", masque)
	}
	if len(Masquer("+225")) == 0 {
		t.Error("un numéro trop court ne doit pas produire un masque vide")
	}
}

/*
 * Le comptage des segments décide de la facture.
 *
 * La bascule GSM → UCS-2 est brutale et invisible à la saisie: un « é » dans
 * un message de 160 caractères le fait passer de 1 à 3 segments.
 */
func TestSegmentsCompteCommeLeFournisseurFacture(t *testing.T) {
	cas := []struct {
		nom      string
		texte    string
		segments int
		unicode  bool
	}{
		{"vide", "", 0, false},
		{"court", "Bonjour", 1, false},
		{"pile 160", strings.Repeat("a", 160), 1, false},
		{"161 caracteres", strings.Repeat("a", 161), 2, false},
		{"306 caracteres", strings.Repeat("a", 306), 2, false},
		{"307 caracteres", strings.Repeat("a", 307), 3, false},
		// L'euro et les accolades passent par la table d'échappement: deux
		// positions chacun, sans basculer en UCS-2.
		{"euro echappe", strings.Repeat("€", 80), 1, false},
		{"euro echappe au-dela", strings.Repeat("€", 81), 2, false},
		// L'alphabet GSM 03.38 contient « é », « è » et « à », mais pas
		// « ê », « œ » ni le « ç » minuscule. La distinction est
		// contre-intuitive et coûteuse: c'est exactement pourquoi elle est
		// figée ici plutôt que laissée à l'intuition.
		{"accent dans l alphabet", "é", 1, false},
		{"grave dans l alphabet", "è", 1, false},
		{"circonflexe hors alphabet", "ê", 1, true},
		{"cedille minuscule hors alphabet", "ç", 1, true},
		{"unicode 70", strings.Repeat("ê", 70), 1, true},
		{"unicode 71", strings.Repeat("ê", 71), 2, true},
		{"emoji", "💄", 1, true},
	}
	for _, cas := range cas {
		nombre, unicode := Segments(cas.texte)
		if nombre != cas.segments || unicode != cas.unicode {
			t.Errorf("%s: %d segment(s) unicode=%v, attendu %d unicode=%v",
				cas.nom, nombre, unicode, cas.segments, cas.unicode)
		}
	}
}

// Un « ê » ajouté à un message plein triple la facture. Le test fige ce fait,
// qui est la raison d'être de l'affichage du coût à l'écran.
func TestUnSeulAccentHorsAlphabetTripleLaFacture(t *testing.T) {
	avant, _ := Segments(strings.Repeat("a", 160))
	apres, _ := Segments(strings.Repeat("a", 159) + "ê")
	if avant != 1 || apres != 3 {
		t.Errorf("avant = %d, après = %d; attendu 1 puis 3", avant, apres)
	}
}

func TestVerifierContenuRefuseLeVideEtLeTropLong(t *testing.T) {
	if err := VerifierContenu("", 4); err == nil {
		t.Error("un message vide a été accepté")
	}
	if err := VerifierContenu("   ", 4); err == nil {
		t.Error("un message d’espaces a été accepté")
	}
	if err := VerifierContenu("Bonjour", 4); err != nil {
		t.Errorf("un message court a été refusé: %v", err)
	}
	// 4 segments GSM = 612 positions au plus.
	if err := VerifierContenu(strings.Repeat("a", 613), 4); err == nil {
		t.Error("un message de 5 segments a été accepté avec une limite de 4")
	}
}

// Un caractère de contrôle ne s'affiche sur aucun téléphone, et un retour
// chariot glissé dans un paramètre est la forme la plus simple d'injection.
func TestVerifierContenuRefuseLesCaracteresDeControle(t *testing.T) {
	if err := VerifierContenu("Bonjour\x00Awa", 4); err == nil {
		t.Error("un octet nul a été accepté")
	}
	if err := VerifierContenu("Bonjour\x1b[2J", 4); err == nil {
		t.Error("une séquence d’échappement a été acceptée")
	}
	// Le retour à la ligne, lui, est légitime dans un SMS.
	if err := VerifierContenu("Bonjour\nAwa", 4); err != nil {
		t.Errorf("un retour à la ligne a été refusé: %v", err)
	}
}

/*
 * Le filtre de contenu sensible arrête l'erreur, pas la malveillance.
 *
 * Il refuse plutôt que de signaler: un avertissement ignoré dans un
 * formulaire n'arrête rien du tout, et un SMS s'affiche sur un écran
 * verrouillé.
 */
func TestContenuSensibleArreteCeQuiNaRienAFaireEnSMS(t *testing.T) {
	for _, texte := range []string{
		"Votre mot de passe est Soleil2026",
		"password: hunter2",
		"Carte 4242 4242 4242 4242",
		"4242424242424242",
		"Authorization: Bearer eyJhbGciOi",
		"clé sk_live_51HxyZ",
		"Le CVV est 123",
	} {
		if _, sensible := ContenuSensible(texte); !sensible {
			t.Errorf("%q est passé au travers du filtre", texte)
		}
	}
	for _, texte := range []string{
		"ROSERA: votre commande RO-2026-0042 est confirmee.",
		"Votre colis arrive demain entre 9h et 12h.",
		"Rappel: rendez-vous le 24 a 15h30.",
	} {
		if quoi, sensible := ContenuSensible(texte); sensible {
			t.Errorf("%q a été refusé à tort (%s)", texte, quoi)
		}
	}
}
