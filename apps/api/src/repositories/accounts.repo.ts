import crypto from "node:crypto";
import type { AccountRecord, AccountStatus, DbClient } from "../db/types.js";

interface AccountRow {
  id: string;
  external_ref: string;
  institution_ref: string;
  display_name: string;
  country_code: string | null;
  status: AccountStatus;
  created_at: Date;
  updated_at: Date;
}

function mapAccount(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    externalRef: row.external_ref,
    institutionRef: row.institution_ref,
    displayName: row.display_name,
    countryCode: row.country_code,
    status: row.status,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export interface CreateAccountInput {
  id?: string;
  externalRef: string;
  institutionRef?: string;
  displayName: string;
  countryCode?: string | null;
  status?: AccountStatus;
}

export class AccountsRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: CreateAccountInput): Promise<AccountRecord> {
    const id = input.id ?? crypto.randomUUID();
    const result = await this.db.query<AccountRow>(
      `INSERT INTO accounts (id, external_ref, institution_ref, display_name, country_code, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at`,
      [
        id,
        input.externalRef.trim(),
        (input.institutionRef ?? "INTERNAL").trim(),
        input.displayName.trim(),
        input.countryCode ?? null,
        input.status ?? "active",
      ],
    );
    return mapAccount(result.rows[0]);
  }

  async findById(id: string): Promise<AccountRecord | null> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at
       FROM accounts
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapAccount(result.rows[0]) : null;
  }

  async findByExternalRef(externalRef: string): Promise<AccountRecord | null> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at
       FROM accounts
       WHERE external_ref = $1`,
      [externalRef.trim()],
    );
    return result.rows[0] ? mapAccount(result.rows[0]) : null;
  }

  async list(limit = 50, offset = 0): Promise<AccountRecord[]> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at
       FROM accounts
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return result.rows.map(mapAccount);
  }

  async listFiltered(filter: {
    status?: AccountStatus;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ items: AccountRecord[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }
    if (filter.search) {
      params.push(`%${filter.search}%`);
      conditions.push(`(external_ref ILIKE $${params.length} OR display_name ILIKE $${params.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM accounts ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    const limit = filter.limit ?? 50;
    const offset = filter.offset ?? 0;
    const listParams = [...params, limit, offset];

    const itemsResult = await this.db.query<AccountRow>(
      `SELECT id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at
       FROM accounts
       ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: itemsResult.rows.map(mapAccount),
      total,
    };
  }

  async updateStatus(id: string, status: AccountStatus): Promise<AccountRecord | null> {
    const result = await this.db.query<AccountRow>(
      `UPDATE accounts
       SET status = $2, updated_at = now()
       WHERE id = $1
       RETURNING id, external_ref, institution_ref, display_name, country_code, status, created_at, updated_at`,
      [id, status],
    );
    return result.rows[0] ? mapAccount(result.rows[0]) : null;
  }
}
