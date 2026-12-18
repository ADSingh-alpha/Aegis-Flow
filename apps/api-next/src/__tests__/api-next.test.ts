import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashTokenId, signAccessToken } from "../auth/security.js";
import { parseAuthConfig, parseConfig, parseDatabaseConfig, type AuthConfig } from "../config.js";
import { runMigrations } from "../db/migrate.js";
import { checkDatabaseReadiness } from "../db/pool.js";
import {
  seedDatabase,
  syntheticAccounts,
  syntheticAlerts,
  syntheticAlertTransactions,
  syntheticAuditEvents,
  syntheticTransactions,
} from "../db/seed.js";
import { AccountRepository } from "../repositories/account-repository.js";
import { AuditRepository } from "../repositories/audit-repository.js";
import { TransactionRepository } from "../repositories/transaction-repository.js";
import { MockPool } from "./mock-pool.js";

const TEST_AUTH_CONFIG: AuthConfig = {
  jwtSecret: "test-only-jwt-secret-at-least-32-characters-long",
  jwtAccessTtlSeconds: 900,
  bcryptCost: 8,
  loginRateLimitMax: 10,
  loginRateLimitWindowMs: 60000,
};

function makeAnalystSessionHelper() {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const jti = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const token = signAccessToken(
    { userId, role: "analyst", jti },
    { jwtSecret: TEST_AUTH_CONFIG.jwtSecret, expiresInSeconds: 900 },
  );
  const tokenHash = hashTokenId(jti);

  const matchSession = (text: string, values?: readonly unknown[]) => {
    if (text.includes("FROM auth_sessions s") && values?.[0] === tokenHash) {
      return {
        rows: [
          {
            session_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
            session_user_id: userId,
            token_id_hash: tokenHash,
            expires_at: new Date(Date.now() + 600_000).toISOString(),
            revoked_at: null,
            session_created_at: new Date().toISOString(),
            user_id: userId,
            email: "analyst@aegis-flow.local",
            role: "analyst",
            is_active: true,
            user_created_at: new Date().toISOString(),
            user_updated_at: new Date().toISOString(),
          },
        ],
        rowCount: 1,
      };
    }
    return null;
  };

  return { userId, token, matchSession };
}

describe("1. Database and server configuration", () => {
  it("defaults PORT to 4001 and NODE_ENV to development", () => {
    expect(parseConfig({})).toEqual({
      nodeEnv: "development",
      port: 4001,
      databaseUrl: undefined,
      pool: {
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      },
    });
  });

  it("parses valid DATABASE_URL, auth config, and pool parameters", () => {
    const cfg = parseDatabaseConfig({
      NODE_ENV: "production",
      PORT: "4001",
      DATABASE_URL: "postgresql://postgres:secret@localhost:5432/aegis_flow_next",
      PG_POOL_MAX: "20",
      PG_IDLE_TIMEOUT_MS: "15000",
      PG_CONNECTION_TIMEOUT_MS: "3000",
    });

    expect(cfg).toEqual({
      connectionString: "postgresql://postgres:secret@localhost:5432/aegis_flow_next",
      max: 20,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 3000,
    });

    const auth = parseAuthConfig({ JWT_SECRET: TEST_AUTH_CONFIG.jwtSecret });
    expect(auth.jwtAccessTtlSeconds).toBe(900);
    expect(() => parseAuthConfig({ JWT_SECRET: "too-short" })).toThrow(/at least 32 characters/);
  });

  it("fails fast when DATABASE_URL is missing or invalid", () => {
    expect(() => parseDatabaseConfig({})).toThrow(/DATABASE_URL is required/);
    expect(() => parseDatabaseConfig({ DATABASE_URL: "mysql://localhost/db" })).toThrow(
      /postgres:\/\/ or postgresql:\/\//,
    );
    expect(() => parseConfig({ PORT: "70000" })).toThrow(/Invalid api-next environment configuration/);
  });
});

