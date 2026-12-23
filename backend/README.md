# Backend Go ROSERA

Services Go accessibles derrière une gateway HTTP. Le catalogue, les clients,
les commandes, les opérations et les notifications internes partagent une base
SQLite. Le service administration/audit lit également cette base partagée.

## Services

- `gateway` — point d’entrée HTTP
- `auth` — connexion administrateur
- `catalog` — produits et catalogue
- `orders` — commandes
- `customers` — comptes clients
- `operations` — tickets, retours, campagnes, fournisseurs, commandes et dépenses
- `admin` — audit administratif
- `notifications` — journal des notifications

## Lancement local

```bash
cd backend
test -e .env || cp .env.example .env
set -a
. ./.env
set +a
make build

# Dans des terminaux séparés
DATA_DIR=./data AUTH_PORT=8081 ./bin/auth
DATA_DIR=./data CATALOG_PORT=8082 ./bin/catalog
DATA_DIR=./data ORDERS_PORT=8083 ./bin/orders
DATA_DIR=./data CUSTOMERS_PORT=8084 ./bin/customers
DATA_DIR=./data OPERATIONS_PORT=8085 ./bin/operations
DATA_DIR=./data ADMIN_PORT=8086 ./bin/admin
DATA_DIR=./data NOTIFICATIONS_PORT=8087 ./bin/notifications
GATEWAY_PORT=8080 ./bin/gateway
```

La gateway est disponible sur `http://localhost:8080`. À la racine du dépôt,
`./play.sh` compile puis démarre tous les services et vérifie leurs health
checks. Il démarre uniquement le backend, pas les serveurs Vite. Pour que le
lanceur lise votre configuration locale, exportez d'abord les variables dans
le terminal (`set -a; . backend/.env; set +a` depuis la racine).
Turnstile vérifie aussi l'action et l'hôte renvoyés par Cloudflare. Configurez
`TURNSTILE_HOSTNAMES` comme liste séparée par des virgules; en local, ajoutez
`localhost` et `127.0.0.1` à la liste.

Deux configurations facultatives, non versionnées, se remplissent à part :
`backend/.env.mail` (clé Resend) et `backend/.env.sms` (passerelle Jasmin).
Copiez les modèles correspondants — `.env.mail.example`, `.env.sms.example` —
et complétez-les. `./play.sh` les lit automatiquement. Sans eux, rien n’est
envoyé : les messages sont rendus, rangés en file et écrits au journal, ce qui
évite d’écrire à de vraies adresses et de facturer de vrais SMS depuis un poste
de développement.

`CORS_ALLOWED_ORIGINS` accepte une liste d’origines séparées par des virgules
et est appliqué à tous les services. La valeur d’exemple `*` conserve le
comportement de développement; remplacez-la par les origines exactes du
front-office et du back-office avant tout environnement partagé ou de
production. Les requêtes avec identifiants cross-origin ne sont pas activées.

## Docker

```bash
cd backend
docker compose up --build
```

Le service catalogue crée `rosera.sqlite` dans `DATA_DIR` et applique son
schéma sans supprimer les enregistrements existants. Les services commandes,
clients, opérations et notifications utilisent la même base. En Docker Compose,
les services protégés contactent l'authentification via le nom réseau `auth`.

## Railway

Configurez le répertoire racine du service sur `backend/` et utilisez le
`Dockerfile` fourni. Il compile les sept services métier et la gateway dans
une seule image; le lanceur les supervise dans le même conteneur. Seule la
gateway est exposée sur le port Railway `PORT`.

Attachez un volume persistant sur `/data` et définissez `DATA_DIR=/data`.
N’utilisez qu’une réplique et désactivez Serverless : les services partagent
un fichier SQLite. Réglez le health check sur `/healthz` et définissez
`CORS_ALLOWED_ORIGINS` comme variable Railway; ne placez aucun secret ni
fichier de données dans le dépôt. Le compte administrateur ne se configure
plus par variable d’environnement : voir « Comptes administrateur » plus bas.
Configurez aussi `TURNSTILE_SECRET_KEY` dans les variables du service Railway
et `TURNSTILE_HOSTNAMES`. N'ajoutez pas `localhost` ni `127.0.0.1` a la liste de
production.

La liste doit contenir **chaque hote exact** servant une page ou le widget
s'affiche, sous-domaines compris :

```
TURNSTILE_HOSTNAMES=rosera-beauty.com,admin.rosera-beauty.com,marchand.rosera-beauty.com
```

Cloudflare autorise d'office les sous-domaines du domaine declare dans le
widget, mais `Verify` compare l'hote renvoye a l'identique : un hote absent de
la liste est refuse.

### Le 403 « Verification anti-bot echouee »

Le widget peut afficher « Succes » et la connexion echouer quand meme : les
deux moities de Turnstile sont independantes. Le navigateur n'utilise que la
cle de site, le serveur n'utilise que la cle secrete.

> **Ne confondez pas les deux cles.** La cle de site (`VITE_TURNSTILE_SITE_KEY`)
> est publique et visible dans le bundle livre. La cle secrete
> (`TURNSTILE_SECRET_KEY`) se lit dans le tableau de bord Cloudflare Turnstile,
> commence par `0x4AAAAAAA` et ne doit jamais etre egale a la cle de site.
> Recopier la cle de site dans `TURNSTILE_SECRET_KEY` donne un 403 sur toutes
> les connexions, sans aucun indice cote navigateur.

La cause exacte n'est jamais divulguee dans la reponse HTTP ; elle est ecrite
dans les journaux du service, apres `Turnstile verification failed:` :

| Trace dans les journaux | Cause |
| --- | --- |
| `invalid-input-secret` | `TURNSTILE_SECRET_KEY` fausse, ou egale a la cle de site |
| `timeout-or-duplicate` | jeton rejoue ou perime (plus de 5 minutes) |
| `unexpected Turnstile hostname` | hote absent de `TURNSTILE_HOSTNAMES` |
| `unexpected Turnstile action` | l'action du widget ne correspond pas a celle attendue par la route |
Le fichier
`.dockerignore` exclut les données locales et les fichiers d’environnement du
contexte de build.

## Railway — ajouter la passerelle SMS

Jasmin s’ajoute comme **service Docker indépendant** dans le même projet
Railway, à côté du backend. Il n’entre pas dans l’image du backend : ce sont
deux cycles de vie distincts, et Jasmin garde sa configuration sur un volume.

### 1. Les trois services à créer

Jasmin **exige RabbitMQ et Redis**. Ce ne sont pas des options de performance :
RabbitMQ porte sa file de messages, Redis la correspondance des accusés de
réception et la facturation. Sans l’un ou l’autre, le processus ne démarre pas.

Dans le projet Railway, `New → Database` :

1. **Redis** — image `redis:alpine` (ou le Redis géré de Railway).
2. **RabbitMQ** — `New → Docker Image` → `rabbitmq:3.10-management-alpine`.

Puis `New → Docker Image` → `jookies/jasmin:latest` pour la passerelle.

### 2. Variables du service Jasmin  (PRIVÉES)

| Variable | Valeur | Pourquoi |
|---|---|---|
| `REDIS_CLIENT_HOST` | `redis.railway.internal` | nom privé du service Redis |
| `AMQP_BROKER_HOST` | `rabbitmq.railway.internal` | nom privé du service RabbitMQ |

Remplacez les noms par ceux que Railway attribue réellement (onglet
*Variables* → *Private Networking* de chaque service).

**N’exposez pas** ce service sur un domaine public : son API HTTP n’est pas
conçue pour l’être, et la console jCli du port 8990 donne le contrôle total de
la passerelle, crédit compris.

### 3. Volume du service Jasmin

Attachez un volume sur **`/etc/jasmin`**.

Sans lui, chaque redémarrage repart sans utilisateur HTTP ni route SMPP, et
tous les envois répondent `No route found` sans explication : la configuration
de Jasmin ne vit pas dans des variables d’environnement mais dans des fichiers
que la commande jCli `persist` écrit.

### 4. Configurer Jasmin  (une fois, dans jCli)

La console jCli écoute en telnet sur 8990, et **se lie à 127.0.0.1 par
défaut** : elle n’est donc pas joignable de l’extérieur du conteneur, ce qui
est le comportement souhaité. Ouvrez un shell Railway sur le service Jasmin :

```
telnet 127.0.0.1 8990
# identifiants par défaut : jcliadmin / jclipwd  ← À CHANGER
```

```
# a. l'utilisateur que le backend emploiera
group -a
> gid rosera
> ok
user -a
> uid rosera-prod
> gid rosera
> username rosera-prod
> password <JASMIN_HTTP_PASSWORD>
> ok

# b. la connexion au fournisseur SMPP (ses identifiants, pas les vôtres)
smppccm -a
> cid fournisseur
> host <SMPP_HOST>
> port <SMPP_PORT>
> username <SMPP_USERNAME>
> password <SMPP_PASSWORD>
> bind_npi <selon le fournisseur>
> submit_throughput <SMPP_THROUGHPUT>
> ok
smppccm -1 fournisseur

# c. la route : sans elle, chaque envoi répond « No route found »
mtrouter -a
> type DefaultRoute
> connector smppc(fournisseur)
> rate 0.0
> ok

# d. figer la configuration sur le volume. SANS CETTE LIGNE, tout est perdu
#    au prochain redémarrage.
persist
```

### 5. Variables du service backend

À poser sur le service **backend**, pas sur Jasmin.

**Privées — ne jamais exposer, ne jamais versionner :**

