// Sème une commande prête à être tarifée puis payée.
//
// La création d'une commande passe normalement par l'API, mais celle-ci exige
// une vérification Turnstile dont le point d'entrée est fixé en dur sur
// Cloudflare: on ne peut pas la détourner par l'environnement, et c'est très
// bien ainsi. Ce que ce banc d'essai éprouve est la chaîne de paiement, pas
// la création de commande, qui a ses propres tests.
//
// La commande est semée « en attente », prix non confirmé: c'est l'état réel
// d'une demande qui vient d'arriver, et le scénario vérifie justement qu'on
// ne peut pas la payer avant que la gérante en ait arrêté le prix.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func main() {
	if len(os.Args) < 4 {
		log.Fatal("usage: semeur <dossier-de-donnees> <numero> <jeton-client>")
	}
	dossier, numero, jeton := os.Args[1], os.Args[2], os.Args[3]

	db, err := database.Open(filepath.Join(dossier, "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	if _, err := db.Exec(`INSERT OR IGNORE INTO brands(id,name) VALUES('marque','Marque')`); err != nil {
		log.Fatal(err)
	}
	if _, err := db.Exec(`INSERT OR IGNORE INTO products(id,name,brand_id,price,stock,payload_json)
		VALUES('produit','Sérum','marque',15000,50,'{"stock":50}')`); err != nil {
		log.Fatal(err)
	}

	identifiant := "commande-" + numero
	commande := map[string]any{
		"id": identifiant, "number": numero, "status": "en-attente",
		"pricingStatus": "awaiting_confirmation", "paymentStatus": "not_configured",
		"contact": map[string]string{
			"firstName": "Awa", "lastName": "Koné",
			"email": "awa@example.test", "phone": "+2250700000000",
		},
		"shippingAddress": map[string]string{"address": "Rue 1", "city": "Abidjan"},
		"shippingMethod":  map[string]string{"id": "domicile", "label": "À domicile"},
		"paymentMethod":   map[string]string{"id": "wave", "label": "Wave"},
		"items": []map[string]any{{
			"productId": "produit", "qty": 1, "name": "Sérum",
			"brand": "Marque", "unitPrice": 15000,
		}},
		"samples": []string{}, "gift": map[string]any{"wrap": false},
		"totals":        map[string]any{"subtotal": 15000, "total": 15000},
		"placedAt":      time.Now().UTC().Format(time.RFC3339),
		"currency":      "XOF",
		"statusHistory": []any{},
	}
	charge, err := json.Marshal(commande)
	if err != nil {
		log.Fatal(err)
	}
	// Seul le hachage du jeton est stocké, comme pour une vraie commande.
	somme := sha256.Sum256([]byte(jeton))

	if _, err := db.Exec(`INSERT INTO orders
		(id,number,status,currency,subtotal,total,customer_snapshot,shipping_snapshot,
		 payload_json,placed_at,pricing_status,lookup_token_hash)
		VALUES(?,?,'en-attente','XOF',15000,15000,'{}','{}',?,?,'awaiting_confirmation',?)`,
		identifiant, numero, string(charge),
		time.Now().UTC().Format(time.RFC3339Nano), hex.EncodeToString(somme[:])); err != nil {
		log.Fatal(err)
	}
	fmt.Println("commande semée:", numero)
}
