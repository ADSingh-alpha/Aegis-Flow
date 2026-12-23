# Aegis Flow

Aegis Flow is a persistent, explainable financial crime monitoring application for detecting suspicious pass-through activity and potential money-mule patterns. It pairs a PostgreSQL-backed Express API (layered routes → services → repositories → PostgreSQL) with a React 18 + Three.js analyst dashboard.

> **Advisory Prototype Notice:** Aegis Flow computes deterministic, versioned advisory risk signals (`0–100`) for human investigation. It does not connect to live banking rails, make autonomous decisions about real people, or move, restrict, or freeze real bank funds. See [docs/detection-rules.md](docs/detection-rules.md) for rule weights and limitations.

## Architecture

```text
React 18 + TypeScript + Vite (apps/web)
  ↓ /api proxy
Express 5 Thin Routes + Zod Validation + JWT/RBAC (apps/api/src/routes, middleware, validators)
  ↓
Application Services (apps/api/src/services, detection)
  ↓
Parameterized Repositories (apps/api/src/repositories)
  ↓
PostgreSQL via reviewed migrations (database/migrations)
```

## Requirements

- Node.js 20.19+ or 22.12+
- npm 10+
- PostgreSQL 15+ (for running the persisted API locally; automated API tests use `@electric-sql/pglite` when `TEST_DATABASE_URL` is omitted)

## Setup & Environment

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure local values (never commit real secrets):
   ```bash
   cp .env.example .env
   ```
   Key variables:
   - `API_PORT` — Express port (default `4000`)
   - `DATABASE_URL` — PostgreSQL connection string (`postgresql://postgres:postgres@localhost:5432/aegis_flow`)
   - `JWT_SECRET` — Signing secret (minimum 32 characters; required in `production`)
   - `JWT_EXPIRES_IN` — Token lifetime (default `8h`)
   - `BCRYPT_ROUNDS` — Bcrypt cost factor (default `10`)

## Database Migrations & Seed

Run reviewed SQL migrations and idempotent synthetic seed data:

```bash
npm run db:migrate --workspace @aegis-flow/api
npm run db:seed --workspace @aegis-flow/api
```

Seeded local development users (password controlled by `SEED_DEV_PASSWORD`, default `AegisDev!2026`):
- `admin@aegisflow.local` (`admin`)
- `analyst@aegisflow.local` (`analyst`)
- `viewer@aegisflow.local` (`viewer`, read-only)

## Run, Test & Build

```bash
# Start API (:4000) and Vite Web (:5173) together
npm run dev

# Run automated API tests (migrations, repositories, auth/RBAC, ingestion, detection, casework, overview)
npm test

# Typecheck and production build across workspaces
npm run typecheck
npm test
npm run build
```

## Project Layout

```text
apps/
  api/
    src/
      config/        Zod-validated environment loader
      db/            Pool lifecycle, migration runner, seed script
      detection/     Deterministic v1.0.0 rule engine & types
      errors/        Typed HTTP error hierarchy
      middleware/    JWT authentication, RBAC, error handler
      repositories/  Parameterized SQL repositories
      routes/        Thin HTTP route handlers
      services/      Business logic (auth, accounts, ingestion, detection, alerts, cases, audit, overview)
      validators/    Zod schemas for request bodies & query params
    tests/           Vitest unit & integration suites
  web/
    src/
      api/           Typed fetch client & domain contracts
      components/    Login, IngestPanel, AlertInspectorDrawer, AccountProfileDrawer, AuditTrailPanel
      App.tsx        Authenticated live monitoring workspace
      NetworkGraph.tsx  Three.js 3D account relationship visualization
database/
  migrations/        Reviewed PostgreSQL DDL migrations (001_initial_schema.sql)
  schema.sql         Original starter schema reference
docs/
  api-reference.md   REST endpoint & RBAC reference
  detection-rules.md Rule weights, explainability schema, and limitations
```