| Variable | Exemple | Note |
|---|---|---|
| `JASMIN_HTTP_URL` | `http://jasmin.railway.internal:1401` | réseau privé ; 1401 est le port de l’API HTTP |
| `JASMIN_HTTP_USER` | `rosera-prod` | l’utilisateur créé en 4a — pas `jcliadmin` |
| `JASMIN_HTTP_PASSWORD` | `openssl rand -base64 24` | son mot de passe |
| `JASMIN_TIMEOUT_SECONDS` | `12` | au-delà, l’issue est inconnue et **non réessayée** |
| `JASMIN_DLR_URL` | *(vide)* | laisser vide : le point d’entrée n’est pas branché |
| `SMS_MAX_ATTEMPTS` | `3` | pannes passagères seulement |
| `SMS_TEST_MODE` | `false` | ⚠️ engage de vraies dépenses |
| `SMS_DEFAULT_COUNTRY_CODE` | `225` | sans le « + » |
| `SMS_KEEP_NATIONAL_ZERO` | `true` | **à vérifier** : voir ci-dessous |
| `SMS_MAX_SEGMENTS` | `4` | ne pas dépasser `long_content_max_parts` de Jasmin (5) |

**Publique au sens strict — elle s’affiche sur le téléphone de la cliente, mais
elle se règle quand même côté serveur :**

| Variable | Exemple |
|---|---|
| `SMS_SENDER_ID` | `ROSERA` — à déclarer chez l’opérateur ; empêche la réponse |

**Aucune variable `VITE_*` n’est ajoutée.** Le frontend ne connaît ni l’adresse
ni les identifiants de la passerelle : il n’appelle que
`/v1/admin/sms/*`, et le backend seul parle à Jasmin.

⚠️ `SMS_KEEP_NATIONAL_ZERO` se trompe silencieusement. En Côte d’Ivoire,
depuis la migration à 10 chiffres de 2021, le zéro de tête **fait partie** du
numéro (`true`). En France, c’est un préfixe de service (`false`). Un réglage
faux produit des numéros qui ne routent vers personne, facturés comme les
autres.

### 6. Healthcheck

**Jasmin ne documente aucun point de santé.** Ne configurez pas `/healthz` sur
ce service : il n’existe pas, et le healthcheck ferait redémarrer un conteneur
sain en boucle.

Deux sondes réelles, qui ne disent pas la même chose :

- `GET /metrics` (port 1401) — format Prometheus, sans identifiant. Prouve que
  le processus est vivant et joignable, rien de plus. C’est la sonde à
  configurer dans Railway si le service en réclame une.
- `POST /balance` avec les identifiants — prouve en plus qu’ils sont bons.

Le backend interroge les deux, dans cet ordre, et c’est ce qui permet à l’écran
SMS de distinguer « la passerelle est éteinte » de « la passerelle tourne mais
refuse notre mot de passe ». Sans cette distinction, les deux pannes se
présentent de la même façon et se cherchent au mauvais endroit.

### 7. Vérification après déploiement

Dans l’ordre. Chaque étape suppose la précédente.

1. **Redis et RabbitMQ sont sains.** Journaux Railway : `redis-cli ping` →
   `PONG`, `rabbitmq-diagnostics -q ping` → `Ping succeeded`.
2. **Jasmin a démarré.** Ses journaux portent `HTTPApi Started.` et
   `jCli Started.`. S’il boucle au démarrage, c’est presque toujours une
   dépendance injoignable : vérifiez les deux noms privés de l’étape 2.
3. **Le backend joint la passerelle en réseau privé.** Shell Railway sur le
   service backend :
   ```
   wget -qO- http://jasmin.railway.internal:1401/metrics | head -3
   ```
   Pas de réponse ⇒ le nom privé est faux, ou les deux services ne sont pas
   dans le même projet.
4. **Le back-office voit la passerelle.** Ouvrez la rubrique **SMS**. Le
   bandeau doit afficher « Passerelle connectée ». S’il affiche :
   - *Passerelle non configurée* → les variables de l’étape 5 manquent ;
   - *Passerelle injoignable* → revenir à l’étape 3 ;
   - *Identifiants refusés* → l’utilisateur de l’étape 4a n’existe pas, ou le
     mot de passe diffère de `JASMIN_HTTP_PASSWORD` ;
   - *Mode test actif* → `SMS_TEST_MODE` est encore à `true`.
5. **Un test en mode test.** Avec `SMS_TEST_MODE=true`, bouton « Envoyer un SMS
   de test » sur votre propre numéro. Attendu : une ligne « Simulé » au
   registre, aucun SMS reçu. Cela valide toute la chaîne sauf la passerelle.
6. **Un test réel.** Passez `SMS_TEST_MODE=false`, redéployez, recommencez sur
   votre propre numéro. Attendu : une ligne « Envoyé », une référence
   passerelle non vide, et le SMS sur le téléphone.
   - `aucune-route` ⇒ l’étape 4c manque, ou `persist` n’a pas été lancé ;
   - `credit-insuffisant` ⇒ le compte SMPP du fournisseur est à recharger ;
   - `identifiants-invalides` ⇒ étape 4a.
7. **Les journaux ne fuient pas.** Journaux du backend : vous devez lire
   `sms <id> → +225•••••78: envoye (1 segment(s), 42 ms)`. Si un numéro complet,
   un texte de message ou un identifiant apparaît, c’est une régression à
   corriger avant toute mise en service.
8. **Le mot de passe jCli a été changé.** `jcliadmin` / `jclipwd` est public.

### 8. Ce qui n’est pas à faire

- Ne publiez pas les ports 8990 (jCli) et 2775 (SMPP) sur un domaine public.
- Ne mettez aucun identifiant dans `docker-compose.yml`, le `Dockerfile` ou le
  dépôt : les variables du service font foi.
- N’activez pas `JASMIN_DLR_URL` tant que le point d’entrée des accusés n’est
  pas branché.
- Ne passez pas `SMS_TEST_MODE=false` avant d’avoir réussi l’étape 5.

## Catalogue

- `GET /v1/catalog/products` — produits actifs, public.
- `GET /v1/catalog/products/{id}` — produit actif, public.
- `GET /v1/catalog/products?all=true` — tous les produits, session
  administrateur requise.
- `POST /v1/catalog/products` et `PUT /v1/catalog/products/{id}` — création et
  modification, session administrateur requise.
- `POST /v1/catalog/products/bulk` — import de 1 à 500 produits en une seule
  transaction, session administrateur requise.
- `PATCH /v1/catalog/products/{id}/stock` — définition du stock d’un produit ou
  d’une variante; enregistre le delta comme mouvement avec son motif.
- `GET /v1/catalog/stock-movements?productId=&limit=&offset=` — historique
  paginé des ajustements et des mouvements liés aux commandes, session
  administrateur requise; renvoie aussi le coût unitaire et la devise lorsqu’ils
  sont connus (`unitCost: null` pour les mouvements sans coût historisé).
- `GET /v1/catalog/home-content` — bannières configurées de la page d’accueil,
  public; renvoie une liste vide si aucune personnalisation n’est enregistrée.
- `PUT /v1/catalog/home-content` — remplace les bannières de la page d’accueil,
  session administrateur requise; accepte jusqu’à 10 images déjà servies sous
  `/imgs/`. Une liste vide rétablit les bannières par défaut.
- `GET /v1/catalog/home-navigation` — menu principal configuré, public;
  renvoie une liste vide si aucune personnalisation n’est définie.
- `PUT /v1/catalog/home-navigation` — modifie le menu, session administrateur
  requise; les liens externes et les chemins de traversal sont refusés.
- `PUT /v1/catalog/carts/{id}` — synchronise le contenu minimal d’un panier
  anonyme; seules les références produit, variantes, options et quantités sont
  conservées, sans coordonnées client ni prix.
- `GET /v1/catalog/abandoned-carts?limit=&offset=` — paniers actifs sans
  modification depuis 24 heures, session administrateur requise. Une commande
  convertit le panier dans la même transaction; les instantanés expirent après
  90 jours.
- `GET /v1/admin/audit?limit=&offset=&q=` — journal paginé des actions
  enregistrées, session administrateur requise; les écritures sont générées
  par les services métier et ne sont pas acceptées directement depuis l’API.
- `GET /v1/admin/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD&previousFrom=YYYY-MM-DD&previousTo=YYYY-MM-DD`
  — agrégats en lecture seule du tableau de bord (commandes non annulées,
  montants encaissés nets des remboursements, clients nouveaux/récurrents,
  évolution quotidienne, stock suivi, paniers abandonnés, avis récents et
  commandes en attente depuis 24 h). Les plages sont en UTC, la date de fin
  est exclusive, chaque plage est limitée à 366 jours et la période de
  comparaison ne peut pas chevaucher la période sélectionnée. Session
  administrateur requise; aucune migration de schéma.
- `GET /v1/admin/reports/orders.csv` — export CSV des commandes et lignes de
  commande enregistrées, session administrateur requise.
- `GET /v1/admin/reports/operations.csv?resource=` — export CSV des tickets,
  retours, campagnes, fournisseurs ou commandes fournisseurs, session
  administrateur requise. La ressource `expenses` exporte le registre des
  dépenses avec leurs montants et justificatifs référencés.
- `DELETE /v1/catalog/products/{id}` — archivage logique, session
  administrateur requise.

Les écritures administratives valident le token en interrogeant le service
auth. Les sessions administrateur expirent
après huit heures, sont conservées dans SQLite sous forme de hash de jeton, et
peuvent être révoquées à la déconnexion. Les connexions et déconnexions
réussies sont ajoutées au journal d’activité. Les tentatives de connexion sont
limitées par adresse IP dans le processus auth.

