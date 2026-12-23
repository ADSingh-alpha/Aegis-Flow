import { loadEnv } from "../config/env.js";
import { createPgPool } from "./pool.js";
import { seedDatabase } from "./seed.js";

async function main(): Promise<void> {
  const env = loadEnv();
  const pool = createPgPool(env);
  if (!pool) {
    throw new Error("DATABASE_URL is required to seed the database.");
  }

  try {
    const result = await seedDatabase(pool);
    console.log(
      `Seed complete: users=${result.usersSeeded}, accounts=${result.accountsSeeded}, transactions=${result.transactionsSeeded}, alerts=${result.alertsSeeded}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Database seed failed:", error);
  process.exitCode = 1;
});
