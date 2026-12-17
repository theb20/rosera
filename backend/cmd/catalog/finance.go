package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

const costsPath = "/v1/catalog/costs"

// cleFinance liste les champs qui ne doivent jamais atteindre la boutique.
//
// Ils voyagent dans le même objet produit que le reste — c'est commode pour
// qui remplit la grille, qui n'a qu'une ligne à saisir — mais ils sont
// retirés du payload avant l'écriture et rangés dans product_costs. Le
// catalogue public ne peut donc pas les laisser échapper, même si une route
// future oubliait de filtrer quoi que ce soit.
var cleFinance = []string{"costEur", "margin"}

// sansFinance rend le JSON du produit débarrassé du prix d'achat et de la marge.
func sansFinance(raw json.RawMessage) (json.RawMessage, error) {
	var objet map[string]json.RawMessage
	if err := json.Unmarshal(raw, &objet); err != nil {
		// Ce n'est pas un objet : rien à retirer, et le reste du code
		// refusera la valeur de toute façon.
		return raw, nil
	}
	present := false
	for _, cle := range cleFinance {
		if _, ok := objet[cle]; ok {
			delete(objet, cle)
			present = true
		}
	}
	if !present {
		return raw, nil
	}
	return json.Marshal(objet)
}

// enregistrerCout range le prix d'achat et la marge d'un produit.
//
// Un champ absent du corps envoyé laisse la valeur en place : réimporter une
// grille qui ne porte pas la colonne de prix d'achat ne doit pas effacer des
// coûts saisis ailleurs. Une cellule vidée volontairement est, elle,
// transmise à zéro et efface la valeur.
func enregistrerCout(ctx context.Context, tx *sql.Tx, id string, input productInput) error {
	if input.CostEUR == nil && input.Margin == nil {
		return nil
	}
	var cout any
	var marge any
	if input.CostEUR != nil && *input.CostEUR > 0 {
		cout = *input.CostEUR
	}
	if input.Margin != nil && *input.Margin > 0 && *input.Margin < 100 {
		marge = *input.Margin
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO product_costs(product_id,cost_eur_cents,margin_rate,updated_at)
		VALUES(?,?,?,CURRENT_TIMESTAMP)
		ON CONFLICT(product_id) DO UPDATE SET
			cost_eur_cents=COALESCE(excluded.cost_eur_cents, product_costs.cost_eur_cents),
			margin_rate=COALESCE(excluded.margin_rate, product_costs.margin_rate),
			updated_at=CURRENT_TIMESTAMP`, id, cout, marge)
	return err
}

type coutLigne struct {
	ProductID string   `json:"productId"`
	CostEUR   *int64   `json:"costEur"`
	Margin    *float64 `json:"margin"`
	UpdatedAt string   `json:"updatedAt"`
}

// costs sert les prix d'achat au back-office, et à lui seul.
//
// Route séparée du catalogue plutôt que champ ajouté aux produits : la liste
// des produits est publique, et une réponse qui change de forme selon celui
// qui la demande finit toujours par être servie à la mauvaise personne —
// depuis un cache, un journal, ou une capture d'écran.
func costs(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT product_id,cost_eur_cents,margin_rate,updated_at FROM product_costs ORDER BY product_id`)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "database unavailable")
			return
		}
		defer rows.Close()

		items := make([]coutLigne, 0)
		for rows.Next() {
			var ligne coutLigne
			var cout sql.NullInt64
			var marge sql.NullFloat64
			if err := rows.Scan(&ligne.ProductID, &cout, &marge, &ligne.UpdatedAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "database unavailable")
				return
			}
			if cout.Valid {
				valeur := cout.Int64
				ligne.CostEUR = &valeur
			}
			if marge.Valid {
				valeur := marge.Float64
				ligne.Margin = &valeur
			}
			items = append(items, ligne)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "database unavailable")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
	}
}

const financeSettingsPath = "/v1/catalog/finance-settings"

// financeSettings garde les réglages de marge et de change.
//
// Volontairement hors de /v1/catalog/admin-config : cette route-là se lit
// sans session, ce qui convient aux modes de livraison ou aux collections,
// mais pas à un taux de marge. Même stockage, même forme, lecture réservée.
func financeSettings(db *database.DB) http.HandlerFunc {
	const cle = "finance-settings"
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		switch r.Method {
		case http.MethodGet:
			var raw, updatedAt string
			err := db.QueryRowContext(r.Context(), `SELECT payload_json,updated_at FROM site_content WHERE content_key=?`, cle).Scan(&raw, &updatedAt)
			if err == sql.ErrNoRows {
				httpx.JSON(w, http.StatusOK, map[string]any{"value": nil, "updatedAt": nil})
				return
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load finance settings")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]any{"value": json.RawMessage(raw), "updatedAt": updatedAt})
		case http.MethodPut:
			r.Body = http.MaxBytesReader(w, r.Body, 1<<18)
			var input struct {
				Value json.RawMessage `json:"value"`
			}
			if err := json.NewDecoder(r.Body).Decode(&input); err != nil || len(input.Value) == 0 {
				httpx.Error(w, http.StatusBadRequest, "a JSON object value is required")
				return
			}
			var objet map[string]any
			if err := json.Unmarshal(input.Value, &objet); err != nil {
				httpx.Error(w, http.StatusBadRequest, "finance settings must be a JSON object")
				return
			}
			if _, err := db.ExecContext(r.Context(), `INSERT INTO site_content(content_key,payload_json,updated_at)
				VALUES(?,?,CURRENT_TIMESTAMP)
				ON CONFLICT(content_key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=CURRENT_TIMESTAMP`,
				cle, string(input.Value)); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save finance settings")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]any{"value": input.Value})
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}