### Comptes administrateur

Les administrateurs sont des lignes de la table `admin_users` (migration 19),
avec un mot de passe haché en PBKDF2-HMAC-SHA256 — 600 000 itérations, sel de
16 octets par compte, le même schéma que les comptes clientes. Il n’y a plus
de `ADMIN_EMAIL` ni de `ADMIN_PASSWORD` : le mot de passe n’était pas haché,
il ne pouvait pas changer sans redéploiement, et les valeurs de repli
(`admin@rosera.local` / `change-me`) rendaient publique toute installation
démarrée sans ces variables. Au démarrage, le service
auth journalise un avertissement tant qu’aucun compte actif n’existe, et toute
tentative de connexion est refusée.

La commande `adminuser` gère ces comptes. Le mot de passe n’est jamais passé
en argument — il serait lisible dans `ps` et dans l’historique du shell — mais
demandé sur l’entrée standard, sans écho :

```sh
go run ./cmd/adminuser -email vous@example.com -name "Votre Nom"  # créer
go run ./cmd/adminuser -email vous@example.com                    # changer le mot de passe
go run ./cmd/adminuser -list                                      # lister
go run ./cmd/adminuser -email awa@example.com -role lecteur       # changer le rôle
go run ./cmd/adminuser -email ancien@example.com -suspend         # couper l'accès
go run ./cmd/adminuser -email ancien@example.com -activate        # rétablir
```

Sur un compte qui existe déjà, `-role` ne fait que changer le rôle : il ne
demande pas de mot de passe, car il faudrait sinon réinitialiser l’accès de
quelqu’un pour pouvoir le promouvoir. Sur une adresse inconnue, il sert de rôle
initial à la création.

En conteneur, l’image embarque le binaire mais son point d’entrée est le
lanceur, il faut donc le court-circuiter :

```sh
docker compose run --rm -it --entrypoint /app/adminuser auth -email <adresse>
```

Pour
un script non interactif, le mot de passe peut être lu depuis un tube
(`printf %s "$MDP" | go run ./cmd/adminuser -email …`) ; dans ce cas il n’est
pas redemandé en confirmation. Changer un mot de passe ferme toutes les
sessions ouvertes de ce compte.

### Rôles et attribution des accès

La migration 24 ajoute `role` et `created_by` à `admin_users`. Trois rôles, et
seulement trois, parce que ce sont les trois que le serveur sait réellement
faire respecter :

| Rôle | Ce qu’il peut faire |
| --- | --- |
| `proprietaire` | Tout, y compris créer des comptes et attribuer des rôles. |
| `gestionnaire` | Tout le back-office, sauf les comptes et les rôles. |
| `lecteur` | Consultation seule : toute écriture est refusée. |

Un rôle par domaine (« marketing », « magasinière ») aurait l’air plus fin,
mais rien dans le code ne saurait l’appliquer : ce serait une étiquette qui
laisse croire à une restriction inexistante. Tant que les droits ne sont pas
découpés par domaine, ces trois-là sont les seuls honnêtes.

L’application tient en deux règles, posées à un seul endroit chacune :

- `authz.Exiger` refuse toute méthode autre que GET ou HEAD à un `lecteur`.
  C’est le seul point traversé par toutes les routes de tous les services ;
  une liste de routes « en écriture » tenue à la main se serait désynchronisée
  dès la route suivante, et le rôle n’aurait plus rien protégé.
- `exigerProprietaire` (service admin) réserve `/v1/admin/utilisateurs` au
  propriétaire. Un gestionnaire qui pourrait se promouvoir rendrait la
  hiérarchie décorative.

Le rôle est relu dans `admin_users` à chaque appel à `/v1/auth/me`, et non figé
à la connexion : retirer des droits prend effet tout de suite, pas à
l’expiration du jeton. La même requête joint `status='active'`, donc suspendre
un compte déconnecte immédiatement ; ses jetons sont en plus supprimés.

Deux refus peuvent surprendre, et sont voulus : on ne modifie ni son propre
rôle ni son propre accès, et il reste toujours au moins un `proprietaire`
actif. Sans ces deux garde-fous, la seule propriétaire pouvait se rétrograder
d’un clic et plus personne ne pouvait rendre un rôle à personne.

Les comptes qui existaient avant la migration passent `proprietaire` : ils
avaient déjà tous les pouvoirs, et les rétrograder en silence aurait fermé la
porte de l’intérieur. Les comptes créés ensuite sont `gestionnaire` par défaut.

L’écran `/utilisateurs` du back-office crée les comptes, change les rôles,
suspend et réinitialise les mots de passe. Il n’applique rien : masquer un
bouton n’est pas une protection, les refus viennent du serveur. Chaque
opération écrit un événement d’audit (`admin_account.create`, `.update`,
`.password`) ; le mot de passe n’y figure jamais, ni en clair ni haché. Il
n’est envoyé par aucun e-mail : il se transmet de vive voix.

Les migrations SQLite 8, 9 et 10 ajoutent respectivement `site_content` pour
les bannières et le menu, `carts` pour le suivi des paniers et le coût unitaire
ainsi que la devise des mouvements de stock. Les mouvements historiques restent
conservés; leur coût est marqué inconnu plutôt que reconstitué. La relance par
e-mail n’est pas activée et aucun contact n’est collecté pour les paniers
anonymes. Les instantanés anciens sont purgés au démarrage du catalogue, puis
une fois par jour.

## Commandes

- `POST /v1/orders` — enregistre une demande de commande à partir des produits
  actifs et de leurs prix et stocks en base; ignore les montants envoyés par le
  navigateur et renvoie un jeton client aléatoire.
- `POST /v1/orders/track` — permet le suivi invité avec le numéro de commande
  et l’e-mail ou le téléphone correspondant. Les réponses omettent les
  coordonnées et l’adresse; les recherches sont limitées à 20 par adresse IP
  sur 15 minutes.
- `GET /v1/orders` — liste les commandes, session administrateur requise.
- `GET /v1/orders/{number}` — lecture par session administrateur ou par le
  jeton client transmis dans `X-Order-Access-Token` (seul son hash est stocké).
- `GET /v1/orders/{number}/notes` et `POST /v1/orders/{number}/notes` — lecture
  et ajout de notes internes à une commande, session administrateur requise;
  texte limité à 2 000 caractères, historisé avec l’auteur et la date dans
  `audit_events` (aucune migration).
- `POST /v1/orders/{number}/returns` — demande de retour réservée à la commande
  livrée et protégée par le même jeton privé. Le motif, les précisions, une
  notification interne et une entrée d’audit sont enregistrés atomiquement;
  aucun remboursement n’est déclenché.
- `PATCH /v1/orders/{number}` — transition de statut, session administrateur
  requise. La réponse comprend `statusHistory`; la confirmation réserve le
  stock suivi et l’annulation le restitue.
- `POST /v1/orders/{number}/paiement-en-ligne` — ouvre un paiement GeniusPay
  pour le solde restant dû. Protégé par le jeton client, ou par une session
  administrateur. Voir « Paiement en ligne » plus bas.
- `POST /v1/orders/paiements/geniuspay` — point d’entrée des rappels du
  prestataire. Public par nécessité, authentifié par signature HMAC seule.
- `POST /v1/orders/paiements/reconciliation` — relit chez le prestataire les
  tentatives restées ouvertes, session administrateur requise.
- `GET /v1/orders/paiements/status` — état de la configuration du paiement en
  ligne (actif, essai ou réel, rappels signés, intervalle de réconciliation).
  Ne livre ni clé, ni secret, ni adresse de passerelle.
- `GET /v1/orders/paiements/intentions?status=&limit=&offset=` — tentatives de
  paiement, avec le compte par état et, pour chacune, si un mouvement existe
  réellement au registre.
- `GET /v1/orders/paiements/rappels?reference=&limit=` — derniers rappels
  reçus et ce qui en a été fait.

La création est une demande et non une confirmation de vente : les promotions,
frais de livraison, frais de paiement et encaissement ne sont pas configurés.
Le serveur calcule uniquement le sous-total des produits et le marque « à
confirmer ». Le stock est réservé seulement lorsque l’administrateur confirme
la commande. Une notification interne est créée pour les demandes et les
changements de statut; aucun e-mail ou SMS n’est envoyé.

## Paiement en ligne (GeniusPay)

Le paiement en ligne est **éteint tant que les clés manquent**, et il ne
simule rien : l’API répond `online payment is not available` et le bouton ne
s’affiche pas côté boutique. Copiez `.env.paiement.example` en
`backend/.env.paiement` et complétez-le.

### Le piège des clés

GeniusPay n’a pas d’adresse d’essai distincte : le bac à sable et la
production répondent sur la même URL. **Seul le préfixe des clés décide** —
`pk_sandbox_`/`sk_sandbox_` pour l’essai, `pk_live_`/`sk_live_` pour l’argent
réel. Le service refuse de démarrer si une clé d’essai est mélangée à une clé
réelle, mais rien ne peut deviner qu’un poste de développement n’était pas
censé porter deux clés « live ». Une boutique de développement n’a jamais de
clé « live ».

### Quand la cliente paie, et pourquoi pas plus tôt

Les prix des produits viennent du catalogue et rien ne se vend sans prix. Ce
qui manque au moment du panier, c’est le coût de livraison, qui dépend de
l’adresse et que la boutique arrête. Le montant payable n’existe donc qu’après
`POST /v1/orders/{number}/tarification`, et le bouton « Payer » vit sur la
page de la commande, pas dans le tunnel. Tenter de payer avant renvoie
`409 the order price is not confirmed yet`.

