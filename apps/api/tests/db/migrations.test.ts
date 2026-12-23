import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import { seedDatabase } from "../../src/db/seed.js";
import type { DbPool } from "../../src/db/types.js";
import { createTestDb } from "../helpers/test-db.js";

describe("Database migrations and seed", () => {
  let db: DbPool | null = null;

  afterEach(async () => {
    if (db) {
      await db.end();
      db = null;
    }
  });

  it("applies initial migration idempotently and verifies schema tables and indexes", async () => {
    db = await createTestDb();

    const first = await runMigrations(db);
    expect(first.applied).toEqual(["001_initial_schema.sql"]);
    expect(first.skipped).toEqual([]);

    const second = await runMigrations(db);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(["001_initial_schema.sql"]);

    const tables = await db.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'
       ORDER BY tablename ASC`,
    );
    expect(tables.rows.map((r) => r.tablename)).toEqual([
      "accounts",
      "alert_transactions",
      "alerts",
      "audit_events",
      "case_notes",
      "cases",
      "risk_assessments",
      "schema_migrations",
      "transactions",
      "users",
    ]);

    const indexes = await db.query<{ indexname: string }>(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'transactions'`,
    );
    const indexNames = indexes.rows.map((r) => r.indexname);
    expect(indexNames).toContain("transactions_sender_occurred_idx");
    expect(indexNames).toContain("transactions_receiver_occurred_idx");
    expect(indexNames).toContain("transactions_occurred_idx");

    const readiness = await db.checkReadiness();
    expect(readiness.ok).toBe(true);
    expect(readiness.database).toBe("connected");
    expect(readiness.migrationsApplied).toBe(1);
  });

  it("rejects modified migration files via checksum check", async () => {
    db = await createTestDb();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aegis-mig-"));
    try {
      const migFile = path.join(tmpDir, "001_test.sql");
      await fs.writeFile(migFile, "CREATE TABLE test_t (id INT PRIMARY KEY);", "utf8");
      await runMigrations(db, tmpDir);

      await fs.writeFile(migFile, "CREATE TABLE test_t (id INT PRIMARY KEY, name TEXT);", "utf8");
      await expect(runMigrations(db, tmpDir)).rejects.toThrow(/checksum mismatch/i);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("seeds synthetic baseline data idempotently", async () => {
    db = await createTestDb();
    await runMigrations(db);

    const firstSeed = await seedDatabase(db, "TestSeedPass!1");
    expect(firstSeed).toEqual({
      usersSeeded: 3,
      accountsSeeded: 6,
      transactionsSeeded: 4,
      alertsSeeded: 2,
    });

    const secondSeed = await seedDatabase(db, "TestSeedPass!1");
    expect(secondSeed).toEqual({
      usersSeeded: 0,
      accountsSeeded: 0,
      transactionsSeeded: 0,
      alertsSeeded: 0,
    });
  });
});
