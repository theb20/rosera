#!/bin/sh
# Configure une passerelle Jasmin depuis les variables d'environnement.
#
# Jasmin ne se configure pas par variables d'environnement : sa configuration
# vit dans une console telnet (jCli) et se fige avec « persist ». La procédure
# manuelle fait une trentaine de lignes à taper sans faute, dans le bon ordre,
# sur une connexion telnet. C'est l'étape où tout se joue et celle où tout
# casse : un connecteur créé sans route répond « No route found » à chaque
# envoi, et un « persist » oublié efface tout au redémarrage suivant.
#
# Ce script fait exactement la même chose, mais il la fait pareil à chaque
# fois. Il sert les deux cas :
#
#   - un simulateur SMPP local, pour éprouver la chaîne sans dépenser un
#     centime (SMPP_HOST=smppsim) ;
#   - un vrai fournisseur, le jour où le compte est souscrit.
#
# C'est volontaire : basculer de l'un à l'autre ne doit rien changer d'autre
# que trois variables, sinon le test ne prouve rien sur la production.
#
# Usage, depuis un shell ayant accès au conteneur Jasmin :
#
#   set -a; . backend/.env.sms; set +a
#   ./backend/scripts/jasmin-configurer.sh
#
# Il est idempotent : relancé, il remplace l'utilisateur, le connecteur et la
# route au lieu de les empiler. Une configuration partiellement appliquée se
# rattrape donc en le relançant, ce qui est le comportement qu'on attend d'un
# script de configuration.

set -eu

# --- Ce qu'il faut, et les valeurs de repli qui ne sont pas des secrets -----

JCLI_HOST=${JCLI_HOST:-127.0.0.1}
JCLI_PORT=${JCLI_PORT:-8990}
JCLI_USER=${JCLI_USER:-jcliadmin}
# Le mot de passe par défaut de l'image est public. Le repli existe pour qu'un
# premier essai aboutisse, pas pour rester en place : voir l'avertissement en
# fin de script.
JCLI_PASSWORD=${JCLI_ADMIN_PASSWORD:-jclipwd}

JASMIN_GROUP=${JASMIN_GROUP:-rosera}
CONNECTEUR=${SMPP_CONNECTOR_ID:-fournisseur}

SMPP_PORT=${SMPP_PORT:-2775}
SMPP_BIND_TYPE=${SMPP_BIND_TYPE:-transceiver}
SMPP_THROUGHPUT=${SMPP_THROUGHPUT:-5}
SMPP_SOURCE_ADDR=${SMPP_SOURCE_ADDR:-}

manquant=''
for variable in JASMIN_HTTP_USER JASMIN_HTTP_PASSWORD SMPP_HOST SMPP_USERNAME SMPP_PASSWORD; do
  eval "valeur=\${$variable:-}"
  [ -n "$valeur" ] || manquant="$manquant $variable"
done
if [ -n "$manquant" ]; then
  echo "Variables manquantes :$manquant" >&2
  echo "Renseignez backend/.env.sms (modèle : backend/.env.sms.example)," >&2
  echo "puis : set -a; . backend/.env.sms; set +a" >&2
  exit 1
fi

# Un mot de passe Jasmin est limité à 30 caractères (contrainte de l'API HTTP).
# Le vérifier ici évite un refus d'authentification inexplicable plus tard :
# Jasmin accepte la création puis refuse l'envoi.
longueur=$(printf '%s' "$JASMIN_HTTP_PASSWORD" | wc -c | tr -d ' ')
if [ "$longueur" -gt 30 ]; then
  echo "JASMIN_HTTP_PASSWORD fait $longueur caractères; Jasmin en accepte 30 au plus." >&2
  exit 1
fi

# --- De quoi parler à jCli --------------------------------------------------
#
# telnet n'est pas toujours présent dans une image minimale, et il ne rend pas
# de code de sortie exploitable. On privilégie nc, puis telnet en secours.
#
# L'image officielle jookies/jasmin (Debian 11) n'embarque ni l'un ni l'autre,
# mais elle embarque python3 puisque Jasmin est écrit en Python : c'est le
# recours qui permet d'exécuter ce script dans le conteneur sans rien y
# installer, et donc sans réseau sortant.
if command -v nc >/dev/null 2>&1; then
  parler() { nc "$JCLI_HOST" "$JCLI_PORT"; }
elif command -v telnet >/dev/null 2>&1; then
  parler() { telnet "$JCLI_HOST" "$JCLI_PORT" 2>/dev/null; }
elif command -v python3 >/dev/null 2>&1; then
  parler() {
    python3 -c '
import socket, sys
hote, port = sys.argv[1], int(sys.argv[2])
prise = socket.create_connection((hote, port), 10)
recu = b""


def aspirer(attente):
    # jCli ne ferme pas la connexion de lui-meme: on lit jusqu-au silence.
    global recu
    prise.settimeout(attente)
    while True:
        try:
            bloc = prise.recv(4096)
        except Exception:
            return
        if not bloc:
            return
        recu += bloc


# On retransmet ligne a ligne, au rythme ou elles arrivent: c-est l-appelant
# qui cadence, et vider la reception au passage evite de saturer le tampon.
while True:
    ligne = sys.stdin.readline()
    if not ligne:
        break
    prise.sendall(ligne.encode())
    aspirer(0.05)
aspirer(3)
prise.close()
sys.stdout.write(recu.decode("utf-8", "replace"))
' "$JCLI_HOST" "$JCLI_PORT"
  }
