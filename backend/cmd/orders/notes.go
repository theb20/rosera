package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

const maxOrderNoteLength = 2000

type orderNote struct {
	ID        string    `json:"id"`
	Author    string    `json:"author"`
	Note      string    `json:"note"`
	CreatedAt time.Time `json:"createdAt"`
}

func orderNotes(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	switch r.Method {
	case http.MethodGet:
		listOrderNotes(db, w, r, number)
	case http.MethodPost:
		createOrderNote(db, w, r, number)
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func listOrderNotes(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	var orderID string
	if err := db.QueryRowContext(r.Context(), `SELECT id FROM orders WHERE number=?`, number).Scan(&orderID); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	} else if err != nil {
		log.Printf("load order for internal notes %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not load order notes")
		return
	}

	rows, err := db.QueryContext(r.Context(), `SELECT id,actor,json_extract(payload_json,'$.note'),created_at
		FROM audit_events WHERE resource='order-note' AND resource_id=? AND action='order-note-added'
		ORDER BY created_at,id`, orderID)
	if err != nil {
		log.Printf("list internal notes for order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not load order notes")
		return
	}
	defer rows.Close()
	items := make([]orderNote, 0)
	for rows.Next() {
		var item orderNote
		var createdAt string
		if err := rows.Scan(&item.ID, &item.Author, &item.Note, &createdAt); err != nil {
			log.Printf("read internal note for order %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not read order notes")
			return
		}
		item.CreatedAt, err = time.Parse(time.RFC3339Nano, createdAt)
		if err != nil {
			log.Printf("parse internal note timestamp for order %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "stored order note is invalid")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		log.Printf("iterate internal notes for order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not read order notes")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
}

func createOrderNote(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	r.Body = http.MaxBytesReader(w, r.Body, 12<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input struct {
		Note string `json:"note"`
	}
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid order note")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid order note")
		return
	}
	input.Note = strings.TrimSpace(input.Note)
	if input.Note == "" || utf8.RuneCountInString(input.Note) > maxOrderNoteLength {
		httpx.Error(w, http.StatusBadRequest, "order note must contain 1 to 2000 characters")
		return
	}

	var orderID string
	if err := db.QueryRowContext(r.Context(), `SELECT id FROM orders WHERE number=?`, number).Scan(&orderID); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	} else if err != nil {
		log.Printf("load order for internal note %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order note")
		return
	}

	actor, ok, err := authz.Identite(r)
	if err != nil {
		log.Printf("identify administrator for order note %s: %v", number, err)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return
	}
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "admin authentication required")
		return
	}
	actor = strings.TrimSpace(actor)
	if actor == "" {
		actor = "admin"
	}

	id, err := randomHex(16)
	if err != nil {
		log.Printf("create internal note id for order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order note")
		return
	}
	now := time.Now().UTC()
	payload, err := json.Marshal(map[string]string{"note": input.Note})
	if err != nil {
		log.Printf("encode internal note for order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order note")
		return
	}
	if _, err := db.ExecContext(r.Context(), `INSERT INTO audit_events
		(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES(?,?,'order-note-added','order-note',?,?,?)`,
		id, actor, orderID, string(payload), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("save internal note for order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order note")
		return
	}
	httpx.JSON(w, http.StatusCreated, orderNote{ID: id, Author: actor, Note: input.Note, CreatedAt: now})
}
