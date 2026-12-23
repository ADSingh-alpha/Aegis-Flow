import { randomUUID } from "node:crypto";
import type { QueryExecutor } from "../db/types.js";
import type { AuthSessionRecord, UserPublicRecord, UserRole } from "../types.js";

interface SessionWithUserRow {
  session_id: string;
  session_user_id: string;
  token_id_hash: string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
  session_created_at: Date | string;
  user_id: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  user_created_at: Date | string;
  user_updated_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export class SessionRepository {
  constructor(private readonly db: QueryExecutor) {}

  async createSession(input: {
    id?: string;
    userId: string;
    tokenIdHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO auth_sessions (id, user_id, token_id_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [input.id ?? randomUUID(), input.userId, input.tokenIdHash, input.expiresAt.toISOString()],
    );
  }

  async findActiveSessionWithUser(tokenIdHash: string): Promise<{
    session: AuthSessionRecord;
    user: UserPublicRecord;
  } | null> {
    const result = await this.db.query<SessionWithUserRow>(
      `SELECT
         s.id AS session_id,
         s.user_id AS session_user_id,
         s.token_id_hash,
         s.expires_at,
         s.revoked_at,
         s.created_at AS session_created_at,
         u.id AS user_id,
         u.email,
         u.role,
         u.is_active,
         u.created_at AS user_created_at,
         u.updated_at AS user_updated_at
       FROM auth_sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_id_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND u.is_active = true
       LIMIT 1`,
      [tokenIdHash],
    );

    const row = result.rows[0];
    if (!row) return null;

    return {
      session: {
        id: row.session_id,
        userId: row.session_user_id,
        tokenIdHash: row.token_id_hash,
        expiresAt: toIso(row.expires_at),
        revokedAt: row.revoked_at ? toIso(row.revoked_at) : null,
        createdAt: toIso(row.session_created_at),
      },
      user: {
        id: row.user_id,
        email: row.email,
        role: row.role,
        isActive: row.is_active,
        createdAt: toIso(row.user_created_at),
        updatedAt: toIso(row.user_updated_at),
      },
    };
  }

  async revokeByTokenIdHash(tokenIdHash: string): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE auth_sessions
       SET revoked_at = now()
       WHERE token_id_hash = $1 AND revoked_at IS NULL`,
      [tokenIdHash],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
