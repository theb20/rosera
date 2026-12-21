// Vieillit les tentatives de paiement encore ouvertes.
//
// La réconciliation ne reprend pas une tentative de moins de dix minutes: une
// cliente est peut-être encore en train de taper son code sur son téléphone.
// Ce délai est juste en production et insupportable dans un essai, d'où cet
// outil, qui recule la date de création plutôt que de rendre le délai
// configurable — un délai configurable finirait par être mal réglé en
// production, et c'est un réglage qui coûte de l'argent.
package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func main() {
	if len(os.Args) < 2 {
		log.Fatal("usage: vieillisseur <dossier-de-donnees>")
	}
	db, err := database.Open(filepath.Join(os.Args[1], "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	resultat, err := db.Exec(`UPDATE payment_intents SET created_at=?
		WHERE status IN ('creation','incertain','en-cours')`,
		time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	if err != nil {
		log.Fatal(err)
	}
	lignes, err := resultat.RowsAffected()
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("%d tentative(s) vieillie(s)\n", lignes)
}
