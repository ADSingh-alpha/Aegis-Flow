import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { runMigrations } from "../../src/db/migrate.js";
import type { DbPool } from "../../src/db/types.js";
import { invokeApp } from "../helpers/http-test.js";
import { createTestDb } from "../helpers/test-db.js";

describe("Health and readiness endpoints", () => {
  let db: DbPool | null = null;

  afterEach(async () => {
    if (db) {
      await db.end();
      db = null;
    }
  });

  it("returns 200 on /api/health and 503 on /api/ready when database is unconfigured", async () => {
    const app = createApp({ db: null });

    const health = await invokeApp(app, "/api/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    expect(health.body.databaseConfigured).toBe(false);

    const ready = await invokeApp(app, "/api/ready");
    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe("not_ready");
    expect(ready.body.database).toBe("unconfigured");
  });

  it("returns 200 on /api/ready when database is connected and migrated", async () => {
    db = await createTestDb();
    await runMigrations(db);
    const app = createApp({ db });

    const health = await invokeApp(app, "/api/health");
    expect(health.status).toBe(200);
    expect(health.body.databaseConfigured).toBe(true);

    const ready = await invokeApp(app, "/api/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe("ready");
    expect(ready.body.database).toBe("connected");
    expect(ready.body.migrationsApplied).toBe(1);
  });
});
