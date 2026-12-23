import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/security.js";
import type { AuthConfig } from "../config.js";
import type { QueryResultLike } from "../db/types.js";
import { AlertRepository } from "../repositories/alert-repository.js";
import { RiskRepository } from "../repositories/risk-repository.js";
import { evaluateAccountRisk } from "../services/pass-through-detector.js";
import type { AlertSeverity, AlertStatus, RiskCategory, TransactionRecord, UserRole } from "../types.js";
import { MockPool } from "./mock-pool.js";

const QA_AUTH_CONFIG: AuthConfig = {
  jwtSecret: "qa-milestone-6-super-secret-jwt-key-32-chars",
  jwtAccessTtlSeconds: 900,
  bcryptCost: 8,
  loginRateLimitMax: 20,
  loginRateLimitWindowMs: 60_000,
};

function createQaPool(adminPasswordHash: string, analystPasswordHash: string, reviewerPasswordHash: string) {
  const now = new Date().toISOString();
  const users = [
    {
      id: "10000000-0000-4000-8000-000000000001",
      email: "admin@qa.local",
      password_hash: adminPasswordHash,
      role: "admin" as UserRole,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      email: "analyst@qa.local",
      password_hash: analystPasswordHash,
      role: "analyst" as UserRole,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      email: "reviewer@qa.local",
      password_hash: reviewerPasswordHash,
      role: "reviewer" as UserRole,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
  ];

  const sessions: Array<{
    id: string;
    user_id: string;
    token_id_hash: string;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
  }> = [];

  const accounts = [
    { id: "11111111-1111-4111-8111-111111111001", external_ref: "AC-10482", display_name: "Sender Account", country_code: "US" },
    { id: "11111111-1111-4111-8111-111111111002", external_ref: "AC-29017", display_name: "Hub Account", country_code: "US" },
    { id: "11111111-1111-4111-8111-111111111003", external_ref: "AC-55129", display_name: "Downstream Account", country_code: "GB" },
  ];

  const transactions: Array<{
    id: string;
    source_account_id: string;
    destination_account_id: string;
    amount: string;
    currency: string;
    occurred_at: string;
    ingested_at: string;
    source_event_id: string;
  }> = [];

  const alerts: Array<{
    internal_id: string;
    alert_code: string;
    account_id: string;
    account_ref: string;
    account_name: string;
    associated_amount: string;
    currency: string;
    risk_score: number;
    severity: AlertSeverity;
    pattern_code: string;
    transaction_count: number;
    detected_at: string;
    status: AlertStatus;
    dedup_key: string | null;
    risk_category: RiskCategory;
    rule_version: string;
    triggered_rules: string[];
    signal_scores: Record<string, number>;
    explanations: string[];
  }> = [
    {
      internal_id: "33333333-3333-4333-8333-333333333009",
      alert_code: "AF-CLOSED-01",
      account_id: "11111111-1111-4111-8111-111111111002",
      account_ref: "AC-29017",
      account_name: "Hub Account",
      associated_amount: "9000.00",
      currency: "USD",
      risk_score: 85,
      severity: "critical",
      pattern_code: "RAPID_PASS_THROUGH_RATIO",
      transaction_count: 2,
      detected_at: now,
      status: "resolved",
      dedup_key: null,
      risk_category: "Critical Risk",
      rule_version: "v1.0.0",
      triggered_rules: ["RAPID_PASS_THROUGH_RATIO"],
      signal_scores: { passThrough: 30 },
      explanations: ["Resolved closed historical alert"],
    },
  ];

  const cases: Array<{
    id: string;
    alert_id: string;
    alert_code: string;
    assigned_to: string | null;
    status: AlertStatus;
    disposition: string | null;
    created_at: string;
    updated_at: string;
    resolved_at: string | null;
  }> = [];

  const audits: Array<{
    id: string;
    actor_id: string;
    action: string;
    entity_type: string;
    entity_id: string;
    details: Record<string, unknown>;
    occurred_at: string;
  }> = [];

  const pool = new MockPool(async (sql, values): Promise<QueryResultLike> => {
    const text = sql.replace(/\s+/g, " ").trim();

    if (text === "SELECT 1 AS ready") {
      return { rows: [{ ready: 1 }], rowCount: 1 };
    }

    if (text.includes("FROM users WHERE email = $1")) {
      const user = users.find((u) => u.email === String(values?.[0]).toLowerCase());
      return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
    }

    if (text.startsWith("INSERT INTO auth_sessions")) {
      const [id, user_id, token_id_hash, expires_at] = values as [string, string, string, string];
      sessions.push({ id, user_id, token_id_hash, expires_at, revoked_at: null, created_at: new Date().toISOString() });
      return { rows: [], rowCount: 1 };
    }

    if (text.includes("FROM auth_sessions s INNER JOIN users u")) {
      const hash = String(values?.[0]);
      const sess = sessions.find((s) => s.token_id_hash === hash && s.revoked_at === null);
      if (!sess || new Date(sess.expires_at).getTime() <= Date.now()) {
        return { rows: [], rowCount: 0 };
      }
      const user = users.find((u) => u.id === sess.user_id && u.is_active);
      if (!user) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          session_id: sess.id,
          session_user_id: sess.user_id,
          token_id_hash: sess.token_id_hash,
          expires_at: sess.expires_at,
          revoked_at: sess.revoked_at,
          session_created_at: sess.created_at,
          user_id: user.id,
          email: user.email,
          role: user.role,
          is_active: user.is_active,
          user_created_at: user.created_at,
          user_updated_at: user.updated_at,
        }],
        rowCount: 1,
      };
    }

    if (text.startsWith("UPDATE auth_sessions SET revoked_at = now() WHERE token_id_hash = $1")) {
      const hash = String(values?.[0]);
      const sess = sessions.find((s) => s.token_id_hash === hash && s.revoked_at === null);
      if (sess) sess.revoked_at = new Date().toISOString();
      return { rows: [], rowCount: sess ? 1 : 0 };
    }

    if (text.includes("SELECT id, email, role, is_active, created_at, updated_at FROM users ORDER BY")) {
      return { rows: users, rowCount: users.length };
    }

    if (text.includes("FROM alerts al") && text.includes("WHERE al.alert_code = $1 OR al.id::text = $1")) {
      const id = String(values?.[0]);
      const found = alerts.find((a) => a.alert_code === id || a.internal_id === id);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (text.includes("FROM alerts al")) {
      return { rows: alerts, rowCount: alerts.length };
    }

    if (text.startsWith("UPDATE alerts SET status = 'investigating'")) {
      const [id] = values as [string];
      const found = alerts.find((a) => a.internal_id === id);
      if (found) found.status = "investigating";
      return { rows: [], rowCount: found ? 1 : 0 };
    }

    if (text.includes("FROM accounts WHERE external_ref = $1 OR id::text = $1")) {
      const ref = String(values?.[0]);
      const acc = accounts.find((a) => a.external_ref === ref || a.id === ref);
      return { rows: acc ? [acc] : [], rowCount: acc ? 1 : 0 };
    }

    if (text.includes("SELECT id FROM accounts WHERE id IN")) {
      return { rows: [], rowCount: 2 };
    }

    if (text.startsWith("INSERT INTO transactions")) {
      const [id, source_account_id, destination_account_id, amount, currency, occurred_at, source_event_id] =
        values as [string, string, string, string, string, string, string];
      if (transactions.some((t) => t.source_event_id === source_event_id)) {
        return { rows: [], rowCount: 0 };
      }
      const row = {
        id,
        source_account_id,
        destination_account_id,
        amount,
        currency,
        occurred_at,
        ingested_at: new Date().toISOString(),
        source_event_id,
      };
      transactions.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (text.includes("FROM transactions WHERE source_event_id = $1")) {
      const found = transactions.find((t) => t.source_event_id === String(values?.[0]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (text.includes("FROM transactions WHERE (source_account_id = $1 OR destination_account_id = $1)")) {
      const [accountId, sinceIso, untilIso] = values as [string, string, string];
      const sinceMs = Date.parse(sinceIso);
      const untilMs = Date.parse(untilIso);
      const rows = transactions.filter((t) => {
        const ms = Date.parse(t.occurred_at);
        return (t.source_account_id === accountId || t.destination_account_id === accountId) && ms >= sinceMs && ms <= untilMs;
      });
      return { rows, rowCount: rows.length };
    }

    if (text.includes("FROM transactions t") && text.includes("src.external_ref AS source_account_ref")) {
      return {
        rows: transactions.map((t) => ({
          ...t,
          source_account_ref: accounts.find((a) => a.id === t.source_account_id)!.external_ref,
          destination_account_ref: accounts.find((a) => a.id === t.destination_account_id)!.external_ref,
        })),
        rowCount: transactions.length,
      };
    }

    if (text.startsWith("INSERT INTO risk_assessments")) {
      return { rows: [], rowCount: 1 };
    }

    if (text.includes("FROM alerts WHERE dedup_key = $1")) {
      const found = alerts.find(
        (a) => a.dedup_key === String(values?.[0]) && (a.status === "needs_review" || a.status === "investigating"),
      );
      return {
        rows: found
          ? [{
              id: found.internal_id,
              alert_code: found.alert_code,
              status: found.status,
              risk_score: found.risk_score,
              associated_amount: found.associated_amount,
            }]
          : [],
        rowCount: found ? 1 : 0,
      };
    }

    if (text.startsWith("INSERT INTO audit_events")) {
      const [id, actor_id, action, entity_type, entity_id] = values as [string, string, string, string, string];
      const row = { id, actor_id, action, entity_type, entity_id, details: {}, occurred_at: new Date().toISOString() };
      audits.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (text.includes("FROM audit_events")) {
      return { rows: audits, rowCount: audits.length };
    }

    if (text.includes("(SELECT COUNT(*)::int FROM transactions) AS total_transactions")) {
      return {
        rows: [{
          total_transactions: transactions.length,
          alerts_today: alerts.length,
          accounts_under_review: alerts.filter((a) => a.status === "needs_review" || a.status === "investigating").length,
          estimated_exposure: 9000,
        }],
        rowCount: 1,
      };
    }

    if (text.includes("SELECT id, alert_code FROM alerts WHERE alert_code = $1")) {
      const id = String(values?.[0]);
      const found = alerts.find((a) => a.alert_code === id || a.internal_id === id);
      return { rows: found ? [{ id: found.internal_id, alert_code: found.alert_code }] : [], rowCount: found ? 1 : 0 };
    }

    if (text.startsWith("INSERT INTO cases")) {
      const [id, alert_id, assigned_to] = values as [string, string, string | null];
      const al = alerts.find((a) => a.internal_id === alert_id)!;
      const row = {
        id,
        alert_id,
        alert_code: al.alert_code,
        assigned_to,
        status: "needs_review" as AlertStatus,
        disposition: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        resolved_at: null,
      };
      cases.push(row);
      return { rows: [], rowCount: 1 };
    }

    if (text.includes("FROM cases c INNER JOIN alerts al")) {
      return {
        rows: cases.map((c) => ({ ...c, assigned_to_email: null })),
        rowCount: cases.length,
      };
    }

    if (text.includes("FROM transactions t INNER JOIN accounts src") && text.includes("GROUP BY")) {
      return { rows: [], rowCount: 0 };
    }

    if (text.includes("FROM accounts ac LEFT JOIN LATERAL")) {
      return {
        rows: accounts.map((a) => ({ ...a, risk_score: null, risk_category: null })),
        rowCount: accounts.length,
      };
    }

    return { rows: [], rowCount: 0 };
  });

  return { pool, alerts, audits };
}

describe("Milestone 6 QA: Live HTTP Server on Port 4001 & Security Audit", () => {
  let server: Server;
  let adminHash = "";
  const baseUrl = "http://127.0.0.1:4001";

  beforeAll(async () => {
    adminHash = await hashPassword("QaAdminPassword123!", 8);
    const analystHash = await hashPassword("QaAnalystPassword123!", 8);
    const reviewerHash = await hashPassword("QaReviewerPassword123!", 8);
    const { pool } = createQaPool(adminHash, analystHash, reviewerHash);
    const app = createApp(pool, QA_AUTH_CONFIG);

    await new Promise<void>((resolve, reject) => {
      server = app.listen(4001, "127.0.0.1", () => resolve());
      server.on("error", reject);
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it("serves /api/health and /api/ready over HTTP on port 4001 without leaking x-powered-by or secrets", async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get("x-powered-by")).toBeNull();
    expect(await health.json()).toEqual({ status: "ok", mode: "postgres", service: "api-next" });

    const ready = await fetch(`${baseUrl}/api/ready`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: "ready", database: "connected" });
  });

  it("rejects SQLi inputs, malformed JSON, oversized payloads, invalid amounts, and never leaks password hashes", async () => {
    // Login as analyst over real HTTP
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "analyst@qa.local", password: "QaAnalystPassword123!" }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { accessToken: string; user: Record<string, unknown> };
    expect(JSON.stringify(loginBody)).not.toContain("passwordHash");
    expect(JSON.stringify(loginBody)).not.toContain(adminHash);

    const token = loginBody.accessToken;

    // SQL injection in login email rejected generically
    const sqliLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "' OR '1'='1", password: "x" }),
    });
    expect(sqliLogin.status).toBe(400);

    // SQL injection in transactions query rejected or parameterized cleanly
    const sqliCurrency = await fetch(`${baseUrl}/api/transactions?currency=';DROP TABLE users;--`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(sqliCurrency.status).toBe(400);

    // Malformed JSON rejected with 400
    const badJson = await fetch(`${baseUrl}/api/transactions/ingest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{bad json",
    });
    expect(badJson.status).toBe(400);

    // Oversized body > 16kb rejected with 413
    const hugeRes = await fetch(`${baseUrl}/api/transactions/ingest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ source_event_id: "A".repeat(20_000) }),
    });
    expect(hugeRes.status).toBe(413);

    // Analyst blocked from admin-only endpoints
    const forbiddenUsers = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(forbiddenUsers.status).toBe(403);

    const forbiddenAudit = await fetch(`${baseUrl}/api/audit-events`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(forbiddenAudit.status).toBe(403);

    // Admin login exposes no passwordHash in /api/users
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@qa.local", password: "QaAdminPassword123!" }),
    });
    const adminToken = ((await adminLogin.json()) as { accessToken: string }).accessToken;
    const usersRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(usersRes.status).toBe(200);
    const usersJson = await usersRes.text();
    expect(usersJson).not.toContain("passwordHash");
    expect(usersJson).not.toContain("$2b$");
    expect(usersJson).not.toContain("$2a$");
  });
});