else
  echo "Ni nc, ni telnet, ni python3 ne sont disponibles : jCli est injoignable." >&2
  echo "Dans le conteneur Jasmin (Debian) : apt-get update && apt-get install -y netcat-openbsd" >&2
  exit 1
fi

echo "Configuration de Jasmin sur $JCLI_HOST:$JCLI_PORT"
echo "  utilisateur HTTP : $JASMIN_HTTP_USER"
echo "  connecteur SMPP  : $CONNECTEUR -> $SMPP_HOST:$SMPP_PORT ($SMPP_BIND_TYPE)"
echo "  debit            : $SMPP_THROUGHPUT message(s)/s"

# La source d'adresse est facultative : une ligne vide n'a aucun sens pour
# jCli, on l'omet donc entièrement plutôt que de l'envoyer vide.
ligne_source=''
if [ -n "$SMPP_SOURCE_ADDR" ]; then
  ligne_source="source_addr $SMPP_SOURCE_ADDR"
fi

# --- La session jCli --------------------------------------------------------
#
# Les suppressions sont tentées d'abord et leurs échecs sont sans importance :
# jCli répond « Unknown … » quand l'objet n'existe pas, et poursuit. C'est ce
# qui rend le script rejouable.
session=$(cat <<SESSION
$JCLI_USER
$JCLI_PASSWORD
group -r $JASMIN_GROUP
group -a
gid $JASMIN_GROUP
ok
user -r $JASMIN_HTTP_USER
user -a
uid $JASMIN_HTTP_USER
gid $JASMIN_GROUP
username $JASMIN_HTTP_USER
password $JASMIN_HTTP_PASSWORD
ok
smppccm -s $CONNECTEUR
smppccm -r $CONNECTEUR
smppccm -a
cid $CONNECTEUR
host $SMPP_HOST
port $SMPP_PORT
username $SMPP_USERNAME
password $SMPP_PASSWORD
bind $SMPP_BIND_TYPE
submit_throughput $SMPP_THROUGHPUT
$ligne_source
ok
smppccm -1 $CONNECTEUR
mtrouter -r 0
mtrouter -a
type DefaultRoute
connector smppc($CONNECTEUR)
rate 0.0
ok
persist
quit
SESSION
)

# --- Pourquoi on cadence l'envoi -------------------------------------------
#
# jCli est une console telnet, pas un interpréteur de script : elle n'est pas
# faite pour qu'on lui déverse une session d'un seul tenant. Observé en
# conditions réelles contre jookies/jasmin 0.11.0 : en envoi massif, le « ok »
# qui clôt « smppccm -a » n'était pas traité à son tour de rôle, le
# sous-prompt restait ouvert et avalait la suite — « smppccm -1 », « mtrouter
# -a », « persist » répondaient tous « Unknown SMPPClientConfig key ». Aucune
# route n'était créée, et le second « ok », celui du bloc route, validait une
# deuxième fois la création du connecteur : il se retrouvait en double.
#
# Avec une pause entre chaque ligne, « ok » répond « Successfully added
# connector » et rend la main au prompt. Le remède est donc la cadence, pas la
# forme des commandes.
if sleep 0.2 2>/dev/null; then
  PAUSE=0.4
else
  # Un sh dont le sleep ignore les fractions: on paie en lenteur, pas en
  # fiabilite.
  PAUSE=1
fi

cadencer() {
  while IFS= read -r ligne; do
    printf '%s\n' "$ligne"
    sleep "$PAUSE"
  done
}

reponse=$(printf '%s\n' "$session" | cadencer | parler) || true

printf '%s\n' "$reponse" | sed 's/^/  jcli| /'

# --- Vérification -----------------------------------------------------------
#
# On ne se fie pas au fait que le script soit allé au bout : jCli accepte des
# commandes incomplètes sans broncher. On relit donc ce qui existe vraiment,
# ce qui est la seule preuve qui vaille.
echo
echo "Verification :"
controle=$(cat <<SESSION
$JCLI_USER
$JCLI_PASSWORD
user -l
smppccm -l
mtrouter -l
quit
SESSION
)
controle=$(printf '%s\n' "$controle" | cadencer | parler) || true

echo "$controle" | sed 's/^/  jcli| /'

echec=0
echo "$controle" | grep -q "$JASMIN_HTTP_USER" || {
  echo "ECHEC: l'utilisateur HTTP $JASMIN_HTTP_USER n'apparait pas." >&2
  echec=1
}
echo "$controle" | grep -q "$CONNECTEUR" || {
  echo "ECHEC: le connecteur SMPP $CONNECTEUR n'apparait pas." >&2
  echec=1
}
echo "$controle" | grep -qi "DefaultRoute" || {
  echo "ECHEC: aucune route par defaut. Chaque envoi repondrait « No route found »." >&2
  echec=1
}

if [ "$echec" -ne 0 ]; then
  echo >&2
  echo "La configuration est incomplete. Relancez ce script : il est rejouable." >&2
  exit 1
fi

echo
echo "Configuration appliquee et figee (persist)."
if [ "$JCLI_PASSWORD" = 'jclipwd' ]; then
  echo
  echo "AVERTISSEMENT: le mot de passe jCli est encore celui de l'image, qui est"
  echo "public. La console jCli donne le controle total de la passerelle, credit"
  echo "compris. Changez-le avant toute mise en service :"
  echo "  jcli> user -u $JCLI_USER  (puis consultez la documentation Jasmin)"
  echo "et posez JCLI_ADMIN_PASSWORD."
fi
