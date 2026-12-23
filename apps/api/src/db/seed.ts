import bcrypt from "bcryptjs";
import type { DbPool } from "./types.js";

const SEED_IDS = {
  users: {
    admin: "10000000-0000-4000-8000-000000000001",
    analyst: "10000000-0000-4000-8000-000000000002",
    viewer: "10000000-0000-4000-8000-000000000003",
  },
  accounts: {
    ac10482: "20000000-0000-4000-8000-000000000001",
    ac29017: "20000000-0000-4000-8000-000000000002",
    ac55129: "20000000-0000-4000-8000-000000000003",
    ac33648: "20000000-0000-4000-8000-000000000004",
    ac67305: "20000000-0000-4000-8000-000000000005",
    ac88214: "20000000-0000-4000-8000-000000000006",
  },
  transactions: {
    tx1: "30000000-0000-4000-8000-000000000001",
    tx2: "30000000-0000-4000-8000-000000000002",
    tx3: "30000000-0000-4000-8000-000000000003",
    tx4: "30000000-0000-4000-8000-000000000004",
  },
  assessments: {
    a1: "40000000-0000-4000-8000-000000000001",
    a2: "40000000-0000-4000-8000-000000000002",
  },
  alerts: {
    af2084: "50000000-0000-4000-8000-000000000001",
    af2083: "50000000-0000-4000-8000-000000000002",
  },
  cases: {
    c1: "60000000-0000-4000-8000-000000000001",
  },
  notes: {
    n1: "70000000-0000-4000-8000-000000000001",
  },
  audit: {
    ev1: "80000000-0000-4000-8000-000000000001",
  },
} as const;

