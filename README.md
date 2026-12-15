# ROSERA — La beauté qui vous ressemble

Boutique beauté en ligne (maquillage, soin, parfum, cheveux, corps), dans l'esprit d'une grande parfumerie.

## Démarrer
```bash
npm install
npm run dev
```
Puis ouvrir http://localhost:5173

## Stack
React 19 · TypeScript · Vite · Tailwind CSS v4 · React Router · lucide-react

## Structure
```
src/
  config.ts              nom, slogan, devise (FCFA / EUR), seuil livraison offerte
  data/products.ts       catalogue de démo + catégories
  context/CartContext.tsx panier (sauvegardé dans le navigateur)
  components/            Header, Footer, ProductCard, ProductVisual
  pages/                 Home, Catalog, ProductPage, Cart
```

## Prochaines étapes
- [ ] Remplacer les visuels dégradés par de vraies photos produits
- [ ] Brancher un back-end (Firebase ou Node + Prisma) pour le catalogue et les commandes
- [ ] Paiement : CinetPay / PayDunya / Wave
- [ ] Comptes clientes, favoris, programme fidélité « Rosera Club »
- [ ] Back-office : produits, stocks, commandes
