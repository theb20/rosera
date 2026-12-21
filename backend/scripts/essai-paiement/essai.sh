#!/bin/bash
# Éprouve la chaîne de paiement en ligne de bout en bout, sans compte marchand.
#
# Les tests Go du paquet couvrent déjà la logique. Ce script couvre ce qu'ils
# ne peuvent pas couvrir : le vrai service, lancé comme en production, avec
# ses variables d'environnement, son HTTP réel, sa base SQLite réelle, ses
# signatures réelles, et le passage par la passerelle d'entrée.
#
# Trois choses se cassent là et nulle part ailleurs :
#
#   1. La configuration. Une clé dans la mauvaise variable, et le service
#      démarre « éteint » sans que personne ne s'en aperçoive avant la
#      première cliente.
#
#   2. Le proxy. La signature des rappels porte sur le corps BRUT. Un
#      intermédiaire qui le réencode fait rejeter CHAQUE paiement, et le
#      symptôme est silencieux : l'argent arrive chez le prestataire et
#      n'apparaît jamais dans la boutique.
#
#   3. L'horloge. Une boucle qui ne tourne pas ne se voit pas non plus, et
#      c'est elle qui rattrape les rappels perdus.
#
# À lancer avant chaque déploiement qui touche au paiement.
#
#   ./scripts/essai-paiement/essai.sh           # ~10 s, sans l'horloge
#   ./scripts/essai-paiement/essai.sh --tout    # ~90 s, l'horloge comprise
#
# Aucune clé GeniusPay n'est nécessaire et aucun appel ne sort de la machine :
# la passerelle est simulée par scripts/essai-paiement/passerelle.

set -u

RACINE=$(cd "$(dirname "$0")/../.." && pwd)
TRAVAIL=$(mktemp -d)
BASE_PORT=${BASE_PORT:-9400}
PORT_AUTH=$((BASE_PORT + 1))
PORT_PASSERELLE=$((BASE_PORT + 2))
PORT_COMMANDES=$((BASE_PORT + 3))
PORT_ENTREE=$((BASE_PORT + 4))

ADMIN="Authorization: Bearer jeton-admin-essai"
JETON=jeton-client-essai
SECRET=whsec_essai_bout_en_bout

echecs=0
PIDS=()

nettoyer() {
  for pid in ${PIDS+"${PIDS[@]}"}; do
    kill -TERM "$pid" 2>/dev/null
  done
  wait 2>/dev/null
  rm -rf "$TRAVAIL"
}
trap nettoyer EXIT

verifier() { # description, attendu, obtenu
  if [ "$2" = "$3" ]; then
    printf '  \033[32m✓\033[0m %s\n' "$1"
  else
    printf '  \033[31m✗\033[0m %s\n      attendu : %s\n      obtenu  : %s\n' "$1" "$2" "$3"
    echecs=$((echecs + 1))
  fi
}

titre() { printf '\n\033[1m── %s\033[0m\n' "$1"; }

attendre() { # url
  for _ in $(seq 1 60); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.2
  done
  echo "  ✗ $1 ne répond pas" >&2
  return 1
}

for outil in curl jq go; do
  command -v "$outil" >/dev/null || { echo "$outil est nécessaire"; exit 2; }
done

titre "Compilation"
cd "$RACINE" || exit 2
for cible in orders gateway; do
  go build -o "$TRAVAIL/$cible" "./cmd/$cible" || exit 2
done
for cible in passerelle semeur vieillisseur; do
  go build -o "$TRAVAIL/$cible" "./scripts/essai-paiement/$cible" || exit 2
done
echo "  ✓ services et outils d'essai compilés"

# --------------------------------------------------------------------------
# Phase 1 — le parcours complet, en appelant le service directement.
# --------------------------------------------------------------------------
DONNEES="$TRAVAIL/donnees"
mkdir -p "$DONNEES"
COMMANDES="http://localhost:$PORT_COMMANDES"
PASSERELLE="http://localhost:$PORT_PASSERELLE"