### Ce qui décide d’un encaissement

Une seule chose : une lecture de l’API GeniusPay disant `completed`. Ni le
retour de la cliente sur la page de succès, ni le contenu d’un rappel ne
valent décision. Un rappel signé déclenche une **relecture** du paiement, et
c’est cette relecture qui écrit — ou n’écrit pas — au registre `payments`.

Tout ce qui sort de l’ordinaire n’inscrit rien et crée une notification
interne : paiement sans tentative connue, montant différent de celui demandé,
encaissement qui dépasserait le total, prix non confirmé. Aucune règle
automatique ne tranche ces cas.

### L’idempotence, qui n’existe pas chez eux

GeniusPay ne documente aucun en-tête `Idempotency-Key`, aucune référence
fournie par le marchand, aucune déduplication : sa référence est engendrée par
son serveur et ne revient que dans la réponse. Un POST de création qui expire
laisse donc sans réponse **et** sans savoir si la transaction existe.

Conséquence tenue partout dans le code : **une création n’est jamais réémise.**
La table `payment_intents` porte notre propre clé, inscrite *avant* l’appel, et
le doute se lève en relisant chez eux (`Retrouver`, par notre identifiant rangé
dans les métadonnées), jamais en réessayant. Les rappels sont dédupliqués sur
l’identifiant d’événement dans `payment_webhook_events`, et les encaissements
une seconde fois sur la référence du prestataire.

### À déclarer chez GeniusPay

Le rappel : `https://<domaine-api>/v1/orders/paiements/geniuspay`. Le secret
`whsec_…` n’est rendu qu’une fois, à la création du webhook ; sans lui le
point d’entrée refuse tout (503), ce qui est voulu — accepter un rappel non
signé ouvrirait le registre d’encaissement à n’importe qui.

### La réconciliation, et pourquoi elle tourne toute seule

Ni la cliente ni le rappel ne reviennent toujours. La réconciliation relit les
tentatives ouvertes depuis plus de dix minutes, encaisse celles qui ont abouti
et clôt celles dont le prestataire ne connaît rien.

Elle tourne **dans le service des commandes**, sur une horloge, comme
l’envoyeur d’e-mails tourne dans le service des notifications : une seule
boucle à surveiller, la même base. `PAYMENTS_RECONCILE_MINUTES` règle son
intervalle (10 par défaut) ; `0` l’éteint au profit d’un cron externe qui
appellera `POST /v1/orders/paiements/reconciliation`. Dans ce cas l’écran du
back-office l’annonce comme éteinte, pour qu’une boucle coupée par mégarde se
voie.

Le bouton « Vérifier maintenant » du back-office et l’horloge appellent la
même fonction : la seule différence entre « la gérante clique » et « il est
deux heures du matin » ne doit pas être une différence de code.

### Éprouver la chaîne sans compte marchand

```sh
./scripts/essai-paiement/essai.sh          # ~15 s
./scripts/essai-paiement/essai.sh --tout   # ~95 s, l’horloge comprise
```

Le script lance le **vrai** service des commandes et la **vraie** passerelle
d’entrée contre une fausse passerelle GeniusPay, et vérifie une quarantaine de
points. Aucune clé n’est nécessaire et aucun appel ne sort de la machine.

Il couvre ce que les tests Go ne peuvent pas couvrir, c’est-à-dire les trois
endroits où la panne est silencieuse :

- **la configuration** — une clé dans la mauvaise variable, et le service
  démarre « éteint » sans que personne ne le remarque avant la première
  cliente ;
- **le proxy** — la signature des rappels porte sur le corps brut. Un
  intermédiaire qui le réencode fait rejeter *chaque* paiement, et le symptôme
  est muet : l’argent arrive chez le prestataire et n’apparaît jamais dans la
  boutique ;
- **l’horloge** — une boucle qui ne tourne pas ne se voit pas davantage, et
  c’est elle qui rattrape les rappels perdus.

La fausse passerelle sait aussi mal se comporter, parce que c’est là que tout
se joue : couper la connexion en pleine création (le cas « incertain », qu’on
ne rejoue jamais), régler un paiement sans prévenir la boutique (le webhook
perdu), et émettre un rappel qui annonce un succès que l’API dément.

À lancer avant chaque déploiement qui touche au paiement.

### L’écran du back-office

Rubrique « Paiement en ligne ». Elle répond à la question que personne d’autre
ne peut trancher : une cliente affirme avoir payé, le registre est vide — que
s’est-il passé ?

Deux colonnes y sont volontairement distinctes : l’état de la tentative, et le
fait qu’un mouvement existe au registre. Le prestataire peut dire « payé »
sans que la boutique ait rien encaissé — montant divergent, prix non confirmé,
dépassement du total — et c’est précisément le cas qu’on vient y chercher. Une
tentative « aboutie » sans registre est signalée en rouge, avec le code du
contrôle qui a refusé l’écriture.

« Incertaine » n’y est jamais présenté comme un échec : cela veut dire qu’on
ne sait pas. Dire « échec » pousserait à refaire payer quelqu’un qui a
peut-être déjà payé.

## Notifications internes

- `GET /v1/notifications?limit=25&offset=0` — liste paginée et non lues,
  session administrateur requise.
- `PATCH /v1/notifications/{id}` — marque une notification comme lue,
  session administrateur requise.

La création de commande et les changements de statut écrivent les notifications
dans la même transaction SQLite que la commande. Les anciens journaux
`notifications.json` sont importés sans être supprimés. Les anciennes lignes
restent un historique importé; elles ne prouvent pas qu’un e-mail ou SMS a été
envoyé.

## Courrier entrant (Resend Inbound)

Un message écrit à `contact@<sous-domaine>` est reçu par Resend, qui appelle
`POST /v1/notifications/resend` — le webhook des rebonds et des plaintes, avec
le même secret. Le service lit le contenu complet, puis met en file une copie
pour la maison. L'expéditeur d'origine est placé dans `Reply-To` : « Répondre »
écrit donc à la cliente, et non à la boutique.

| Variable | Rôle |
| --- | --- |
| `MAIL_INBOUND_FORWARD_TO` | La vraie boîte mail qui reçoit les copies. Vide, rien n'est réexpédié : le service le journalise et répond 204. |
| `RESEND_API_KEY` | Doit être une clé **Full access**. Une clé « Sending access » sait envoyer, mais pas lire un message reçu. |
| `RESEND_WEBHOOK_SECRET` | Inchangé. Sans lui, le webhook refuse tout. |

### Configuration DNS : un sous-domaine, jamais la racine

Le courrier d'un domaine va au MX dont la priorité porte **le plus petit
nombre**. Activer Inbound sur un domaine capture donc tout son courrier, pas
seulement `contact@`. Posé sur la racine, le MX de Resend casserait la boîte
mail qui existe déjà chez le registrar : ses messages cesseraient d'arriver,
sans erreur visible. Un MX ne vaut que pour le nom qui le porte ; sur un
sous-domaine, il laisse la racine intacte.

1. Dans Resend, rubrique *Domains*, ajoutez et vérifiez un sous-domaine
   réservé à cet usage, puis activez la réception. Pour un premier essai, le
   domaine `<compte>.resend.app` fourni par Resend évite toute étape DNS.
2. Chez le registrar, créez l'enregistrement MX **sur ce sous-domaine**, avec
   la valeur affichée par Resend. Sa priorité doit être la plus basse du
   sous-domaine ; à égalité avec un autre MX, la livraison devient imprévisible.
   Le plus sûr est qu'il n'y en ait aucun autre.
3. Ne touchez pas aux MX de la racine.
4. Dans *Webhooks*, ajoutez l'événement `email.received` au webhook existant.
   N'en créez pas un second : il aurait un autre secret.
5. Renseignez `MAIL_INBOUND_FORWARD_TO` avec une adresse **hors** de ce
   sous-domaine, sans quoi chaque copie reviendrait au webhook. Le service
   refuse ce cas et le journalise.

### Ce qu'il faut savoir

- **Toutes les adresses sont réexpédiées.** Resend reçoit `n'importe-quoi@` du
  sous-domaine, et le webhook ne filtre pas sur `contact@`. Si le compte Resend
  reçoit aussi pour un autre site, ses messages arriveraient ici également.
- **Les pièces jointes ne suivent pas.** La copie indique leur nombre ; elles
  se consultent dans Resend, rubrique *Receiving*.
- **Un échec de lecture répond en erreur**, pour que Resend représente l'appel.
  Un message livré deux fois n'est mis en file qu'une fois.
- **Ne classez pas une copie en indésirable.** Une plainte place l'adresse de
  la maison en liste de suppression, et plus aucune copie ne lui parvient.
- Les journaux ne citent que l'identifiant du message, jamais son contenu.

## Clients

- `GET /v1/customers?limit=25&offset=0&q=&tri=&statut=&etiquette=&segment=`
  — liste paginée des clients, session administrateur requise. Les segments
  sont calculés sans migration : `nouveau` (une seule commande non annulée
  dans les 30 derniers jours), `recurrent` (au moins deux commandes non
  annulées), `vip` (étiquette `VIP` explicite), `inactif` (fiche ouverte depuis
  90 jours, sans commande non annulée dans les 90 derniers jours).
- `POST /v1/customers` — crée ou actualise un client par adresse e-mail,
  session administrateur requise.

Les demandes de commande créent ou actualisent également le client associé
dans la même base. La page Clients du back-office lit cette liste ainsi que les
commandes du service de commandes. Le suivi invité vérifie le numéro et l’une
des coordonnées de la commande, sans exposer l’adresse de livraison.

