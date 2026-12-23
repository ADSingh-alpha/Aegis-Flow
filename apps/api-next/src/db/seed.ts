import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool, withTransaction } from "./pool.js";
import type { PoolLike } from "./types.js";

export interface SeedSummary {
  accountsProcessed: number;
  transactionsProcessed: number;
  alertsProcessed: number;
  alertTransactionsProcessed: number;
  auditEventsProcessed: number;
}

// Clearly labeled synthetic development data (never real customer or banking data)
export const syntheticAccounts = [
  {
    id: "11111111-1111-4111-8111-111111111001",
    externalRef: "AC-10482",
    displayName: "Demo Account •• 4821",
    countryCode: "US",
  },
  {
    id: "11111111-1111-4111-8111-111111111002",
    externalRef: "AC-29017",
    displayName: "Demo Account •• 9017",
    countryCode: "US",
  },
  {
    id: "11111111-1111-4111-8111-111111111003",
    externalRef: "AC-67305",
    displayName: "Demo Account •• 7305",
    countryCode: "GB",
  },
  {
    id: "11111111-1111-4111-8111-111111111004",
    externalRef: "AC-55129",
    displayName: "Demo Account •• 5129",
    countryCode: "US",
  },
  {
    id: "11111111-1111-4111-8111-111111111005",
    externalRef: "AC-88214",
    displayName: "Demo Account •• 8214",
    countryCode: "CA",
  },
  {
    id: "11111111-1111-4111-8111-111111111099",
    externalRef: "AC-SYNTH-CLEARING",
    displayName: "Synthetic Clearing Hub",
    countryCode: "US",
  },
] as const;

export const syntheticTransactions = [
  {
    id: "22222222-2222-4222-8222-222222222001",
    sourceAccountId: "11111111-1111-4111-8111-111111111099",
    destinationAccountId: "11111111-1111-4111-8111-111111111001",
    amount: "18450.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:50:00Z",
    sourceEventId: "SYNTH-EVT-1001",
  },
  {
    id: "22222222-2222-4222-8222-222222222002",
    sourceAccountId: "11111111-1111-4111-8111-111111111001",
    destinationAccountId: "11111111-1111-4111-8111-111111111002",
    amount: "18200.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:51:30Z",
    sourceEventId: "SYNTH-EVT-1002",
  },
  {
    id: "22222222-2222-4222-8222-222222222003",
    sourceAccountId: "11111111-1111-4111-8111-111111111099",
    destinationAccountId: "11111111-1111-4111-8111-111111111002",
    amount: "12780.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:52:15Z",
    sourceEventId: "SYNTH-EVT-1003",
  },
  {
    id: "22222222-2222-4222-8222-222222222004",
    sourceAccountId: "11111111-1111-4111-8111-111111111002",
    destinationAccountId: "11111111-1111-4111-8111-111111111003",
    amount: "8940.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:54:00Z",
    sourceEventId: "SYNTH-EVT-1004",
  },
  {
    id: "22222222-2222-4222-8222-222222222005",
    sourceAccountId: "11111111-1111-4111-8111-111111111003",
    destinationAccountId: "11111111-1111-4111-8111-111111111004",
    amount: "5200.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:55:10Z",
    sourceEventId: "SYNTH-EVT-1005",
  },
  {
    id: "22222222-2222-4222-8222-222222222006",
    sourceAccountId: "11111111-1111-4111-8111-111111111004",
    destinationAccountId: "11111111-1111-4111-8111-111111111005",
    amount: "2880.00",
    currency: "USD",
    occurredAt: "2026-12-18T08:56:45Z",
    sourceEventId: "SYNTH-EVT-1006",
  },
] as const;

export const syntheticAlerts = [
  {
    id: "33333333-3333-4333-8333-333333333001",
    alertCode: "AF-2084",
    accountId: "11111111-1111-4111-8111-111111111001",
    severity: "critical",
    status: "needs_review",
    riskScore: 98,
    patternCode: "Rapid pass-through",
    associatedAmount: "18450.00",
    currency: "USD",
    detectedAt: "2026-12-18T08:52:00Z",
    assignedTo: null,
  },
  {
    id: "33333333-3333-4333-8333-333333333002",
    alertCode: "AF-2083",
    accountId: "11111111-1111-4111-8111-111111111002",
    severity: "critical",
    status: "investigating",
    riskScore: 92,
    patternCode: "Unusual transaction velocity",
    associatedAmount: "12780.00",
    currency: "USD",
    detectedAt: "2026-12-18T08:53:00Z",
    assignedTo: "analyst-demo",
  },
  {
    id: "33333333-3333-4333-8333-333333333003",
    alertCode: "AF-2082",
    accountId: "11111111-1111-4111-8111-111111111003",
    severity: "high",
    status: "needs_review",
    riskScore: 84,
    patternCode: "Shared beneficiary cluster",
    associatedAmount: "8940.00",
    currency: "USD",
    detectedAt: "2026-12-18T08:54:30Z",
    assignedTo: null,
  },
  {
    id: "33333333-3333-4333-8333-333333333004",
    alertCode: "AF-2081",
    accountId: "11111111-1111-4111-8111-111111111004",
    severity: "high",
    status: "investigating",
    riskScore: 76,
    patternCode: "New account, high outflow",
    associatedAmount: "5200.00",
    currency: "USD",
    detectedAt: "2026-12-18T08:55:30Z",
    assignedTo: "analyst-demo",
  },
  {
    id: "33333333-3333-4333-8333-333333333005",
    alertCode: "AF-2080",
    accountId: "11111111-1111-4111-8111-111111111005",
    severity: "medium",
    status: "needs_review",
    riskScore: 68,
    patternCode: "Unusual counterparty activity",
    associatedAmount: "2880.00",
    currency: "USD",
    detectedAt: "2026-12-18T08:57:00Z",
    assignedTo: null,
  },
] as const;