function createDevPasswordHash(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export interface SeedResult {
  usersSeeded: number;
  accountsSeeded: number;
  transactionsSeeded: number;
  alertsSeeded: number;
}

export async function seedDatabase(
  db: DbPool,
  devPassword: string = process.env.SEED_DEV_PASSWORD ?? "AegisDev!2026",
): Promise<SeedResult> {
  return db.withTransaction(async (tx) => {
    const users = [
      { id: SEED_IDS.users.admin, email: "admin@aegisflow.local", name: "Aegis Admin", role: "admin" },
      { id: SEED_IDS.users.analyst, email: "analyst@aegisflow.local", name: "Lead Risk Analyst", role: "analyst" },
      { id: SEED_IDS.users.viewer, email: "viewer@aegisflow.local", name: "Audit Viewer", role: "viewer" },
    ];

    let usersSeeded = 0;
    for (const u of users) {
      const res = await tx.query(
        `INSERT INTO users (id, email, display_name, password_hash, role, active)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (email) DO NOTHING`,
        [u.id, u.email, u.name, createDevPasswordHash(devPassword), u.role],
      );
      usersSeeded += res.rowCount;
    }

    const accounts = [
      { id: SEED_IDS.accounts.ac10482, ref: "AC-10482", inst: "SYNTH-BANK-A", name: "Account •• 4821", cc: "IN", status: "monitored" },
      { id: SEED_IDS.accounts.ac29017, ref: "AC-29017", inst: "SYNTH-BANK-B", name: "Account •• 9017", cc: "IN", status: "monitored" },
      { id: SEED_IDS.accounts.ac55129, ref: "AC-55129", inst: "SYNTH-BANK-B", name: "Account •• 5129", cc: "IN", status: "active" },
      { id: SEED_IDS.accounts.ac33648, ref: "AC-33648", inst: "SYNTH-BANK-C", name: "Account •• 3648", cc: "IN", status: "active" },
      { id: SEED_IDS.accounts.ac67305, ref: "AC-67305", inst: "SYNTH-BANK-A", name: "Account •• 7305", cc: "IN", status: "active" },
      { id: SEED_IDS.accounts.ac88214, ref: "AC-88214", inst: "SYNTH-BANK-C", name: "Account •• 8214", cc: "IN", status: "active" },
    ];

    let accountsSeeded = 0;
    for (const a of accounts) {
      const res = await tx.query(
        `INSERT INTO accounts (id, external_ref, institution_ref, display_name, country_code, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (external_ref) DO NOTHING`,
        [a.id, a.ref, a.inst, a.name, a.cc, a.status],
      );
      accountsSeeded += res.rowCount;
    }

    const baseTime = new Date("2026-12-17T10:00:00.000Z");
    const txs = [
      { id: SEED_IDS.transactions.tx1, ref: "SEED-TX-001", from: SEED_IDS.accounts.ac10482, to: SEED_IDS.accounts.ac29017, amt: "18450.00", cur: "USD", ch: "seed", at: baseTime },
      { id: SEED_IDS.transactions.tx2, ref: "SEED-TX-002", from: SEED_IDS.accounts.ac29017, to: SEED_IDS.accounts.ac55129, amt: "18100.00", cur: "USD", ch: "seed", at: new Date(baseTime.getTime() + 45_000) },
      { id: SEED_IDS.transactions.tx3, ref: "SEED-TX-003", from: SEED_IDS.accounts.ac55129, to: SEED_IDS.accounts.ac33648, amt: "17800.00", cur: "USD", ch: "seed", at: new Date(baseTime.getTime() + 90_000) },
      { id: SEED_IDS.transactions.tx4, ref: "SEED-TX-004", from: SEED_IDS.accounts.ac67305, to: SEED_IDS.accounts.ac88214, amt: "1250.00", cur: "USD", ch: "seed", at: new Date(baseTime.getTime() + 180_000) },
    ];

    let transactionsSeeded = 0;
    for (const t of txs) {
      const res = await tx.query(
        `INSERT INTO transactions (id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (source_ref) DO NOTHING`,
        [t.id, t.ref, t.from, t.to, t.amt, t.cur, t.ch, t.at],
      );
      transactionsSeeded += res.rowCount;
    }

    await tx.query(
      `INSERT INTO risk_assessments (id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at)
       VALUES ($1, $2, $3, 95, 'critical', 'seed-v0', $4::jsonb, $5::jsonb, $6::jsonb, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.assessments.a1,
        SEED_IDS.accounts.ac29017,
        SEED_IDS.transactions.tx2,
        JSON.stringify({ passThroughRatio: 0.98, holdingSeconds: 45 }),
        JSON.stringify(["Rapid pass-through transfer within 45 seconds of inflow"]),
        JSON.stringify({ transactionRefs: ["SEED-TX-001", "SEED-TX-002"] }),
        baseTime,
      ],
    );

    await tx.query(
      `INSERT INTO risk_assessments (id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at)
       VALUES ($1, $2, $3, 84, 'high', 'seed-v0', $4::jsonb, $5::jsonb, $6::jsonb, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.assessments.a2,
        SEED_IDS.accounts.ac55129,
        SEED_IDS.transactions.tx3,
        JSON.stringify({ passThroughRatio: 0.98, holdingSeconds: 45 }),
        JSON.stringify(["Multi-hop layering relay observed across synthetic accounts"]),
        JSON.stringify({ transactionRefs: ["SEED-TX-002", "SEED-TX-003"] }),
        baseTime,
      ],
    );

    let alertsSeeded = 0;
    const al1 = await tx.query(
      `INSERT INTO alerts (id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency)
       VALUES ($1, 'AF-2084', $2, $3, 'critical', 'needs_review', 'rapid_pass_through', 18450.00, 'USD')
       ON CONFLICT (id) DO NOTHING`,
      [SEED_IDS.alerts.af2084, SEED_IDS.accounts.ac29017, SEED_IDS.assessments.a1],
    );
    alertsSeeded += al1.rowCount;

    const al2 = await tx.query(
      `INSERT INTO alerts (id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency)
       VALUES ($1, 'AF-2083', $2, $3, 'high', 'investigating', 'multi_hop_layering', 18100.00, 'USD')
       ON CONFLICT (id) DO NOTHING`,
      [SEED_IDS.alerts.af2083, SEED_IDS.accounts.ac55129, SEED_IDS.assessments.a2],
    );
    alertsSeeded += al2.rowCount;

    await tx.query(
      `INSERT INTO alert_transactions (alert_id, transaction_id)
       VALUES ($1, $2), ($1, $3), ($4, $3), ($4, $5)
       ON CONFLICT (alert_id, transaction_id) DO NOTHING`,
      [
        SEED_IDS.alerts.af2084,
        SEED_IDS.transactions.tx1,
        SEED_IDS.transactions.tx2,
        SEED_IDS.alerts.af2083,
        SEED_IDS.transactions.tx3,
      ],
    );

    await tx.query(
      `INSERT INTO cases (id, alert_id, assignee_id, status)
       VALUES ($1, $2, $3, 'in_review')
       ON CONFLICT (alert_id) DO NOTHING`,
      [SEED_IDS.cases.c1, SEED_IDS.alerts.af2083, SEED_IDS.users.analyst],
    );

    await tx.query(
      `INSERT INTO case_notes (id, case_id, author_id, note)
       VALUES ($1, $2, $3, 'Initial synthetic seed case opened for analyst queue verification.')
       ON CONFLICT (id) DO NOTHING`,
      [SEED_IDS.notes.n1, SEED_IDS.cases.c1, SEED_IDS.users.analyst],
    );

    await tx.query(
      `INSERT INTO audit_events (id, actor_id, actor_label, action, entity, entity_id, reason, metadata)
       VALUES ($1, $2, 'seed-script', 'case.seeded', 'case', $3, 'Initial synthetic seed dataset', $4::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.audit.ev1,
        SEED_IDS.users.admin,
        SEED_IDS.cases.c1,
        JSON.stringify({ alertCode: "AF-2083" }),
      ],
    );

    return { usersSeeded, accountsSeeded, transactionsSeeded, alertsSeeded };
  });
}
