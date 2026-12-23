import type { QueryExecutor } from "../db/types.js";
import type { AccountRecord } from "../types.js";

interface AccountRow {
  id: string;
  external_ref: string;
  display_name: string;
  country_code: string | null;
  created_at: Date | string;
}

function mapAccountRow(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    externalRef: row.external_ref,
    displayName: row.display_name,
    countryCode: row.country_code,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export class AccountRepository {
  constructor(private readonly db: QueryExecutor) {}

  async listAccounts(): Promise<AccountRecord[]> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, display_name, country_code, created_at
       FROM accounts
       ORDER BY created_at ASC`,
    );
    return result.rows.map(mapAccountRow);
  }

  async findById(id: string): Promise<AccountRecord | null> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, display_name, country_code, created_at
       FROM accounts
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapAccountRow(result.rows[0]) : null;
  }

  async findByExternalRef(externalRef: string): Promise<AccountRecord | null> {
    const result = await this.db.query<AccountRow>(
      `SELECT id, external_ref, display_name, country_code, created_at
       FROM accounts
       WHERE external_ref = $1`,
      [externalRef],
    );
    return result.rows[0] ? mapAccountRow(result.rows[0]) : null;
  }

  async createAccount(input: {
    id: string;
    externalRef: string;
    displayName: string;
    countryCode?: string | null;
  }): Promise<AccountRecord> {
    const result = await this.db.query<AccountRow>(
      `INSERT INTO accounts (id, external_ref, display_name, country_code)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (external_ref) DO UPDATE
         SET display_name = EXCLUDED.display_name
       RETURNING id, external_ref, display_name, country_code, created_at`,
      [input.id, input.externalRef, input.displayName, input.countryCode ?? null],
    );
    return mapAccountRow(result.rows[0]);
  }
}
