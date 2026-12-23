import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { hashPassword } from "../auth/security.js";
import { createPool, withTransaction } from "./pool.js";
import type { PoolLike } from "./types.js";

const bootstrapEnvSchema = z.object({
  ADMIN_EMAIL: z.string().trim().email("ADMIN_EMAIL must be a valid email address"),
  ADMIN_PASSWORD: z
    .string()
    .min(12, "ADMIN_PASSWORD must be at least 12 characters"),
  BCRYPT_COST: z.coerce.number().int().min(8).max(14).default(10),
});

export interface BootstrapAdminResult {
  created: boolean;
  email: string;
  userId: string;
}

/**
 * Creates the initial administrator account from environment variables without using any default password.
 */
export async function bootstrapAdmin(
  pool: PoolLike,
  env: NodeJS.ProcessEnv = process.env,
): Promise<BootstrapAdminResult> {
  const parsed = bootstrapEnvSchema.safeParse({
    ADMIN_EMAIL: env.ADMIN_EMAIL,
    ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    BCRYPT_COST: env.BCRYPT_COST || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid admin bootstrap configuration: ${issues}`);
  }

  const email = parsed.data.ADMIN_EMAIL.toLowerCase();
  const passwordHash = await hashPassword(parsed.data.ADMIN_PASSWORD, parsed.data.BCRYPT_COST);

  return withTransaction(pool, async (client) => {
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM users WHERE email = $1 LIMIT 1",
      [email],
    );

    if (existing.rows[0]) {
      return {
        created: false,
        email,
        userId: existing.rows[0].id,
      };
    }

    const userId = randomUUID();
    await client.query(
      `INSERT INTO users (id, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, email, passwordHash, "admin", true],
    );

    await client.query(
      `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        randomUUID(),
        "cli:admin-bootstrap",
        "user.admin_bootstrapped",
        "user",
        userId,
        JSON.stringify({ email, role: "admin" }),
      ],
    );

    return {
      created: true,
      email,
      userId,
    };
  });
}

async function main(): Promise<void> {
  const pool = createPool();
  try {
    const result = await bootstrapAdmin(pool);
    console.log(
      result.created
        ? `[api-next] Bootstrapped admin user (${result.email}, id=${result.userId}).`
        : `[api-next] Admin user already exists (${result.email}, id=${result.userId}).`,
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
    console.error("[api-next] Admin bootstrap failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
