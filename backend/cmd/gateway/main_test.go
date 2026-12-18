package main

import (
	"net/http"
	"testing"
)

// La passerelle doit etre seule a poser les en-tetes CORS : deux
// Access-Control-Allow-Origin dans une meme reponse, meme identiques, font
// echouer la requete cote navigateur.
func TestStripUpstreamCORSRemovesAccessControlHeaders(t *testing.T) {
	response := &http.Response{Header: http.Header{}}
	response.Header.Set("Access-Control-Allow-Origin", "https://boutique.example")
	response.Header.Set("Access-Control-Allow-Methods", "GET, POST")
	response.Header.Set("Access-Control-Allow-Headers", "Authorization")
	response.Header.Set("Content-Type", "application/json")

	if err := stripUpstreamCORS(response); err != nil {
		t.Fatalf("stripUpstreamCORS: %v", err)
	}

	for _, name := range []string{
		"Access-Control-Allow-Origin",
		"Access-Control-Allow-Methods",
		"Access-Control-Allow-Headers",
	} {
		if got := response.Header.Values(name); len(got) != 0 {
			t.Errorf("%s devait etre retire, trouve %v", name, got)
		}
	}

	if got := response.Header.Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type ne doit pas etre touche, trouve %q", got)
	}
}

func TestStripUpstreamCORSDeduplicatesVary(t *testing.T) {
	response := &http.Response{Header: http.Header{}}
	response.Header.Add("Vary", "Origin")
	response.Header.Add("Vary", "Origin")
	response.Header.Add("Vary", "Accept-Encoding")

	if err := stripUpstreamCORS(response); err != nil {
		t.Fatalf("stripUpstreamCORS: %v", err)
	}

	got := response.Header.Values("Vary")
	if len(got) != 2 || got[0] != "Origin" || got[1] != "Accept-Encoding" {
		t.Errorf("Vary devait etre [Origin Accept-Encoding], trouve %v", got)
	}
}
