import crypto from "node:crypto";
import type { DbClient, UserRecord, UserRole } from "../db/types.js";

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
    role: row.role,
    active: row.active,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export interface CreateUserInput {
  id?: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
  active?: boolean;
}

export class UsersRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: CreateUserInput): Promise<UserRecord> {
    const id = input.id ?? crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    const result = await this.db.query<UserRow>(
      `INSERT INTO users (id, email, display_name, password_hash, role, active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, display_name, password_hash, role, active, created_at, updated_at`,
      [id, email, input.displayName.trim(), input.passwordHash, input.role, input.active ?? true],
    );
    return mapUser(result.rows[0]);
  }

  async findById(id: string): Promise<UserRecord | null> {
    const result = await this.db.query<UserRow>(
      `SELECT id, email, display_name, password_hash, role, active, created_at, updated_at
       FROM users
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.db.query<UserRow>(
      `SELECT id, email, display_name, password_hash, role, active, created_at, updated_at
       FROM users
       WHERE email = $1`,
      [email.trim().toLowerCase()],
    );
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async list(): Promise<UserRecord[]> {
    const result = await this.db.query<UserRow>(
      `SELECT id, email, display_name, password_hash, role, active, created_at, updated_at
       FROM users
       ORDER BY created_at ASC`,
    );
    return result.rows.map(mapUser);
  }
}
