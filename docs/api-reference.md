# Aegis Flow REST API Reference

All endpoints except `/api/health`, `/api/ready`, and `/api/auth/login` require an `Authorization: Bearer <jwt>` header (deny by default).

## Health & Readiness

- `GET /api/health` (public) — Process health (`{ status: "ok", mode, databaseConfigured }`).
- `GET /api/ready` (public) — PostgreSQL connectivity & migration count (`200` when ready, `503` when unconfigured or disconnected).

## Authentication & Users

- `POST /api/auth/login` (public) — Body: `{ email, password }`. Returns `{ token, expiresIn, user }` and records a `user.login` audit event.
- `GET /api/auth/me` (`admin | analyst | viewer`) — Returns `{ user }` for the active Bearer session.
- `GET /api/users` (`admin | analyst`) — Lists active/inactive users without `passwordHash` for case assignment.

## Accounts

- `GET /api/accounts` (`admin | analyst | viewer`) — Query: `status`, `search`, `limit`, `offset`. Returns `{ items, total, limit, offset }`.
- `POST /api/accounts` (`admin | analyst`) — Body: `{ externalRef, institutionRef?, displayName, countryCode?, status? }`. Creates an account (`201`) and appends an `account.created` audit event.
- `GET /api/accounts/:id` (`admin | analyst | viewer`) — Returns `{ account, transactions, riskAssessments }`.

## Transaction Ingestion & Detection Pipeline

Pipeline: `Receive -> Validate -> Deduplicate -> Persist -> Analyse -> Score -> Alert`.

- `POST /api/transactions` (`admin | analyst`) — Body: `{ sourceRef, senderId | senderRef, receiverId | receiverRef, amount, currency, occurredAt, channel? }`.
  - `201 Created`: new transaction persisted, assessed (`v1.0.0`), and linked to advisory alerts if `score >= 45`.
  - `200 OK`: idempotent retry (`deduplicated: true`) without duplicate persistence or re-scoring.
  - `409 Conflict`: repeated `sourceRef` with mismatched attributes (`IDEMPOTENCY_CONFLICT`).
- `POST /api/transactions/bulk` (`admin | analyst`) — Accepts `{ transactions: [...] }`, `{ format: "csv", csv: "..." }`, or raw `Content-Type: text/csv`. Processes rows independently so partial failures do not roll back valid rows, returning `{ summary: { total, created, deduplicated, failed }, results }`.

## Alerts & Casework

- `GET /api/alerts` (`admin | analyst | viewer`) — Query: `status`, `severity`, `accountId`, `patternCode`, `search`, `sortBy` (`created_at | severity | associated_amount | risk_score`), `sortOrder` (`asc | desc`), `limit`, `offset`.
- `GET /api/alerts/:id` (`admin | analyst | viewer`) — Returns `{ alert, account, assessment, transactions, case, notes }`.
- `PATCH /api/alerts/:id` (`admin | analyst`) — Body: `{ status: "needs_review" | "investigating" | "resolved" | "dismissed", reason? }` (`reason` required for `resolved`/`dismissed`). Enforces permitted transitions and writes `alert.status_updated`.
- `POST /api/alerts/:id/investigate` (`admin | analyst`) — Convenience transition to `investigating`.
- `GET /api/cases` (`admin | analyst | viewer`) — Query: `status`, `assigneeId`, `disposition`, `limit`, `offset`.
- `POST /api/cases` (`admin | analyst`) — Body: `{ alertId, assigneeId?, initialNote? }`. Opens a case (`201`) and transitions `needs_review` alerts to `investigating`.
- `GET /api/cases/:id` (`admin | analyst | viewer`) — Returns `{ case, alert, account, assessment, notes }`.
- `PATCH /api/cases/:id` (`admin | analyst`) — Assigns analyst (`assigneeId`), updates status, or closes case (`status: "closed", disposition: "confirmed_suspicious" | "false_positive" | "inconclusive" | "escalated", reason?`), automatically syncing the linked alert (`dismissed` for `false_positive`, `resolved` otherwise). Closed cases reject further edits (`409 CASE_CLOSED`).
- `POST /api/cases/:id/notes` (`admin | analyst`) — Body: `{ note }`. Adds an investigation note (`201`) to an open/in-review case.

## Overview & Audit Trail

- `GET /api/overview` (`admin | analyst | viewer`) — Returns live PostgreSQL aggregates (`totalAccounts`, `totalTransactions`, `totalAlerts`, `openAlerts`, `alertsToday`, `accountsUnderReview`, `openCases`, `closedCases`, `estimatedExposure`, `transactionsLast24h`, `patternBreakdown`, `severityBreakdown`, `asOf`).
- `GET /api/audit-events` (`admin | analyst | viewer`) — Query: `entity`, `entityId`, `actorId`, `action`, `limit`, `offset`. Reads from the append-only `audit_events` ledger (protected at the DB layer by a `BEFORE UPDATE OR DELETE` trigger).