"$TRAVAIL/passerelle" "$PORT_AUTH" "$PORT_PASSERELLE" "$COMMANDES" > "$TRAVAIL/passerelle.log" 2>&1 &
PIDS+=($!)

AUTH_URL="http://localhost:$PORT_AUTH" \
DATA_DIR="$DONNEES" ORDERS_PORT="$PORT_COMMANDES" \
GENIUSPAY_API_URL="$PASSERELLE/api/v1/merchant" \
GENIUSPAY_API_KEY=pk_sandbox_essai \
GENIUSPAY_API_SECRET=sk_sandbox_essai \
GENIUSPAY_WEBHOOK_SECRET="$SECRET" \
GENIUSPAY_SUCCESS_URL=http://boutique.test/merci \
GENIUSPAY_ERROR_URL=http://boutique.test/echec \
PAYMENTS_RECONCILE_MINUTES=0 \
  "$TRAVAIL/orders" > "$TRAVAIL/orders.log" 2>&1 &
PIDS+=($!)

attendre "$COMMANDES/healthz" || exit 2
attendre "http://localhost:$PORT_AUTH/v1/auth/me" || exit 2

titre "1. Ce que le back-office dit de la configuration"
etat=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/paiements/status")
verifier "la passerelle est active" true "$(echo "$etat" | jq -r .active)"
verifier "elle est reconnue comme bac à sable" true "$(echo "$etat" | jq -r .sandbox)"
verifier "les rappels sont signés" true "$(echo "$etat" | jq -r .webhookConfigured)"
verifier "la réconciliation éteinte est signalée" reconciliation-eteinte "$(echo "$etat" | jq -r .warning)"
verifier "aucune clé ne fuit dans la réponse" "" "$(echo "$etat" | grep -o 'sk_sandbox_essai')"

titre "2. On ne paie pas une commande dont le prix n'est pas arrêté"
NUMERO=RO-ESSAI-0001
"$TRAVAIL/semeur" "$DONNEES" "$NUMERO" "$JETON" > /dev/null
code=$(curl -s -o "$TRAVAIL/r.json" -w '%{http_code}' -X POST \
  -H "X-Order-Access-Token: $JETON" "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne")
verifier "c'est refusé (409)" 409 "$code"
verifier "le motif est dit en clair" "the order price is not confirmed yet" "$(jq -r .error "$TRAVAIL/r.json")"

titre "3. On ne paie pas sans le jeton de la commande"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne")
verifier "sans jeton: refusé (401)" 401 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
  -H "X-Order-Access-Token: jeton-invente" "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne")
verifier "avec un jeton inventé: refusé (401)" 401 "$code"

titre "4. La gérante arrête le prix"
curl -s -X POST -H "$ADMIN" -H 'Content-Type: application/json' \
  -d '{"shipping":2000}' "$COMMANDES/v1/orders/$NUMERO/tarification" > "$TRAVAIL/tarif.json"
verifier "le total devient 17 000 F" 17000 "$(jq -r .totals.total "$TRAVAIL/tarif.json")"

titre "5. La cliente ouvre son paiement"
curl -s -X POST -H "X-Order-Access-Token: $JETON" \
  "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne" > "$TRAVAIL/p1.json"
REF=$(jq -r .reference "$TRAVAIL/p1.json")
verifier "une référence est rendue" MTX-000001 "$REF"
verifier "le montant est le total arrêté" 17000 "$(jq -r .amount "$TRAVAIL/p1.json")"
verifier "une page de paiement est rendue" \
  "$PASSERELLE/page-de-paiement/$REF" "$(jq -r .checkoutUrl "$TRAVAIL/p1.json")"

titre "6. Elle double-clique"
curl -s -X POST -H "X-Order-Access-Token: $JETON" \
  "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne" > "$TRAVAIL/p2.json"
verifier "le même paiement est rendu" "$REF" "$(jq -r .reference "$TRAVAIL/p2.json")"
verifier "la réponse se dit rejeu" true "$(jq -r .replayed "$TRAVAIL/p2.json")"
verifier "la passerelle n'a créé qu'un seul paiement" 1 "$(grep -c 'paiement créé' "$TRAVAIL/passerelle.log")"