describe("Milestone 6 QA: Fraud Detection Boundary & Signal Verification", () => {
  const baseTs = Date.parse("2026-12-18T12:00:00.000Z");
  const makeTx = (idx: number, from: string, to: string, amount: number, offsetSec: number): TransactionRecord => ({
    id: `tx-${idx}`,
    sourceAccountId: from,
    destinationAccountId: to,
    amount,
    currency: "USD",
    occurredAt: new Date(baseTs + offsetSec * 1000).toISOString(),
    ingestedAt: new Date(baseTs + offsetSec * 1000).toISOString(),
    sourceEventId: `EVT-D-${idx}`,
  });

  it("assigns Low Risk and zero triggered rules for normal P2P activity, never labelling fraud", () => {
    const txs = [
      makeTx(1, "S1", "TARGET", 1200, 0),
      makeTx(2, "TARGET", "M1", 85, 3600),
    ];
    const res = evaluateAccountRisk("TARGET", "AC-NORMAL", txs, txs[1].occurredAt);
    expect(res.riskScore).toBe(0);
    expect(res.riskCategory).toBe("Low Risk");
    expect(res.triggeredRules).toEqual([]);
    expect(res.advisoryOnly).toBe(true);
    expect(res.explanations[0]).toContain("advisory thresholds");
  });

  it("detects combined high velocity, pass-through, short holding, repeated amounts, fan-in & fan-out within 0..100", () => {
    const target = "MULE-HUB";
    const txs: TransactionRecord[] = [
      makeTx(1, "S1", target, 5000, 0),
      makeTx(2, target, "D1", 4950, 15),
      makeTx(3, "S2", target, 5000, 40),
      makeTx(4, target, "D2", 4950, 55),
      makeTx(5, "S3", target, 5000, 90),
      makeTx(6, target, "D3", 4950, 105),
    ];
    const res = evaluateAccountRisk(target, "AC-29017", txs, txs[5].occurredAt);
    expect(res.riskScore).toBeGreaterThanOrEqual(80);
    expect(res.riskScore).toBeLessThanOrEqual(100);
    expect(res.riskCategory).toBe("Critical Risk");
    expect(res.triggeredRules).toContain("VELOCITY_SHORT_WINDOW_BURST");
    expect(res.triggeredRules).toContain("RAPID_PASS_THROUGH_RATIO");
    expect(res.triggeredRules).toContain("SHORT_HOLDING_PERIOD");
    expect(res.triggeredRules).toContain("REPEATED_IDENTICAL_AMOUNTS");
    expect(res.triggeredRules).toContain("GRAPH_FAN_IN_CONCENTRATION");
    expect(res.triggeredRules).toContain("GRAPH_FAN_OUT_DISPERSION");
    expect(res.advisoryOnly).toBe(true);
  });
});

