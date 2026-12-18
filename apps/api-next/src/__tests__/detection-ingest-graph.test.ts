import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashTokenId, signAccessToken } from "../auth/security.js";
import type { AuthConfig } from "../config.js";
import type { QueryResultLike } from "../db/types.js";
import { classifyRiskCategory } from "../services/detection-config.js";
import { evaluateAccountRisk } from "../services/pass-through-detector.js";
import type { AlertSeverity, AlertStatus, RiskCategory, TransactionRecord } from "../types.js";
import { MockPool } from "./mock-pool.js";

const TEST_AUTH_CONFIG: AuthConfig = {
  jwtSecret: "milestone-4-test-jwt-secret-at-least-32-chars-long",
  jwtAccessTtlSeconds: 900,
  bcryptCost: 8,
  loginRateLimitMax: 10,
  loginRateLimitWindowMs: 60_000,
};

interface InMemoryAlertRow {
  id: string;
  alert_code: string;
  account_id: string;
  severity: AlertSeverity;
  status: AlertStatus;
  risk_score: number;
  pattern_code: string;
  associated_amount: string;
  currency: string;
  detected_at: string;
  dedup_key: string;
  rule_version: string;
  risk_category: RiskCategory;
  triggered_rules: string[];
  signal_scores: Record<string, number>;
  explanations: string[];
}