titre "7. Rien n'est encaissé tant que rien n'est payé"
verifier "le registre dit impayé" unpaid \
  "$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/$NUMERO/paiements" | jq -r .status)"

titre "8. Un rappel annonce un succès que l'API dément"
curl -s "$PASSERELLE/pilote/regler/$REF?statut=failed" > /dev/null
registre=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/$NUMERO/paiements")
verifier "rien n'est encaissé sur la foi du rappel" unpaid "$(echo "$registre" | jq -r .status)"
verifier "aucun mouvement n'est inscrit" 0 "$(echo "$registre" | jq -r '.movements | length')"

titre "9. La cliente paie réellement"
curl -s -X POST -H "X-Order-Access-Token: $JETON" -H 'Idempotency-Key: seconde-tentative' \
  "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne" > "$TRAVAIL/p3.json"
REF2=$(jq -r .reference "$TRAVAIL/p3.json")
curl -s "$PASSERELLE/pilote/regler/$REF2?statut=completed" > /dev/null
registre=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/$NUMERO/paiements")
verifier "la commande est payée" paid "$(echo "$registre" | jq -r .status)"
verifier "le montant encaissé est le bon" 17000 "$(echo "$registre" | jq -r .paid)"
verifier "il ne reste rien à payer" 0 "$(echo "$registre" | jq -r .due)"
verifier "un reçu a été attribué" RECU-000001 "$(echo "$registre" | jq -r '.movements[0].receipt')"

titre "10. Le prestataire réémet le même rappel"
curl -s "$PASSERELLE/pilote/regler/$REF2?statut=completed" > /dev/null
curl -s "$PASSERELLE/pilote/regler/$REF2?statut=completed" > /dev/null
registre=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/$NUMERO/paiements")
verifier "un seul mouvement au registre" 1 "$(echo "$registre" | jq -r '.movements | length')"
verifier "le montant n'a pas doublé" 17000 "$(echo "$registre" | jq -r .paid)"

titre "11. On ne rouvre pas une commande réglée"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
  -H "X-Order-Access-Token: $JETON" "$COMMANDES/v1/orders/$NUMERO/paiement-en-ligne")
verifier "c'est refusé (409)" 409 "$code"

titre "12. Ce que voit le back-office"
page=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/paiements/intentions")
verifier "deux tentatives sont listées" 2 "$(echo "$page" | jq -r '.items | length')"
verifier "la tentative payée est marquée inscrite au registre" true \
  "$(echo "$page" | jq -r --arg r "$REF2" '.items[] | select(.reference==$r) | .settled')"
verifier "la tentative refusée ne l'est pas" false \
  "$(echo "$page" | jq -r --arg r "$REF" '.items[] | select(.reference==$r) | .settled')"
verifier "elle est marquée échouée" echoue \
  "$(echo "$page" | jq -r --arg r "$REF" '.items[] | select(.reference==$r) | .status')"
rappels=$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/paiements/rappels")
verifier "quatre rappels ont été reçus" 4 "$(echo "$rappels" | jq -r '.items | length')"
verifier "les rejeux sont marqués déjà inscrits" 2 \
  "$(echo "$rappels" | jq -r '[.items[] | select(.outcome=="deja-inscrit")] | length')"

titre "13. Une création qui part sans réponse"
curl -s "$PASSERELLE/pilote/panne?actif=1" > /dev/null
COUPURE=RO-ESSAI-0002
"$TRAVAIL/semeur" "$DONNEES" "$COUPURE" "$JETON" > /dev/null
curl -s -X POST -H "$ADMIN" -H 'Content-Type: application/json' \
  -d '{"shipping":0}' "$COMMANDES/v1/orders/$COUPURE/tarification" > /dev/null
code=$(curl -s -o "$TRAVAIL/r.json" -w '%{http_code}' -X POST \
  -H "X-Order-Access-Token: $JETON" -H 'Idempotency-Key: coupure' \
  "$COMMANDES/v1/orders/$COUPURE/paiement-en-ligne")
