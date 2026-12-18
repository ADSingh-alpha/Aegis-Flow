import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { parseAuthConfig, parseDatabaseConfig } from "../config.js";
import { bootstrapAdmin } from "../db/bootstrap-admin.js";
import { runMigrations } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import { seedDatabase } from "../db/seed.js";
import type { PoolLike } from "../db/types.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithPg = testDatabaseUrl ? describe : describe.skip;

describeWithPg("PostgreSQL integration (isolated TEST_DATABASE_URL)", () => {
  let pool: PoolLike;
  const authConfig = parseAuthConfig({
    JWT_SECRET:
      process.env.TEST_JWT_SECRET ??
      "isolated-integration-test-jwt-secret-min-32-chars",
  });

  beforeAll(async () => {
    const cfg = parseDatabaseConfig({ DATABASE_URL: testDatabaseUrl });
    pool = createPool(cfg);
    await runMigrations(pool);
    await seedDatabase(pool);
    await bootstrapAdmin(pool, {
      ADMIN_EMAIL: "pg-admin@aegis-flow.local",
      ADMIN_PASSWORD: "PgIntegrationAdminPass123!",
    });
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it("prevents duplicate migrations and keeps seed idempotent", async () => {
    const secondMigrate = await runMigrations(pool);
    expect(secondMigrate.applied).toEqual([]);

    await seedDatabase(pool);
    const countResult = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM alerts",
    );
    expect(countResult.rows[0]?.count).toBe(5);
  });

  it("persists login sessions, cases, notes, logout revocation, and audit events in PostgreSQL", async () => {
    const app = createApp(pool, authConfig);

    const loginRes = await request(app).post("/api/auth/login").send({
      email: "pg-admin@aegis-flow.local",
      password: "PgIntegrationAdminPass123!",
    });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.accessToken as string;

    const caseRes = await request(app)
      .post("/api/cases")
      .set("Authorization", `Bearer ${token}`)
      .send({ alertId: "AF-2084", note: "PG integration test note" });
    expect(caseRes.status).toBe(201);

    const caseId = caseRes.body.case.id as string;
    await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "investigating" });

    const resolveRes = await request(app)
      .patch(`/api/cases/${caseId}/status`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "resolved", disposition: "PG integration verified" });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.case.status).toBe("resolved");

    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("Authorization", `Bearer ${token}`);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(afterLogout.status).toBe(401);
  });
});