export const syntheticAlertTransactions = [
  { alertId: "33333333-3333-4333-8333-333333333001", transactionId: "22222222-2222-4222-8222-222222222001" },
  { alertId: "33333333-3333-4333-8333-333333333001", transactionId: "22222222-2222-4222-8222-222222222002" },
  { alertId: "33333333-3333-4333-8333-333333333002", transactionId: "22222222-2222-4222-8222-222222222002" },
  { alertId: "33333333-3333-4333-8333-333333333002", transactionId: "22222222-2222-4222-8222-222222222003" },
  { alertId: "33333333-3333-4333-8333-333333333003", transactionId: "22222222-2222-4222-8222-222222222004" },
  { alertId: "33333333-3333-4333-8333-333333333004", transactionId: "22222222-2222-4222-8222-222222222005" },
  { alertId: "33333333-3333-4333-8333-333333333005", transactionId: "22222222-2222-4222-8222-222222222006" },
] as const;

export const syntheticAuditEvents = [
  {
    id: "44444444-4444-4444-8444-444444444001",
    actorId: "system-seed",
    action: "alert.seeded",
    entityType: "alert",
    entityId: "33333333-3333-4333-8333-333333333001",
    details: { synthetic: true, alertCode: "AF-2084", advisoryOnly: true },
  },
  {
    id: "44444444-4444-4444-8444-444444444002",
    actorId: "analyst-demo",
    action: "alert.investigation_started",
    entityType: "alert",
    entityId: "33333333-3333-4333-8333-333333333002",
    details: { synthetic: true, alertCode: "AF-2083", previousStatus: "needs_review", nextStatus: "investigating" },
  },
] as const;

/**
 * Repeatable, idempotent seed script for synthetic development data in aegis_flow_next.
 */
export async function seedDatabase(pool: PoolLike): Promise<SeedSummary> {
  return withTransaction(pool, async (client) => {
    for (const account of syntheticAccounts) {
      await client.query(
        `INSERT INTO accounts (id, external_ref, display_name, country_code)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (external_ref) DO NOTHING`,
        [account.id, account.externalRef, account.displayName, account.countryCode],
      );
    }

    for (const tx of syntheticTransactions) {
      await client.query(
        `INSERT INTO transactions (
           id, source_account_id, destination_account_id, amount, currency, occurred_at, source_event_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (source_event_id) DO NOTHING`,
        [
          tx.id,
          tx.sourceAccountId,
          tx.destinationAccountId,
          tx.amount,
          tx.currency,
          tx.occurredAt,
          tx.sourceEventId,
        ],
      );
    }

    for (const alert of syntheticAlerts) {
      await client.query(
        `INSERT INTO alerts (
           id, alert_code, account_id, severity, status, risk_score, pattern_code,
           associated_amount, currency, detected_at, assigned_to
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (alert_code) DO NOTHING`,
        [
          alert.id,
          alert.alertCode,
          alert.accountId,
          alert.severity,
          alert.status,
          alert.riskScore,
          alert.patternCode,
          alert.associatedAmount,
          alert.currency,
          alert.detectedAt,
          alert.assignedTo,
        ],
      );
    }

    for (const link of syntheticAlertTransactions) {
      await client.query(
        `INSERT INTO alert_transactions (alert_id, transaction_id)
         VALUES ($1, $2)
         ON CONFLICT (alert_id, transaction_id) DO NOTHING`,
        [link.alertId, link.transactionId],
      );
    }

    for (const audit of syntheticAuditEvents) {
      await client.query(
        `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [
          audit.id,
          audit.actorId,
          audit.action,
          audit.entityType,
          audit.entityId,
          JSON.stringify(audit.details),
        ],
      );
    }

    return {
      accountsProcessed: syntheticAccounts.length,
      transactionsProcessed: syntheticTransactions.length,
      alertsProcessed: syntheticAlerts.length,
      alertTransactionsProcessed: syntheticAlertTransactions.length,
      auditEventsProcessed: syntheticAuditEvents.length,
    };
  });
}

async function main(): Promise<void> {
  const pool = createPool();
  try {
    const summary = await seedDatabase(pool);
    console.log("[api-next] Idempotent synthetic seed complete:", summary);
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error("[api-next] Seed failed:", error);
    process.exitCode = 1;
  });
}
