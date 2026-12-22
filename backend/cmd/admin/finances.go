package main

import (
	"context"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

/*
 * Registre financier : toutes les entrées et sorties d'argent, en un endroit.
 *
 * La boutique savait déjà répondre à « combien avons-nous vendu » (page
 * Statistiques) et « qu'avons-nous dépensé » (page Comptabilité). Il manquait
 * la question comptable : d'où vient et où va chaque franc, avec son état.
 * Un encaissement en attente, un paiement refusé, une commande annulée et un
 * remboursement ne sont pas la même chose, et aucun écran ne les distinguait.
 *
 * Le registre se construit côté serveur, et c'est nécessaire : les mouvements
 * vivent dans `payments`, une ligne par encaissement ou remboursement, et ne
 * sont exposés que commande par commande. Les réunir depuis le navigateur
 * demanderait un appel par commande.
 *
 * Trois sources, et rien d'inventé :
 *
 *   - `payments` — l'argent réellement entré ou sorti, avec son moyen, son
 *     reçu et qui l'a saisi ;
 *   - `expenses` — les dépenses, réglées ou annulées ;
 *   - `orders` — ce qui est engagé mais pas encore encaissé, et ce qui a été
 *     annulé. Ce n'est pas de l'argent reçu : c'est compté à part.
 */

// financeFenetreDefaut : profondeur du registre quand aucune date n'est donnée.
const financeFenetreDefaut = 90 * 24 * time.Hour

type financeMouvement struct {
	ID        string `json:"id"`
	Date      string `json:"date"`
	Sens      string `json:"sens"`
	Nature    string `json:"nature"`
	Etat      string `json:"etat"`
	Montant   int64  `json:"montant"`
	Devise    string `json:"devise"`
	Libelle   string `json:"libelle"`
	Commande  string `json:"commande,omitempty"`
	Moyen     string `json:"moyen,omitempty"`
	Reference string `json:"reference,omitempty"`
	Recu      string `json:"recu,omitempty"`
	Auteur    string `json:"auteur,omitempty"`
	Note      string `json:"note,omitempty"`
	// Part de TVA de ce mouvement. Zéro pour une dépense: le registre ne
	// suit que la taxe collectée sur les ventes, pas celle déductible sur
	// les achats, qui demanderait une facture fournisseur et son taux.
	Tva int64 `json:"tva,omitempty"`
}

// financeEngagement : une commande dont tout n'est pas encaissé.
type financeEngagement struct {
	Numero    string `json:"numero"`
	Date      string `json:"date"`
	Statut    string `json:"statut"`
	Total     int64  `json:"total"`
	Encaisse  int64  `json:"encaisse"`
	Rembourse int64  `json:"rembourse"`
	Reste     int64  `json:"reste"`
	Devise    string `json:"devise"`
}

/*
 * financeTotaux : le compte, par devise.
 *
 * Les totaux sont tenus par devise et jamais additionnés entre elles : une
 * somme de francs et d'euros ne veut rien dire. En pratique la boutique n'en
 * utilise qu'une, mais la base autorise l'autre cas et le registre ne doit pas
 * mentir si elle s'en sert.
 */
type financeTotaux struct {
	Devise            string `json:"devise"`
	Encaisse          int64  `json:"encaisse"`
	Rembourse         int64  `json:"rembourse"`
	EnAttente         int64  `json:"enAttente"`
	Echoue            int64  `json:"echoue"`
	DepensesReglees   int64  `json:"depensesReglees"`
	DepensesAnnulees  int64  `json:"depensesAnnulees"`
	ResteAEncaisser   int64  `json:"resteAEncaisser"`
	CommandesAnnulees int64  `json:"commandesAnnulees"`
	SoldeNet          int64  `json:"soldeNet"`
	/*
	 * TVA, rattachée à l'argent reçu et non aux commandes passées.
	 *
	 * Les prix du catalogue sont TTC: chaque commande porte sa part de taxe
	 * dans `orders.vat`. Mais une commande passée n'est pas une commande
	 * payée, et le registre ne compte que ce qui a bougé. La taxe est donc
	 * attribuée au prorata de chaque encaissement: un acompte de la moitié
	 * porte la moitié de la TVA.
	 *
	 * Ce prorata est ce qui rend le chiffre utilisable pour une déclaration.
	 * Totaliser `orders.vat` des commandes de la période ferait déclarer de
	 * la taxe sur de l'argent jamais reçu — et sur des commandes qui seront
	 * annulées.
	 */
	TvaCollectee  int64 `json:"tvaCollectee"`
	TvaRemboursee int64 `json:"tvaRemboursee"`
	TvaNette      int64 `json:"tvaNette"`
}

type financeRapport struct {
	Debut       string              `json:"debut"`
	Fin         string              `json:"fin"`
	Totaux      []financeTotaux     `json:"totaux"`
	Mouvements  []financeMouvement  `json:"mouvements"`
	Engagements []financeEngagement `json:"engagements"`
}

// financeHandler rend le registre sur une période.
func financeHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		debut, fin, err := financePeriode(r)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		rapport, err := construireRegistreFinancier(r.Context(), db, debut, fin)
		if err != nil {
			log.Printf("build financial ledger: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le registre financier n’a pas pu être établi")
			return
		}
		httpx.JSON(w, http.StatusOK, rapport)
	}
}

