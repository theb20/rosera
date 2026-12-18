package main

import (
	"os"
	"regexp"
	"sort"
	"testing"
)

// TestDockerfileCompileChaqueServiceDuLanceur garde en phase deux listes qui
// vivent dans des fichiers différents.
//
// Le lanceur exécute /app/<service> pour chaque entrée de `specs`. Si le
// Dockerfile ne compile pas ce binaire, `cmd.Start` échoue, le lanceur rend
// la main et le conteneur entier s'arrête: l'API répond 502 sur toutes ses
// routes, sans que rien n'indique qu'il ne manquait qu'un fichier. C'est
// exactement ce qui est arrivé quand `gateway` a été ajouté au lanceur sans
// l'être au Dockerfile.
func TestDockerfileCompileChaqueServiceDuLanceur(t *testing.T) {
	source, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	attendus := map[string]bool{}
	for _, correspondance := range regexp.MustCompile(`\{name: "([a-z]+)"`).FindAllSubmatch(source, -1) {
		attendus[string(correspondance[1])] = true
	}
	if len(attendus) == 0 {
		t.Fatal("aucun service trouvé dans specs: le test ne vérifie plus rien")
	}

	dockerfile, err := os.ReadFile("../../Dockerfile")
	if err != nil {
		t.Fatal(err)
	}
	// On lit la déclaration SERVICES, pas les boucles: celle qui vérifie la
	// présence des binaires cite les mêmes noms, et la compter reviendrait à
	// confronter le Dockerfile à lui-même.
	declaration := regexp.MustCompile(`SERVICES="([a-z ]+)"`).FindSubmatch(dockerfile)
	if declaration == nil {
		t.Fatal(`déclaration SERVICES="..." introuvable dans le Dockerfile`)
	}
	construits := map[string]bool{}
	for _, nom := range regexp.MustCompile(`[a-z]+`).FindAllString(string(declaration[1]), -1) {
		construits[nom] = true
	}

	manquants := []string{}
	for service := range attendus {
		if !construits[service] {
			manquants = append(manquants, service)
		}
	}
	sort.Strings(manquants)
	if len(manquants) > 0 {
		t.Fatalf("le lanceur démarre ces services mais le Dockerfile ne les compile pas: %v\n"+
			"l'image produite planterait au démarrage avec « start <service>: no such file »", manquants)
	}
}
