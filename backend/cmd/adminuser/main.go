// Commande adminuser gère les comptes du back-office.
//
// Elle remplace les variables d'environnement ADMIN_EMAIL / ADMIN_PASSWORD:
// le mot de passe n'est plus comparé en clair, il est haché avec le même
// PBKDF2 que les comptes clientes, et il se change sans redéployer.
//
//	go run ./cmd/adminuser -list
//	go run ./cmd/adminuser -email frederick@example.com -name "Frederick Ahobaut"
//	go run ./cmd/adminuser -email frederick@example.com -role lecteur
//	go run ./cmd/adminuser -email frederick@example.com -suspend
//
// Le mot de passe n'est jamais passé en argument: il serait visible dans
// `ps` et dans l'historique du shell. Il est demandé sur l'entrée standard,
// sans écho, ou lu depuis un tube pour les scripts.
package main

import (
	"bufio"
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/password"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "adminuser: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	var (
		email    = flag.String("email", "", "adresse e-mail du compte à créer ou mettre à jour")
		name     = flag.String("name", "", "nom affiché dans le back-office")
		list     = flag.Bool("list", false, "lister les comptes existants")
		role     = flag.String("role", "", "rôle: proprietaire, gestionnaire ou lecteur (défaut: gestionnaire à la création, inchangé ensuite)")
		suspend  = flag.Bool("suspend", false, "suspendre le compte (connexion refusée)")
		activate = flag.Bool("activate", false, "réactiver un compte suspendu")
		dataDir  = flag.String("data", env("DATA_DIR", "./data"), "dossier contenant rosera.sqlite")
	)
	flag.Parse()

	db, err := database.Open(filepath.Join(*dataDir, "rosera.sqlite"))
	if err != nil {
		return err
	}
	defer db.Close()
	ctx := context.Background()

	if *list {
		return listerComptes(ctx, db)
	}
	if *email == "" {
		flag.Usage()
		return errors.New("-email est requis (ou -list)")
	}
	adresse := strings.ToLower(strings.TrimSpace(*email))
	if !strings.Contains(adresse, "@") || strings.ContainsAny(adresse, " \t") {
		return fmt.Errorf("adresse e-mail invalide: %q", adresse)
	}

	// Le rôle est validé ici plutôt que laissé à la contrainte SQLite: une
	// faute de frappe doit dire laquelle, pas « CHECK constraint failed ».
	roleDemande := strings.ToLower(strings.TrimSpace(*role))
	switch roleDemande {
	case "", "proprietaire", "gestionnaire", "lecteur":
	default:
		return fmt.Errorf("rôle inconnu: %q (proprietaire, gestionnaire ou lecteur)", *role)
	}

	if *suspend || *activate {
		if *suspend && *activate {
			return errors.New("-suspend et -activate s'excluent")
		}
		statut := "active"
		if *suspend {
			statut = "suspended"
		}
		resultat, err := db.ExecContext(ctx,
			`UPDATE admin_users SET status=?,updated_at=? WHERE email=? COLLATE NOCASE`,
			statut, maintenant(), adresse)
		if err != nil {
			return err
		}
		lignes, _ := resultat.RowsAffected()
		if lignes == 0 {
			return fmt.Errorf("aucun compte pour %s", adresse)
		}
		fmt.Printf("%s: statut = %s\n", adresse, statut)
		return nil
	}

	// Changer un rôle ne demande pas de mot de passe: l'exiger obligerait à
	// réinitialiser l'accès de quelqu'un pour pouvoir le promouvoir. Sur un
	// compte qui existe déjà, `-role` ne fait donc que cela. Sur une adresse
	// inconnue, on continue vers la création, où le rôle sert de rôle initial.
	if roleDemande != "" {
		resultat, err := db.ExecContext(ctx,
			`UPDATE admin_users SET role=?,updated_at=? WHERE email=? COLLATE NOCASE`,
			roleDemande, maintenant(), adresse)
		if err != nil {
			return err
		}
		if lignes, _ := resultat.RowsAffected(); lignes > 0 {
			fmt.Printf("%s: rôle = %s\n", adresse, roleDemande)
			return nil
		}
	}

	motDePasse, err := lireMotDePasse()
	if err != nil {
		return err
	}
	if len([]rune(motDePasse)) < password.MinLength {
		return fmt.Errorf("mot de passe trop court: %d caractères, minimum %d",
			len([]rune(motDePasse)), password.MinLength)
	}
	if len([]rune(motDePasse)) > password.MaxLength {
		return fmt.Errorf("mot de passe trop long: maximum %d caractères", password.MaxLength)
	}

	hash, sel, err := password.Hash(motDePasse)
	if err != nil {
		return err
	}

	var id, nomExistant string
	err = db.QueryRowContext(ctx, `SELECT id,name FROM admin_users WHERE email=? COLLATE NOCASE`, adresse).
		Scan(&id, &nomExistant)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		nom := strings.TrimSpace(*name)
		if nom == "" {
			nom = adresse
		}
		roleNouveau := roleDemande
		if roleNouveau == "" {
			roleNouveau = "gestionnaire"
		}
		if _, err := db.ExecContext(ctx, `INSERT INTO admin_users
			(id,email,name,password_hash,password_salt,password_iterations,status,role,created_by,created_at,updated_at)
			VALUES(?,?,?,?,?,?,'active',?,'cli',?,?)`,
			uuid.NewString(), adresse, nom, hash, sel, password.Iterations, roleNouveau,
			maintenant(), maintenant()); err != nil {
			return err
		}
		fmt.Printf("compte administrateur créé: %s (%s, %s)\n", adresse, nom, roleNouveau)
		return nil
	case err != nil:
		return err
	}

	nom := strings.TrimSpace(*name)
	if nom == "" {
		nom = nomExistant
	}
	if _, err := db.ExecContext(ctx, `UPDATE admin_users
		SET name=?,password_hash=?,password_salt=?,password_iterations=?,updated_at=? WHERE id=?`,
		nom, hash, sel, password.Iterations, maintenant(), id); err != nil {
		return err
	}
	// Changer de mot de passe doit fermer les sessions ouvertes: sinon le
	// navigateur qu'on cherchait à déconnecter garde son jeton valide.
	resultat, err := db.ExecContext(ctx, `DELETE FROM admin_sessions WHERE email=? COLLATE NOCASE`, adresse)
	if err != nil {
		return err
	}
	fermees, _ := resultat.RowsAffected()
	fmt.Printf("mot de passe mis à jour: %s (%d session(s) fermée(s))\n", adresse, fermees)
	return nil
}

