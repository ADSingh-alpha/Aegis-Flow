import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword, hashTokenId, signAccessToken } from "../auth/security.js";
import type { AuthConfig } from "../config.js";
import { bootstrapAdmin } from "../db/bootstrap-admin.js";
import type { QueryResultLike } from "../db/types.js";
import type { CaseStatus, UserRole } from "../types.js";
import { MockPool } from "./mock-pool.js";

const TEST_AUTH_CONFIG: AuthConfig = {
  jwtSecret: "milestone-3-super-secret-jwt-key-32-plus-chars",
  jwtAccessTtlSeconds: 900,
  bcryptCost: 8,
  loginRateLimitMax: 5,
  loginRateLimitWindowMs: 60_000,
};

interface InMemoryUser {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface InMemorySession {
  id: string;
  user_id: string;
  token_id_hash: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

interface InMemoryCase {
  id: string;
  alert_id: string;
  alert_code: string;
  assigned_to: string | null;
  status: CaseStatus;
  disposition: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface InMemoryNote {
  id: string;
  case_id: string;
  author_id: string;
  note: string;
  created_at: string;
}

interface InMemoryAudit {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  occurred_at: string;
}

/**
 * Stateful in-memory PostgreSQL emulator for Milestone 3 Auth, RBAC, Case & Audit tests.
 */
async function createStatefulTestHarness() {
  const now = new Date().toISOString();
  const adminId = "10000000-0000-4000-8000-000000000001";
  const reviewerId = "10000000-0000-4000-8000-000000000002";
  const analystId = "10000000-0000-4000-8000-000000000003";
  const inactiveId = "10000000-0000-4000-8000-000000000004";
  const alertUuid = "33333333-3333-4333-8333-333333333001";

  const users: InMemoryUser[] = [
    {
      id: adminId,
      email: "admin@aegis-flow.local",
      password_hash: await hashPassword("AdminSecretPass123!", 8),
      role: "admin",
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: reviewerId,
      email: "reviewer@aegis-flow.local",
      password_hash: await hashPassword("ReviewerSecretPass123!", 8),
      role: "reviewer",
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: analystId,
      email: "analyst@aegis-flow.local",
      password_hash: await hashPassword("AnalystSecretPass123!", 8),
      role: "analyst",
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: inactiveId,
      email: "inactive@aegis-flow.local",
      password_hash: await hashPassword("InactiveSecretPass123!", 8),
      role: "analyst",
      is_active: false,
      created_at: now,
      updated_at: now,
    },
  ];

  const sessions: InMemorySession[] = [];
  const cases: InMemoryCase[] = [];
  const notes: InMemoryNote[] = [];
  const audits: InMemoryAudit[] = [];

  const pool = new MockPool((text, values): QueryResultLike => {
    // Users queries
    if (text.includes("FROM users") && text.includes("WHERE email = $1")) {
      const email = String(values?.[0]);
      const found = users.find((u) => u.email === email);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }
    if (text.includes("FROM users") && text.includes("WHERE id = $1")) {
      const id = String(values?.[0]);
      const found = users.find((u) => u.id === id);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }
    if (text.includes("FROM users") && text.includes("ORDER BY created_at")) {
      return { rows: [...users], rowCount: users.length };
    }
    if (text.startsWith("INSERT INTO users")) {
      const [id, email, password_hash, role, is_active] = values as [
        string,
        string,
        string,
        UserRole,
        boolean,
      ];
      if (users.some((u) => u.email === email)) {
        const err = new Error("duplicate key value") as Error & { code: string };
        err.code = "23505";
        throw err;
      }
      const created: InMemoryUser = {
        id,
        email,
        password_hash,
        role,
        is_active,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      users.push(created);
      return { rows: [created], rowCount: 1 };
    }
    if (text.includes("UPDATE users") && text.includes("SET role = $2")) {
      const [id, role] = values as [string, UserRole];
      const user = users.find((u) => u.id === id);
      if (!user) return { rows: [], rowCount: 0 };
      user.role = role;
      user.updated_at = new Date().toISOString();
      return { rows: [user], rowCount: 1 };
    }
    if (text.includes("UPDATE users") && text.includes("SET is_active = $2")) {
      const [id, isActive] = values as [string, boolean];
      const user = users.find((u) => u.id === id);
      if (!user) return { rows: [], rowCount: 0 };
      user.is_active = isActive;
      user.updated_at = new Date().toISOString();
      return { rows: [user], rowCount: 1 };
    }

    // Sessions queries
    if (text.startsWith("INSERT INTO auth_sessions")) {
      const [id, user_id, token_id_hash, expires_at] = values as [string, string, string, string];
      sessions.push({
        id,
        user_id,
        token_id_hash,
        expires_at,
        revoked_at: null,
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("FROM auth_sessions s") && text.includes("INNER JOIN users u")) {
      const hash = String(values?.[0]);
      const session = sessions.find(
        (s) =>
          s.token_id_hash === hash &&
          s.revoked_at === null &&
          Date.parse(s.expires_at) > Date.now(),
      );
      if (!session) return { rows: [], rowCount: 0 };
      const user = users.find((u) => u.id === session.user_id && u.is_active);
      if (!user) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            session_id: session.id,
            session_user_id: session.user_id,
            token_id_hash: session.token_id_hash,
            expires_at: session.expires_at,
            revoked_at: session.revoked_at,
            session_created_at: session.created_at,
            user_id: user.id,
            email: user.email,
            role: user.role,
            is_active: user.is_active,
            user_created_at: user.created_at,
            user_updated_at: user.updated_at,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes("UPDATE auth_sessions") && text.includes("WHERE token_id_hash = $1")) {
      const hash = String(values?.[0]);
      let count = 0;
      for (const s of sessions) {
        if (s.token_id_hash === hash && s.revoked_at === null) {
          s.revoked_at = new Date().toISOString();
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (text.includes("UPDATE auth_sessions") && text.includes("WHERE user_id = $1")) {
      const uid = String(values?.[0]);
      let count = 0;
      for (const s of sessions) {
        if (s.user_id === uid && s.revoked_at === null) {
          s.revoked_at = new Date().toISOString();
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }

    // Alerts lookup for case creation
    if (text.includes("FROM alerts") && text.includes("WHERE alert_code = $1")) {
      const identifier = String(values?.[0]);
      if (identifier === "AF-2084" || identifier === alertUuid) {
        return { rows: [{ id: alertUuid, alert_code: "AF-2084" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    // Cases queries
    if (text.startsWith("INSERT INTO cases")) {
      const [id, alert_id, assigned_to] = values as [string, string, string | null];
      const ts = new Date().toISOString();
      cases.push({
        id,
        alert_id,
        alert_code: "AF-2084",
        assigned_to,
        status: "needs_review",
        disposition: null,
        created_at: ts,
        updated_at: ts,
        resolved_at: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("FROM cases c") && text.includes("WHERE c.id = $1")) {
      const id = String(values?.[0]);
      const found = cases.find((c) => c.id === id);
      if (!found) return { rows: [], rowCount: 0 };
      const assignee = found.assigned_to ? users.find((u) => u.id === found.assigned_to) : null;
      return {
        rows: [{ ...found, assigned_to_email: assignee?.email ?? null }],
        rowCount: 1,
      };
    }
    if (text.includes("FROM cases c") && text.includes("ORDER BY c.created_at DESC")) {
      let filtered = [...cases];
      if (values && text.includes("c.status = $")) {
        const statusVal = values.find(
          (v) => v === "needs_review" || v === "investigating" || v === "resolved" || v === "dismissed",
        );
        if (statusVal) {
          filtered = filtered.filter((c) => c.status === statusVal);
        }
      }
      const mapped = filtered.map((c) => {
        const assignee = c.assigned_to ? users.find((u) => u.id === c.assigned_to) : null;
        return { ...c, assigned_to_email: assignee?.email ?? null };
      });
      return { rows: mapped, rowCount: mapped.length };
    }
    if (text.includes("UPDATE cases") && text.includes("SET assigned_to = $2")) {
      const [id, assignedTo] = values as [string, string];
      const found = cases.find((c) => c.id === id);
      if (found) {
        found.assigned_to = assignedTo;
        found.updated_at = new Date().toISOString();
      }
      return { rows: [], rowCount: found ? 1 : 0 };
    }
    if (text.includes("UPDATE cases") && text.includes("SET status = $2")) {
      const [id, nextStatus, disposition] = values as [string, CaseStatus, string | null];
      const found = cases.find((c) => c.id === id);
      if (found) {
        found.status = nextStatus;
        found.disposition = disposition;
        found.updated_at = new Date().toISOString();
        if (nextStatus === "resolved" || nextStatus === "dismissed") {
          found.resolved_at = new Date().toISOString();
        }
      }
      return { rows: [], rowCount: found ? 1 : 0 };
    }
    if (text.startsWith("UPDATE cases SET updated_at")) {
      const found = cases.find((c) => c.id === String(values?.[0]));
      if (found) found.updated_at = new Date().toISOString();
      return { rows: [], rowCount: found ? 1 : 0 };
    }

    // Case notes queries
    if (text.startsWith("INSERT INTO case_notes")) {
      const [id, case_id, author_id, note] = values as [string, string, string, string];
      notes.push({
        id,
        case_id,
        author_id,
        note,
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("FROM case_notes cn") && text.includes("WHERE cn.id = $1")) {
      const note = notes.find((n) => n.id === String(values?.[0]));
      if (!note) return { rows: [], rowCount: 0 };
      const author = users.find((u) => u.id === note.author_id)!;
      return {
        rows: [{ ...note, author_email: author.email, author_role: author.role }],
        rowCount: 1,
      };
    }
    if (text.includes("FROM case_notes cn") && text.includes("WHERE cn.case_id = $1")) {
      const matching = notes
        .filter((n) => n.case_id === String(values?.[0]))
        .map((n) => {
          const author = users.find((u) => u.id === n.author_id)!;
          return { ...n, author_email: author.email, author_role: author.role };
        });
      return { rows: matching, rowCount: matching.length };
    }

    // Audit queries
    if (text.startsWith("INSERT INTO audit_events")) {
      const [id, actor_id, action, entity_type, entity_id, detailsJson] = values as [
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      const entry: InMemoryAudit = {
        id,
        actor_id,
        action,
        entity_type,
        entity_id,
        details: JSON.parse(detailsJson),
        occurred_at: new Date().toISOString(),
      };
      audits.push(entry);
      return { rows: [entry], rowCount: 1 };
    }
    if (text.includes("FROM audit_events")) {
      return { rows: [...audits].reverse(), rowCount: audits.length };
    }

    return { rows: [], rowCount: 0 };
  });

  const app = createApp(pool, TEST_AUTH_CONFIG);

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(app).post("/api/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    return res.body.accessToken as string;
  }

  return {
    app,
    pool,
    users,
    sessions,
    cases,
    notes,
    audits,
    ids: { adminId, reviewerId, analystId, inactiveId, alertUuid },
    loginAs,
  };
}

describe("AUTHENTICATION & SESSION REVOCATION", () => {
  it("supports login, /api/auth/me, and database-backed logout revocation", async () => {
    const { app, sessions, loginAs } = await createStatefulTestHarness();

    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "analyst@aegis-flow.local", password: "AnalystSecretPass123!" });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.tokenType).toBe("Bearer");
    expect(loginRes.body.user.email).toBe("analyst@aegis-flow.local");
    expect(loginRes.body.user.passwordHash).toBeUndefined();
    expect(sessions).toHaveLength(1);

    const token = loginRes.body.accessToken as string;

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.role).toBe("analyst");

    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("Authorization", `Bearer ${token}`);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body).toEqual({ status: "logged_out" });
    expect(sessions[0]?.revoked_at).not.toBeNull();

    // Token must now be rejected after logout revocation
    const afterLogout = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(afterLogout.status).toBe(401);

    // Ensure loginAs helper works cleanly
    const reviewerToken = await loginAs("reviewer@aegis-flow.local", "ReviewerSecretPass123!");
    expect(typeof reviewerToken).toBe("string");
  });

  it("returns generic 401 for wrong password, unknown email, and inactive account", async () => {
    const { app } = await createStatefulTestHarness();

    const wrongPass = await request(app)
      .post("/api/auth/login")
      .send({ email: "analyst@aegis-flow.local", password: "WrongPassword999!" });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body).toEqual({ error: "Invalid credentials" });

    const unknownEmail = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@aegis-flow.local", password: "AnyPassword123!" });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual({ error: "Invalid credentials" });

    const inactive = await request(app)
      .post("/api/auth/login")
      .send({ email: "inactive@aegis-flow.local", password: "InactiveSecretPass123!" });
    expect(inactive.status).toBe(401);
    expect(inactive.body).toEqual({ error: "Invalid credentials" });
  });

  it("rejects expired JWT, invalid JWT signature, and missing Bearer token", async () => {
    const { app, sessions, ids } = await createStatefulTestHarness();
    const jti = randomUUID();
    sessions.push({
      id: randomUUID(),
      user_id: ids.analystId,
      token_id_hash: hashTokenId(jti),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      revoked_at: null,
      created_at: new Date().toISOString(),
    });

    const expiredToken = jwt.sign(
      { role: "analyst", exp: Math.floor(Date.now() / 1000) - 60 },
      TEST_AUTH_CONFIG.jwtSecret,
      { algorithm: "HS256", subject: ids.analystId, jwtid: jti },
    );

    const expiredRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    const tamperedToken = signAccessToken(
      { userId: ids.analystId, role: "admin", jti },
      { jwtSecret: "wrong-secret-key-at-least-32-characters-long", expiresInSeconds: 300 },
    );
    const badSigRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${tamperedToken}`);
    expect(badSigRes.status).toBe(401);

    const missingRes = await request(app).get("/api/auth/me");
    expect(missingRes.status).toBe(401);
  });

  it("enforces login rate limiting", async () => {
    const { app } = await createStatefulTestHarness();
    for (let i = 0; i < TEST_AUTH_CONFIG.loginRateLimitMax; i += 1) {
      const attempt = await request(app)
        .post("/api/auth/login")
        .send({ email: "analyst@aegis-flow.local", password: "WrongPassword123!" });
      expect(attempt.status).toBe(401);
    }

    const blocked = await request(app)
      .post("/api/auth/login")
      .send({ email: "analyst@aegis-flow.local", password: "AnalystSecretPass123!" });
    expect(blocked.status).toBe(429);
  });
});

describe("AUTHORIZATION (RBAC) & USER MANAGEMENT", () => {
  it("restricts user management and audit history strictly to admin and prevents privilege escalation", async () => {
    const { app, users, audits, ids, loginAs } = await createStatefulTestHarness();
    const analystToken = await loginAs("analyst@aegis-flow.local", "AnalystSecretPass123!");
    const reviewerToken = await loginAs("reviewer@aegis-flow.local", "ReviewerSecretPass123!");
    const adminToken = await loginAs("admin@aegis-flow.local", "AdminSecretPass123!");

    // Analyst & reviewer cannot manage users or view audit history
    const analystCreateUser = await request(app)
      .post("/api/users")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ email: "rogue@aegis-flow.local", password: "StrongPassword123!", role: "admin" });
    expect(analystCreateUser.status).toBe(403);

    const analystEscalateSelf = await request(app)
      .patch(`/api/users/${ids.analystId}/role`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ role: "admin" });
    expect(analystEscalateSelf.status).toBe(403);

    const reviewerListUsers = await request(app)
      .get("/api/users")
      .set("Authorization", `Bearer ${reviewerToken}`);
    expect(reviewerListUsers.status).toBe(403);

    const reviewerAudit = await request(app)
      .get("/api/audit-events")
      .set("Authorization", `Bearer ${reviewerToken}`);
    expect(reviewerAudit.status).toBe(403);

    // Admin creates user (no passwordHash returned, bcrypt hash stored, audit written)
    const createRes = await request(app)
      .post("/api/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ email: "new.analyst@aegis-flow.local", password: "NewAnalystPassword123!", role: "analyst" });
    expect(createRes.status).toBe(201);
    expect(createRes.body.user.email).toBe("new.analyst@aegis-flow.local");
    expect(createRes.body.user.passwordHash).toBeUndefined();

    const stored = users.find((u) => u.email === "new.analyst@aegis-flow.local");
    expect(stored?.password_hash.startsWith("$2")).toBe(true);

    // Admin promotes user role
    const roleRes = await request(app)
      .patch(`/api/users/${stored!.id}/role`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ role: "reviewer", reason: "Promotion to reviewer" });
    expect(roleRes.status).toBe(200);
    expect(roleRes.body.user.role).toBe("reviewer");

    // Deactivating user revokes active sessions and blocks further access
    const newUserToken = await loginAs("new.analyst@aegis-flow.local", "NewAnalystPassword123!");
    const deactivateRes = await request(app)
      .patch(`/api/users/${stored!.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false, reason: "Leave of absence" });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.user.isActive).toBe(false);

    const deactivatedMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${newUserToken}`);
    expect(deactivatedMe.status).toBe(401);

    // Admin can read audit history (and no delete endpoint exists)
    const auditRes = await request(app)
      .get("/api/audit-events")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.auditEvents.length).toBe(audits.length);
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["user.created", "user.role_updated", "user.deactivated"]),
    );

    const deleteAudit = await request(app)
      .delete("/api/audit-events")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(deleteAudit.status).toBe(404);
  });

  it("bootstraps initial admin strictly from env variables without default password", async () => {
    const { pool, users, audits } = await createStatefulTestHarness();

    await expect(bootstrapAdmin(pool, {})).rejects.toThrow(/Invalid admin bootstrap configuration/);

    const created = await bootstrapAdmin(pool, {
      ADMIN_EMAIL: "bootstrap.admin@aegis-flow.local",
      ADMIN_PASSWORD: "BootstrapAdminStrong123!",
      BCRYPT_COST: "8",
    });
    expect(created.created).toBe(true);
    expect(users.some((u) => u.email === "bootstrap.admin@aegis-flow.local" && u.role === "admin")).toBe(true);
    expect(audits.some((a) => a.action === "user.admin_bootstrapped")).toBe(true);

    // Idempotent second run
    const second = await bootstrapAdmin(pool, {
      ADMIN_EMAIL: "bootstrap.admin@aegis-flow.local",
      ADMIN_PASSWORD: "BootstrapAdminStrong123!",
      BCRYPT_COST: "8",
    });
    expect(second.created).toBe(false);
  });
});

describe("ADVISORY CASE MANAGEMENT & WORKFLOW TRANSITIONS", () => {
  it("enforces case creation, assignment, notes, valid/invalid transitions, resolution, dismissal & audit events", async () => {
    const { app, audits, ids, loginAs } = await createStatefulTestHarness();
    const analystToken = await loginAs("analyst@aegis-flow.local", "AnalystSecretPass123!");
    const reviewerToken = await loginAs("reviewer@aegis-flow.local", "ReviewerSecretPass123!");

    // 1. Analyst creates case linked to alert AF-2084 with initial note
    const createRes = await request(app)
      .post("/api/cases")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ alertId: "AF-2084", note: "Initial pass-through review started." });
    expect(createRes.status).toBe(201);
    expect(createRes.body.case.status).toBe("needs_review");
    expect(createRes.body.case.alertCode).toBe("AF-2084");

    const caseId = createRes.body.case.id as string;

    // 2. Analyst cannot assign cases (reviewer/admin only)
    const analystAssign = await request(app)
      .patch(`/api/cases/${caseId}/assign`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ assignedTo: ids.analystId });
    expect(analystAssign.status).toBe(403);

    // 3. Reviewer assigns case to analyst
    const assignRes = await request(app)
      .patch(`/api/cases/${caseId}/assign`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ assignedTo: ids.analystId, reason: "Primary analyst triage" });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.case.assignedTo).toBe(ids.analystId);

    // 4. Invalid direct transition needs_review -> resolved is rejected
    const invalidTransition = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ status: "resolved", disposition: "premature" });
    expect(invalidTransition.status).toBe(400);
    expect(invalidTransition.body.error).toContain("Invalid case status transition");

    // 5. Analyst transitions needs_review -> investigating and adds note
    const startInv = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ status: "investigating" });
    expect(startInv.status).toBe(200);
    expect(startInv.body.case.status).toBe("investigating");

    const addNoteRes = await request(app)
      .post(`/api/cases/${caseId}/notes`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ note: "Verified 3 rapid outbound hops within 12 seconds." });
    expect(addNoteRes.status).toBe(201);
    expect(addNoteRes.body.note.authorId).toBe(ids.analystId);

    const listNotesRes = await request(app)
      .get(`/api/cases/${caseId}/notes`)
      .set("Authorization", `Bearer ${analystToken}`);
    expect(listNotesRes.status).toBe(200);
    expect(listNotesRes.body.notes).toHaveLength(2);

    // 6. Analyst cannot resolve or dismiss (reviewer/admin only)
    const analystResolve = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ status: "resolved", disposition: "escalated_for_sar" });
    expect(analystResolve.status).toBe(403);

    // 7. Reviewer cannot resolve without disposition
    const missingDisposition = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ status: "resolved" });
    expect(missingDisposition.status).toBe(400);

    // 8. Reviewer resolves case with disposition & resolvedAt timestamp
    const resolveRes = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({
        status: "resolved",
        disposition: "Confirmed pass-through pattern; referred for human compliance action.",
      });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.case.status).toBe("resolved");
    expect(resolveRes.body.case.resolvedAt).not.toBeNull();

    // 9. Cannot transition out of terminal resolved state
    const postResolve = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ status: "dismissed", disposition: "duplicate" });
    expect(postResolve.status).toBe(400);

    // 10. Create second case and test dismissal + filtering/pagination
    const case2Res = await request(app)
      .post("/api/cases")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ alertId: "AF-2084" });
    const case2Id = case2Res.body.case.id as string;

    await request(app)
      .patch(`/api/cases/${case2Id}/status`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ status: "investigating" });

    const dismissRes = await request(app)
      .patch(`/api/cases/${case2Id}/status`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ status: "dismissed", disposition: "False positive: known payroll batch" });
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.case.status).toBe("dismissed");

    const filterRes = await request(app)
      .get("/api/cases?status=resolved&limit=10&offset=0")
      .set("Authorization", `Bearer ${analystToken}`);
    expect(filterRes.status).toBe(200);
    expect(filterRes.body.cases).toHaveLength(1);
    expect(filterRes.body.cases[0].id).toBe(caseId);

    // Verify full append-only audit trail
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "case.created",
        "case.assigned",
        "case.status_updated",
        "case.note_added",
        "case.resolved",
        "case.dismissed",
      ]),
    );
  });
});
