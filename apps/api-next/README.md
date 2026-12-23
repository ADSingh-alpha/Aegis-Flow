# `@aegis-flow/api-next` (Milestones 2 & 3)

Independent PostgreSQL-backed API service for Aegis Flow, running on port **4001** (`apps/api` remains untouched on port **4000**).

> **Advisory Signal Notice:** Risk scores, alerts, and investigation cases are advisory signals for human analyst review only. This service never autonomously freezes, blocks, or restricts bank accounts or moves funds.

---

## 1. PostgreSQL Setup & Dedicated Database

Create an isolated database (`aegis_flow_next`) and an optional isolated test database (`aegis_flow_next_test`):

```sql
CREATE DATABASE aegis_flow_next;
CREATE DATABASE aegis_flow_next_test;
```

## 2. Environment Configuration

Copy `.env.example` to `.env` inside `apps/api-next/` (never commit `.env`):

```bash
cp .env.example .env
```

Required server variables:
- `PORT=4001`
- `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aegis_flow_next`
- `JWT_SECRET` (at least 32 characters)
- `JWT_ACCESS_TTL_SECONDS` (default `900`, short-lived 15m token)
- `BCRYPT_COST` (default `10`)
- `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MS`

## 3. Migrate, Seed & Bootstrap Admin

Run commands inside `apps/api-next/`:

```bash
npm install
npm run db:migrate
npm run db:seed
ADMIN_EMAIL=admin@aegis-flow.local ADMIN_PASSWORD="YourStrongPassword123!" npm run admin:bootstrap
```

- `npm run db:migrate` applies `001_init.sql` and `002_auth_cases.sql` in transaction order using `schema_migrations`.
- `npm run admin:bootstrap` creates the initial `admin` user from environment variables (never uses a default password).

## 4. Development & Production Server

```bash
npm run dev       # tsx watch on PORT=4001
npm run typecheck # tsc --noEmit
npm run build     # tsc -p tsconfig.json
npm start
```

## 5. Authentication, RBAC & Case Endpoints

### Public Probes
- `GET /api/health` — Process liveness
- `GET /api/ready` — PostgreSQL readiness (`SELECT 1`)

### Auth & User Management
- `POST /api/auth/login` — Rate-limited login returning short-lived Bearer JWT backed by `auth_sessions` (`token_id_hash`)
- `GET /api/auth/me` — Current authenticated user profile
- `POST /api/auth/logout` — Revokes active DB session (`revoked_at = now()`)
- `POST /api/users` (`admin`) — Create analyst/reviewer/admin user (never returns `passwordHash`)
- `GET /api/users` (`admin`) — List users
- `PATCH /api/users/:id/role` (`admin`) — Change user role + audit log
- `PATCH /api/users/:id/status` (`admin`) — Activate/deactivate user (revokes active sessions on deactivation) + audit log

### Alerts, Ingestion, Detection, Graph & Cases (`deny by default`)
- `GET /api/overview` (`analyst`, `reviewer`, `admin`)
- `GET /api/alerts` (`analyst`, `reviewer`, `admin`)
- `POST /api/alerts/:id/investigate` (`analyst`, `reviewer`, `admin`)
- `POST /api/transactions/ingest` (`analyst`, `reviewer`, `admin`) — Idempotent ingestion keyed on `source_event_id` (`201` on insert, `200` on duplicate), followed by explainable mule-account detection (`velocity`, `passThrough`, `shortHoldingTime`, `unusualAmount`, `graph`), `risk_assessments` persistence, and deduplicated advisory alert generation (`003_detection_alerts.sql`)
- `GET /api/graph` (`analyst`, `reviewer`, `admin`) — Bounded PostgreSQL account network (`nodes` with advisory risk scores/categories, `edges` with transaction counts/volumes, `limitNodes`, `limitEdges`, `offset`, `sinceHours`)
- `POST /api/cases` (`analyst`, `reviewer`, `admin`) — Create case linked to an existing alert
- `GET /api/cases` (`analyst`, `reviewer`, `admin`) — Filter (`status`, `assignedTo`, `alertId`) & paginate (`limit`, `offset`)
- `GET /api/cases/:id` (`analyst`, `reviewer`, `admin`)
- `PATCH /api/cases/:id/status` (`analyst` for `needs_review -> investigating`; `reviewer`/`admin` required for `investigating -> resolved | dismissed` with mandatory `disposition`)
- `PATCH /api/cases/:id/assign` (`reviewer`, `admin`)
- `POST /api/cases/:id/notes` & `GET /api/cases/:id/notes` (`analyst`, `reviewer`, `admin`)
- `GET /api/audit-events` (`admin`) — Append-only audit history (no delete/update endpoints)

## 6. Testing

```bash
npm test
# With live isolated PostgreSQL integration tests:
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aegis_flow_next_test npm test
```