describe("Milestone 6 QA: Known Bug Reproduction Checks (Unfixed Findings)", () => {
  it("BUG-01 REPRO: RiskRepository.upsertAdvisoryAlert must keep risk_category consistent with max(risk_score)", async () => {
    let capturedUpdateParams: readonly unknown[] | undefined;
    const pool = new MockPool(async (sql, values) => {
      if (sql.includes("FROM alerts") && sql.includes("WHERE dedup_key = $1")) {
        return {
          rows: [{
            id: "al-1",
            alert_code: "AF-EXISTING",
            status: "needs_review",
            risk_score: 85,
            associated_amount: "10000.00",
          }],
          rowCount: 1,
        };
      }
      if (sql.startsWith("UPDATE alerts")) {
        capturedUpdateParams = values;
        return {
          rows: [{
            id: "al-1",
            alert_code: "AF-EXISTING",
            severity: values?.[1],
            status: "needs_review",
            risk_score: values?.[2],
            risk_category: values?.[3],
            pattern_code: values?.[4],
            rule_version: values?.[6],
          }],
          rowCount: 1,
        };
      }
      if (sql.startsWith("INSERT INTO audit_events") || sql.startsWith("INSERT INTO alert_transactions")) {
        return { rows: [{ id: "au-1", actor_id: "u1", action: "alert.updated", entity_type: "alert", entity_id: "al-1", details: {}, occurred_at: new Date().toISOString() }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const repo = new RiskRepository(pool);
    await repo.upsertAdvisoryAlert({
      assessment: {
        accountId: "acc-1",
        accountRef: "AC-1",
        riskScore: 65,
        riskCategory: "High Risk",
        triggeredRules: ["RAPID_PASS_THROUGH_RATIO"],
        signalScores: { velocity: 15, passThrough: 30, shortHoldingTime: 20, unusualAmount: 0, graph: 0 },
        explanations: ["Medium/High update"],
        supportingTransactionIds: [],
        ruleVersion: "v1.0.0",
        assessedAt: new Date().toISOString(),
        advisoryOnly: true,
      },
      associatedAmount: 5000,
      currency: "USD",
      actorId: "u-1",
    });

    // When risk_score remains max(85, 65) = 85, risk_category must remain "Critical Risk", NOT regress to "High Risk".
    expect(capturedUpdateParams?.[2]).toBe(85);
    expect(capturedUpdateParams?.[3]).toBe("Critical Risk");
  });

  it("BUG-02 REPRO: AlertRepository.investigateAlert should not reopen an already resolved alert", async () => {
    const hash = await hashPassword("Pass12345678!", 8);
    const { pool } = createQaPool(hash, hash, hash);
    const repo = new AlertRepository(pool);
    const result = await repo.investigateAlert("AF-CLOSED-01", "10000000-0000-4000-8000-000000000002");
    // Expected: null or domain rejection when alert is already resolved; currently overwrites status to investigating!
    expect(result?.status).toBe("resolved");
  });
});
