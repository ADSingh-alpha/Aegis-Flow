import { createApp } from "./app.js";
import { parseAuthConfig, parseConfig, parseDatabaseConfig } from "./config.js";
import { createPool } from "./db/pool.js";

const serverConfig = parseConfig();
const dbConfig = parseDatabaseConfig();
const authConfig = parseAuthConfig();

const pool = createPool(dbConfig);
const app = createApp(pool, authConfig);

const server = app.listen(serverConfig.port, () => {
  console.log(`Aegis Flow API-Next listening on http://localhost:${serverConfig.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[api-next] Received ${signal}, shutting down...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
