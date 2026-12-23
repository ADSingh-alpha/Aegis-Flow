import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool, withTransaction } from "./pool.js";
import type { PoolLike } from "./types.js";

export interface MigrationRecord {
  version: string;
  name: string;
}

export interface MigrationSummary {
  applied: MigrationRecord[];
  skipped: MigrationRecord[];
}

const CREATE_SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

/**
 * Resolves the default migrations directory inside apps/api-next/migrations.
 */
export function getDefaultMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "../../migrations");
}

function parseMigrationFilename(filename: string): MigrationRecord | null {
  const match = /^(\d+)_(.+)\.sql$/.exec(filename);
  if (!match) return null;
  return {
    version: match[1],
    name: filename,
  };
}

/**
 * Runs pending SQL migrations in deterministic filename order, preventing duplicate execution.
 */
export async function runMigrations(
  pool: PoolLike,
  migrationsDir: string = getDefaultMigrationsDir(),
): Promise<MigrationSummary> {
  await pool.query(CREATE_SCHEMA_MIGRATIONS_SQL);

  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const migrationFiles = entries
    .filter((entry) => entry.isFile())
    .map((entry) => parseMigrationFilename(entry.name))
    .filter((item): item is MigrationRecord => item !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  const appliedResult = await pool.query<{ version: string }>(
    "SELECT version FROM schema_migrations ORDER BY version ASC",
  );
  const appliedVersions = new Set(appliedResult.rows.map((row) => row.version));

  const applied: MigrationRecord[] = [];
  const skipped: MigrationRecord[] = [];

  for (const migration of migrationFiles) {
    if (appliedVersions.has(migration.version)) {
      skipped.push(migration);
      continue;
    }

    const sqlPath = path.join(migrationsDir, migration.name);
    const sql = await readFile(sqlPath, "utf8");

    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)",
        [migration.version, migration.name],
      );
    });

    applied.push(migration);
    appliedVersions.add(migration.version);
  }

  return { applied, skipped };
}

async function main(): Promise<void> {
  const pool = createPool();
  try {
    const summary = await runMigrations(pool);
    console.log(
      `[api-next] Migrations complete: ${summary.applied.length} applied, ${summary.skipped.length} skipped.`,
    );
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error("[api-next] Migration failed:", error);
    process.exitCode = 1;
  });
}
