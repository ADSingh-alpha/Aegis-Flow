# Aegis Flow

Aegis Flow is a prototype for real-time detection of suspicious pass-through
activity across financial accounts. It brings transaction monitoring, account
relationship context, and an analyst alert queue together in one workspace.

> **Prototype only:** the current dashboard and API use synthetic demo data.
> They do not connect to financial institutions, make decisions about real
> people, or move, restrict, or freeze funds. Any future account action should
> require an authorized human review and a separately designed, audited
> integration.

## Stack

- **Web:** React 18, TypeScript, Vite, native WebGL account-network rendering
- **API:** Node.js, Express, TypeScript
- **Data store target:** PostgreSQL (starter schema in `database/schema.sql`)
- **Local orchestration:** npm workspaces

## Requirements

- Node.js 20.19+ or 22.12+
- npm 10+

## Run locally

```bash
npm install
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`).
The API listens on `http://localhost:4000`; Vite proxies `/api` requests to it.

```bash
npm run typecheck
npm test
npm run build
```

## Project layout

```text
apps/
  api/                 Express API and synthetic demo fixtures
  web/                 React monitoring dashboard
database/
  schema.sql           Initial PostgreSQL domain schema
```

## Current API

- `GET /api/health` — process health
- `GET /api/overview` — demo monitoring metrics
- `GET /api/alerts` — synthetic analyst alert queue
- `POST /api/alerts/:id/investigate` — update a demo alert's review status in memory

The dashboard's account relationship map is rendered with WebGL and uses
synthetic nodes and links; it is a visualization prototype, not a live graph
query or a risk decision.

The current API is an in-memory prototype; the PostgreSQL schema is not yet
wired into the running application.

## Next milestones

1. Define authenticated users, roles, and audit requirements.
2. Connect PostgreSQL through reviewed migrations and repository services.
3. Ingest transactions through an authenticated, idempotent event boundary.
4. Add explainable graph and velocity signals with offline evaluation.
5. Add analyst case workflows, audit trails, and human-approved actions.
6. Validate privacy, security, reliability, and regulatory requirements before
   any production use.
