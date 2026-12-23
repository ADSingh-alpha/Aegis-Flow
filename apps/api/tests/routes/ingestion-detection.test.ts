import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { runMigrations } from "../../src/db/migrate.js";
import { seedDatabase } from "../../src/db/seed.js";
import type { DbPool } from "../../src/db/types.js";
import { RULE_VERSION_V1 } from "../../src/detection/types.js";
import { createRepositories } from "../../src/repositories/index.js";
import { invokeApp } from "../helpers/http-test.js";
import { createTestDb } from "../helpers/test-db.js";

const TEST_AUTH_CONFIG = {
  jwtSecret: "test-only-jwt-secret-that-is-over-32-chars",
  jwtExpiresIn: "1h",
  bcryptRounds: 4,
};

async function loginAsAnalyst(app: Express): Promise<string> {
  const res = await invokeApp(app, "/api/auth/login", {
    method: "POST",
    body: { email: "analyst@aegisflow.local", password: "TestPass!2026" },
  });
  expect(res.status).toBe(200);
  return String(res.body.token);
}

describe("M3 Ingestion -> Explainable Detection -> Alert Pipeline", () => {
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
    token = await loginAsAnalyst(app);
  });

  afterAll(async () => {
    await db.end();
  });

  it("scores a normal P2P transfer as low without generating alerts", async () => {
    const res = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        sourceRef: "P2P-NORMAL-1",
        senderRef: "AC-67305",
        receiverRef: "AC-88214",
        amount: 145.5,
        currency: "USD",
        occurredAt: "2026-12-18T12:00:00Z",
      },
    });

    expect(res.status).toBe(201);
    const assessments = res.body.assessments as Array<Record<string, unknown>>;
    expect(assessments).toHaveLength(2);
    for (const a of assessments) {
      expect(a.ruleVersion).toBe(RULE_VERSION_V1);
      expect(a.level).toBe("low");
      expect(Number(a.score)).toBeLessThan(45);
    }
    expect(res.body.alerts).toEqual([]);
  });

  it("detects synthetic mule pass-through & fan-in/fan-out, persists explainable alert, and stays retry-safe", async () => {
    const repos = createRepositories(db);

    // Create dedicated fresh accounts so seed alerts on AC-29017/AC-55129 don't overlap
    const extraRefs = ["MULE-HUB", "SRC-A", "SRC-B", "SRC-C", "DST-A", "DST-B", "DST-C"];
    const accountIds: Record<string, string> = {};
    for (const ref of extraRefs) {
      const created = await invokeApp(app, "/api/accounts", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: { externalRef: ref, displayName: `Synthetic ${ref}` },
      });
      expect(created.status).toBe(201);
      accountIds[ref] = String((created.body.account as Record<string, unknown>).id);
    }

    // Seed a 20-day dormant baseline tx on MULE-HUB
    const dormantTx = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        sourceRef: "MULE-PRIOR-1",
        senderRef: "SRC-A",
        receiverRef: "MULE-HUB",
        amount: 50,
        currency: "USD",
        occurredAt: "2026-11-25T10:00:00Z",
      },
    });
    expect(dormantTx.status).toBe(201);

    // Rapid fan-in -> MULE-HUB -> rapid fan-out pass-through burst
    const burstRes = await invokeApp(app, "/api/transactions/bulk", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        transactions: [
          { sourceRef: "M-IN-1", senderRef: "SRC-A", receiverRef: "MULE-HUB", amount: 5000, currency: "USD", occurredAt: "2026-12-18T10:00:00Z" },
          { sourceRef: "M-IN-2", senderRef: "SRC-B", receiverRef: "MULE-HUB", amount: 4980, currency: "USD", occurredAt: "2026-12-18T10:00:30Z" },
          { sourceRef: "M-IN-3", senderRef: "SRC-C", receiverRef: "MULE-HUB", amount: 5010, currency: "USD", occurredAt: "2026-12-18T10:01:00Z" },
          { sourceRef: "M-OUT-1", senderRef: "MULE-HUB", receiverRef: "DST-A", amount: 4950, currency: "USD", occurredAt: "2026-12-18T10:01:20Z" },
          { sourceRef: "M-OUT-2", senderRef: "MULE-HUB", receiverRef: "DST-B", amount: 4960, currency: "USD", occurredAt: "2026-12-18T10:01:40Z" },
          { sourceRef: "M-OUT-3", senderRef: "MULE-HUB", receiverRef: "DST-C", amount: 4970, currency: "USD", occurredAt: "2026-12-18T10:02:00Z" },
        ],
      },
    });

    expect(burstRes.status).toBe(200);
    expect(burstRes.body.summary).toEqual({
      total: 6,
      created: 6,
      deduplicated: 0,
      failed: 0,
    });

    // Inspect MULE-HUB profile via API: must have explainable assessments
    const profile = await invokeApp(app, `/api/accounts/${accountIds["MULE-HUB"]}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(profile.status).toBe(200);
    const muleAssessments = profile.body.riskAssessments as Array<Record<string, unknown>>;
    expect(muleAssessments.length).toBeGreaterThanOrEqual(6);

    const latest = muleAssessments[0];
    expect(latest.ruleVersion).toBe(RULE_VERSION_V1);
    expect(Number(latest.score)).toBeGreaterThanOrEqual(65);
    expect(["high", "critical"]).toContain(latest.level);
    expect((latest.reasons as string[]).length).toBeGreaterThan(0);

    // Exactly 1 open alert should exist for MULE-HUB (deduplicated & linked across txs)
    const openAlerts = await repos.alerts.list({ accountId: accountIds["MULE-HUB"] });
    expect(openAlerts).toHaveLength(1);
    expect(["high", "critical"]).toContain(openAlerts[0].severity);

    const linkedCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM alert_transactions WHERE alert_id = $1`,
      [openAlerts[0].id],
    );
    expect(Number(linkedCount.rows[0].count)).toBeGreaterThanOrEqual(2);

    const assessmentCountBeforeRetry = muleAssessments.length;

    // Retrying M-OUT-3 with identical sourceRef must deduplicate and NOT re-run detection
    const retryRes = await invokeApp(app, "/api/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        sourceRef: "M-OUT-3",
        senderRef: "MULE-HUB",
        receiverRef: "DST-C",
        amount: 4970,
        currency: "USD",
        occurredAt: "2026-12-18T10:02:00Z",
      },
    });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.deduplicated).toBe(true);

    const assessmentsAfterRetry = await repos.assessments.listByAccount(accountIds["MULE-HUB"], 50);
    expect(assessmentsAfterRetry).toHaveLength(assessmentCountBeforeRetry);
  });
});
