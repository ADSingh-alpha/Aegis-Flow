import { randomUUID } from "node:crypto";
import { withTransaction } from "../db/pool.js";
import type { PoolLike, QueryExecutor } from "../db/types.js";
import type { UserAuthRecord, UserPublicRecord, UserRole } from "../types.js";
import { AuditRepository } from "./audit-repository.js";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapPublicUser(row: Omit<UserRow, "password_hash">): UserPublicRecord {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    isActive: row.is_active,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapAuthUser(row: UserRow): UserAuthRecord {
  return {
    ...mapPublicUser(row),
    passwordHash: row.password_hash,
  };
}

export class UserRepository {
  constructor(private readonly db: PoolLike) {}

  async findByEmailForAuth(email: string): Promise<UserAuthRecord | null> {
    const result = await this.db.query<UserRow>(
      `SELECT id, email, password_hash, role, is_active, created_at, updated_at
       FROM users
       WHERE email = $1
       LIMIT 1`,
      [email.trim().toLowerCase()],
    );
    return result.rows[0] ? mapAuthUser(result.rows[0]) : null;
  }

  async findPublicById(id: string, executor: QueryExecutor = this.db): Promise<UserPublicRecord | null> {
    const result = await executor.query<Omit<UserRow, "password_hash">>(
      `SELECT id, email, role, is_active, created_at, updated_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [id],
    );
    return result.rows[0] ? mapPublicUser(result.rows[0]) : null;
  }

  async listUsers(): Promise<UserPublicRecord[]> {
    const result = await this.db.query<Omit<UserRow, "password_hash">>(
      `SELECT id, email, role, is_active, created_at, updated_at
       FROM users
       ORDER BY created_at ASC`,
    );
    return result.rows.map(mapPublicUser);
  }

  async createUser(input: {
    email: string;
    passwordHash: string;
    role: UserRole;
    isActive?: boolean;
    actorId: string;
  }): Promise<UserPublicRecord> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const isActive = input.isActive ?? true;
    const userId = randomUUID();

    return withTransaction(this.db, async (client) => {
      const result = await client.query<Omit<UserRow, "password_hash">>(
        `INSERT INTO users (id, email, password_hash, role, is_active)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, role, is_active, created_at, updated_at`,
        [userId, normalizedEmail, input.passwordHash, input.role, isActive],
      );

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action: "user.created",
        entityType: "user",
        entityId: userId,
        details: {
          email: normalizedEmail,
          role: input.role,
          isActive,
        },
      });

      return mapPublicUser(result.rows[0]);
    });
  }

  async updateRole(input: {
    userId: string;
    role: UserRole;
    actorId: string;
    reason?: string;
  }): Promise<UserPublicRecord | null> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findPublicById(input.userId, client);
      if (!existing) return null;

      const result = await client.query<Omit<UserRow, "password_hash">>(
        `UPDATE users
         SET role = $2, updated_at = now()
         WHERE id = $1
         RETURNING id, email, role, is_active, created_at, updated_at`,
        [input.userId, input.role],
      );

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action: "user.role_updated",
        entityType: "user",
        entityId: input.userId,
        details: {
          previousRole: existing.role,
          nextRole: input.role,
          reason: input.reason ?? null,
        },
      });

      return mapPublicUser(result.rows[0]);
    });
  }

  async updateStatus(input: {
    userId: string;
    isActive: boolean;
    actorId: string;
    reason?: string;
  }): Promise<UserPublicRecord | null> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findPublicById(input.userId, client);
      if (!existing) return null;

      const result = await client.query<Omit<UserRow, "password_hash">>(
        `UPDATE users
         SET is_active = $2, updated_at = now()
         WHERE id = $1
         RETURNING id, email, role, is_active, created_at, updated_at`,
        [input.userId, input.isActive],
      );

      if (!input.isActive) {
        await client.query(
          `UPDATE auth_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [input.userId],
        );
      }

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action: input.isActive ? "user.activated" : "user.deactivated",
        entityType: "user",
        entityId: input.userId,
        details: {
          previousActive: existing.isActive,
          nextActive: input.isActive,
          reason: input.reason ?? null,
        },
      });

      return mapPublicUser(result.rows[0]);
    });
  }
}
