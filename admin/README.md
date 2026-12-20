# Back-office ROSERA

Console d’administration de la boutique. Projet séparé : son propre
`package.json`, son propre `node_modules`, sa propre construction.

```sh
cd admin
npm install
npm run dev     # http://localhost:5174
```

La boutique tourne sur le 5173, le back-office sur le 5174 : les deux
peuvent tourner ensemble.

## Pourquoi un projet à part

Le back-office ne doit rien peser dans le paquet que télécharge une
cliente. Une grille de données ou un éditeur de texte riche ajoutés ici ne
peuvent pas alourdir la vitrine par inadvertance, puisque rien n’est
partagé au moment de la construction.

## Le dossier `src/domain`

Copie de formes et règles métier de la boutique — `config.ts`, `data/`,
`lib/`. Pour les données persistées, l’API Go et SQLite partagés font
autorité; ce dossier fournit les types et valeurs de repli du client.

⚠️ **C’est une copie.** Toute évolution des contrats côté boutique doit être
reportée ici et rester compatible avec l’API; les changements de schéma
SQLite passent par une migration backend.

## Ce que le back-office peut, et ne peut pas

Le back-office appelle l’API Go derrière la gateway; le catalogue, les
commandes et les opérations partagent SQLite avec la boutique. Chaque écran
doit distinguer les données du serveur de ses caches et valeurs de repli :

| Source | Ce que c’est | Modifiable ici |
|---|---|---|
| **API / serveur** | Catalogue, commandes, clients et modules persistés dans SQLite | Selon les droits et les actions exposées |
| **Configuration JSON** | Réglages du site enregistrés dans `site_content` | Oui, mais leur effet boutique dépend de leur consommation par le storefront |
| **Cache / préférence locale** | Cache des commandes et préférences dans `localStorage` | Local à ce navigateur; ne constitue pas la source de vérité |

L’API est la source de vérité pour les écritures métier. Les écrans doivent
indiquer explicitement lorsqu’une action est seulement manuelle ou qu’un
fournisseur externe (paiement, transport, e-mail) n’est pas configuré.

Rien n’est inventé pour remplir un écran. Une boutique qui n’a pas vendu
affiche zéro.

## Fondations du design system

Les couleurs, états, ombres et typographies sont définis par variables CSS
dans `src/index.css`; le thème clair/sombre est choisi dans la barre
supérieure et mémorisé sur ce navigateur. Les composants réutilisables
(boutons, champs, badges, cartes KPI, DataTable, dialogues, toasts, états
vides et chargement) vivent dans `src/ui`. Les formats FCFA et dates
françaises sont centralisés dans `src/lib/formatting.ts`.

Vérifications ciblées :

```sh
npm run build --prefix admin
npm test -- admin/src
```

## Navigation

La barre latérale répartit les écrans en sept groupes repliables. L’étoile
épingle ou retire un écran des favoris, mémorisés dans le navigateur. Les
compteurs de commandes à confirmer, de produits à stock faible et d’avis en
attente ne s’affichent que lorsqu’une valeur est disponible.

**Ctrl/Cmd + K** ouvre la recherche globale des produits, commandes et clients,
ainsi que les actions « Créer un produit » et « Voir les commandes à confirmer ».
Les flèches, Entrée et Échap permettent de l’utiliser au clavier. Le filtre de
statut des commandes est conservé dans le paramètre URL `statut`.

## Les écrans

**Vue d’ensemble** — Tableau de bord, Statistiques.
**Ventes & clients** — Commandes, Clients, Service client, Retours & remboursements.
**Catalogue** — Produits, Marques, Catégories, Collections, Stock, Portefeuille, Avis.
**Marketing & fidélité** — Fidélité, Promotions, Marketing, Gestion des e-mails.
**Opérations** — Fournisseurs, Livraison, Paiements, Paniers abandonnés,
Notifications, Comptabilité.
**Contenu & analyse** — Contenu, SEO, Personnalisation, Rapports.
**Administration** — Intégrations, Réglages, Utilisateurs, Journal d’activité.

## Ajouter des produits

### À l’unité — `/produits/nouveau`

Cinq étapes, parcourables dans les deux sens, et **la fiche telle que la
cliente la verra, à côté, qui change à la frappe**. Elle ne se contente
pas d’afficher les champs : elle s’adapte comme le fait la boutique. Un
prix barré fait apparaître la remise, des contenances le sélecteur de
format, des teintes le nuancier, « gravable » le champ de gravure, un
stock bas le « plus que 3 en stock ».

