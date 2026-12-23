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

async function login(
  app: Express,
  email: string,
): Promise<{ token: string; userId: string }> {
  const res = await invokeApp(app, "/api/auth/login", {
    method: "POST",
    body: { email, password: "TestPass!2026" },
  });
  expect(res.status).toBe(200);
  return {
    token: String(res.body.token),
    userId: String((res.body.user as Record<string, unknown>).id),
  };
}

describe("M4 Alerts, Casework, Overview, and Audit Trail", () => {
  let db: DbPool;
  let app: Express;
  let analyst: { token: string; userId: string };
  let viewer: { token: string; userId: string };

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
    analyst = await login(app, "analyst@aegisflow.local");
    viewer = await login(app, "viewer@aegisflow.local");
  });

  afterAll(async () => {
    await db.end();
  });

  it("enforces auth and RBAC on alerts, cases, overview, and audit endpoints", async () => {
    expect((await invokeApp(app, "/api/alerts")).status).toBe(401);
    expect((await invokeApp(app, "/api/overview")).status).toBe(401);
    expect((await invokeApp(app, "/api/audit-events")).status).toBe(401);

    // Viewer can read alerts, overview, audit events
    expect(
      (await invokeApp(app, "/api/alerts", { headers: { Authorization: `Bearer ${viewer.token}` } })).status,
    ).toBe(200);
    expect(
      (await invokeApp(app, "/api/overview", { headers: { Authorization: `Bearer ${viewer.token}` } })).status,
    ).toBe(200);
    expect(
      (await invokeApp(app, "/api/audit-events", { headers: { Authorization: `Bearer ${viewer.token}` } })).status,
    ).toBe(200);

    // Viewer cannot mutate alerts or cases
    const alertsRes = await invokeApp(app, "/api/alerts", {
      headers: { Authorization: `Bearer ${viewer.token}` },
    });
    const firstAlert = (alertsRes.body.items as Array<Record<string, unknown>>)[0];

    const viewerPatch = await invokeApp(app, `/api/alerts/${firstAlert.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${viewer.token}` },
      body: { status: "investigating" },
    });
    expect(viewerPatch.status).toBe(403);

    const viewerCase = await invokeApp(app, "/api/cases", {
      method: "POST",
      headers: { Authorization: `Bearer ${viewer.token}` },
      body: { alertId: firstAlert.id },
    });
    expect(viewerCase.status).toBe(403);
  });

  it("filters, sorts, paginates alerts and enforces alert status transitions", async () => {
    const filtered = await invokeApp(
      app,
      "/api/alerts?severity=critical&sortBy=risk_score&sortOrder=desc&limit=1&offset=0",
      { headers: { Authorization: `Bearer ${analyst.token}` } },
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(1);
    const items = filtered.body.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0].alertCode).toBe("AF-2084");
    expect(items[0].accountExternalRef).toBe("AC-29017");
    expect(items[0].riskScore).toBe(95);

    const alertId = String(items[0].id);

    // Alert details include assessment, linked transactions, account
    const detail = await invokeApp(app, `/api/alerts/${alertId}`, {
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    expect(detail.status).toBe(200);
    expect((detail.body.transactions as unknown[]).length).toBe(2);
    expect((detail.body.assessment as Record<string, unknown>).ruleVersion).toBe("seed-v0");

    // Resolving without a reason -> 400 validation error
    const missingReason = await invokeApp(app, `/api/alerts/${alertId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { status: "resolved" },
    });
    expect(missingReason.status).toBe(400);

    // Legacy /investigate endpoint transitions needs_review -> investigating
    const invRes = await invokeApp(app, `/api/alerts/${alertId}/investigate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    expect(invRes.status).toBe(200);
    expect((invRes.body.alert as Record<string, unknown>).status).toBe("investigating");

    // Redundant investigating -> investigating rejected with 409
    const redundant = await invokeApp(app, `/api/alerts/${alertId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { status: "investigating" },
    });
    expect(redundant.status).toBe(409);

    // Valid transition investigating -> resolved with reason
    const resolved = await invokeApp(app, `/api/alerts/${alertId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { status: "resolved", reason: "Verified and escalated to compliance team" },
    });
    expect(resolved.status).toBe(200);
    expect((resolved.body.alert as Record<string, unknown>).status).toBe("resolved");
  });

  it("executes full casework lifecycle: open, assign, notes, close with disposition, alert sync, and audit trail", async () => {
    // Pick AF-2084 (needs_review, no existing case)
    const alertsRes = await invokeApp(app, "/api/alerts?status=needs_review", {
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    const alertId = String((alertsRes.body.items as Array<Record<string, unknown>>)[0].id);

    // Assigning to a viewer is rejected
    const badCase = await invokeApp(app, "/api/cases", {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { alertId, assigneeId: viewer.userId },
    });
    expect(badCase.status).toBe(400);

    // Open unassigned case with an initial note -> alert moves to investigating
    const createdCaseRes = await invokeApp(app, "/api/cases", {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: {
        alertId,
        initialNote: "Opening case after rapid pass-through flag",
      },
    });
    expect(createdCaseRes.status).toBe(201);
    const createdCase = createdCaseRes.body.case as Record<string, unknown>;
    expect(createdCase.status).toBe("open");
    const caseId = String(createdCase.id);

    // Duplicate case for same alert -> 409
    const dupCase = await invokeApp(app, "/api/cases", {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { alertId },
    });
    expect(dupCase.status).toBe(409);

    // Assign to analyst -> open transitions to in_review
    const assignedRes = await invokeApp(app, `/api/cases/${caseId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { assigneeId: analyst.userId, reason: "Triaged to lead analyst" },
    });
    expect(assignedRes.status).toBe(200);
    expect((assignedRes.body.case as Record<string, unknown>).status).toBe("in_review");
    expect((assignedRes.body.case as Record<string, unknown>).assigneeId).toBe(analyst.userId);

    // Add follow-up note
    const noteRes = await invokeApp(app, `/api/cases/${caseId}/notes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { note: "Counterparty hop confirmed within 45s window." },
    });
    expect(noteRes.status).toBe(201);

    // Close case with disposition=confirmed_suspicious -> linked alert transitions to resolved
    const closeRes = await invokeApp(app, `/api/cases/${caseId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: {
        status: "closed",
        disposition: "confirmed_suspicious",
        reason: "Confirmed rapid pass-through layering pattern",
      },
    });
    expect(closeRes.status).toBe(200);
    const closedCase = closeRes.body.case as Record<string, unknown>;
    expect(closedCase.status).toBe("closed");
    expect(closedCase.disposition).toBe("confirmed_suspicious");
    expect(closedCase.closedAt).toBeTruthy();

    // Closed case blocks further notes
    const closedNoteRes = await invokeApp(app, `/api/cases/${caseId}/notes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${analyst.token}` },
      body: { note: "Should be rejected" },
    });
    expect(closedNoteRes.status).toBe(409);

    // Alert is now resolved
    const alertAfterClose = await invokeApp(app, `/api/alerts/${alertId}`, {
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    expect((alertAfterClose.body.alert as Record<string, unknown>).status).toBe("resolved");
    expect((alertAfterClose.body.notes as unknown[]).length).toBe(2);

    // Audit trail captured every lifecycle event
    const auditRes = await invokeApp(app, `/api/audit-events?entity=case&entityId=${caseId}`, {
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    expect(auditRes.status).toBe(200);
    const actions = (auditRes.body.items as Array<Record<string, unknown>>).map((e) => e.action);
    expect(actions).toContain("case.created");
    expect(actions).toContain("case.assigned");
    expect(actions).toContain("case.note_added");
    expect(actions).toContain("case.closed");

    // Overview reflects DB aggregates after closure (1 open alert AF-2083, 1 open case, 1 closed case)
    const overviewRes = await invokeApp(app, "/api/overview", {
      headers: { Authorization: `Bearer ${analyst.token}` },
    });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.totalAccounts).toBe(6);
    expect(overviewRes.body.totalTransactions).toBe(4);
    expect(overviewRes.body.totalAlerts).toBe(2);
    expect(overviewRes.body.openAlerts).toBe(1);
    expect(overviewRes.body.openCases).toBe(1);
    expect(overviewRes.body.closedCases).toBe(1);
    expect(overviewRes.body.estimatedExposure).toBe(18100);
    expect((overviewRes.body.patternBreakdown as unknown[]).length).toBe(2);
  });
});