verifier "la cliente reçoit 502, pas 500" 502 "$code"
verifier "on lui dit d'attendre, pas de réessayer" \
  "the payment could not be confirmed, please check back in a moment" "$(jq -r .error "$TRAVAIL/r.json")"
verifier "la tentative est inscrite comme incertaine" 1 \
  "$(curl -s -H "$ADMIN" "$COMMANDES/v1/orders/paiements/intentions?status=incertain" | jq -r '.items | length')"
curl -s "$PASSERELLE/pilote/panne?actif=0" > /dev/null

titre "14. La réconciliation tranche le cas incertain"
verifier "elle n'examine rien d'aussi jeune" 0 \
  "$(curl -s -X POST -H "$ADMIN" "$COMMANDES/v1/orders/paiements/reconciliation" | jq -r .examined)"
"$TRAVAIL/vieillisseur" "$DONNEES" > /dev/null
rapport=$(curl -s -X POST -H "$ADMIN" "$COMMANDES/v1/orders/paiements/reconciliation")
verifier "elle examine la tentative vieillie" 1 "$(echo "$rapport" | jq -r .examined)"
verifier "elle la clôt faute de trace chez le prestataire" close \
  "$(echo "$rapport" | jq -r '.items[0].outcome')"

# --------------------------------------------------------------------------
# Phase 2 — le chemin réel: tout passe par la passerelle d'entrée.
# --------------------------------------------------------------------------
titre "15. Le rappel traverse la passerelle d'entrée"
ENTREE="http://localhost:$PORT_ENTREE"
GATEWAY_PORT="$PORT_ENTREE" ORDERS_URL="$COMMANDES" AUTH_URL="http://localhost:$PORT_AUTH" \
  "$TRAVAIL/gateway" > "$TRAVAIL/gateway.log" 2>&1 &
PIDS+=($!)
attendre "$ENTREE/healthz" || exit 2

# La fausse passerelle émet vers le service; pour ce contrôle on refait le
# chemin à la main, en postant à travers la passerelle d'entrée, puisque c'est
# cette adresse-là que GeniusPay appellera en production.
GW=RO-ENTREE-0001
"$TRAVAIL/semeur" "$DONNEES" "$GW" "$JETON" > /dev/null
curl -s -X POST -H "$ADMIN" -H 'Content-Type: application/json' -d '{"shipping":2000}' \
  "$ENTREE/v1/orders/$GW/tarification" > "$TRAVAIL/tgw.json"
verifier "le prix s'arrête à travers la passerelle" 17000 "$(jq -r .totals.total "$TRAVAIL/tgw.json")"
curl -s -X POST -H "X-Order-Access-Token: $JETON" \
  "$ENTREE/v1/orders/$GW/paiement-en-ligne" > "$TRAVAIL/pgw.json"
REFGW=$(jq -r .reference "$TRAVAIL/pgw.json")
verifier "le paiement s'ouvre à travers la passerelle" 17000 "$(jq -r .amount "$TRAVAIL/pgw.json")"

corps=$(printf '{"id":"evt-entree-1","event":"payment.success","timestamp":%s,"data":{"object":"payment","reference":"%s","amount":17000,"currency":"XOF","status":"completed"}}' \
  "$(date +%s)" "$REFGW")
horodatage=$(date +%s)
signature=$(printf '%s.%s' "$horodatage" "$corps" \
  | openssl dgst -sha256 -hmac "$SECRET" -binary | xxd -p -c 256)