/*
 * financePeriode lit la fenêtre demandée.
 *
 * La borne de fin est exclusive et portée à la fin du jour indiqué : demander
 * « jusqu'au 31 » doit inclure le 31, ce qu'une comparaison brute sur une date
 * sans heure ne ferait pas.
 */
func financePeriode(r *http.Request) (time.Time, time.Time, error) {
	fin := time.Now().UTC()
	debut := fin.Add(-financeFenetreDefaut)
	lire := func(nom string) (time.Time, bool, error) {
		brut := strings.TrimSpace(r.URL.Query().Get(nom))
		if brut == "" {
			return time.Time{}, false, nil
		}
		valeur, err := time.Parse("2006-01-02", brut)
		if err != nil {
			return time.Time{}, false, errDateInvalide
		}
		return valeur.UTC(), true, nil
	}
	if valeur, donne, err := lire("debut"); err != nil {
		return debut, fin, err
	} else if donne {
		debut = valeur
	}
	if valeur, donne, err := lire("fin"); err != nil {
		return debut, fin, err
	} else if donne {
		fin = valeur.Add(24 * time.Hour)
	}
	if fin.Before(debut) {
		return debut, fin, errPeriodeInversee
	}
	return debut, fin, nil
}

type financeErreur string

func (e financeErreur) Error() string { return string(e) }

const (
	errDateInvalide    = financeErreur("les dates doivent être au format AAAA-MM-JJ")
	errPeriodeInversee = financeErreur("la date de fin précède la date de début")
)

func construireRegistreFinancier(ctx context.Context, db *database.DB, debut, fin time.Time) (financeRapport, error) {
	rapport := financeRapport{
		Debut:       debut.Format(time.RFC3339),
		Fin:         fin.Format(time.RFC3339),
		Mouvements:  []financeMouvement{},
		Engagements: []financeEngagement{},
	}
	totaux := map[string]*financeTotaux{}
	pour := func(devise string) *financeTotaux {
		devise = strings.ToUpper(strings.TrimSpace(devise))
		if devise == "" {
			devise = "XOF"
		}
		if _, connu := totaux[devise]; !connu {
			totaux[devise] = &financeTotaux{Devise: devise}
		}
		return totaux[devise]
	}

	if err := lireMouvementsPaiement(ctx, db, debut, fin, &rapport, pour); err != nil {
		return rapport, err
	}
	if err := lireMouvementsDepense(ctx, db, debut, fin, &rapport, pour); err != nil {
		return rapport, err
	}
	if err := lireEngagements(ctx, db, debut, fin, &rapport, pour); err != nil {
		return rapport, err
	}

	// Du plus récent au plus ancien : un registre se lit par la fin.
	sort.SliceStable(rapport.Mouvements, func(i, j int) bool {
		return rapport.Mouvements[i].Date > rapport.Mouvements[j].Date
	})

	devises := make([]string, 0, len(totaux))
	for devise := range totaux {
		devises = append(devises, devise)
	}
	sort.Strings(devises)
	for _, devise := range devises {
		compte := totaux[devise]
		/*
		 * Le solde net ne retient que l'argent réellement déplacé.
		 *
		 * Ni l'attendu ni l'annulé n'y entrent : le premier n'est pas encore
		 * là, le second n'y sera jamais. Les y mêler donnerait une trésorerie
		 * flatteuse et fausse.
		 */
		compte.SoldeNet = compte.Encaisse - compte.Rembourse - compte.DepensesReglees
		// Ce qui reste dû au fisc: la taxe reçue, moins celle rendue avec
		// les remboursements.
		compte.TvaNette = compte.TvaCollectee - compte.TvaRemboursee
		rapport.Totaux = append(rapport.Totaux, *compte)
	}
	return rapport, nil
}