- `POST /v1/customers/accounts` et `POST /v1/customers/sessions` — inscription
  et connexion par mot de passe.
- `POST /v1/customers/mot-de-passe` et
  `POST /v1/customers/mot-de-passe/nouveau` — demande et application d'un lien
  de réinitialisation. La réponse de demande ne révèle jamais si le compte
  existe; le jeton est à usage unique, expire après une heure et ferme toutes
  les sessions après changement du mot de passe. Son empreinte seule est
  conservée dans `password_resets`; le contenu du courriel en attente est
  chiffré avec `MAIL_SECRET`.

Pour livrer les e-mails en production, configurez `RESEND_API_KEY`, un
`MAIL_SECRET` aléatoire d'au moins 32 octets et `SHOP_URL` avec l'origine
publique réellement utilisée par le site. Sans clé Resend, aucun e-mail n'est
envoyé et la file le marque comme abandonné plutôt que comme livré.

## Avis clientes (Kundello)

Les demandes d’avis — sur la boutique et sur chaque produit acheté — sont
confiées à Kundello : la boutique lui transmet la cliente et ses articles, il
envoie la demande, héberge les réponses et affiche les encarts. Le délai avant
la demande et les relances se règlent dans le tableau de bord Kundello, pas
ici.

Deux variables, et rien en dur dans le code :

| Variable | Rôle |
| --- | --- |
| `KUNDELLO_AUTH` | La valeur complète de l’en-tête `Authorization` fournie par Kundello (`Basic …`). **Secret.** |
| `KUNDELLO_URL` | Facultative, pour pointer un autre point d’entrée que celui par défaut. Sert aux tests. |

`KUNDELLO_AUTH` est liée au mot de passe du compte Kundello : le changer
là-bas invalide cette valeur, et les demandes s’arrêtent jusqu’à ce qu’elle
soit remplacée. Sans elle, l’intégration est simplement inactive : rien n’est
mis en file, aucune requête ne part, et l’envoyeur le dit au démarrage. Une
boutique qui n’a pas souscrit n’accumule donc pas des demandes qui ne
partiraient jamais.

**La demande part à la livraison, pas à l’achat.** Kundello sait attendre un
délai après réception des données, mais ce délai court à partir du moment où
la boutique transmet : compté depuis l’achat, il tomberait avant l’arrivée du
colis pour une livraison lente, et une commande annulée entre-temps aurait déjà
reçu sa demande. Conséquence à connaître : **une commande jamais passée en
« livrée » ne déclenche aucune demande.**

La transmission passe par la file `review_invitations` (migration 26), écrite
dans la transaction de l’étape de commande et rejouée jusqu’à aboutir, pour la
même raison que la boîte d’envoi des e-mails : un service tiers injoignable ne
doit pas faire échouer le passage en « livrée », et une transaction annulée ne
doit laisser aucune demande. La clé d’idempotence porte le numéro de commande :
repasser une commande en « livrée » ne redemande pas le même avis. Après six
essais espacés (1, 4, 9… minutes), la demande est abandonnée avec son motif,
réponse de Kundello comprise.

Une adresse en liste de suppression — rebond, plainte, désabonnement — n’est
**pas** remise à Kundello. Un désabonnement vaut pour la boutique entière ; il
ne doit pas suffire de confier l’adresse à un tiers pour continuer à écrire.

Le `sku` transmis est l’identifiant catalogue du produit : les lignes de
commande n’en portent pas d’autre, et c’est lui qui reste stable quand un nom
change. Les variantes ne sont pas distinguées, l’avis portant sur le produit.
La photo est **obligatoire en pratique**, bien que la documentation de Kundello
la dise facultative : le diagnostic montre que la même requête passe avec elle
(HTTP 200) et échoue sans elle (HTTP 500, corps vide). Elle est relue dans la
fiche produit au moment de la livraison, puisqu’une ligne de commande ne
conserve pas l’URL de l’image. Le risque est connu — une fiche modifiée entre
l’achat et la livraison montrera sa nouvelle image — mais il vaut mieux que
l’alternative, qui était de ne rien envoyer du tout.

Un produit sans image, ou dont l’image n’est pas une URL HTTPS absolue, est
écarté de la liste plutôt qu’envoyé avec une image de remplacement : montrer la
photo d’autre chose ferait noter le mauvais produit. Si aucun n’a d’image, seule
la demande d’avis boutique part, ce que Kundello accepte.

Le champ `nps` n’est pas envoyé : aucun score NPS n’a été demandé.

Le script d’affichage (`widget.kundello.com/customerreviews.js`) est posé une
seule fois, dans le `<head>` de `index.html` de la boutique. Ne pas l’installer
ailleurs. La place et l’apparence des encarts se règlent chez Kundello.

La file se consulte dans le back-office, en bas de la page **Avis** :
`GET /v1/admin/avis-demandes` rend les compteurs, les cent dernières demandes
et, pour chacune, son état, son nombre d’essais et le motif du dernier échec —
réponse de Kundello comprise. L’écran dit aussi si `KUNDELLO_AUTH` manque,
première explication d’une file qui ne bouge pas. Il ne dit pas si la cliente a
reçu l’e-mail ni si elle a laissé un avis : cela se passe chez Kundello, et
l’afficher ici serait une fausse assurance.

Un **diagnostic** est disponible depuis cette même section
(`POST /v1/admin/avis-demandes/diagnostic`). Un 500 au corps vide ne dit pas
quel champ dérange : le diagnostic vérifie d’abord ce qui ne coûte rien
(identifiant présent, bien formé, accepté — le service doit répondre 401 sans
lui), puis joue des charges utiles successives en ne changeant qu’une chose à
la fois : minimale, avec produits sans photo (ce que la boutique envoie), avec
photo, avec `nps`. La première acceptée désigne le champ fautif ; si aucune ne
passe, le rapport oriente vers Kundello plutôt que vers la boutique.

Trois précautions, puisqu’il parle à un tiers : l’adresse d’essai vaut
`essai@example.com`, domaine réservé où personne ne peut recevoir de courrier ;
chaque étape emploie un numéro de commande unique, sinon la suivante serait
refusée comme doublon et le verdict serait faux ; et l’identifiant n’est jamais
rendu, même partiellement — le rapport dit s’il est bien formé, pas ce qu’il
contient, car il a vocation à être collé dans un message de support. Le
diagnostic emprunte la même fonction d’appel que l’envoi réel : un diagnostic
qui passerait ailleurs ne prouverait rien sur l’envoi.

Après six échecs une demande est abandonnée et ne repart plus seule.
`POST /v1/admin/avis-demandes/{id}/reessayer` la remet en file avec un
compteur neuf — sans quoi corriger la cause d’une panne ne servirait à rien
pour les commandes déjà passées. Une demande déjà transmise n’est pas
relançable : ce serait demander deux fois le même avis.

La relance **reconstruit** la liste des produits depuis le catalogue au lieu
de rejouer celle qui avait été figée. C’est tout l’intérêt du geste : une
demande mise en file avant un correctif porte la charge utile fautive, et la
rejouer à l’identique échouerait de la même façon. Contrepartie assumée : si
une fiche a changé depuis l’achat, la demande relancée portera le nom et
l’image d’aujourd’hui.

Les règles de composition de cette liste — photo obligatoire et en HTTPS
absolu, doublons écartés, produit sans image écarté — vivent dans
`kundello.ProduitsDeLaCommande`, employée aussi bien à la mise en file qu’à
la relance. Deux implémentations finiraient par diverger, et une demande
relancée ne vaudrait alors plus la demande d’origine sans que rien ne le
signale.

À savoir avant d’activer :

- Cette intégration **transmet à un tiers** le nom, l’adresse e-mail et les
  achats de chaque cliente livrée. C’est le principe du service, mais c’est une
  communication de données personnelles : elle doit figurer dans la politique
  de confidentialité de la boutique.
- La boutique possède déjà son propre système d’avis produits
  (`product_reviews`, modération incluse). Kundello ne le remplace pas et ne
  s’y synchronise pas : deux jeux d’avis coexisteront, l’un hébergé ici et
  l’autre chez Kundello. Choisir lequel s’affiche sur la fiche produit reste à
  décider.

## SMS (Jasmin SMS Gateway)

La rubrique **SMS** du back-office montre ce que la boutique a envoyé, l’état
de la passerelle, et permet un envoi manuel. Elle existe pour la même raison
que la file des demandes d’avis : sans elle, savoir si un SMS est parti
supposerait d’ouvrir les journaux de l’hébergeur. Un SMS coûte de l’argent à
chaque envoi, ce qui rend la question plus pressante encore que pour un e-mail.

### Ce que Jasmin est, et n’est pas

Jasmin est une **passerelle**, pas un fournisseur. Elle ne vend aucun crédit
SMS et n’a aucun accès aux réseaux mobiles : elle reçoit un message en HTTP et
le remet à un fournisseur SMPP qu’il faut avoir souscrit et déclaré dans sa
configuration.

**Une installation de Jasmin sans route SMPP répond `Error "No route found"` à
chaque envoi.** C’est la panne la plus courante d’une passerelle neuve, et elle
ne se corrige pas dans ce dépôt mais chez le fournisseur.

Trois jeux d’identifiants interviennent, et les confondre est l’erreur la plus
fréquente :