describe("2 & 3. Migration execution and duplicate prevention", () => {
  it("runs pending migrations (001 & 002) in order inside transactions and prevents duplicates", async () => {
    const appliedVersions = new Set<string>();
    const pool = new MockPool((text, values) => {
      if (text.includes("SELECT version FROM schema_migrations")) {
        return {
          rows: Array.from(appliedVersions).map((version) => ({ version })),
          rowCount: appliedVersions.size,
        };
      }
      if (text.startsWith("INSERT INTO schema_migrations")) {
        appliedVersions.add(String(values?.[0]));
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const first = await runMigrations(pool);
    expect(first.applied.map((m) => m.version)).toEqual(["001", "002", "003"]);
    expect(first.skipped).toEqual([]);
    expect(pool.transactionLog).toEqual(["BEGIN", "COMMIT", "BEGIN", "COMMIT", "BEGIN", "COMMIT"]);

    const second = await runMigrations(pool);
    expect(second.applied).toEqual([]);
    expect(second.skipped.map((m) => m.version)).toEqual(["001", "002", "003"]);
    expect(pool.transactionLog).toEqual(["BEGIN", "COMMIT", "BEGIN", "COMMIT", "BEGIN", "COMMIT"]);
  });

  it("rolls back migration transaction when SQL execution fails", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "aegis-mig-"));
    try {
      await writeFile(path.join(tempDir, "001_bad.sql"), "CREATE TABLE broken (;", "utf8");
      const pool = new MockPool((text) => {
        if (text.includes("CREATE TABLE broken")) {
          throw new Error("syntax error at or near ;");
        }
        return { rows: [], rowCount: 0 };
      });

      await expect(runMigrations(pool, tempDir)).rejects.toThrow(/syntax error/);
      expect(pool.transactionLog).toEqual(["BEGIN", "ROLLBACK"]);
      expect(pool.releasedCount).toBe(1);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("4. Parameterized repository queries", () => {
  it("executes parameterized queries across Account, Transaction, and Audit repositories", async () => {
    const pool = new MockPool((text) => {
      if (text.includes("FROM accounts") && text.includes("WHERE external_ref = $1")) {
        return {
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111001",
              external_ref: "AC-10482",
              display_name: "Demo Account •• 4821",
              country_code: "US",
              created_at: "2026-12-18T00:00:00.000Z",
            },
          ],
          rowCount: 1,
        };
      }
      if (text.includes("INSERT INTO transactions")) {
        return {
          rows: [
            {
              id: "22222222-2222-4222-8222-222222222001",
              source_account_id: "11111111-1111-4111-8111-111111111099",
              destination_account_id: "11111111-1111-4111-8111-111111111001",
              amount: "18450.00",
              currency: "USD",
              occurred_at: "2026-12-18T08:50:00.000Z",
              ingested_at: "2026-12-18T08:50:01.000Z",
              source_event_id: "SYNTH-EVT-1001",
            },
          ],
          rowCount: 1,
        };
      }
      if (text.includes("INSERT INTO audit_events")) {
        return {
          rows: [
            {
              id: "44444444-4444-4444-8444-444444444001",
              actor_id: "analyst-demo",
              action: "alert.reviewed",
              entity_type: "alert",
              entity_id: "33333333-3333-4333-8333-333333333001",
              details: { note: "checked" },
              occurred_at: "2026-12-18T08:55:00.000Z",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const accounts = new AccountRepository(pool);
    const account = await accounts.findByExternalRef("AC-10482");
    expect(account?.externalRef).toBe("AC-10482");

    const txs = new TransactionRepository(pool);
    const inserted = await txs.insertIdempotent({
      id: "22222222-2222-4222-8222-222222222001",
      sourceAccountId: "11111111-1111-4111-8111-111111111099",
      destinationAccountId: "11111111-1111-4111-8111-111111111001",
      amount: "18450.00",
      currency: "USD",
      occurredAt: "2026-12-18T08:50:00Z",
      sourceEventId: "SYNTH-EVT-1001",
    });
    expect(inserted.inserted).toBe(true);
    expect(inserted.transaction?.amount).toBe(18450);

    const audits = new AuditRepository(pool);
    const event = await audits.recordEvent({
      actorId: "analyst-demo",
      action: "alert.reviewed",
      entityType: "alert",
      entityId: "33333333-3333-4333-8333-333333333001",
      details: { note: "checked" },
    });
    expect(event.action).toBe("alert.reviewed");

    expect(pool.queries[0]?.values).toEqual(["AC-10482"]);
    expect(pool.queries[1]?.text).toContain("ON CONFLICT (source_event_id) DO NOTHING");
    expect(pool.queries[2]?.text).toContain("INSERT INTO audit_events");
  });
});

describe("5 & 6. Seed idempotency and rollback", () => {
  it("runs repeatable idempotent seed inside a transaction using ON CONFLICT DO NOTHING", async () => {
    const pool = new MockPool(() => ({ rows: [], rowCount: 1 }));

    const first = await seedDatabase(pool);
    const second = await seedDatabase(pool);

    expect(first).toEqual({
      accountsProcessed: syntheticAccounts.length,
      transactionsProcessed: syntheticTransactions.length,
      alertsProcessed: syntheticAlerts.length,
      alertTransactionsProcessed: syntheticAlertTransactions.length,
      auditEventsProcessed: syntheticAuditEvents.length,
    });
    expect(second).toEqual(first);
    expect(pool.transactionLog).toEqual(["BEGIN", "COMMIT", "BEGIN", "COMMIT"]);
    expect(pool.queries.every((q) => q.text.includes("ON CONFLICT"))).toBe(true);
  });

  it("rolls back seed transaction if an insert fails", async () => {
    const pool = new MockPool((text) => {
      if (text.includes("INSERT INTO alerts")) {
        throw new Error("constraint check failed");
      }
      return { rows: [], rowCount: 1 };
    });

    await expect(seedDatabase(pool)).rejects.toThrow(/constraint check failed/);
    expect(pool.transactionLog).toEqual(["BEGIN", "ROLLBACK"]);
  });
});

describe("7, 8, 9 & 10. API endpoints, DB error handling, investigation & audit persistence", () => {
  it("GET /api/health and GET /api/ready return health and DB readiness", async () => {
    const healthyPool = new MockPool(() => ({ rows: [{ "?column?": 1 }], rowCount: 1 }));
    const app = createApp(healthyPool, TEST_AUTH_CONFIG);

    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: "ok", mode: "postgres", service: "api-next" });

    const ready = await request(app).get("/api/ready");
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: "ready", database: "connected" });

    const brokenPool = new MockPool(() => {
      const err = new Error("connect ECONNREFUSED") as Error & { code: string };
      err.code = "ECONNREFUSED";
      throw err;
    });
    expect(await checkDatabaseReadiness(brokenPool)).toBe(false);

    const brokenApp = createApp(brokenPool, TEST_AUTH_CONFIG);
    const notReady = await request(brokenApp).get("/api/ready");
    expect(notReady.status).toBe(503);
    expect(notReady.body).toEqual({ status: "not_ready", database: "disconnected" });
  });

  it("GET /api/overview returns database-backed aggregates when authenticated", async () => {
    const { token, matchSession } = makeAnalystSessionHelper();
    const pool = new MockPool((text, values) => {
      const sessionMatch = matchSession(text, values);
      if (sessionMatch) return sessionMatch;

      if (text.includes("AS total_transactions")) {
        return {
          rows: [
            {
              total_transactions: 6,
              alerts_today: 5,
              accounts_under_review: 5,
              estimated_exposure: "48250.00",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const app = createApp(pool, TEST_AUTH_CONFIG);
    const unauth = await request(app).get("/api/overview");
    expect(unauth.status).toBe(401);

    const res = await request(app).get("/api/overview").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      transactionsPerSecond: 6,
      alertsToday: 5,
      accountsUnderReview: 5,
      estimatedExposure: 48250,
      networkStatus: "operational",
    });
    expect(typeof res.body.asOf).toBe("string");
  });

  it("GET /api/alerts returns persisted alerts mapped to API contract", async () => {
    const { token, matchSession } = makeAnalystSessionHelper();
    const pool = new MockPool((text, values) => {
      const sessionMatch = matchSession(text, values);
      if (sessionMatch) return sessionMatch;

      if (text.includes("FROM alerts al")) {
        return {
          rows: [
            {
              internal_id: "33333333-3333-4333-8333-333333333001",
              alert_code: "AF-2084",
              account_ref: "AC-10482",
              account_name: "Demo Account •• 4821",
              associated_amount: "18450.00",
              currency: "USD",
              risk_score: 98,
              severity: "critical",
              pattern_code: "Rapid pass-through",
              transaction_count: 2,
              detected_at: "2026-12-18T08:52:00.000Z",
              status: "needs_review",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const app = createApp(pool, TEST_AUTH_CONFIG);
    const res = await request(app).get("/api/alerts").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      {
        id: "AF-2084",
        accountId: "AC-10482",
        accountName: "Demo Account •• 4821",
        amount: 18450,
        currency: "USD",
        riskScore: 98,
        severity: "critical",
        pattern: "Rapid pass-through",
        transactionCount: 2,
        detectedAt: "2026-12-18T08:52:00.000Z",
        status: "needs_review",
      },
    ]);
  });

  it("POST /api/alerts/:id/investigate persists status update and creates audit event in one transaction", async () => {
    const { userId, token, matchSession } = makeAnalystSessionHelper();
    let status: "needs_review" | "investigating" = "needs_review";
    const pool = new MockPool((text, values) => {
      const sessionMatch = matchSession(text, values);
      if (sessionMatch) return sessionMatch;

      if (text.includes("FROM alerts al") && text.includes("WHERE al.alert_code = $1")) {
        return {
          rows: [
            {
              internal_id: "33333333-3333-4333-8333-333333333001",
              alert_code: "AF-2084",
              account_ref: "AC-10482",
              account_name: "Demo Account •• 4821",
              associated_amount: "18450.00",
              currency: "USD",
              risk_score: 98,
              severity: "critical",
              pattern_code: "Rapid pass-through",
              transaction_count: 2,
              detected_at: "2026-12-18T08:52:00.000Z",
              status,
            },
          ],
          rowCount: 1,
        };
      }
      if (text.includes("UPDATE alerts")) {
        status = "investigating";
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("INSERT INTO audit_events")) {
        return {
          rows: [
            {
              id: String(values?.[0]),
              actor_id: String(values?.[1]),
              action: String(values?.[2]),
              entity_type: String(values?.[3]),
              entity_id: String(values?.[4]),
              details: JSON.parse(String(values?.[5] ?? "{}")),
              occurred_at: "2026-12-18T09:00:00.000Z",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const app = createApp(pool, TEST_AUTH_CONFIG);
    const res = await request(app)
      .post("/api/alerts/AF-2084/investigate")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: "AF-2084",
      status: "investigating",
    });
    expect(pool.transactionLog).toEqual(["BEGIN", "COMMIT"]);

    const auditInsert = pool.queries.find((q) => q.text.includes("INSERT INTO audit_events"));
    expect(auditInsert).toBeDefined();
    expect(auditInsert?.values?.[1]).toBe(userId);
    expect(auditInsert?.values?.[2]).toBe("alert.investigation_started");
    expect(auditInsert?.values?.[3]).toBe("alert");
    expect(auditInsert?.values?.[4]).toBe("33333333-3333-4333-8333-333333333001");
  });

  it("handles missing alerts (404), validation errors (400), and DB unavailability (503) safely", async () => {
    const { token, matchSession } = makeAnalystSessionHelper();
    const emptyPool = new MockPool((text, values) => {
      const sessionMatch = matchSession(text, values);
      if (sessionMatch) return sessionMatch;
      return { rows: [], rowCount: 0 };
    });
    const emptyApp = createApp(emptyPool, TEST_AUTH_CONFIG);

    const notFound = await request(emptyApp)
      .post("/api/alerts/AF-9999/investigate")
      .set("Authorization", `Bearer ${token}`);
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: "Alert not found" });

    const invalidId = await request(emptyApp)
      .post("/api/alerts/bad$id!/investigate")
      .set("Authorization", `Bearer ${token}`);
    expect(invalidId.status).toBe(400);
    expect(invalidId.body).toEqual({ error: "Invalid alert id" });

    const badJson = await request(emptyApp)
      .post("/api/alerts/AF-2084/investigate")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/json")
      .send("{broken");
    expect(badJson.status).toBe(400);
    expect(badJson.body).toEqual({ error: "Invalid JSON payload" });

    const downPool = new MockPool(() => {
      const err = new Error("connection refused") as Error & { code: string };
      err.code = "ECONNREFUSED";
      throw err;
    });
    const downApp = createApp(downPool, TEST_AUTH_CONFIG);
    const alertsDown = await request(downApp)
      .get("/api/alerts")
      .set("Authorization", `Bearer ${token}`);
    expect(alertsDown.status).toBe(503);
    expect(alertsDown.body).toEqual({ error: "Database unavailable" });
  });
});