// lireMouvementsPaiement ajoute les encaissements et remboursements.
func lireMouvementsPaiement(ctx context.Context, db *database.DB, debut, fin time.Time,
	rapport *financeRapport, pour func(string) *financeTotaux) error {
	rows, err := db.QueryContext(ctx,
		`SELECT p.id, p.created_at, COALESCE(p.kind,'encaissement'), p.provider,
		        COALESCE(p.provider_reference,''), p.status, p.amount, p.currency,
		        COALESCE(p.receipt_number,''), COALESCE(p.note,''), COALESCE(p.recorded_by,''),
		        o.number, COALESCE(o.vat,0), COALESCE(o.total,0)
		 FROM payments p JOIN orders o ON o.id = p.order_id
		 WHERE p.created_at >= ? AND p.created_at < ?`,
		debut.Format(time.RFC3339), fin.Format(time.RFC3339))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var m financeMouvement
		var genre, statut string
		var tvaCommande, totalCommande int64
		if err := rows.Scan(&m.ID, &m.Date, &genre, &m.Moyen, &m.Reference, &statut,
			&m.Montant, &m.Devise, &m.Recu, &m.Note, &m.Auteur, &m.Commande,
			&tvaCommande, &totalCommande); err != nil {
			return err
		}
		compte := pour(m.Devise)
		m.Tva = partDeTVA(m.Montant, tvaCommande, totalCommande)
		if genre == "remboursement" {
			m.Sens, m.Nature, m.Etat = "sortie", "remboursement", "rembourse"
			m.Libelle = "Remboursement commande " + m.Commande
			compte.Rembourse += m.Montant
			compte.TvaRemboursee += m.Tva
		} else {
			m.Sens, m.Nature = "entree", "encaissement"
			m.Libelle = "Encaissement commande " + m.Commande
			/*
			 * Seul un encaissement abouti est de l'argent reçu. En attente,
			 * autorisé ou refusé, il est suivi mais compté à part — le
			 * confondre avec du réel gonflerait la trésorerie.
			 */
			switch statut {
			case "paid":
				m.Etat = "encaisse"
				compte.Encaisse += m.Montant
				compte.TvaCollectee += m.Tva
			case "failed":
				m.Etat = "echoue"
				compte.Echoue += m.Montant
			default:
				m.Etat = "en-attente"
				compte.EnAttente += m.Montant
			}
		}
		rapport.Mouvements = append(rapport.Mouvements, m)
	}
	return rows.Err()
}

/*
 * partDeTVA calcule la taxe contenue dans un encaissement partiel.
 *
 * Arrondi au plus proche, comme le reste du registre: la somme des parts peut
 * s'écarter d'un franc de la TVA de la commande sur plusieurs acomptes. C'est
 * assumé — l'alternative, traîner des centimes, serait pire pour un registre
 * tenu en francs CFA, qui n'a pas de subdivision.
 */
