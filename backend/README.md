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
Le fichier
`.dockerignore` exclut les données locales et les fichiers d’environnement du
contexte de build.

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

La création est une demande et non une confirmation de vente : les promotions,
frais de livraison, frais de paiement et encaissement ne sont pas configurés.
Le serveur calcule uniquement le sous-total des produits et le marque « à
confirmer ». Le stock est réservé seulement lorsque l’administrateur confirme
la commande. Une notification interne est créée pour les demandes et les
changements de statut; aucun e-mail ou SMS n’est envoyé.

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
