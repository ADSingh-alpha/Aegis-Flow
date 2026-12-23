import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { runMigrations } from "../../src/db/migrate.js";
import { seedDatabase } from "../../src/db/seed.js";
import type { DbPool } from "../../src/db/types.js";
import { invokeApp } from "../helpers/http-test.js";
import { createTestDb } from "../helpers/test-db.js";

const TEST_AUTH_CONFIG = {
  jwtSecret: "test-only-jwt-secret-that-is-over-32-chars",
  jwtExpiresIn: "1h",
  bcryptRounds: 4,
};

describe("M5 Overview metrics DB verification", () => {
  let db: DbPool;
  let app: Express;
  let token: string;

  beforeAll(async () => {
    db = await createTestDb();
    await runMigrations(db);
  });

  beforeEach(async () => {
    await db.query(
      `TRUNCATE TABLE audit_events, case_notes, cases, alert_transactions, alerts, risk_assessments, transactions, accounts, users CASCADE`,
    );
    await seedDatabase(db, "TestPass!2026");
    app = createApp({ db, authConfig: TEST_AUTH_CONFIG });

    const loginRes = await invokeApp(app, "/api/auth/login", {
      method: "POST",
      body: { email: "analyst@aegisflow.local", password: "TestPass!2026" },
    });
    expect(loginRes.status).toBe(200);
    token = String(loginRes.body.token);
  });

  afterAll(async () => {
    await db.end();
  });

  it("matches GET /api/overview aggregates exactly against raw SQL DB queries after ingestion and case closure", async () => {
    // Ingest a new transaction and resolve one existing alert
    const txRes = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        sourceRef: "OV-VERIFY-1",
        senderRef: "AC-67305",
        receiverRef: "AC-88214",
        amount: 250.0,
        currency: "USD",
        occurredAt: new Date().toISOString(),
      },
    });
    expect(txRes.status).toBe(201);

    const alertsRes = await invokeApp(app, "/api/alerts?status=needs_review", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const alertId = String((alertsRes.body.items as Array<Record<string, unknown>>)[0].id);

    const closeAlertRes = await invokeApp(app, `/api/alerts/${alertId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
      body: { status: "resolved", reason: "Verified in overview consistency check" },
    });
    expect(closeAlertRes.status).toBe(200);

    const overviewRes = await invokeApp(app, "/api/overview", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(overviewRes.status).toBe(200);

    // Cross-check every aggregate directly against SQL
    const rawCounts = await db.query<{
      total_accounts: string;
      total_transactions: string;
      total_alerts: string;
      open_alerts: string;
      accounts_under_review: string;
      open_cases: string;
      closed_cases: string;
      estimated_exposure: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::text FROM accounts) AS total_accounts,
        (SELECT COUNT(*)::text FROM transactions) AS total_transactions,
        (SELECT COUNT(*)::text FROM alerts) AS total_alerts,
        (SELECT COUNT(*)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS open_alerts,
        (SELECT COUNT(DISTINCT account_id)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS accounts_under_review,
        (SELECT COUNT(*)::text FROM cases WHERE status IN ('open', 'in_review')) AS open_cases,
        (SELECT COUNT(*)::text FROM cases WHERE status = 'closed') AS closed_cases,
        (SELECT COALESCE(SUM(associated_amount), 0)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS estimated_exposure
    `);

    const row = rawCounts.rows[0];
    expect(overviewRes.body.totalAccounts).toBe(Number(row.total_accounts));
    expect(overviewRes.body.totalTransactions).toBe(Number(row.total_transactions));
    expect(overviewRes.body.totalAlerts).toBe(Number(row.total_alerts));
    expect(overviewRes.body.openAlerts).toBe(Number(row.open_alerts));
    expect(overviewRes.body.accountsUnderReview).toBe(Number(row.accounts_under_review));
    expect(overviewRes.body.openCases).toBe(Number(row.open_cases));
    expect(overviewRes.body.closedCases).toBe(Number(row.closed_cases));
    expect(overviewRes.body.estimatedExposure).toBe(Number(row.estimated_exposure));
  });
});