curl -s "$PASSERELLE/pilote/regler/$REFGW?statut=completed&rappel=0" > /dev/null
code=$(curl -s -o "$TRAVAIL/rgw.json" -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' \
  -H "X-Webhook-Signature: $signature" -H "X-Webhook-Timestamp: $horodatage" \
  --data-binary "$corps" "$ENTREE/v1/orders/paiements/geniuspay")
verifier "la signature survit au proxy (200)" 200 "$code"
verifier "l'encaissement est inscrit" encaisse "$(jq -r .status "$TRAVAIL/rgw.json")"
verifier "le registre est à jour" paid \
  "$(curl -s -H "$ADMIN" "$ENTREE/v1/orders/$GW/paiements" | jq -r .status)"

titre "16. Une signature fausse est refusée par le même chemin"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  -H "X-Webhook-Signature: deadbeef" -H "X-Webhook-Timestamp: $horodatage" \
  --data-binary "$corps" "$ENTREE/v1/orders/paiements/geniuspay")
verifier "refusé (401)" 401 "$code"

# --------------------------------------------------------------------------
# Phase 3 — l'horloge, qui demande d'attendre un vrai tic.
# --------------------------------------------------------------------------
if [ "${1:-}" = "--tout" ]; then
  titre "17. L'horloge rattrape un rappel perdu, sans que personne ne clique"
  DONNEES_H="$TRAVAIL/donnees-horloge"
  mkdir -p "$DONNEES_H"
  PORT_H=$((BASE_PORT + 5))
  AUTH_URL="http://localhost:$PORT_AUTH" \
  DATA_DIR="$DONNEES_H" ORDERS_PORT="$PORT_H" \
  GENIUSPAY_API_URL="$PASSERELLE/api/v1/merchant" \
  GENIUSPAY_API_KEY=pk_sandbox_essai GENIUSPAY_API_SECRET=sk_sandbox_essai \
  GENIUSPAY_WEBHOOK_SECRET="$SECRET" \
  PAYMENTS_RECONCILE_MINUTES=1 \
    "$TRAVAIL/orders" > "$TRAVAIL/orders-horloge.log" 2>&1 &
  PIDS+=($!)
  attendre "http://localhost:$PORT_H/healthz" || exit 2

  verifier "la boucle s'annonce au démarrage" 1 \
    "$(grep -c 'réconciliation démarrée' "$TRAVAIL/orders-horloge.log")"

  HORLOGE=RO-HORLOGE-0001
  "$TRAVAIL/semeur" "$DONNEES_H" "$HORLOGE" "$JETON" > /dev/null
  curl -s -X POST -H "$ADMIN" -H 'Content-Type: application/json' -d '{"shipping":0}' \
    "http://localhost:$PORT_H/v1/orders/$HORLOGE/tarification" > /dev/null
  curl -s -X POST -H "X-Order-Access-Token: $JETON" \
    "http://localhost:$PORT_H/v1/orders/$HORLOGE/paiement-en-ligne" > "$TRAVAIL/ph.json"
  REFH=$(jq -r .reference "$TRAVAIL/ph.json")

  # Réglé chez le prestataire, mais le rappel se perd en route.
  curl -s "$PASSERELLE/pilote/regler/$REFH?statut=completed&rappel=0" > /dev/null
  verifier "le registre est encore impayé" unpaid \
    "$(curl -s -H "$ADMIN" "http://localhost:$PORT_H/v1/orders/$HORLOGE/paiements" | jq -r .status)"

  "$TRAVAIL/vieillisseur" "$DONNEES_H" > /dev/null
  printf '  … attente d’un tic de l’horloge (75 s)\n'
  sleep 75

  registre=$(curl -s -H "$ADMIN" "http://localhost:$PORT_H/v1/orders/$HORLOGE/paiements")
  verifier "l'horloge a encaissé toute seule" paid "$(echo "$registre" | jq -r .status)"
  verifier "le montant est le bon" 15000 "$(echo "$registre" | jq -r .paid)"
  verifier "un reçu a été attribué" RECU-000001 "$(echo "$registre" | jq -r '.movements[0].receipt')"
else
  printf '\n  (l’essai de l’horloge est passé; relancez avec --tout pour l’inclure)\n'
fi

printf '\n'
if [ "$echecs" -eq 0 ]; then
  printf '\033[32mTOUT PASSE\033[0m\n'
else
  printf '\033[31m%s VÉRIFICATION(S) EN ÉCHEC\033[0m\n' "$echecs"
fi
exit "$echecs"
