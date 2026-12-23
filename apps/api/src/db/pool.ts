import pg from "pg";
import type { AppEnv } from "../config/env.js";
import type { DbClient, DbPool, DbReadiness, QueryResult } from "./types.js";

const { Pool } = pg;

function wrapClient(client: pg.PoolClient | pg.Pool): DbClient {
  return {
    async query<T = Record<string, unknown>>(
      text: string,
      params: readonly unknown[] = [],
    ): Promise<QueryResult<T>> {
      const result = await client.query(text, params as unknown[]);
      return {
        rows: result.rows as T[],
        rowCount: result.rowCount ?? result.rows.length,
      };
    },
  };
}

export function createPgPool(env: AppEnv): DbPool | null {
  if (!env.DATABASE_URL) {
    return null;
  }

  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    ssl: env.DB_SSL ? { rejectUnauthorized: false } : undefined,
  });

  const rootClient = wrapClient(pool);

  return {
    query: rootClient.query,

    async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrapClient(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async checkReadiness(): Promise<DbReadiness> {
      const started = performance.now();
      try {
        await pool.query("SELECT 1 AS ok");
        const tableRes = await pool.query<{ exists: boolean }>(
          `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`,
        );
        let migrationsApplied = 0;
        if (tableRes.rows[0]?.exists) {
          const countRes = await pool.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM schema_migrations`,
          );
          migrationsApplied = Number(countRes.rows[0]?.count ?? 0);
        }
        return {
          ok: true,
          database: "connected",
          migrationsApplied,
          latencyMs: Math.round(performance.now() - started),
        };
      } catch (error) {
        return {
          ok: false,
          database: "disconnected",
          migrationsApplied: 0,
          latencyMs: Math.round(performance.now() - started),
          error: error instanceof Error ? error.message : "Unknown database error",
        };
      }
    },

    async end(): Promise<void> {
      await pool.end();
    },
  };
}
