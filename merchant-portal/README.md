# ROSERA Merchant Portal

Independent Vite application for merchant catalog drafts. Merchants cannot sign themselves up; ROSERA administrators provision accounts from the admin console.

## Local development

1. From `backend/`, start the standalone merchant service with its own PostgreSQL database:
   `MERCHANT_DATABASE_URL=... MERCHANT_MEDIA_DIR=... CATALOG_API_URL=http://localhost:8080 AUTH_URL=http://localhost:8080 CORS_ALLOWED_ORIGINS=http://localhost:5173 go run ./cmd/merchant`
2. From this directory, run `npm install` and `npm run dev`. Vite proxies `/v1` to `http://localhost:8089`.

The merchant database and media directory must not point at the main ROSERA database or its media volume.

After submission, the revision under review stays immutable. Merchants can start a new draft copied from that revision and continue editing without changing what ROSERA is reviewing.

## Production deployment

- The isolated Railway service builds from `backend/Dockerfile.merchant` and uses a dedicated PostgreSQL service and persistent image volume.
- Its `MERCHANT_DATABASE_URL` points to that PostgreSQL service. `AUTH_URL` and `CATALOG_API_URL` point to the existing ROSERA API; `CORS_ALLOWED_ORIGINS` allows only the merchant and admin Hosting origins.
- The merchant site is `https://marchandrosera.web.app` in Firebase project `marchandrosera`, mapped to the `merchant` Hosting target in `.firebaserc`.
- The admin console is hosted separately at `https://adminrosera.web.app` in project `adminrosera`.
- The tracked `.env.production` sets the public Railway merchant API origin for production builds. This Vite variable is embedded in the frontend bundle, so never put secrets in it.
- Build and deploy the portal from this directory with:
  `npm run build`
  `firebase deploy --only hosting -P marchandrosera`

The merchant portal's Firebase project is separate from the ROSERA storefront project, so deploys from this directory do not publish to the shop.
