package main

import "testing"

func TestValidateCategorySelectionUsesLiveDefinition(t *testing.T) {
	categories := []categoryDefinition{
		{
			ID: "soins",
			Subcategories: []subcategoryDefinition{{
				ID:    "visage",
				Types: []typeDefinition{{ID: "serum"}, {ID: "creme"}},
			}},
		},
	}

	if err := validateCategorySelection(categories, "soins", "visage", "serum"); err != nil {
		t.Fatalf("valid category selection rejected: %v", err)
	}
	if err := validateCategorySelection(categories, "soins", "corps", "serum"); err == nil {
		t.Fatal("subcategory from another category was accepted")
	}
	if err := validateCategorySelection(categories, "unknown", "visage", "serum"); err == nil {
		t.Fatal("category absent from the live definition was accepted")
	}
}

func TestAllowedRevisionTransition(t *testing.T) {
	cases := []struct {
		from, to string
		want     bool
	}{
		{"submitted", "in_review", true},
		{"in_review", "pending_approval", true},
		{"pending_approval", "approved", true},
		{"pending_approval", "rejected", true},
		{"approved", "published", false},
		{"draft", "approved", false},
	}
	for _, test := range cases {
		t.Run(test.from+"_"+test.to, func(t *testing.T) {
			if got := allowedRevisionTransition(test.from, test.to); got != test.want {
				t.Fatalf("allowedRevisionTransition(%q, %q) = %t, want %t", test.from, test.to, got, test.want)
			}
		})
	}
}

func TestCanCreateDraftFromRevisionStatus(t *testing.T) {
	tests := []struct {
		status string
		want   bool
	}{
		{status: "draft", want: false},
		{status: "submitted", want: true},
		{status: "in_review", want: true},
		{status: "pending_approval", want: true},
		{status: "approved", want: true},
		{status: "rejected", want: true},
		{status: "published", want: true},
		{status: "unknown", want: false},
	}
	for _, test := range tests {
		t.Run(test.status, func(t *testing.T) {
			if got := canCreateDraftFrom(test.status); got != test.want {
				t.Fatalf("canCreateDraftFrom(%q) = %t, want %t", test.status, got, test.want)
			}
		})
	}
}

func TestIsMerchantImageID(t *testing.T) {
	tests := []struct {
		name string
		id   string
		want bool
	}{
		{name: "generated image id", id: "0123456789abcdef0123456789abcdef", want: true},
		{name: "too short", id: "0123456789abcdef", want: false},
		{name: "path", id: "../0123456789abcdef0123456789abcdef", want: false},
		{name: "non-hex", id: "0123456789abcdef0123456789abcdeg", want: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isMerchantImageID(test.id); got != test.want {
				t.Fatalf("isMerchantImageID(%q) = %t, want %t", test.id, got, test.want)
			}
		})
	}
}
