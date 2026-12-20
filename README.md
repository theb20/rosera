# ROSERA

Boutique beauté en ligne et back-office ROSERA.

## Démarrer en local

Prérequis : Go, Node.js/npm, `curl` et `nc` (netcat). Installez les dépendances
une fois depuis la racine et dans `admin/`, puis lancez les trois parties
ensemble depuis un terminal :

```sh
npm install
(cd admin && npm install)
./play.sh
```

Le script compile et démarre les huit services Go, la boutique et le
back-office. Les adresses locales sont affichées au démarrage :

- Boutique : `http://localhost:5173`
- Back-office : `http://localhost:5174`
- Backend (gateway) : `http://localhost:8080`

Pour ouvrir la boutique depuis un autre appareil du même réseau, utilisez
l'adresse réseau affichée par Vite, par exemple `http://192.168.1.79:5173`.

Les services utilisent `backend/data` pour la base locale. Pour personnaliser
les identifiants d’administration, exportez les variables de `backend/.env`
avant de lancer `./play.sh`. Arrêtez tous les processus démarrés avec `Ctrl+C`.

Le backend est nécessaire pour consulter et gérer le catalogue. La base de
données est initialement vide : les produits doivent être saisis dans le
back-office ou importés avec des données réelles. Aucun produit de démonstration
n'est publié par défaut.

Pour la configuration et les limites actuelles des services, voir
[backend/README.md](./backend/README.md).

## Mise en ligne

La boutique et le back-office sont des applications d'une seule page servies
par Firebase Hosting, avec une réécriture vers `index.html` pour que `/aide` ou
`/panier` répondent.

**Cette réécriture exclut volontairement les extensions de fichiers**
(`**/!(*.js|*.css|…)` dans `firebase.json`). Sans cette exclusion, un paquet
absent — `assets/Profile-DdAe5kJW.js` après une mise en ligne — recevait
`index.html` avec un code 200 et le type `text/html`. Le navigateur refusait
alors d'exécuter un module au mauvais type, et l'erreur affichée parlait de
MIME plutôt que du fichier manquant. Avec l'exclusion, il répond 404, ce qui est
la vérité et ce que le code sait rattraper.

Car l'autre moitié est côté application : `src/lib/lazyPage.ts` recharge la page
une fois lorsqu'un paquet différé ne se charge pas. Un onglet resté ouvert
pendant une mise en ligne garde l'ancien `index.html`, donc d'anciens noms de
paquets, qui n'existent plus. `index.html` n'étant jamais mis en cache (voir les
en-têtes de `firebase.json`), le rechargement repart sur les bons noms. Un seul
rechargement : une erreur qui persiste doit se voir, pas tourner en boucle.

## Stack

- Boutique et back-office : React 19, TypeScript, Vite et Tailwind CSS.
- Services : Go.
- Catalogue : SQLite avec migrations au démarrage.
- Clients et commandes : SQLite partagé entre la boutique et le back-office.
- Support, retours, campagnes et fournisseurs : SQLite avec accès admin.
- Notifications internes : SQLite; audit administratif et autres modules
  restent à intégrer.

## Fonctionnalités connectées

- Lecture publique des produits actifs depuis le service catalogue.
- Création, modification, archivage et import atomique des produits par un
  administrateur authentifié.
- Boutique et back-office lisent le même catalogue conservé dans SQLite.
- La boutique crée des demandes de commande en vérifiant côté serveur les
  produits, prix et stocks; le back-office les consulte et fait évoluer leur
  statut. La confirmation réserve le stock suivi, l’annulation le restitue.
  Les transitions de statut sont historisées et visibles dans le détail de
  commande du back-office.
- Les coordonnées client issues des commandes sont enregistrées dans la même
  base; le back-office charge les clients et leurs commandes depuis les APIs.
- Les tickets, demandes de retour, brouillons de campagne et fiches fournisseurs
  sont persistés et modifiables depuis leurs écrans du back-office.

Les demandes n'effectuent aucun paiement. Seul le sous-total des produits est
calculé et reste à confirmer; livraison, promotions, paiements et notifications
externes ne sont pas configurés. Les alertes internes liées aux commandes sont
persistées et visibles dans le back-office. Le client retrouve sa demande grâce à un jeton conservé
sur l’appareil d’origine, faute de compte persistant et d’historique
multi-appareil. La liste clients est connectée mais les comptes clients,
permissions avancées et autres modules administratifs restent à connecter.
Ne pas utiliser ces fonctionnalités pour traiter de vraies commandes avant
leur configuration et validation opérationnelle.
