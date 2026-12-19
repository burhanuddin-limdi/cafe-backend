# cafe-backend

Config-driven Node.js + TypeScript backend for **Thoughtfully Café** (Customer App, Owner iPhone App, iPad Till).

## Architecture

Uses **Ports & Adapters** so POS, payment, catalog, inventory, delivery, wallet, and loyalty providers can be swapped through configuration without rewriting core routes or database tables.

```text
src/
├── config/          # Zod env validation + provider registry
├── ports/           # Provider interfaces & canonical domain types
├── adapters/
│   ├── square/      # Dual-mode auth (PAT or OAuth), Catalog, Inventory, Orders, Payments
│   ├── uber-direct/ # OAuth token cache, quotes, deliveries, webhook HMAC verification
│   ├── ledger/      # Internal append-only PostgreSQL wallet & stamp ledger
│   └── mock/        # Mock adapters for credential-free local dev
├── db/              # Pool, migrations, SQL schema
├── http/routes/     # Health, Square OAuth, Webhooks, Customer, Owner
└── lib/             # AES-256-GCM secret encryption & error helpers
```

## Quick Start

1. **Copy env file & start PostgreSQL:**
   ```bash
   cp .env.example .env
   docker compose up -d
   ```
2. **Install dependencies, generate Prisma client, migrate, and run:**
   ```bash
   npm install
   npm run prisma:generate
   npm run prisma:migrate -- --name init
   npm run prisma:seed
   npm run dev
   ```
3. **Check health & active providers:**
   `GET http://localhost:4000/api/v1/health`

## Switching Square Auth Mode (`pat` vs `oauth`)

- **Direct PAT mode:**
  ```env
  SQUARE_AUTH_MODE=pat
  SQUARE_APPLICATION_ID=sq0idp-...
  SQUARE_ACCESS_TOKEN=EAAA...
  SQUARE_LOCATION_ID=L...
  ```
- **OAuth mode:**
  ```env
  SQUARE_AUTH_MODE=oauth
  SQUARE_OAUTH_CLIENT_ID=sq0idp-...
  SQUARE_OAUTH_CLIENT_SECRET=sq0csp-...
  SQUARE_OAUTH_REDIRECT_URI=http://localhost:4000/api/v1/integrations/square/callback
  ```
  Then open `GET /api/v1/integrations/square/connect` in a browser (or pass `?mode=json`). After approving, Square redirects to `/api/v1/integrations/square/callback`, and the backend encrypts and stores the access & refresh tokens in `integration_credentials`.

Check status anytime at `GET /api/v1/integrations/square/status` and disconnect via `POST /api/v1/integrations/square/disconnect`.

## Why Orders & Stock Exist in Our DB

- **Square remains the system of record** for catalog, prices, paid orders, payments, and menu-item stock counts.
- **Our DB stores** operational projections + data Square doesn't model:
  - Uber Direct quotes, delivery IDs, courier status & ETAs
  - Append-only Wallet & Stamp ledgers + Club settings
  - Non-POS consumables (cups, lids, milk kg/L) & low-stock thresholds
  - Table QR codes, pause state, webhook idempotency logs, and unified order numbers (`TC-xxxx`)