func listerComptes(ctx context.Context, db *database.DB) error {
	rows, err := db.QueryContext(ctx,
		`SELECT email,name,role,status,created_at,COALESCE(last_login_at,'jamais') FROM admin_users ORDER BY email`)
	if err != nil {
		return err
	}
	defer rows.Close()
	vide := true
	for rows.Next() {
		var email, nom, role, statut, cree, connexion string
		if err := rows.Scan(&email, &nom, &role, &statut, &cree, &connexion); err != nil {
			return err
		}
		vide = false
		fmt.Printf("%-34s  %-24s  %-13s  %-9s  créé %s  dernière connexion %s\n",
			email, nom, role, statut, cree, connexion)
	}
	if vide {
		fmt.Println("aucun compte administrateur")
	}
	return rows.Err()
}

// lireMotDePasse demande le mot de passe deux fois sur un terminal, en
// coupant l'écho. Sur un tube, il lit l'entrée telle quelle, sans confirmer.
func lireMotDePasse() (string, error) {
	infos, err := os.Stdin.Stat()
	if err != nil {
		return "", err
	}
	if infos.Mode()&os.ModeCharDevice == 0 {
		brut, err := io.ReadAll(io.LimitReader(os.Stdin, 1<<12))
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(brut), "\r\n"), nil
	}

	restaurer := couperEcho()
	defer restaurer()

	lecteur := bufio.NewReader(os.Stdin)
	fmt.Fprint(os.Stderr, "Mot de passe: ")
	premier, err := lecteur.ReadString('\n')
	if err != nil {
		return "", err
	}
	fmt.Fprint(os.Stderr, "\nConfirmer: ")
	second, err := lecteur.ReadString('\n')
	if err != nil {
		return "", err
	}
	fmt.Fprintln(os.Stderr)

	premier = strings.TrimRight(premier, "\r\n")
	second = strings.TrimRight(second, "\r\n")
	if premier != second {
		return "", errors.New("les deux saisies diffèrent")
	}
	return premier, nil
}

// couperEcho désactive l'écho du terminal via stty, pour ne pas ajouter de
// dépendance au seul usage d'une saisie masquée. Si stty est absent, la
// saisie reste visible: mieux vaut un mot de passe affiché qu'un outil qui
// refuse de créer le premier compte.
func couperEcho() func() {
	commande := exec.Command("stty", "-echo")
	commande.Stdin = os.Stdin
	if err := commande.Run(); err != nil {
		fmt.Fprintln(os.Stderr, "note: la saisie restera visible à l'écran")
		return func() {}
	}
	return func() {
		restaurer := exec.Command("stty", "echo")
		restaurer.Stdin = os.Stdin
		_ = restaurer.Run()
	}
}

func maintenant() string {
	return time.Now().UTC().Format(time.RFC3339)
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