| # | Identifiants | Où | Ce qu’ils font |
|---|---|---|---|
| 1 | `JASMIN_HTTP_USER` / `JASMIN_HTTP_PASSWORD` | variables du backend | le backend les emploie pour envoyer |
| 2 | `jcliadmin` / `jclipwd` (par défaut) | console jCli, port 8990 | configurent la passerelle — **à changer** |
| 3 | `SMPP_*` | déclarés dans jCli | portent le crédit et facturent |

### Architecture

Le **backend est le seul composant autorisé à parler à Jasmin**. Le frontend ne
reçoit jamais l’adresse de la passerelle, ses identifiants, ni la réponse brute
de Jasmin : il reçoit un code d’erreur stable et une phrase lisible.

Tout passe par `internal/jasmin`, seul endroit du dépôt qui connaisse l’adresse
et les identifiants. Un second chemin d’appel serait un second endroit où les
oublier dans un journal.

### Routes

Toutes exigent une **session administrateur** et la section `sms`. Un `lecteur`
ne peut que consulter : `authz.Exiger` refuse toute méthode autre que GET pour
ce rôle. **Aucune route publique ne permet d’envoyer un SMS**, et il ne doit
jamais en exister : une route d’envoi ouverte est une facture ouverte à qui la
trouve.

- `GET /v1/admin/sms/status` — état de la passerelle (sonde réseau), mode test,
  indicatif par défaut, expéditeur, bornes de cadence et liste des
  déclencheurs. Seule route SMS qui puisse mettre une seconde à répondre :
  elle parle au réseau. N’envoie rien et ne coûte rien.
- `GET /v1/admin/sms/stats` — compteurs par statut, segments facturés, volume
  sur sept jours, nombre de numéros en liste de refus.
- `GET /v1/admin/sms/messages?statut=&nature=&q=&limit=&offset=` — registre
  paginé. `limit` entre 1 et 100, `q` au plus 120 caractères. Un `statut` ou
  une `nature` inconnus sont **refusés** (400) et non ignorés : ignorés, une
  faute de frappe rendrait la liste entière en laissant croire qu’elle est
  filtrée.
- `GET /v1/admin/sms/messages/{id}` — détail d’un message, numéro complet
  compris. C’est le seul endroit où il paraît.
- `POST /v1/admin/sms/send` — envoi manuel. Corps :
  `{"destinataire": "...", "contenu": "...", "confirme": false}`.
  Réponses : `200` avec l’issue (`code` + registre), `400` saisie refusée,
  `409 confirmation-requise` si le message occupe plusieurs segments,
  `409 numero-supprime`, `429 cadence-depassee`.
- `POST /v1/admin/sms/test` — message d’essai. **Même chemin que l’envoi réel** :
  même validation, même client, même registre. Un test qui n’emprunterait pas
  la même route ne prouverait rien sur l’envoi. Le contenu est imposé par le
  serveur, pour que le bouton ne devienne pas un second formulaire libre.

### Protections

- **Validation stricte** du numéro avant tout appel, et normalisation E.164 :
  la passerelle ne doit pas être payée pour apprendre qu’un numéro était faux.
- **Longueur bornée** par `SMS_MAX_SEGMENTS` (4 par défaut). Le back-office
  annonce le coût avant l’envoi : un caractère hors alphabet GSM — « ê », « œ »,
  un emoji — fait passer la capacité de 160 caractères à 70, et triple donc la
  facture d’un message plein.
- **Confirmation** exigée au-delà d’un segment, et à ce moment seulement : une
  confirmation posée à chaque envoi n’est plus lue au troisième.
- **Cadence** : 3 messages par numéro toutes les 10 minutes, 60 par heure pour
  la boutique entière. Les échecs et les simulations n’y comptent pas.
- **Envois sérialisés** par un verrou : dix requêtes simultanées passeraient
  toutes le contrôle de cadence avant que la première ait écrit sa ligne.
- **Contenu sensible refusé** — mot de passe, numéro de carte, clé d’API. Un
  SMS s’affiche sur un écran verrouillé et se recopie dans la sauvegarde du
  téléphone : ce canal est à considérer comme public. Le filtre arrête
  l’erreur, pas la malveillance, et refuse plutôt que d’avertir — un
  avertissement ignoré dans un formulaire n’arrête rien.
- **Liste de suppression** (`sms_suppressions`) consultée avant tout envoi
  commercial. Un STOP vaut pour la boutique entière. Les messages
  transactionnels — « votre commande est expédiée » — partent malgré le STOP :
  ils relèvent du contrat, pas de la prospection.
- **Idempotence** obligatoire : un déclencheur rejoué ou un double clic ne
  produit pas un second SMS.
- **Délai dépassé jamais réessayé.** L’issue est inconnue : Jasmin a peut-être
  accepté et facturé le message. Entre un doublon et un message signalé comme
  incertain, le second se rattrape.
- **Journaux expurgés** : seul le numéro masqué (`+225•••••78`) y figure,
  jamais le texte du message ni les identifiants. Jasmin recopie le nom
  d’utilisateur dans ses erreurs d’authentification — la réponse est expurgée
  avant d’être journalisée ou rangée en base.
- Le **journal d’activité** enregistre qui a envoyé quoi à qui, sans le texte
  du message : celui-ci vit dans le registre, derrière la section `sms`.

### Envois automatiques

Cinq déclencheurs sont **décrits, outillés et volontairement éteints**
(`internal/jasmin/declencheurs.go`) : confirmation de commande, changement de
statut, récupération de mot de passe, alerte sécurité, campagne.

Ce n’est pas un travail inachevé. Un déclencheur automatique envoie des
messages facturés, à de vraies personnes, sans que personne appuie sur un
bouton. Trois dégâts qu’aucun correctif ultérieur ne rattrape : le crédit vidé
en une nuit par une boucle fautive, l’infraction consommée dès le premier
message commercial non consenti, et la confiance d’une cliente qui reçoit trois
SMS pour une seule commande.

`Declencher` **refuse** tant que le déclencheur n’est pas marqué actif, et le
refus est une erreur et non un silence : un service qui croit prévenir ses
clientes doit l’apprendre au premier test plutôt qu’au premier reproche.

### Obligations liées aux SMS commerciaux

- **Consentement** : la case `customers.sms` existe déjà sur la fiche cliente.
  Elle conditionne tout envoi commercial, et elle seule — l’accord pour les
  e-mails n’est pas un accord pour les SMS.
- **Opt-out** : le gabarit de campagne porte la mention « Répondez STOP ». Un
  message commercial sans moyen de refus est irrégulier partout. **Le
  traitement automatique des réponses STOP n’est pas branché** : tant qu’il ne
  l’est pas, toute campagne suppose de relever les réponses chez le
  fournisseur et d’inscrire les numéros à la main dans `sms_suppressions`.
- **Horaires** : aucune borne horaire n’est appliquée par le code. Les envois
  commerciaux de nuit ou de jour férié sont restreints dans plusieurs
  juridictions ; à vérifier avant toute campagne.

### Éprouver l’intégration : trois niveaux

Un SMS reçu sur un téléphone coûte de l’argent, et il n’y a aucun moyen d’y
couper : **Jasmin ne vend aucun crédit**. Mais on peut vérifier presque toute
la chaîne sans dépenser, et il serait absurde de découvrir une faute de
configuration après avoir souscrit.

#### Niveau 1 — mode test  *(0 €, immédiat, aucune dépendance)*

```bash
cp backend/.env.sms.example backend/.env.sms   # SMS_TEST_MODE=true par défaut
./play.sh
```

Back-office → **SMS** → un numéro → *Envoyer un SMS de test*.

Attendu : bandeau « Mode test actif », une ligne **Simulé** au registre, aucun
SMS envoyé. Valide la saisie, la normalisation E.164, le comptage des
segments, les garde-fous, le registre, la pagination et l’écran. Ne touche pas
Jasmin.

#### Niveau 2 — Jasmin + simulateur SMPP  *(0 €, demande Docker)*

```bash
cd backend
docker compose --profile essai up -d jasmin smppsim   # redis et rabbit-mq suivent
docker compose cp scripts/jasmin-configurer.sh jasmin:/tmp/
docker compose exec \
  -e JASMIN_HTTP_USER=rosera -e JASMIN_HTTP_PASSWORD=... \
  -e SMPP_HOST=smppsim -e SMPP_USERNAME=smppclient1 -e SMPP_PASSWORD=password \
  jasmin sh /tmp/jasmin-configurer.sh
```

Puis `SMS_TEST_MODE=false` et relancez le backend.

Le script tourne **dans le conteneur**, et non sur l’hôte : le port 8990 de jCli
n’est pas publié, et il ne doit pas l’être. Dans cette image, jCli écoute sur
`0.0.0.0` — contrairement à ce qu’annonce le commentaire de son propre
`jasmin.cfg` — et la console donne le contrôle total de la passerelle, crédit
compris. L’image n’embarque ni `nc` ni `telnet`, mais elle embarque `python3`,
dont le script se sert : rien à installer, aucun réseau sortant.

Les identifiants que SMPPSim accepte sont dans sa propre configuration
(`conf/smppsim.props`) : `smppclient1` / `password`, port 2775.

Sur un Mac Apple Silicon, les images `jookies/jasmin` et `jookies/smppsim` sont
publiées en **amd64 seulement** : elles tournent par émulation, ce qui marche
mais démarre lentement. Laissez à Jasmin une vingtaine de secondes avant de
lancer le configurateur.

Attendu : bandeau « Passerelle connectée », et un envoi qui remonte une
**référence passerelle non vide** — un véritable `Success "<id>"` de Jasmin, et
non une simulation du backend. C’est le test qui prouve que l’utilisateur HTTP,
le connecteur et la route sont corrects.

