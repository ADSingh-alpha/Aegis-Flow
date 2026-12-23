import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { runMigrations } from "../../src/db/migrate.js";
import { seedDatabase } from "../../src/db/seed.js";
import type { DbPool } from "../../src/db/types.js";
import { createRepositories } from "../../src/repositories/index.js";
import { invokeApp } from "../helpers/http-test.js";
import { createTestDb } from "../helpers/test-db.js";

const TEST_AUTH_CONFIG = {
  jwtSecret: "test-only-jwt-secret-that-is-over-32-chars",
  jwtExpiresIn: "1h",
  bcryptRounds: 4,
};

async function loginAs(app: Express, email: string, password: string): Promise<string> {
  const res = await invokeApp(app, "/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
  expect(res.status).toBe(200);
  return String(res.body.token);
}

describe("M2 Auth, RBAC, Accounts, and Idempotent Ingestion", () => {
  let db: DbPool;
  let app: Express;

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
  });

  afterAll(async () => {
    await db.end();
  });

  it("authenticates active users, issues JWT without leaking passwordHash, and rejects invalid/inactive logins", async () => {
    const loginRes = await invokeApp(app, "/api/auth/login", {
      method: "POST",
      body: { email: "analyst@aegisflow.local", password: "TestPass!2026" },
    });
    expect(loginRes.status).toBe(200);
    expect(typeof loginRes.body.token).toBe("string");
    const user = loginRes.body.user as Record<string, unknown>;
    expect(user.email).toBe("analyst@aegisflow.local");
    expect(user.role).toBe("analyst");
    expect(user.passwordHash).toBeUndefined();

    const meRes = await invokeApp(app, "/api/auth/me", {
      headers: { Authorization: `Bearer ${loginRes.body.token}` },
    });
    expect(meRes.status).toBe(200);
    expect((meRes.body.user as Record<string, unknown>).role).toBe("analyst");

    const badPass = await invokeApp(app, "/api/auth/login", {
      method: "POST",
      body: { email: "analyst@aegisflow.local", password: "WrongPassword!" },
    });
    expect(badPass.status).toBe(401);

    await db.query(`UPDATE users SET active = false WHERE email = $1`, ["viewer@aegisflow.local"]);
    const disabledRes = await invokeApp(app, "/api/auth/login", {
      method: "POST",
      body: { email: "viewer@aegisflow.local", password: "TestPass!2026" },
    });
    expect(disabledRes.status).toBe(403);
  });

  it("denies unauthenticated requests and enforces RBAC across viewer, analyst, and admin", async () => {
    const unauthAccounts = await invokeApp(app, "/api/accounts");
    expect(unauthAccounts.status).toBe(401);

    const unauthIngest = await invokeApp(app, "/api/transactions", {
      method: "POST",
      body: {},
    });
    expect(unauthIngest.status).toBe(401);

    const viewerToken = await loginAs(app, "viewer@aegisflow.local", "TestPass!2026");

    // Viewer can read accounts
    const viewerList = await invokeApp(app, "/api/accounts", {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.total).toBe(6);

    // Viewer cannot create accounts or ingest transactions
    const viewerCreate = await invokeApp(app, "/api/accounts", {
      method: "POST",
      headers: { Authorization: `Bearer ${viewerToken}` },
      body: { externalRef: "AC-NEW-1", displayName: "Blocked Account" },
    });
    expect(viewerCreate.status).toBe(403);

    const viewerTx = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${viewerToken}` },
      body: {
        sourceRef: "TX-BLOCKED",
        senderRef: "AC-10482",
        receiverRef: "AC-29017",
        amount: 100,
        currency: "USD",
        occurredAt: "2026-12-17T12:00:00Z",
      },
    });
    expect(viewerTx.status).toBe(403);
  });

  it("creates accounts, lists with filters/pagination, and fetches account profile with transaction history", async () => {
    const analystToken = await loginAs(app, "analyst@aegisflow.local", "TestPass!2026");

    const createRes = await invokeApp(app, "/api/accounts", {
      method: "POST",
      headers: { Authorization: `Bearer ${analystToken}` },
      body: {
        externalRef: "AC-99001",
        institutionRef: "SYNTH-BANK-D",
        displayName: "Meridian Escrow",
        countryCode: "in",
      },
    });
    expect(createRes.status).toBe(201);
    const created = createRes.body.account as Record<string, unknown>;
    expect(created.externalRef).toBe("AC-99001");
    expect(created.countryCode).toBe("IN");

    // Duplicate externalRef -> 409 Conflict
    const dupRes = await invokeApp(app, "/api/accounts", {
      method: "POST",
      headers: { Authorization: `Bearer ${analystToken}` },
      body: {
        externalRef: "AC-99001",
        displayName: "Duplicate Escrow",
      },
    });
    expect(dupRes.status).toBe(409);

    const searchRes = await invokeApp(app, "/api/accounts?search=Meridian&limit=10&offset=0", {
      headers: { Authorization: `Bearer ${analystToken}` },
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.total).toBe(1);

    const profileRes = await invokeApp(app, `/api/accounts/${created.id}`, {
      headers: { Authorization: `Bearer ${analystToken}` },
    });
    expect(profileRes.status).toBe(200);
    expect((profileRes.body.account as Record<string, unknown>).externalRef).toBe("AC-99001");
    expect(Array.isArray(profileRes.body.transactions)).toBe(true);
    expect(Array.isArray(profileRes.body.riskAssessments)).toBe(true);
  });

  it("ingests single transactions idempotently, rejects mismatched retries, and logs audit events", async () => {
    const analystToken = await loginAs(app, "analyst@aegisflow.local", "TestPass!2026");

    const payload = {
      sourceRef: "API-TX-001",
      senderRef: "AC-10482",
      receiverRef: "AC-29017",
      amount: 2450.75,
      currency: "usd",
      occurredAt: "2026-12-17T13:15:00Z",
    };

    const first = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${analystToken}` },
      body: payload,
    });
    expect(first.status).toBe(201);
    expect(first.body.deduplicated).toBe(false);
    const tx = first.body.transaction as Record<string, unknown>;
    expect(tx.sourceRef).toBe("API-TX-001");
    expect(tx.currency).toBe("USD");

    // Exact retry -> 200 deduplicated
    const retry = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${analystToken}` },
      body: payload,
    });
    expect(retry.status).toBe(200);
    expect(retry.body.deduplicated).toBe(true);
    expect((retry.body.transaction as Record<string, unknown>).id).toBe(tx.id);

    // Mismatched amount with same sourceRef -> 409 conflict
    const conflict = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${analystToken}` },
      body: { ...payload, amount: 9999.0 },
    });
    expect(conflict.status).toBe(409);

    // Verify audit event recorded once for the ingested transaction
    const auditEvents = await createRepositories(db).audit.list({
      entity: "transaction",
      entityId: String(tx.id),
    });
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0].action).toBe("transaction.ingested");
  });

  it("handles bulk JSON and CSV uploads with per-row outcomes and partial failures", async () => {
    const adminToken = await loginAs(app, "admin@aegisflow.local", "TestPass!2026");

    // 1. JSON bulk with 1 valid, 1 duplicate of row 1, 1 unknown account
    const jsonBulk = await invokeApp(app, "/api/transactions/bulk", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        transactions: [
          {
            sourceRef: "BULK-JSON-1",
            senderRef: "AC-10482",
            receiverRef: "AC-29017",
            amount: 500,
            currency: "USD",
            occurredAt: "2026-12-17T14:00:00Z",
          },
          {
            sourceRef: "BULK-JSON-1",
            senderRef: "AC-10482",
            receiverRef: "AC-29017",
            amount: 500,
            currency: "USD",
            occurredAt: "2026-12-17T14:00:00Z",
          },
          {
            sourceRef: "BULK-JSON-BAD",
            senderRef: "AC-UNKNOWN",
            receiverRef: "AC-29017",
            amount: 200,
            currency: "USD",
            occurredAt: "2026-12-17T14:01:00Z",
          },
        ],
      },
    });
    expect(jsonBulk.status).toBe(200);
    expect(jsonBulk.body.summary).toEqual({
      total: 3,
      created: 1,
      deduplicated: 1,
      failed: 1,
    });

    // 2. Raw text/csv bulk with 1 new, 1 duplicate from JSON bulk, 1 invalid negative amount
    const csvPayload = [
      "source_ref,sender_ref,receiver_ref,amount,currency,occurred_at",
      "BULK-CSV-1,AC-29017,AC-55129,1200.00,USD,2026-12-17T14:05:00Z",
      "BULK-JSON-1,AC-10482,AC-29017,500.00,USD,2026-12-17T14:00:00Z",
      "BULK-CSV-BAD,AC-29017,AC-55129,-50,USD,2026-12-17T14:06:00Z",
    ].join("\n");

    const csvBulk = await invokeApp(app, "/api/transactions/bulk", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "text/csv",
      },
      body: csvPayload,
    });
    expect(csvBulk.status).toBe(200);
    expect(csvBulk.body.summary).toEqual({
      total: 3,
      created: 1,
      deduplicated: 1,
      failed: 1,
    });
    const results = csvBulk.body.results as Array<Record<string, unknown>>;
    expect(results[0].status).toBe("created");
    expect(results[1].status).toBe("deduplicated");
    expect(results[2].status).toBe("failed");

    const batchAudits = await createRepositories(db).audit.list({
      entity: "transaction_batch",
    });
    expect(batchAudits).toHaveLength(2);
    expect(batchAudits[0].action).toBe("transaction.bulk_ingested");
  });
});