func partDeTVA(montant, tvaCommande, totalCommande int64) int64 {
	if tvaCommande <= 0 || totalCommande <= 0 || montant <= 0 {
		return 0
	}
	if montant >= totalCommande {
		// Paiement intégral, ou plus: la commande porte toute sa taxe et
		// pas davantage.
		return tvaCommande
	}
	return arrondiDivisionFinance(montant*tvaCommande, totalCommande)
}

func arrondiDivisionFinance(numerateur, denominateur int64) int64 {
	if denominateur <= 0 {
		return 0
	}
	quotient := numerateur / denominateur
	if reste := numerateur % denominateur; reste*2 >= denominateur {
		quotient++
	}
	return quotient
}

// lireMouvementsDepense ajoute les dépenses, réglées ou annulées.
func lireMouvementsDepense(ctx context.Context, db *database.DB, debut, fin time.Time,
	rapport *financeRapport, pour func(string) *financeTotaux) error {
	rows, err := db.QueryContext(ctx,
		`SELECT id, occurred_at, category, description, amount, currency,
		        supplier, invoice_reference, status
		 FROM expenses WHERE occurred_at >= ? AND occurred_at < ?`,
		debut.Format(time.RFC3339), fin.Format(time.RFC3339))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var m financeMouvement
		var categorie, description, fournisseur, statut string
		if err := rows.Scan(&m.ID, &m.Date, &categorie, &description, &m.Montant,
			&m.Devise, &fournisseur, &m.Reference, &statut); err != nil {
			return err
		}
		m.Sens, m.Nature, m.Moyen = "sortie", "depense", categorie
		m.Libelle = description
		m.Auteur = fournisseur
		compte := pour(m.Devise)
		if statut == "annule" {
			m.Etat = "annule"
			compte.DepensesAnnulees += m.Montant
		} else {
			m.Etat = "regle"
			compte.DepensesReglees += m.Montant
		}
		rapport.Mouvements = append(rapport.Mouvements, m)
	}
	return rows.Err()
}

/*
 * lireEngagements ajoute ce qui est promis mais pas encore encaissé.
 *
 * Ce n'est pas un mouvement : aucun argent n'a bougé. C'est pourtant la
 * moitié manquante d'un état financier — savoir qu'il reste 400 000 francs à
 * recouvrer, et combien de commandes annulées n'entreront jamais.
 */
func lireEngagements(ctx context.Context, db *database.DB, debut, fin time.Time,
	rapport *financeRapport, pour func(string) *financeTotaux) error {
	rows, err := db.QueryContext(ctx,
		`SELECT o.number, o.placed_at, o.status, o.total, o.currency,
		        COALESCE(SUM(CASE WHEN p.kind = 'remboursement' THEN 0
		                          WHEN p.status = 'paid' THEN p.amount ELSE 0 END), 0),
		        COALESCE(SUM(CASE WHEN p.kind = 'remboursement' THEN p.amount ELSE 0 END), 0)
		 FROM orders o LEFT JOIN payments p ON p.order_id = o.id
		 WHERE o.placed_at >= ? AND o.placed_at < ?
		 GROUP BY o.id
		 ORDER BY o.placed_at DESC`,
		debut.Format(time.RFC3339), fin.Format(time.RFC3339))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var e financeEngagement
		if err := rows.Scan(&e.Numero, &e.Date, &e.Statut, &e.Total, &e.Devise,
			&e.Encaisse, &e.Rembourse); err != nil {
			return err
		}
		compte := pour(e.Devise)
		if e.Statut == "annulee" {
			// Une commande annulée ne sera jamais encaissée : on la suit sans
			// jamais l'attendre.
			compte.CommandesAnnulees += e.Total
			e.Reste = 0
			rapport.Engagements = append(rapport.Engagements, e)
			continue
		}
		e.Reste = e.Total - (e.Encaisse - e.Rembourse)
		if e.Reste < 0 {
			e.Reste = 0
		}
		compte.ResteAEncaisser += e.Reste
		rapport.Engagements = append(rapport.Engagements, e)
	}
	return rows.Err()
}
