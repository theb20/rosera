#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
BACKEND_DIR="$ROOT_DIR/backend"
STOREFRONT_PORT=${STOREFRONT_PORT:-5173}
BACKOFFICE_PORT=${BACKOFFICE_PORT:-5174}
GATEWAY_PORT=${GATEWAY_PORT:-8080}
AUTH_PORT=${AUTH_PORT:-8081}
CATALOG_PORT=${CATALOG_PORT:-8082}
ORDERS_PORT=${ORDERS_PORT:-8083}
CUSTOMERS_PORT=${CUSTOMERS_PORT:-8084}
OPERATIONS_PORT=${OPERATIONS_PORT:-8085}
ADMIN_PORT=${ADMIN_PORT:-8086}
NOTIFICATIONS_PORT=${NOTIFICATIONS_PORT:-8087}
# Identifiant du projet Firebase, attendu dans le jeton de connexion Google.
# Vide, le service refuse toute connexion Google plutôt que de vérifier à moitié.
FIREBASE_PROJECT_ID=${FIREBASE_PROJECT_ID:-rosera-by-skignas}

# --- Courrier et SMS --------------------------------------------------
# backend/.env.mail et backend/.env.sms ne sont pas versionnés : le premier
# porte la clé Resend, le second les identifiants de la passerelle SMS.
# Sans eux, rien n'est envoyé : les messages sont rendus, rangés en file et
# écrits au journal — on développe sans risquer d'écrire à de vraies
# adresses, ni de facturer de vrais SMS.
# Lus ligne à ligne plutôt qu'exécutés par le shell. Ces fichiers se
# remplissent à la main, et « . fichier » en fait du code : une espace après
# le signe égal (SHOP_CONTACT_EMAIL= adresse) y devient une commande à
# lancer, et tout le démarrage s'arrête sur « command not found ». Ici une
# valeur reste une valeur, espaces et chevrons compris.
for fichier_env in .env.mail .env.sms; do
  [ -f "$ROOT_DIR/backend/$fichier_env" ] || continue
  while IFS= read -r ligne || [ -n "$ligne" ]; do
    case "$ligne" in
      ''|'#'*) continue ;;
      [A-Z_]*=*) ;;
      *) continue ;;
    esac
    cle=${ligne%%=*}
    valeur=${ligne#*=}
    # Espaces de bordure, puis guillemets éventuels.
    valeur=$(printf '%s' "$valeur" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
    case "$valeur" in
      \"*\") valeur=$(printf '%s' "$valeur" | sed -e 's/^"//' -e 's/"$//') ;;
      \'*\') valeur=$(printf '%s' "$valeur" | sed -e "s/^'//" -e "s/'$//") ;;
    esac
    export "$cle=$valeur"
  done < "$ROOT_DIR/backend/$fichier_env"
done
SHOP_NAME=${SHOP_NAME:-ROSERA}
SHOP_URL=${SHOP_URL:-http://localhost:5173}
MAIL_FROM=${MAIL_FROM:-"ROSERA <onboarding@resend.dev>"}
# Signe les liens de désabonnement. Une valeur de développement suffit ici ;
# en production elle doit être tirée au hasard et gardée secrète.
MAIL_SECRET=${MAIL_SECRET:-rosera-developpement-ne-pas-utiliser-en-ligne}
MAIL_API_URL=${MAIL_API_URL:-http://localhost:5173}
# Racine des images des messages. En développement, Vite sert public/ ; les
# images ne s'afficheront que sur ce poste, ce qui suffit tant que rien ne
# part. En production: le domaine public de la boutique.
MAIL_ASSETS_URL=${MAIL_ASSETS_URL:-http://localhost:5173}
export SHOP_NAME SHOP_URL MAIL_FROM MAIL_SECRET MAIL_API_URL MAIL_ASSETS_URL MAIL_LOGO
export RESEND_API_KEY RESEND_WEBHOOK_SECRET
export SHOP_CONTACT_EMAIL SHOP_CONTACT_PHONE SHOP_POSTAL_ADDRESS

ports="$STOREFRONT_PORT $BACKOFFICE_PORT $GATEWAY_PORT $AUTH_PORT $CATALOG_PORT $ORDERS_PORT $CUSTOMERS_PORT $OPERATIONS_PORT $ADMIN_PORT $NOTIFICATIONS_PORT"

# arreter ferme ce qui écoute sur les ports de ROSERA.
#
# Le filtre « -sTCP:LISTEN » n'est pas une précaution de style : sans lui,
# lsof rend aussi les processus simplement *connectés* à ces ports — le
# navigateur ouvert sur la boutique, par exemple. On tuerait Chrome avec les
# services.
#
# On demande d'abord poliment (TERM), et seulement si quelque chose résiste
# on insiste (KILL) : SQLite écrit sur disque, et un KILL au mauvais moment
# laisse un journal orphelin derrière lui.
arreter() {
  liste=$(printf '%s' "$ports" | tr ' ' ',')
  pids=$(lsof -ti "tcp:$liste" -sTCP:LISTEN 2>/dev/null || true)
  if [ -z "$pids" ]; then
    echo "Rien à arrêter : aucun service ROSERA n'écoute."
    return 0
  fi

  echo "Arrêt de :"
  for pid in $pids; do
    echo "  pid $pid  $(ps -o comm= -p "$pid" 2>/dev/null | sed 's|.*/||')"
  done
  kill $pids 2>/dev/null || true

  # Trois secondes suffisent à un service Go pour fermer sa base.
  attente=0
  while [ "$attente" -lt 6 ]; do
    restants=$(lsof -ti "tcp:$liste" -sTCP:LISTEN 2>/dev/null || true)
    [ -z "$restants" ] && break
    sleep 0.5
    attente=$((attente + 1))
  done

  restants=$(lsof -ti "tcp:$liste" -sTCP:LISTEN 2>/dev/null || true)
  if [ -n "$restants" ]; then
    echo "Récalcitrants, arrêt forcé : $restants" >&2
    kill -9 $restants 2>/dev/null || true
    sleep 1
  fi
  echo "ROSERA est arrêté."
}

case "${1:-}" in
  stop|arret|arrêt)
    arreter
    exit 0
    ;;
  ''|start|demarrer)
    ;;
  *)
    echo "Usage : ./play.sh [stop]" >&2
    exit 1
    ;;
esac

if ! command -v go >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v nc >/dev/null 2>&1; then
  echo "Go, curl et nc (netcat) sont requis pour démarrer ROSERA." >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js est requis pour démarrer la boutique et le back-office." >&2
  exit 1
fi
if [ ! -x "$ROOT_DIR/node_modules/.bin/vite" ]; then
  echo "Dépendances de la boutique absentes. Lancez « npm install » à la racine." >&2
  exit 1
fi
if [ ! -x "$ROOT_DIR/admin/node_modules/.bin/vite" ]; then
  echo "Dépendances du back-office absentes. Lancez « npm install » dans admin/." >&2
  exit 1
fi

for port in $ports; do
  case "$port" in
    ''|*[!0-9]*)
      echo "Port invalide : $port" >&2
      exit 1
      ;;
  esac
  if nc -z 127.0.0.1 "$port"; then
    echo "Le port $port est déjà utilisé. Lancez « ./play.sh stop » puis relancez ./play.sh." >&2
    exit 1
  fi
done

cd "$BACKEND_DIR"
mkdir -p bin
services="gateway auth catalog orders customers operations admin notifications"
for service in $services; do
  echo "Compilation de $service..."
  go build -o "bin/$service" "./cmd/$service"
done

pids=""
cleanup() {
  trap - EXIT INT TERM
  for pid in $pids; do
    kill "$pid" 2>/dev/null || true
  done
  for pid in $pids; do
    wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

DATA_DIR=${DATA_DIR:-"$BACKEND_DIR/data"}
DATA_DIR="$DATA_DIR" AUTH_PORT="$AUTH_PORT" ./bin/auth &
p_auth=$!
pids="$pids $p_auth"
DATA_DIR="$DATA_DIR" CATALOG_PORT="$CATALOG_PORT" AUTH_URL="http://127.0.0.1:$AUTH_PORT" ./bin/catalog &
p_catalog=$!
pids="$pids $p_catalog"
DATA_DIR="$DATA_DIR" ORDERS_PORT="$ORDERS_PORT" AUTH_URL="http://127.0.0.1:$AUTH_PORT" ./bin/orders &
p_orders=$!
pids="$pids $p_orders"
DATA_DIR="$DATA_DIR" CUSTOMERS_PORT="$CUSTOMERS_PORT" AUTH_URL="http://127.0.0.1:$AUTH_PORT" FIREBASE_PROJECT_ID="$FIREBASE_PROJECT_ID" ./bin/customers &
p_customers=$!
pids="$pids $p_customers"
DATA_DIR="$DATA_DIR" OPERATIONS_PORT="$OPERATIONS_PORT" AUTH_URL="http://127.0.0.1:$AUTH_PORT" ./bin/operations &
p_operations=$!
pids="$pids $p_operations"
DATA_DIR="$DATA_DIR" ADMIN_PORT="$ADMIN_PORT" ./bin/admin &
p_admin=$!
pids="$pids $p_admin"
DATA_DIR="$DATA_DIR" NOTIFICATIONS_PORT="$NOTIFICATIONS_PORT" AUTH_URL="http://127.0.0.1:$AUTH_PORT" ./bin/notifications &
p_notifications=$!
pids="$pids $p_notifications"
GATEWAY_PORT="$GATEWAY_PORT" \
  AUTH_URL="http://127.0.0.1:$AUTH_PORT" \
  CATALOG_URL="http://127.0.0.1:$CATALOG_PORT" \
  ORDERS_URL="http://127.0.0.1:$ORDERS_PORT" \
  CUSTOMERS_URL="http://127.0.0.1:$CUSTOMERS_PORT" \
  OPERATIONS_URL="http://127.0.0.1:$OPERATIONS_PORT" \
  ADMIN_URL="http://127.0.0.1:$ADMIN_PORT" \
  NOTIFICATIONS_URL="http://127.0.0.1:$NOTIFICATIONS_PORT" \
  ./bin/gateway &
p_gateway=$!
pids="$pids $p_gateway"

(cd "$ROOT_DIR" && exec ./node_modules/.bin/vite --host 0.0.0.0 --port "$STOREFRONT_PORT" --strictPort) &
p_storefront=$!
pids="$pids $p_storefront"
(cd "$ROOT_DIR/admin" && exec ./node_modules/.bin/vite --host 127.0.0.1 --port "$BACKOFFICE_PORT" --strictPort) &
p_backoffice=$!
pids="$pids $p_backoffice"

wait_for_url() {
  service=$1
  url=$2
  pid=$3
  attempt=0
  until curl -fsS --max-time 1 "$url" >/dev/null 2>&1; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Le service $service s’est arrêté avant d’être prêt." >&2
      exit 1
    fi
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ]; then
      echo "Échec du démarrage du service $service ($url)." >&2
      exit 1
    fi
    sleep 1
  done
  echo "$service prêt : $url"
}

wait_for_url "Authentification" "http://127.0.0.1:$AUTH_PORT/healthz" "$p_auth"
wait_for_url "Catalogue" "http://127.0.0.1:$CATALOG_PORT/healthz" "$p_catalog"
wait_for_url "Commandes" "http://127.0.0.1:$ORDERS_PORT/healthz" "$p_orders"
wait_for_url "Clients" "http://127.0.0.1:$CUSTOMERS_PORT/healthz" "$p_customers"
wait_for_url "Opérations" "http://127.0.0.1:$OPERATIONS_PORT/healthz" "$p_operations"
wait_for_url "Administration" "http://127.0.0.1:$ADMIN_PORT/healthz" "$p_admin"
wait_for_url "Notifications" "http://127.0.0.1:$NOTIFICATIONS_PORT/healthz" "$p_notifications"
wait_for_url "Backend" "http://127.0.0.1:$GATEWAY_PORT/healthz" "$p_gateway"
wait_for_url "Boutique" "http://127.0.0.1:$STOREFRONT_PORT/" "$p_storefront"
wait_for_url "Back-office" "http://127.0.0.1:$BACKOFFICE_PORT/" "$p_backoffice"

echo
echo "ROSERA est démarré. Ctrl+C arrête tout ; depuis un autre terminal, « ./play.sh stop »."
echo "Boutique      : http://localhost:$STOREFRONT_PORT"
echo "Back-office   : http://localhost:$BACKOFFICE_PORT"
echo "Backend       : http://localhost:$GATEWAY_PORT"
wait