function createMilestone4Harness(options?: { failOnAssessmentInsert?: boolean }) {
  const analystId = "10000000-0000-4000-8000-000000000003";
  const jti = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4";
  const token = signAccessToken(
    { userId: analystId, role: "analyst", jti },
    { jwtSecret: TEST_AUTH_CONFIG.jwtSecret, expiresInSeconds: 900 },
  );
  const tokenHash = hashTokenId(jti);

  const accounts = [
    { id: "11111111-1111-4111-8111-111111111001", external_ref: "AC-10482", display_name: "Demo Account •• 4821", country_code: "US" },
    { id: "11111111-1111-4111-8111-111111111002", external_ref: "AC-29017", display_name: "Demo Account •• 9017", country_code: "US" },
    { id: "11111111-1111-4111-8111-111111111003", external_ref: "AC-67305", display_name: "Demo Account •• 7305", country_code: "GB" },
    { id: "11111111-1111-4111-8111-111111111004", external_ref: "AC-55129", display_name: "Demo Account •• 5129", country_code: "US" },
    { id: "11111111-1111-4111-8111-111111111005", external_ref: "AC-88214", display_name: "Demo Account •• 8214", country_code: "CA" },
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

  const assessments: Array<{
    id: string;
    account_id: string;
    risk_score: number;
    risk_category: RiskCategory;
    rule_version: string;
    assessed_at: string;
  }> = [];

  const alerts: InMemoryAlertRow[] = [];
  const alertTransactions: Array<{ alert_id: string; transaction_id: string }> = [];
  const audits: Array<{ id: string; actor_id: string; action: string; entity_type: string; entity_id: string }> = [];

  // Snapshot for rollback simulation
  let txSnapshot: typeof transactions | null = null;

  const pool = new MockPool((text, values): QueryResultLike => {
    if (text.includes("FROM auth_sessions s") && values?.[0] === tokenHash) {
      return {
        rows: [
          {
            session_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc4",
            session_user_id: analystId,
            token_id_hash: tokenHash,
            expires_at: new Date(Date.now() + 600_000).toISOString(),
            revoked_at: null,
            session_created_at: new Date().toISOString(),
            user_id: analystId,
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

    if (text.includes("FROM accounts") && text.includes("WHERE external_ref = $1")) {
      const ref = String(values?.[0]);
      const found = accounts.find((a) => a.external_ref === ref || a.id === ref);
      return { rows: found ? [{ id: found.id, external_ref: found.external_ref }] : [], rowCount: found ? 1 : 0 };
    }

    if (text.includes("SELECT id FROM accounts WHERE id IN")) {
      return { rows: [], rowCount: 2 };
    }

    if (text.startsWith("INSERT INTO transactions")) {
      if (!txSnapshot) txSnapshot = [...transactions];
      const [id, src, dst, amt, cur, occ, evtId] = values as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      if (transactions.some((t) => t.source_event_id === evtId)) {
        return { rows: [], rowCount: 0 };
      }
      const created = {
        id,
        source_account_id: src,
        destination_account_id: dst,
        amount: amt,
        currency: cur,
        occurred_at: occ,
        ingested_at: new Date().toISOString(),
        source_event_id: evtId,
      };
      transactions.push(created);
      return { rows: [created], rowCount: 1 };
    }

    if (text.includes("FROM transactions") && text.includes("WHERE source_event_id = $1")) {
      const found = transactions.find((t) => t.source_event_id === String(values?.[0]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (text.includes("FROM transactions") && text.includes("AND occurred_at >= $2")) {
      const [acctId, sinceIso, untilIso] = values as [string, string, string];
      const matched = transactions
        .filter(
          (t) =>
            (t.source_account_id === acctId || t.destination_account_id === acctId) &&
            Date.parse(t.occurred_at) >= Date.parse(sinceIso) &&
            Date.parse(t.occurred_at) <= Date.parse(untilIso),
        )
        .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
      return { rows: matched, rowCount: matched.length };
    }

    if (text.startsWith("INSERT INTO risk_assessments")) {
      if (options?.failOnAssessmentInsert) {
        if (txSnapshot) {
          transactions.length = 0;
          transactions.push(...txSnapshot);
        }
        throw new Error("simulated DB failure during assessment insert");
      }
      const [id, account_id, _txId, risk_score, risk_category, rule_version, , , , , assessed_at] =
        values as [string, string, string | null, number, RiskCategory, string, string, string, string, string, string];
      assessments.push({ id, account_id, risk_score, risk_category, rule_version, assessed_at });
      return { rows: [], rowCount: 1 };
    }

    if (text.includes("FROM alerts") && text.includes("WHERE dedup_key = $1")) {
      const found = alerts.find(
        (a) =>
          a.dedup_key === String(values?.[0]) &&
          (a.status === "needs_review" || a.status === "investigating"),
      );
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (text.startsWith("INSERT INTO alerts")) {
      const [
        id,
        alert_code,
        account_id,
        severity,
        risk_score,
        pattern_code,
        associated_amount,
        currency,
        detected_at,
        dedup_key,
        rule_version,
        risk_category,
      ] = values as [
        string,
        string,
        string,
        AlertSeverity,
        number,
        string,
        string,
        string,
        string,
        string,
        string,
        RiskCategory,
      ];
      const row: InMemoryAlertRow = {
        id,
        alert_code,
        account_id,
        severity,
        status: "needs_review",
        risk_score,
        pattern_code,
        associated_amount,
        currency,
        detected_at,
        dedup_key,
        rule_version,
        risk_category,
        triggered_rules: JSON.parse(String(values?.[12] ?? "[]")),
        signal_scores: JSON.parse(String(values?.[13] ?? "{}")),
        explanations: JSON.parse(String(values?.[14] ?? "[]")),
      };
      alerts.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (text.startsWith("UPDATE alerts") && text.includes("SET severity = $2")) {
      const [id, severity, risk_score, risk_category, pattern_code, associated_amount, rule_version] =
        values as [string, AlertSeverity, number, RiskCategory, string, string, string];
      const row = alerts.find((a) => a.id === id)!;
      row.severity = severity;
      row.risk_score = risk_score;
      row.risk_category = risk_category;
      row.pattern_code = pattern_code;
      row.associated_amount = associated_amount;
      row.rule_version = rule_version;
      return { rows: [row], rowCount: 1 };
    }

    if (text.startsWith("INSERT INTO alert_transactions")) {
      const [alert_id, transaction_id] = values as [string, string];
      if (
        !alertTransactions.some(
          (at) => at.alert_id === alert_id && at.transaction_id === transaction_id,
        )
      ) {
        alertTransactions.push({ alert_id, transaction_id });
      }
      return { rows: [], rowCount: 1 };
    }

    if (text.startsWith("INSERT INTO audit_events")) {
      const [id, actor_id, action, entity_type, entity_id] = values as [
        string,
        string,
        string,
        string,
        string,
      ];
      audits.push({ id, actor_id, action, entity_type, entity_id });
      return { rows: [{ id, actor_id, action, entity_type, entity_id, details: {}, occurred_at: new Date().toISOString() }], rowCount: 1 };
    }

    // Graph queries
    if (text.includes("FROM transactions t") && text.includes("GROUP BY t.source_account_id")) {
      const limit = Number(values?.[values.length - 2] ?? 100);
      const offset = Number(values?.[values.length - 1] ?? 0);
      const grouped = new Map<
        string,
        {
          source_id: string;
          source_ref: string;
          target_id: string;
          target_ref: string;
          transaction_count: number;
          volume: number;
          currency: string;
          last_transaction_at: string;
        }
      >();
      for (const tx of transactions) {
        const src = accounts.find((a) => a.id === tx.source_account_id)!;
        const dst = accounts.find((a) => a.id === tx.destination_account_id)!;
        const key = `${src.id}|${dst.id}|${tx.currency}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.transaction_count += 1;
          existing.volume += Number(tx.amount);
          if (tx.occurred_at > existing.last_transaction_at) {
            existing.last_transaction_at = tx.occurred_at;
          }
        } else {
          grouped.set(key, {
            source_id: src.id,
            source_ref: src.external_ref,
            target_id: dst.id,
            target_ref: dst.external_ref,
            transaction_count: 1,
            volume: Number(tx.amount),
            currency: tx.currency,
            last_transaction_at: tx.occurred_at,
          });
        }
      }
      const sliced = Array.from(grouped.values()).slice(offset, offset + limit);
      return { rows: sliced, rowCount: sliced.length };
    }

    if (text.includes("FROM transactions t") && text.includes("src.external_ref AS source_account_ref")) {
      const limit = Number(values?.[values.length - 2] ?? 50);
      const offset = Number(values?.[values.length - 1] ?? 0);
      const rows = [...transactions]
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
        .map((tx) => {
          const src = accounts.find((a) => a.id === tx.source_account_id)!;
          const dst = accounts.find((a) => a.id === tx.destination_account_id)!;
          return {
            ...tx,
            source_account_ref: src.external_ref,
            destination_account_ref: dst.external_ref,
          };
        })
        .slice(offset, offset + limit);
      return { rows, rowCount: rows.length };
    }

    if (text.includes("FROM alerts al") && text.includes("supporting_transaction_ids")) {
      const rows = alerts.map((al) => {
        const ac = accounts.find((a) => a.id === al.account_id)!;
        const supportingIds = alertTransactions
          .filter((at) => at.alert_id === al.id)
          .map((at) => at.transaction_id);
        return {
          internal_id: al.id,
          alert_code: al.alert_code,
          account_ref: ac.external_ref,
          account_name: ac.display_name,
          associated_amount: al.associated_amount,
          currency: al.currency,
          risk_score: al.risk_score,
          severity: al.severity,
          pattern_code: al.pattern_code,
          transaction_count: supportingIds.length,
          detected_at: al.detected_at,
          status: al.status,
          risk_category: al.risk_category,
          rule_version: al.rule_version,
          triggered_rules: al.triggered_rules,
          signal_scores: al.signal_scores,
          explanations: al.explanations,
          supporting_transaction_ids: supportingIds,
        };
      });
      return { rows, rowCount: rows.length };
    }

    if (text.includes("FROM accounts ac") && text.includes("LEFT JOIN LATERAL")) {
      const [limit, offset] = values as [number, number];
      const mapped = accounts.slice(offset, offset + limit).map((ac) => {
        const latestRa = [...assessments]
          .reverse()
          .find((ra) => ra.account_id === ac.id);
        return {
          ...ac,
          risk_score: latestRa?.risk_score ?? null,
          risk_category: latestRa?.risk_category ?? null,
        };
      });
      return { rows: mapped, rowCount: mapped.length };
    }

    return { rows: [], rowCount: 0 };
  });

  const app = createApp(pool, TEST_AUTH_CONFIG);
  return { app, pool, token, accounts, transactions, assessments, alerts, alertTransactions, audits };
}

function makeTx(
  id: string,
  from: string,
  to: string,
  amount: number,
  occurredAt: string,
): TransactionRecord {
  return {
    id,
    sourceAccountId: from,
    destinationAccountId: to,
    amount,
    currency: "USD",
    occurredAt,
    ingestedAt: occurredAt,
    sourceEventId: `EVT-${id}`,
  };
}

describe("FRAUD DETECTION ENGINE & EXPLAINABLE RISK SCORING", () => {
  const targetId = "acct-mule";
  const baseTime = "2026-12-18T12:00:00.000Z";

  it("classifies risk categories strictly across configured thresholds", () => {
    expect(classifyRiskCategory(0)).toBe("Low Risk");
    expect(classifyRiskCategory(29)).toBe("Low Risk");
    expect(classifyRiskCategory(30)).toBe("Medium Risk");
    expect(classifyRiskCategory(59)).toBe("Medium Risk");
    expect(classifyRiskCategory(60)).toBe("High Risk");
    expect(classifyRiskCategory(79)).toBe("High Risk");
    expect(classifyRiskCategory(80)).toBe("Critical Risk");
    expect(classifyRiskCategory(100)).toBe("Critical Risk");
  });

  it("rates normal P2P activity as Low Risk with zero triggered rules", () => {
    const txs = [
      makeTx("t1", "acct-friend", targetId, 125.5, "2026-12-18T10:00:00.000Z"),
      makeTx("t2", targetId, "acct-grocery", 48.2, "2026-12-18T12:00:00.000Z"),
    ];
    const result = evaluateAccountRisk(targetId, "AC-NORMAL", txs, baseTime);
    expect(result.riskScore).toBe(0);
    expect(result.riskCategory).toBe("Low Risk");
    expect(result.triggeredRules).toEqual([]);
    expect(result.advisoryOnly).toBe(true);
    expect(result.ruleVersion).toBe("v1.0.0");
  });

  it("detects velocity burst, high pass-through, short holding time, identical amounts, fan-in & fan-out", () => {
    const txs = [
      // 4 incoming from 4 distinct senders in 3 minutes (identical 1000.00), followed within 30s by 4 outgoing to 4 receivers (980.00 each)
      makeTx("i1", "s1", targetId, 1000, "2026-12-18T11:56:00.000Z"),
      makeTx("o1", targetId, "r1", 980, "2026-12-18T11:56:20.000Z"),
      makeTx("i2", "s2", targetId, 1000, "2026-12-18T11:57:00.000Z"),
      makeTx("o2", targetId, "r2", 980, "2026-12-18T11:57:25.000Z"),
      makeTx("i3", "s3", targetId, 1000, "2026-12-18T11:58:00.000Z"),
      makeTx("o3", targetId, "r3", 980, "2026-12-18T11:58:30.000Z"),
      makeTx("i4", "s4", targetId, 1000, "2026-12-18T11:59:00.000Z"),
      makeTx("o4", targetId, "r4", 980, "2026-12-18T11:59:25.000Z"),
    ];

    const result = evaluateAccountRisk(targetId, "AC-MULE-1", txs, baseTime);
    expect(result.riskScore).toBeGreaterThanOrEqual(80);
    expect(result.riskCategory).toBe("Critical Risk");
    expect(result.triggeredRules).toEqual(
      expect.arrayContaining([
        "VELOCITY_SHORT_WINDOW_BURST",
        "RAPID_PASS_THROUGH_RATIO",
        "SHORT_HOLDING_PERIOD",
        "REPEATED_IDENTICAL_AMOUNTS",
        "GRAPH_FAN_IN_CONCENTRATION",
        "GRAPH_FAN_OUT_DISPERSION",
      ]),
    );
    expect(result.signalScores.velocity).toBeGreaterThan(0);
    expect(result.signalScores.passThrough).toBeGreaterThan(0);
    expect(result.signalScores.shortHoldingTime).toBeGreaterThan(0);
    expect(result.signalScores.unusualAmount).toBeGreaterThan(0);
    expect(result.signalScores.graph).toBeGreaterThan(0);
    expect(result.supportingTransactionIds).toHaveLength(8);
    expect(result.explanations.some((e) => e.includes("AC-MULE-1"))).toBe(true);
  });

  it("detects historical amount spike relative to prior 24h average", () => {
    const txs = [
      makeTx("p1", "s1", targetId, 100, "2026-12-18T08:00:00.000Z"),
      makeTx("p2", "s1", targetId, 110, "2026-12-18T09:00:00.000Z"),
      makeTx("p3", "s1", targetId, 90, "2026-12-18T10:00:00.000Z"),
      makeTx("p4", "s2", targetId, 5000, "2026-12-18T12:00:00.000Z"),
    ];

    const result = evaluateAccountRisk(targetId, "AC-SPIKE", txs, baseTime);
    expect(result.triggeredRules).toContain("HISTORICAL_AMOUNT_SPIKE");
    expect(result.signalScores.unusualAmount).toBeGreaterThan(0);
  });
});

describe("TRANSACTION INGESTION, IDEMPOTENCY, ALERTS & ROLLBACK", () => {
  it("requires authentication and validates payload, accounts, amount, and self-transfers", async () => {
    const { app, token } = createMilestone4Harness();

    const unauth = await request(app).post("/api/transactions/ingest").send({});
    expect(unauth.status).toBe(401);

    const invalidAmount = await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-BAD-AMT",
        sender_account: "AC-10482",
        receiver_account: "AC-29017",
        amount: -50,
        currency: "USD",
        occurred_at: "2026-12-18T12:00:00Z",
      });
    expect(invalidAmount.status).toBe(400);

    const selfTransfer = await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-SELF",
        sender_account: "AC-10482",
        receiver_account: "AC-10482",
        amount: 500,
        currency: "USD",
        occurred_at: "2026-12-18T12:00:00Z",
      });
    expect(selfTransfer.status).toBe(400);
    expect(selfTransfer.body.error).toContain("Self-transfers");

    const missingAccount = await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-NO-ACC",
        sender_account: "AC-DOES-NOT-EXIST",
        receiver_account: "AC-29017",
        amount: 500,
        currency: "USD",
        occurred_at: "2026-12-18T12:00:00Z",
      });
    expect(missingAccount.status).toBe(404);
  });

  it("persists valid transaction, prevents duplicate source_event_id and concurrent retries without duplicate audits", async () => {
    const { app, token, transactions, audits } = createMilestone4Harness();

    const payload = {
      source_event_id: "EVT-IDEM-001",
      sender_account: "AC-10482",
      receiver_account: "AC-29017",
      amount: 1500,
      currency: "USD",
      occurred_at: "2026-12-18T12:00:00Z",
    };

    const [r1, r2, r3] = await Promise.all([
      request(app).post("/api/transactions/ingest").set("Authorization", `Bearer ${token}`).send(payload),
      request(app).post("/api/transactions/ingest").set("Authorization", `Bearer ${token}`).send(payload),
      request(app).post("/api/transactions/ingest").set("Authorization", `Bearer ${token}`).send(payload),
    ]);

    const statuses = [r1.status, r2.status, r3.status].sort();
    expect(statuses).toEqual([200, 200, 201]);
    expect(transactions).toHaveLength(1);
    expect(audits.filter((a) => a.action === "transaction.ingested")).toHaveLength(1);
  });

  it("rolls back transaction if risk persistence fails", async () => {
    const { app, pool, token, transactions } = createMilestone4Harness({
      failOnAssessmentInsert: true,
    });

    const res = await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-ROLLBACK-001",
        sender_account: "AC-10482",
        receiver_account: "AC-29017",
        amount: 2000,
        currency: "USD",
        occurred_at: "2026-12-18T12:00:00Z",
      });

    expect(res.status).toBe(500);
    expect(pool.transactionLog).toEqual(["BEGIN", "ROLLBACK"]);
    expect(transactions).toHaveLength(0);
  });

  it("generates deduplicated alerts with evidence and updates existing open alert on subsequent suspicious hops", async () => {
    const { app, token, alerts, alertTransactions, audits } = createMilestone4Harness();

    const sequence = [
      { id: "EVT-MULE-1", from: "AC-10482", to: "AC-29017", amt: 5000, ts: "2026-12-18T12:00:00Z" },
      { id: "EVT-MULE-2", from: "AC-29017", to: "AC-55129", amt: 4950, ts: "2026-12-18T12:00:25Z" },
      { id: "EVT-MULE-3", from: "AC-67305", to: "AC-29017", amt: 5000, ts: "2026-12-18T12:01:00Z" },
      { id: "EVT-MULE-4", from: "AC-29017", to: "AC-88214", amt: 4950, ts: "2026-12-18T12:01:20Z" },
      { id: "EVT-MULE-5", from: "AC-55129", to: "AC-29017", amt: 5000, ts: "2026-12-18T12:02:00Z" },
    ];

    for (const step of sequence) {
      const res = await request(app)
        .post("/api/transactions/ingest")
        .set("Authorization", `Bearer ${token}`)
        .send({
          source_event_id: step.id,
          sender_account: step.from,
          receiver_account: step.to,
          amount: step.amt,
          currency: "USD",
          occurred_at: step.ts,
        });
      expect(res.status).toBe(201);
    }

    const muleAccountAlerts = alerts.filter(
      (a) => a.account_id === "11111111-1111-4111-8111-111111111002",
    );
    // Deduplication: only ONE open alert created for AC-29017, updated as further hops arrived
    expect(muleAccountAlerts).toHaveLength(1);
    expect(muleAccountAlerts[0]?.risk_score).toBeGreaterThanOrEqual(60);
    expect(alertTransactions.filter((at) => at.alert_id === muleAccountAlerts[0]?.id).length).toBeGreaterThanOrEqual(4);
    expect(audits.some((a) => a.action === "alert.created")).toBe(true);
    expect(audits.some((a) => a.action === "alert.updated")).toBe(true);
  });
});

describe("ACCOUNT GRAPH API (GET /api/graph)", () => {
  it("enforces auth, validates pagination bounds, handles empty graph, and returns nodes + edges", async () => {
    const { app, token } = createMilestone4Harness();

    const unauth = await request(app).get("/api/graph");
    expect(unauth.status).toBe(401);

    const emptyGraph = await request(app)
      .get("/api/graph")
      .set("Authorization", `Bearer ${token}`);
    expect(emptyGraph.status).toBe(200);
    expect(emptyGraph.body.edges).toEqual([]);
    expect(emptyGraph.body.nodes.length).toBe(5);

    const badParams = await request(app)
      .get("/api/graph?limitNodes=9999")
      .set("Authorization", `Bearer ${token}`);
    expect(badParams.status).toBe(400);

    // Ingest two transactions to build graph edges
    await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-G-1",
        sender_account: "AC-10482",
        receiver_account: "AC-29017",
        amount: 1200,
        currency: "USD",
        occurred_at: "2026-12-18T12:00:00Z",
      });
    await request(app)
      .post("/api/transactions/ingest")
      .set("Authorization", `Bearer ${token}`)
      .send({
        source_event_id: "EVT-G-2",
        sender_account: "AC-10482",
        receiver_account: "AC-29017",
        amount: 800,
        currency: "USD",
        occurred_at: "2026-12-18T12:01:00Z",
      });

    const graphRes = await request(app)
      .get("/api/graph?limitNodes=3&limitEdges=10&offset=0")
      .set("Authorization", `Bearer ${token}`);

    expect(graphRes.status).toBe(200);
    expect(graphRes.body.nodes).toHaveLength(3);
    expect(graphRes.body.edges).toEqual([
      expect.objectContaining({
        sourceRef: "AC-10482",
        targetRef: "AC-29017",
        transactionCount: 2,
        volume: 2000,
        currency: "USD",
      }),
    ]);
    expect(graphRes.body.pagination).toEqual({ limitNodes: 3, limitEdges: 10, offset: 0 });
    expect(graphRes.body.nodes[0]).toHaveProperty("riskScore");
    expect(graphRes.body.nodes[0]).toHaveProperty("riskCategory");
    expect(graphRes.body.nodes[0].advisoryOnly).toBe(true);

    const txRes = await request(app)
      .get("/api/transactions?limit=10&offset=0")
      .set("Authorization", `Bearer ${token}`);
    expect(txRes.status).toBe(200);
    expect(txRes.body.transactions).toHaveLength(2);
    expect(txRes.body.transactions[0]).toHaveProperty("sourceAccountRef");
    expect(txRes.body.transactions[0]).toHaveProperty("destinationAccountRef");
  });

  it("returns enriched detection metadata on GET /api/alerts", async () => {
    const { app, token } = createMilestone4Harness();
    const sequence = [
      { id: "EVT-AL-1", from: "AC-10482", to: "AC-29017", amt: 5000, ts: "2026-12-18T12:00:00Z" },
      { id: "EVT-AL-2", from: "AC-29017", to: "AC-55129", amt: 4950, ts: "2026-12-18T12:00:25Z" },
      { id: "EVT-AL-3", from: "AC-67305", to: "AC-29017", amt: 5000, ts: "2026-12-18T12:01:00Z" },
      { id: "EVT-AL-4", from: "AC-29017", to: "AC-88214", amt: 4950, ts: "2026-12-18T12:01:20Z" },
    ];
    for (const step of sequence) {
      await request(app)
        .post("/api/transactions/ingest")
        .set("Authorization", `Bearer ${token}`)
        .send({
          source_event_id: step.id,
          sender_account: step.from,
          receiver_account: step.to,
          amount: step.amt,
          currency: "USD",
          occurred_at: step.ts,
        });
    }

    const alertsRes = await request(app)
      .get("/api/alerts")
      .set("Authorization", `Bearer ${token}`);
    expect(alertsRes.status).toBe(200);
    expect(alertsRes.body.length).toBeGreaterThanOrEqual(1);
    const enriched = alertsRes.body.find((a: { accountId: string }) => a.accountId === "AC-29017");
    expect(enriched).toBeDefined();
    expect(enriched.riskCategory).toBeDefined();
    expect(enriched.ruleVersion).toBeDefined();
    expect(Array.isArray(enriched.explanations)).toBe(true);
    expect(Array.isArray(enriched.supportingTransactionIds)).toBe(true);
  });
});