Ce qu’il ne prouve pas : qu’un SMS arrive sur un téléphone.

Ce niveau a été exécuté, et il a valu la peine : il a révélé quatre défauts
qu’aucun test à passerelle simulée n’attrapait.

1. **jCli est une console, pas un interpréteur de script.** En lui déversant une
   session d’un seul tenant, le `ok` qui clôt `smppccm -a` n’était pas traité à
   son tour de rôle : le sous-prompt restait ouvert, avalait `mtrouter -a` et
   `persist`, aucune route n’était créée, et le connecteur se retrouvait en
   double. Le configurateur cadence donc ses lignes.
2. **Un mot de passe faux donne 400, pas 403.** La documentation annonce 403 ;
   Jasmin 0.11.0 répond `400 Argument [password] has an invalid value`. Sans
   traitement, le back-office envoyait corriger le message au lieu des
   identifiants.
3. **Ce message contenait le mot de passe en clair**, et le détail technique est
   rangé en base avec le message. Il est désormais expurgé.
4. **`/balance` et `/rate` n’acceptent que GET** ; seul `/send` accepte POST.
   Vérifier les identifiants imposerait donc de les passer dans l’URL, où Jasmin
   les écrit en clair dans son `http-accesslog.log` — constaté. On ne le fait
   pas : l’état « authentifiée » reste donc inconnu sur une passerelle réelle,
   le bandeau le dit sans crier à la panne, et les identifiants faux se révèlent
   au premier envoi, qui ne fuite rien.

Attendu, concrètement : `smppccm -l` affiche le connecteur `started` /
`BOUND_TRX`, `mtrouter -l` une `DefaultRoute`, et les journaux de SMPPSim un
`SUBMIT_SM` avec `cmd_status=0` pour le numéro visé.

Le simulateur est rangé derrière le profil `essai` : `docker compose up` ne le
démarre pas, et il n’existe pas sur Railway. Un simulateur joignable en
production accepterait des messages en les faisant disparaître en silence,
panne bien pire qu’un refus franc.

#### Niveau 3 — fournisseur réel  *(payant)*

Seul moyen d’avoir le SMS en main. Le passage du niveau 2 au niveau 3 ne change
que trois variables — `SMPP_HOST`, `SMPP_USERNAME`, `SMPP_PASSWORD` — puis une
relance du même script. C’est délibéré : si l’essai empruntait un autre chemin
que la production, il ne prouverait rien sur la production.

**À faire confirmer par écrit avant de payer**, car c’est éliminatoire :

1. **« Proposez-vous un accès SMPP, et pas seulement une API HTTP ? »**
   Beaucoup de fournisseurs bon marché n’exposent que du HTTP. Jasmin ne sait
   parler que SMPP vers l’amont : un tel compte est inutilisable ici.
2. `host`, `port`, `system_id`, `password`, et un bind **transceiver** —
   nécessaire pour recevoir accusés et réponses STOP.
3. Le débit autorisé, à reporter dans `SMPP_THROUGHPUT`. Le dépasser fait
   couper la connexion par le fournisseur.
4. La couverture du pays visé **et** l’autorisation d’un expéditeur
   alphanumérique, qui doit y être déclaré et approuvé au préalable et n’est
   pas accepté sur tous les réseaux.
5. Les crédits d’essai réellement accordés.

Pour la **France** en particulier : l’expéditeur alphanumérique doit être
déclaré auprès des opérateurs, et les SMS commerciaux y sont interdits la nuit,
le dimanche et les jours fériés — **le code n’applique aucune borne horaire**.

Pour un numéro français depuis une boutique configurée en `+225`, saisissez-le
en **forme internationale** (`+33 6 12 34 56 78`) : l’indicatif par défaut
n’intervient alors pas. En forme nationale, `06 12 34 56 78` deviendrait
`+2250612345678`, un numéro ivoirien.

### Limites connues

- **Les accusés de réception ne sont pas reçus.** `jasmin.NoterAccuse` sait les
  enregistrer et `JASMIN_DLR_URL` sait les demander, mais le point d’entrée HTTP
  qui les recevrait n’est pas branché. Laissez `JASMIN_DLR_URL` vide : sinon
  Jasmin réessaierait trois fois par accusé contre une adresse qui répond 404.
  Conséquence : le statut « livré » n’est jamais atteint en production.
- **Les SMS entrants ne sont pas traités** — ni réponses, ni STOP. Voir
  ci-dessus.
- **Aucun envoi en masse.** Le formulaire envoie à un numéro à la fois, et la
  cadence globale (60/heure) est dimensionnée pour un back-office, pas pour une
  campagne.

## Intégration Canva

La page `/emails` du back-office peut créer une copie Canva liée à un modèle
intégré, puis importer son export HTML autonome comme brouillon versionné. Le
design Canva est créé vide : le HTML existant du modèle intégré n’est pas
converti en éléments Canva. L’import ne publie rien dans les déclencheurs
transactionnels.
Les feuilles CSS Canva sont converties en styles inline pour mieux préserver
le rendu dans les clients e-mail, puis les exports sont nettoyés avant
stockage ; seuls les liens et images HTTPS sont conservés. Une exportation
qui dépend d’images locales est refusée. L’affichage peut malgré tout varier
selon le client e-mail.

### Ce que l’import traduit, et ce qu’il refuse

Canva exporte une page web : ses calques sont posés en positionnement absolu,
ses polices viennent d’un `@font-face`, ses formes sont des `svg`. Gmail et
Outlook ne lisent aucun des trois. Réautoriser ces mécanismes donnerait un
aperçu fidèle et un e-mail faux — un défaut invisible jusqu’à l’envoi.

L’import **traduit** donc la maquette au lieu de la recopier
(`cmd/admin/canva_layout.go`). Les calques sont triés de haut en bas et
deviennent les lignes d’un tableau : la page entière passe dans un tableau
extérieur qui porte le fond, et le contenu dans un tableau de largeur fixe
centré par `align="center"` et `margin: 0 auto`. La position horizontale de
chaque calque devient une marge intérieure, l’écart au calque précédent une
marge haute. Sont conservés :

- les fonds de page et de bloc, doublés en attribut `bgcolor` pour les
  anciens Outlook ;
- les boutons, reconstruits en tableau à cellule unique portant l’aplat, la
  hauteur et l’arrondi, avec un `<a>` en `display: block` — sans quoi un lien
  reste en ligne et le bouton arrive aplati et collé à gauche ;
- la typographie : taille, graisse, couleur, interlettrage, capitales,
  alignement, interligne. La pile de polices est réécrite sans guillemets et
  complétée d’un repli générique, la police Canva ne pouvant pas se charger ;
- les images, rendues fluides (`display: block`, `max-width: 100%`,
  `height: auto`) ;
- les cercles et rectangles `svg` de couleur unie, remplacés par une cellule
  colorée et arrondie.

La hauteur fixe des calques n’est **pas** reprise : le texte se replie sur une
autre fonte et doit pouvoir prendre une ligne de plus sans être coupé.

**Un export qui ne peut pas être traduit fidèlement est refusé, et rien n’est
enregistré** : l’import répond alors en nommant les éléments à corriger dans
Canva. C’est le cas notamment pour deux calques de contenu qui se
superposent, un groupe contenant lui-même des calques, une page de plus de
900 px de large, une forme vectorielle autre qu’un cercle ou un rectangle uni
(tracé, dégradé, texte vectorisé), et toute ressource qui n’est pas en HTTPS.
Dégroupez, séparez verticalement, ou remplacez la forme par une image.

Les protections restent entières : scripts, attributs d’événement, URL
`javascript:`, cadres et ressources en clair sont retirés ou font échouer
l’import. **L’aperçu du back-office affiche exactement le HTML qui part à
l’envoi** — les deux passent par `RendreCanva` sur le contenu stocké ; aucun
style n’est autorisé pour la seule iframe.

### Deux formes d’export, un seul nettoyage

Canva produit deux sortes de HTML, et l’import doit tenir les deux :

- une **page en calques**, chaque élément en `position: absolute`. C’est elle
  que le convertisseur traduit en tableaux (section précédente) ;
- un **e-mail déjà en tableaux**, avec les directives `mso-*` d’Outlook et des
  balises de fusion de style Mailchimp. Le convertisseur n’y touche pas — il
  n’y a aucun calque — et tout dépend alors du nettoyage des styles.

Pour cette seconde forme, la validation CSS ne passe plus par bluemonday
(`cmd/admin/canva_styles.go`). Sa grammaire ne connaît que des propriétés
standard et jetait donc en silence tout ce qui fait un e-mail : `mso-table-lspace`
et `mso-table-rspace`, qui suppriment l’espacement qu’Outlook ajoute autour des
tableaux ; `mso-line-height-rule` et `mso-padding-alt` ; les préfixes vendeur
comme `-webkit-text-size-adjust`, qui empêchent iOS de regrossir le texte ;
`word-wrap` ; les angles arrondis coin par coin ; et des valeurs courantes comme
`border: 0px solid transparent`. Leur perte se voyait dans Outlook seulement,
donc jamais dans l’aperçu.

La protection ne faiblit pas, elle change de main : liste blanche de propriétés,
grammaire de valeurs stricte, et refus de `expression()`, `behavior`,
`-moz-binding`, `javascript:`, `@import` et `data:`. Une `url()` n’est acceptée
qu’en HTTPS. bluemonday garde la main sur les éléments, les attributs et les URL,
et vérifie encore la forme générale de l’attribut `style`.

