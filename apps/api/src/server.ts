import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPgPool } from "./db/pool.js";

const env = loadEnv();
const db = createPgPool(env);
const app = createApp({
  db,
  authConfig: {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    bcryptRounds: env.BCRYPT_ROUNDS,
  },
});

const server = app.listen(env.API_PORT, () => {
  console.log(`Aegis Flow API listening on http://localhost:${env.API_PORT}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    try {
      if (db) {
        await db.end();
      }
      process.exit(0);
    } catch (error) {
      console.error("Error during database shutdown:", error);
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
