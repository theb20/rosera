package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/kundello"
)

type Notification struct {
	ID        string          `json:"id"`
	Channel   string          `json:"channel"`
	Recipient string          `json:"recipient"`
	Subject   string          `json:"subject"`
	Body      string          `json:"body"`
	Data      json.RawMessage `json:"data"`
	CreatedAt time.Time       `json:"createdAt"`
	ReadAt    *time.Time      `json:"readAt"`
}

func main() {
	port := env("NOTIFICATIONS_PORT", "8087")
	dataDir := env("DATA_DIR", "./data")
	db, err := database.Open(filepath.Join(dataDir, "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := importLegacyNotifications(db, filepath.Join(dataDir, "notifications.json")); err != nil {
		log.Fatalf("import legacy notifications: %v", err)
	}

	// L'envoyeur tourne dans ce service, à côté de l'API : il n'y a qu'un
	// processus à surveiller, et la file est la même base. Le jour où le
	// volume l'exige, le même binaire lancé avec MAIL_WORKER_ONLY donnera
	// un envoyeur séparé sans rien changer d'autre.
	envoyeur := demarrerEnvoyeur(db.DB)
	ctx, arreter := context.WithCancel(context.Background())
	defer arreter()
	go envoyeur.Tourner(ctx, intervalleEnvoi)

	// Les demandes d'avis partent par le même processus, et pour la même
	// raison : une seule boucle à surveiller, la même base. Sans
	// KUNDELLO_AUTH, Tourner se retire immédiatement en le disant.
	go kundello.Nouveau(db.DB, kundello.ConfigurationDepuisEnv()).Tourner(ctx, intervalleAvis)

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("notifications"))
	mux.HandleFunc(emailsPath, emails(db))
	mux.HandleFunc(desabonnementPath, desabonnement(envoyeur))
	mux.HandleFunc(webhookPath, webhookResend(db, envoyeur, env("RESEND_WEBHOOK_SECRET", ""), receptionDepuisEnv()))
	mux.HandleFunc(marchandPath, decisionCatalogueMarchand(db, envoyeur, jetonServiceDepuisEnv()))
	mux.HandleFunc("/v1/notifications", notificationCollection(db))
	mux.HandleFunc("/v1/notifications/", notificationResource(db))

	log.Printf("notifications service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func notificationCollection(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		if r.Method != http.MethodGet {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		limit, offset, ok := pageParameters(r)
		if !ok {
			httpx.Error(w, http.StatusBadRequest, "invalid pagination parameters")
			return
		}
		var total, unread int
		if err := db.QueryRowContext(r.Context(), `SELECT count(*),COALESCE(sum(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END),0)
			FROM notifications`).Scan(&total, &unread); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count notifications")
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT id,channel,recipient,subject,body,data_json,created_at,read_at
			FROM notifications ORDER BY created_at DESC,id LIMIT ? OFFSET ?`, limit, offset)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load notifications")
			return
		}
		defer rows.Close()
		items := make([]Notification, 0)
		for rows.Next() {
			var item Notification
			var data, createdAt string
			var readAt sql.NullString
			if err := rows.Scan(&item.ID, &item.Channel, &item.Recipient, &item.Subject, &item.Body,
				&data, &createdAt, &readAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read notifications")
				return
			}
			item.Data = json.RawMessage(data)
			if item.CreatedAt, err = time.Parse(time.RFC3339, createdAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "stored notification has invalid date")
				return
			}
			if readAt.Valid {
				read, err := time.Parse(time.RFC3339, readAt.String)
				if err != nil {
					httpx.Error(w, http.StatusInternalServerError, "stored notification has invalid read date")
					return
				}
				item.ReadAt = &read
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read notifications")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{
			"items": items, "total": total, "unread": unread, "limit": limit, "offset": offset,
		})
	}
}

func notificationResource(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/v1/notifications/"), "/")
		if id == "" || strings.Contains(id, "/") {
			httpx.Error(w, http.StatusNotFound, "notification not found")
			return
		}
		if r.Method != http.MethodPatch {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		now := time.Now().UTC()
		result, err := db.ExecContext(r.Context(), `UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?`,
			now.Format(time.RFC3339), id)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update notification")
			return
		}
		changed, err := result.RowsAffected()
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update notification")
			return
		}
		if changed == 0 {
			httpx.Error(w, http.StatusNotFound, "notification not found")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"id": id, "readAt": now})
	}
}

func importLegacyNotifications(db *database.DB, path string) error {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var items []Notification
	if err := json.Unmarshal(raw, &items); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	seen := make(map[string]int, len(items))
	for index, item := range items {
		item.ID = strings.TrimSpace(item.ID)
		item.Subject = strings.TrimSpace(item.Subject)
		if item.ID == "" || item.Subject == "" {
			return errors.New("legacy notification is missing id or subject")
		}
		originalID := item.ID
		if seen[originalID] > 0 {
			item.ID += "-legacy-" + strconv.Itoa(index)
		}
		seen[originalID]++
		if len(item.Data) == 0 {
			item.Data = json.RawMessage(`{}`)
		}
		if !json.Valid(item.Data) {
			return errors.New("legacy notification contains invalid data")
		}
		if item.CreatedAt.IsZero() {
			item.CreatedAt = time.Now().UTC()
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO notifications
			(id,channel,recipient,subject,body,data_json,created_at) VALUES(?,?,?,?,?,?,?)`,
			item.ID, item.Channel, item.Recipient, item.Subject, item.Body, string(item.Data),
			item.CreatedAt.UTC().Format(time.RFC3339)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func pageParameters(r *http.Request) (int, int, bool) {
	limit, offset := 25, 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 100 {
			return 0, 0, false
		}
		limit = value
	}
	if raw := r.URL.Query().Get("offset"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 {
			return 0, 0, false
		}
		offset = value
	}
	return limit, offset, true
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	_, ok := authz.Exiger(w, r)
	return ok
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
