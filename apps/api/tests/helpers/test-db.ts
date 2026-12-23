import { PGlite } from "@electric-sql/pglite";
import type { DbClient, DbPool, DbReadiness, QueryResult } from "../../src/db/types.js";

function createPgliteClient(pgLite: PGlite): DbClient {
  return {
    async query<T = Record<string, unknown>>(
      text: string,
      params: readonly unknown[] = [],
    ): Promise<QueryResult<T>> {
      if (params.length === 0) {
        const trimmed = text.trim();
        // Multi-statement DDL scripts (such as SQL migrations) use exec() in PGlite.
        if (trimmed.includes(";\n") || trimmed.includes("CREATE TYPE") || trimmed.includes("CREATE TRIGGER")) {
          const results = await pgLite.exec(text);
          const last = results[results.length - 1];
          return {
            rows: (last?.rows ?? []) as T[],
            rowCount: last?.affectedRows ?? last?.rows.length ?? 0,
          };
        }
      }

      const result = await pgLite.query<T>(text, params as unknown[]);
      return {
        rows: result.rows,
        rowCount: result.rows.length > 0 ? result.rows.length : (result.affectedRows ?? 0),
      };
    },
  };
}

export async function createTestDb(): Promise<DbPool> {
  const pgLite = new PGlite();
  const client = createPgliteClient(pgLite);

  return {
    query: client.query,

    async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      return pgLite.transaction(async (tx) => {
        const txClient: DbClient = {
          async query<R = Record<string, unknown>>(
            text: string,
            params: readonly unknown[] = [],
          ): Promise<QueryResult<R>> {
            if (params.length === 0) {
              const trimmed = text.trim();
              if (trimmed.includes(";\n") || trimmed.includes("CREATE TYPE") || trimmed.includes("CREATE TRIGGER")) {
                const results = await tx.exec(text);
                const last = results[results.length - 1];
                return {
                  rows: (last?.rows ?? []) as R[],
                  rowCount: last?.affectedRows ?? last?.rows.length ?? 0,
                };
              }
            }
            const result = await tx.query<R>(text, params as unknown[]);
            return {
              rows: result.rows,
              rowCount: result.rows.length > 0 ? result.rows.length : (result.affectedRows ?? 0),
            };
          },
        };
        return fn(txClient);
      });
    },

    async checkReadiness(): Promise<DbReadiness> {
      const started = performance.now();
      try {
        await pgLite.query("SELECT 1 AS ok");
        const tableRes = await pgLite.query<{ exists: boolean }>(
          `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`,
        );
        let migrationsApplied = 0;
        if (tableRes.rows[0]?.exists) {
          const countRes = await pgLite.query<{ count: string }>(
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
      await pgLite.close();
    },
  };
}
