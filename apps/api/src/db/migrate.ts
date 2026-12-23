import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DbPool } from "./types.js";

export interface MigrationSummary {
  applied: string[];
  skipped: string[];
}

export function resolveDefaultMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "../../../../database/migrations");
}

function sha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export async function runMigrations(
  db: DbPool,
  migrationsDir: string = resolveDefaultMigrationsDir(),
): Promise<MigrationSummary> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    const fullPath = path.join(migrationsDir, filename);
    const sql = await fs.readFile(fullPath, "utf8");
    const checksum = sha256(sql);

    const existing = await db.query<{ checksum: string }>(
      `SELECT checksum FROM schema_migrations WHERE version = $1`,
      [filename],
    );

    if (existing.rowCount > 0) {
      if (existing.rows[0].checksum !== checksum) {
        throw new Error(
          `Migration checksum mismatch for ${filename}. Do not edit already-applied migrations.`,
        );
      }
      skipped.push(filename);
      continue;
    }

    await db.withTransaction(async (tx) => {
      await tx.query(sql);
      await tx.query(
        `INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)`,
        [filename, checksum],
      );
    });
    applied.push(filename);
  }

  return { applied, skipped };
}
