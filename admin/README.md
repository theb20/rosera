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

Copie de la couche métier de la boutique — `config.ts`, `data/`, `lib/`.
C’est elle qui définit ce qu’est un produit, une commande, un palier de
fidélité ; le back-office s’en sert plutôt que de redéfinir les mêmes
formes à côté, ce qui finirait par diverger.

⚠️ **C’est une copie.** Toute évolution de ces fichiers côté boutique doit
être reportée ici. Le jour où un serveur existera, ces types viendront de
lui — ou d’un paquet partagé — et `src/domain` disparaîtra.

## Ce que le back-office peut, et ne peut pas

Il n’y a pas de serveur. Chaque écran dit d’où vient ce qu’il montre :

| Source | Ce que c’est | Modifiable ici |
|---|---|---|
| **Lecture seule** | Écrit dans le code de la boutique (catalogue, livraison, paiements, réglages) | Non — il faut modifier le fichier puis redéployer |
| **Données de ce navigateur** | `localStorage` de ce poste (commandes, profil) | Oui, mais visible d’ici seulement |

Le seul geste qui écrit vraiment est le changement de statut d’une
commande. Il ne quitte pas le navigateur : aucune cliente n’est prévenue,
aucun e-mail ne part. L’écran de la commande le dit en toutes lettres,
pour qu’on ne croie pas avoir prévenu quelqu’un.

Rien n’est inventé pour remplir un écran. Une boutique qui n’a pas vendu
affiche zéro.

## Les quinze écrans

**Pilotage** — Tableau de bord.
**Vente** — Commandes (liste, détail), Clients, Fidélité, Promotions.
**Catalogue** — Produits (liste, fiche), Catégories, Collections, Stock, Avis.
**Exploitation** — Livraison, Paiements, Contenu, Réglages.
