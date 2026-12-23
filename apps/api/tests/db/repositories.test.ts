import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import type { DbPool } from "../../src/db/types.js";
import { createRepositories, type RepositoryRegistry } from "../../src/repositories/index.js";
import { createTestDb } from "../helpers/test-db.js";

describe("Repositories and database constraints", () => {
  let db: DbPool;
  let repos: RepositoryRegistry;

  beforeAll(async () => {
    db = await createTestDb();
    await runMigrations(db);
    repos = createRepositories(db);
  });

  beforeEach(async () => {
    await db.query(
      `TRUNCATE TABLE audit_events, case_notes, cases, alert_transactions, alerts, risk_assessments, transactions, accounts, users CASCADE`,
    );
  });

  afterAll(async () => {
    await db.end();
  });

  it("normalizes user emails and enforces unique email constraint", async () => {
    const created = await repos.users.create({
      email: "Analyst.One@AegisFlow.local",
      displayName: "Analyst One",
      passwordHash: "scrypt:abc:def",
      role: "analyst",
    });

    expect(created.email).toBe("analyst.one@aegisflow.local");
    const found = await repos.users.findByEmail("ANALYST.ONE@AEGISFLOW.LOCAL");
    expect(found?.id).toBe(created.id);

    await expect(
      repos.users.create({
        email: "analyst.one@aegisflow.local",
        displayName: "Duplicate",
        passwordHash: "scrypt:abc:def",
        role: "viewer",
      }),
    ).rejects.toThrow();
  });

  it("enforces idempotent transaction ingestion by source_ref and check constraints", async () => {
    const sender = await repos.accounts.create({
      externalRef: "ACC-100",
      institutionRef: "BANK-1",
      displayName: "Sender 100",
    });
    const receiver = await repos.accounts.create({
      externalRef: "ACC-200",
      institutionRef: "BANK-2",
      displayName: "Receiver 200",
    });

    const first = await repos.transactions.insertIdempotent({
      sourceRef: "EXT-TX-9001",
      senderId: sender.id,
      receiverId: receiver.id,
      amount: "1250.50",
      currency: "usd",
      channel: "api",
      occurredAt: new Date("2026-12-17T12:00:00Z"),
    });
    expect(first.created).toBe(true);
    expect(first.transaction.currency).toBe("USD");

    const duplicate = await repos.transactions.insertIdempotent({
      sourceRef: "EXT-TX-9001",
      senderId: sender.id,
      receiverId: receiver.id,
      amount: "1250.50",
      currency: "USD",
      occurredAt: new Date("2026-12-17T12:00:00Z"),
    });
    expect(duplicate.created).toBe(false);
    expect(duplicate.transaction.id).toBe(first.transaction.id);

    // Self-transfer rejected by CHECK constraint
    await expect(
      repos.transactions.insertIdempotent({
        sourceRef: "EXT-TX-SELF",
        senderId: sender.id,
        receiverId: sender.id,
        amount: "100.00",
        currency: "USD",
        occurredAt: new Date("2026-12-17T12:01:00Z"),
      }),
    ).rejects.toThrow();

    // Non-positive amount rejected by CHECK constraint
    await expect(
      repos.transactions.insertIdempotent({
        sourceRef: "EXT-TX-ZERO",
        senderId: sender.id,
        receiverId: receiver.id,
        amount: "0",
        currency: "USD",
        occurredAt: new Date("2026-12-17T12:02:00Z"),
      }),
    ).rejects.toThrow();
  });

  it("persists assessments, alerts, cases, notes, and enforces append-only audit_events", async () => {
    const analyst = await repos.users.create({
      email: "reviewer@aegisflow.local",
      displayName: "Reviewer",
      passwordHash: "scrypt:1:2",
      role: "analyst",
    });
    const sender = await repos.accounts.create({
      externalRef: "ACC-A",
      displayName: "Account A",
    });
    const receiver = await repos.accounts.create({
      externalRef: "ACC-B",
      displayName: "Account B",
    });
    const { transaction } = await repos.transactions.insertIdempotent({
      sourceRef: "TX-1",
      senderId: sender.id,
      receiverId: receiver.id,
      amount: "9500.00",
      currency: "USD",
      occurredAt: new Date(),
    });

    const assessment = await repos.assessments.create({
      accountId: receiver.id,
      triggerTransactionId: transaction.id,
      score: 88,
      level: "high",
      ruleVersion: "v1.0.0",
      signals: { passThroughRatio: 0.92 },
      reasons: ["High pass-through ratio"],
      evidence: { transactionIds: [transaction.id] },
    });
    expect(assessment.score).toBe(88);

    const alert = await repos.alerts.create({
      alertCode: "AF-9001",
      accountId: receiver.id,
      assessmentId: assessment.id,
      severity: "high",
      patternCode: "rapid_pass_through",
      associatedAmount: "9500.00",
      currency: "USD",
    });
    await repos.alerts.linkTransaction(alert.id, transaction.id);

    const listedAlerts = await repos.alerts.list({ severity: "high", status: "needs_review" });
    expect(listedAlerts).toHaveLength(1);
    expect(listedAlerts[0].id).toBe(alert.id);

    const openCase = await repos.cases.create({ alertId: alert.id });
    expect(openCase.status).toBe("open");

    const assignedCase = await repos.cases.assign(openCase.id, analyst.id);
    expect(assignedCase?.status).toBe("in_review");
    expect(assignedCase?.assigneeId).toBe(analyst.id);

    const note = await repos.cases.addNote(openCase.id, analyst.id, "Verified counterparty links");
    expect(note.note).toBe("Verified counterparty links");
    expect(await repos.cases.listNotes(openCase.id)).toHaveLength(1);

    const closedCase = await repos.cases.close(openCase.id, "confirmed_suspicious");
    expect(closedCase?.status).toBe("closed");
    expect(closedCase?.disposition).toBe("confirmed_suspicious");
    expect(closedCase?.closedAt).toBeInstanceOf(Date);

    const audit = await repos.audit.append({
      actorId: analyst.id,
      actorLabel: analyst.email,
      action: "case.closed",
      entity: "case",
      entityId: openCase.id,
      reason: "Confirmed suspicious pattern",
      metadata: { disposition: "confirmed_suspicious" },
    });

    // Append-only trigger must reject UPDATE and DELETE
    await expect(
      db.query(`UPDATE audit_events SET action = 'tampered' WHERE id = $1`, [audit.id]),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db.query(`DELETE FROM audit_events WHERE id = $1`, [audit.id]),
    ).rejects.toThrow(/append-only/i);

    const summary = await repos.overview.getSummary();
    expect(summary.totalAccounts).toBe(2);
    expect(summary.totalTransactions).toBe(1);
    expect(summary.openAlerts).toBe(1);
    expect(summary.openCases).toBe(0);
    expect(summary.estimatedExposure).toBe(9500);
  });

  it("rolls back multi-step writes on error inside withTransaction", async () => {
    await expect(
      db.withTransaction(async (tx) => {
        const txAccounts = createRepositories(tx).accounts;
        await txAccounts.create({
          externalRef: "ROLLBACK-ACC",
          displayName: "Should Rollback",
        });
        throw new Error("Simulated failure");
      }),
    ).rejects.toThrow("Simulated failure");

    const found = await repos.accounts.findByExternalRef("ROLLBACK-ACC");
    expect(found).toBeNull();
  });
});
