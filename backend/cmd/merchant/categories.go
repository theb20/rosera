package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/theb20/rosera/backend/internal/httpx"
)

type categoryDefinition struct {
	ID            string                  `json:"id"`
	Label         string                  `json:"label"`
	Subcategories []subcategoryDefinition `json:"subcategories"`
}

type subcategoryDefinition struct {
	ID    string           `json:"id"`
	Label string           `json:"label"`
	Types []typeDefinition `json:"types"`
}

type typeDefinition struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

func (s *service) loadCategories(ctx context.Context) ([]categoryDefinition, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet,
		s.catalogURL+"/v1/catalog/admin-config/catalog-categories", nil)
	if err != nil {
		return nil, fmt.Errorf("create categories request: %w", err)
	}
	response, err := s.httpClient.Do(request)
	if err != nil {
		return nil, fmt.Errorf("request Rosera categories: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Rosera category service returned HTTP %d", response.StatusCode)
	}
	var result struct {
		Value json.RawMessage `json:"value"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode Rosera categories: %w", err)
	}
	if len(result.Value) == 0 || string(result.Value) == "null" {
		return nil, errors.New("Rosera categories are not configured")
	}
	var categories []categoryDefinition
	if err := json.Unmarshal(result.Value, &categories); err != nil {
		return nil, fmt.Errorf("decode Rosera category data: %w", err)
	}
	if len(categories) == 0 {
		return nil, errors.New("Rosera categories are empty")
	}
	return categories, nil
}

func (s *service) categoriesHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) {
		return
	}
	if _, ok := s.merchantFromRequest(r); !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	categories, err := s.loadCategories(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "les catégories ROSERA sont indisponibles")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": categories})
}

func validateCategorySelection(categories []categoryDefinition, categoryID, subcategoryID, typeID string) error {
	categoryID = strings.TrimSpace(categoryID)
	subcategoryID = strings.TrimSpace(subcategoryID)
	typeID = strings.TrimSpace(typeID)
	for _, category := range categories {
		if category.ID != categoryID {
			continue
		}
		for _, subcategory := range category.Subcategories {
			if subcategory.ID != subcategoryID {
				continue
			}
			if len(subcategory.Types) == 0 && typeID == "" {
				return nil
			}
			for _, productType := range subcategory.Types {
				if productType.ID == typeID {
					return nil
				}
			}
			return errors.New("le type ne correspond pas au sous-rayon choisi")
		}
		return errors.New("le sous-rayon ne correspond pas à la catégorie choisie")
	}
	return errors.New("catégorie ROSERA invalide")
}