Un back-office qui ne montre pas ce qu’il publie oblige à aller vérifier
sur le site — et c’est là qu’on découvre qu’un produit gravable n’avait
pas été coché.

### En masse — `/produits/import`

Une grille de tableur, parce que le geste attendu est un copier-coller
depuis le classeur du fournisseur, pas quarante formulaires.

| Geste | Ce qui se passe |
|---|---|
| **Coller** une sélection Excel | Les colonnes tabulées sont réparties, les lignes manquantes créées. Les cellules à retour à la ligne, qu’Excel entoure de guillemets, sont respectées |
| **Flèches, Tab, Entrée, Échap, Suppr** | Navigation et saisie au clavier seul. Taper un caractère ouvre l’édition et remplace, comme dans un tableur |
| **Ctrl+D** (⌘D) | Recopie la cellule vers le bas, jusqu’à la fin des données — pas jusqu’au bas de la grille, qui fabriquerait des lignes incomplètes |
| **Modèle Excel** | Un CSV à points-virgules, avec BOM, qu’Excel francophone ouvre proprement |

Chaque cellule est contrôlée **à la frappe**, pas à l’envoi : un import
qui échoue en bloc à la fin ne dit pas quelle ligne corriger. La cellule
fautive devient rose et porte un coin rouge ; le détail est listé sous la
grille, et chaque ligne de la liste ramène à la cellule.

Les contrôles sont croisés : le sous-rayon doit appartenir au rayon, le
type au sous-rayon, le prix barré dépasser le prix de vente, et deux
lignes du même lot ne peuvent pas porter le même identifiant.

Le bouton **Importer** enregistre le lot valide via l’API catalogue dans la
base partagée; la page confirme le nombre de produits enregistrés côté
serveur.

## Gestion des e-mails — `/emails`

Cette page charge, depuis l’API administrateur protégée, l’inventaire des
gabarits réellement embarqués par les services Go, ainsi que les brouillons
personnalisés enregistrés dans la base du backend. La recherche, le filtre et
l’export Excel couvrent les deux sources. Les modèles personnalisés peuvent
être créés, modifiés, dupliqués, supprimés et prévisualisés ; chaque
modification ajoute une version restaurable à l’historique.

Les gabarits intégrés restent en lecture seule. Les brouillons personnalisés
ne remplacent pas automatiquement les e-mails transactionnels du site :
ils peuvent être prévisualisés et envoyés en test uniquement. Le rendu HTML
utilise un cadre contrôlé et échappe le texte fourni ; les liens sont limités
à HTTPS ou aux chemins internes. L’action **Envoyer un test** met le rendu
dans la file partagée et attend la confirmation du fournisseur avant
d’annoncer un envoi réussi. Elle requiert `RESEND_API_KEY`. Le test du
gabarit de réinitialisation intégré exige aussi `MAIL_SECRET` (au moins
32 octets) et utilise un lien fictif inutilisable.

### Édition Canva

Le panneau **Éditeur Canva** lance la connexion OAuth configurée par le
backend. Sur un modèle intégré, **Créer une copie Canva** démarre un brouillon
lié au modèle source, puis ouvre un design vide de type e-mail (le contenu
ROSERA existant n’est pas transféré dans Canva). Après l’édition, revenez ici,
choisissez **Importer Canva**, vérifiez **Aperçu Canva**, puis envoyez un test.
L’import nettoie l’export HTML autonome, convertit les styles CSS en styles
inline et crée une version restaurable. Les ressources images qui ne sont pas
accessibles en HTTPS sont refusées plutôt que d’importer un modèle incomplet.
Le rendu peut varier selon le client e-mail.

Un import reste un brouillon et ne modifie pas les e-mails envoyés aux clients.
Choisissez **Publier pour les clients** après vérification pour activer la
version; une version importée ensuite ne remplace pas celle publiée tant que
vous ne la publiez pas à son tour. **Désactiver Canva** rétablit le modèle Go
intégré.

Pour garder les informations dynamiques, ajoutez dans le contenu Canva les
variables exactes telles que `{{.FirstName}}`, `{{.ShopName}}`,
`{{.SiteURL}}`, `{{.ActionURL}}` et `{{.Data.Numero}}`. Les champs `Data`
dépendent du modèle choisi ; le backend échappe les valeurs avant de rendre
l’HTML.

La connexion se fait dans Canva, hors du back-office. Configurez l’application
Canva et ses identifiants côté backend avant d’utiliser le panneau ; le guide
est dans `backend/README.md` (« Intégration Canva »). Aucun contenu n’est
publié automatiquement dans les e-mails transactionnels.
