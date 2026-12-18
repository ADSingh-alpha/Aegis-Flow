import { Pool } from "pg";
import { parseDatabaseConfig, type DatabaseConfig } from "../config.js";
import type { PoolClientLike, PoolLike, QueryExecutor } from "./types.js";

/**
 * Creates a configured PostgreSQL connection pool using parameterized queries.
 */
export function createPool(dbConfig: DatabaseConfig = parseDatabaseConfig()): Pool {
  return new Pool({
    connectionString: dbConfig.connectionString,
    max: dbConfig.max,
    idleTimeoutMillis: dbConfig.idleTimeoutMillis,
    connectionTimeoutMillis: dbConfig.connectionTimeoutMillis,
  });
}

/**
 * Runs a lightweight readiness check against PostgreSQL.
 */
export async function checkDatabaseReadiness(executor: QueryExecutor): Promise<boolean> {
  try {
    await executor.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

/**
 * Executes a callback inside an explicit PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
export async function withTransaction<T>(
  pool: PoolLike,
  fn: (client: PoolClientLike) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original failure if ROLLBACK also errors
    }
    throw error;
  } finally {
    client.release();
  }
}