Les balises de fusion de Canva sont traduites : `{{ unsubscribe }}` et
`{{ update_preferences }}` deviennent `{{.UnsubscribeURL}}`,
`{{ view_in_browser }}` devient `{{.SiteURL}}`. Ce n’est pas cosmétique —
`html/template` voit dans `{{ unsubscribe }}` l’appel d’une fonction inexistante
et refuse le gabarit, donc l’e-mail ne partirait pas. Toute autre balise
inconnue **fait échouer l’import** avec un message qui la nomme, plutôt que
d’enregistrer un modèle qui cassera à l’envoi.

Les requêtes `@media` sont conservées (`cmd/admin/canva_media.go`). Elles ne
peuvent pas être repliées dans un attribut `style` — elles ne valent qu’à
certaines tailles d’écran — et disparaissaient donc avec le bloc `<style>` :
un tableau figé à 600 px sur un téléphone de 375 px donnait un défilement
horizontal. Elles sont relevées avant le nettoyage, validées avec la même
liste blanche que les styles en ligne, puis réinsérées dans un unique `<style>`.
Deux différences avec les styles en ligne : `!important` est conservé, sans
quoi une règle de feuille ne battrait pas le style en ligne du même élément ;
et les sélecteurs sont validés à leur tour, un `<style>` étant rendu sans
échappement. L’attribut `class` est désormais conservé lui aussi — sans cible,
ces règles ne s’appliqueraient à rien.

**Limite connue** : l’analyse de fidélité compare la maquette *après* l’inlining
au HTML final. Ce que l’inliner lui-même écarte en amont lui échappe donc — par
exemple `-webkit-text-size-adjust`, que douceur ne reporte pas toujours.

### Diagnostiquer un import

Le bouton **Diagnostic** de l’onglet Canva rejoue la chaîne complète sans rien
enregistrer, et dit où elle casse : configuration, connexion, jeton, design
lié, export, conversion, texte de repli, puis comparaison entre le modèle
enregistré et ce que Canva renvoie aujourd’hui. Cette dernière étape répond à
la question la plus trompeuse — « j’ai corrigé, mais l’aperçu n’a pas
changé » — car la conversion ne s’applique qu’au moment de l’import : tant
qu’il n’a pas abouti, l’aperçu et les e-mails continuent d’utiliser la version
précédente.

Le diagnostic produit aussi un **rapport de fidélité** qui compare la maquette
juste après l’inlining, quand elle est encore intacte, au HTML final, et
sépare deux choses que l’on confondait :

- les **retraits volontaires** (`position`, `top`, `left`, `z-index`,
  `transform`, `overflow`, `height`, `width`, les `svg`, les blocs `<style>`),
  chacun avec sa raison — les voir disparaître est normal ;
- les **pertes inattendues** : une couleur, une police, une image, un texte,
  un lien ou une propriété que rien ne reprend. C’est la liste à lire quand le
  rendu s’écarte du design.

Deux garde-fous évitent que ce rapport crie au loup : les variables Go sont
rétablies des deux côtés avant comparaison, pour ne pas passer pour des liens
perdus ; et le pardon accordé à `width`, dont la charge passe au tableau de
contenu, est compensé par une vérification que ce tableau existe bien, qu’il a
une largeur et qu’il est centré.

Le rapport est **journalisé côté serveur avant d’être renvoyé**, et le
diagnostic s’exécute sur un contexte détaché de la requête : fermer l’onglet
n’efface plus la trace, ce qui était la cause des `context canceled` observés
sans autre information. Enfin, le back-office affiche les deux HTML côte à
côte dans des iframes cloisonnées — la maquette exportée et l’e-mail produit.

Le rendu n’a pas été vérifié dans de vrais Gmail ou Outlook : la structure
produite suit leurs contraintes connues, sans test réel en boîte de réception.
`cmd/admin/canva_layout_test.go` et `cmd/admin/canva_test.go` fixent la liste
de ce qui passe, de ce qui est retiré et de ce qui est refusé, à partir des
fixtures de `cmd/admin/testdata/`.

Un modèle intégré n’est remplacé qu’après **Publier pour les clients**. La
version publiée est conservée séparément de la version de travail : un nouvel
import ou une restauration ne modifie pas les e-mails envoyés tant que cette
version n’est pas publiée explicitement. **Désactiver Canva** revient
immédiatement au gabarit Go intégré.

Pour conserver le contenu dynamique, ajoutez dans Canva des variables Go
exactes comme `{{.FirstName}}`, `{{.ShopName}}`, `{{.SiteURL}}`,
`{{.ContactEmail}}`, `{{.ActionURL}}` ou `{{.ActionLabel}}`. Les champs propres
à l’événement sont disponibles sous `{{.Data.*}}` (par exemple
`{{.Data.Numero}}`, `{{.Data.Titre}}` ou `{{.Data.Message}}`). La version HTML
est rendue avec échappement contextuel avant l’envoi ; le texte brut utilise
les mêmes variables. Les champs `Data` dépendent du modèle intégré choisi.

Créez une application Canva **private** dans le portail développeur, activez
les scopes `design:content:read`, `design:content:write` et
`design:meta:read`, puis inscrivez exactement l’URL de retour utilisée par le
back-office (par exemple `https://admin.rosera.ci/emails`; en local,
`http://127.0.0.1:5174/emails`). Configurez ces variables uniquement dans
l’environnement du service backend :

- `CANVA_CLIENT_ID`
- `CANVA_CLIENT_SECRET`
- `CANVA_REDIRECT_URI` — doit correspondre exactement à l’URL déclarée dans Canva.
- `CANVA_TOKEN_ENCRYPTION_KEY` — secret aléatoire stable d’au moins 32 octets
  (par exemple généré avec `openssl rand -base64 32`). Sa rotation nécessitera
  de reconnecter le compte Canva.

Le backend utilise OAuth Authorization Code avec PKCE ; les jetons d’accès et
de renouvellement sont chiffrés dans SQLite et ne sont jamais renvoyés au
navigateur. La clé de chiffrement ne doit pas être commitée. La connexion
Canva doit être effectuée par un administrateur ROSERA autorisé à connecter le
compte Canva partagé.

## Opérations administratives

- `POST /v1/support/tickets` — reçoit une demande publique avec nom, e-mail,
  sujet et message; limite cinq demandes par adresse IP sur quinze minutes et
  crée un ticket, une entrée d’audit et une notification interne atomiquement.
- `GET /v1/operations/{resource}?limit=25&offset=0` — liste paginée,
  session administrateur requise. Ressources : `tickets`, `returns`,
  `campaigns`, `suppliers` et `purchase-orders`.
- `POST /v1/operations/{resource}` — crée un enregistrement avec `subject`,
  `status` et `data`, session administrateur requise.
- `PATCH /v1/operations/{resource}/{id}` — modifie le statut, le sujet et les
  données, session administrateur requise.
- Pour `returns`, la liste accepte `status` et renvoie `statusCounts`. Le
  workflow suit les étapes nouvelle demande, analyse, retour autorisé, colis
  reçu, litige ou refus; les transitions impossibles sont refusées.
  `GET /v1/operations/returns/{id}/history` consulte la demande et son audit;
  `POST /v1/operations/returns/{id}/notes` ajoute une note interne limitée à
  2 000 caractères. Ces événements sont conservés dans `audit_events`, sans
  nouvelle migration. Aucun de ces endpoints ne déclenche un remboursement.

Les commandes fournisseurs enregistrent le coût unitaire par produit, dans la
devise XOF ou EUR choisie pour la commande (montants EUR en centimes). Chaque
réception, y compris partielle, copie ce coût et cette devise au mouvement de
stock correspondant; les anciens mouvements conservent un coût inconnu.
- `POST /v1/operations/purchase-orders/{id}/receive` — enregistre une réception
  partielle ou complète, met à jour le stock et son historique dans une
  transaction unique.
- `/v1/operations/expenses` — liste paginée, création et modification des
  dépenses; les annulations sont historisées et exclues du total actif.

Les tickets, retours, brouillons de campagne et fiches fournisseurs sont
persistés. Les créations et modifications administratives de ces
enregistrements sont inscrites dans le journal d’activité dans la même
transaction que le changement. Au premier démarrage, les fichiers
`operations-*.json` existants
sont importés sans être supprimés; l’import est idempotent. La réception des
commandes fournisseurs met à jour le stock réel; aucun e-mail, remboursement
ou envoi de commande au fournisseur n’est déclenché. Les réponses aux tickets
ne sont pas envoyées par e-mail; seule la demande entrante est historisée.

La migration 7 ajoute le registre structuré des dépenses sans modifier les
enregistrements existants. L’interface saisit les montants en XOF; les pièces
de facture ne sont pas téléversées et ce registre ne remplace pas une
comptabilité certifiée.

## Limites à lever avant la production

- Les notifications externes restent à configurer avec un fournisseur réel;
  la réponse aux tickets est manuelle et aucune conversation de retour client
  n’est encore disponible. Une durée de conservation des données de support
  doit aussi être définie avant la production.
- Les commandes sont persistées dans SQLite, mais l’accès du client repose sur
  un jeton conservé dans son navigateur; il n’existe pas encore de compte
  client avec historique multi-appareil.
- Aucun prestataire de paiement ou SMS n'est configuré. Le courrier
  transactionnel requiert Resend et ses variables d'environnement.
- Il n'y a pas de gestion complète des rôles. La limitation de connexion est
  en mémoire dans le processus auth.
- Configurez une origine CORS limitée, des identifiants d'administration forts,
  des sauvegardes et une base adaptée à la charge avant le déploiement.
