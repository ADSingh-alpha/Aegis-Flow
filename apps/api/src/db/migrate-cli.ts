import { loadEnv } from "../config/env.js";
import { runMigrations } from "./migrate.js";
import { createPgPool } from "./pool.js";

async function main(): Promise<void> {
  const env = loadEnv();
  const pool = createPgPool(env);
  if (!pool) {
    throw new Error("DATABASE_URL is required to run database migrations.");
  }

  try {
    const summary = await runMigrations(pool);
    console.log(
      `Migrations complete. Applied: [${summary.applied.join(", ")}], Skipped: [${summary.skipped.join(", ")}]`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error);
  process.exitCode = 1;
});
