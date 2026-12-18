import type { QueryExecutor } from "../db/types.js";
import type { TransactionRecord, TransactionWithAccountRefs } from "../types.js";

interface TransactionRow {
  id: string;
  source_account_id: string;
  destination_account_id: string;
  amount: string | number;
  currency: string;
  occurred_at: Date | string;
  ingested_at: Date | string;
  source_event_id: string;
  source_account_ref?: string;
  destination_account_ref?: string;
}

function mapTransactionRow(row: TransactionRow): TransactionRecord {
  return {
    id: row.id,
    sourceAccountId: row.source_account_id,
    destinationAccountId: row.destination_account_id,
    amount: Number(row.amount),
    currency: row.currency,
    occurredAt: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at),
    ingestedAt: row.ingested_at instanceof Date ? row.ingested_at.toISOString() : String(row.ingested_at),
    sourceEventId: row.source_event_id,
  };
}

function mapTransactionWithRefsRow(row: TransactionRow): TransactionWithAccountRefs {
  return {
    ...mapTransactionRow(row),
    sourceAccountRef: row.source_account_ref ?? row.source_account_id,
    destinationAccountRef: row.destination_account_ref ?? row.destination_account_id,
  };
}

export class TransactionRepository {
  constructor(private readonly db: QueryExecutor) {}

  async listRecent(limit = 50): Promise<TransactionRecord[]> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_account_id, destination_account_id, amount, currency,
              occurred_at, ingested_at, source_event_id
       FROM transactions
       ORDER BY occurred_at DESC
       LIMIT $1`,
      [limit],
    );
    return result.rows.map(mapTransactionRow);
  }

  async listRecentWithRefs(filters: {
    account?: string;
    currency?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<TransactionWithAccountRefs[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.account) {
      params.push(filters.account);
      const idx = params.length;
      conditions.push(`(src.external_ref = $${idx} OR dst.external_ref = $${idx})`);
    }
    if (filters.currency) {
      params.push(filters.currency);
      conditions.push(`t.currency = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);
    params.push(limit, offset);

    const result = await this.db.query<TransactionRow>(
      `SELECT t.id, t.source_account_id, t.destination_account_id, t.amount, t.currency,
              t.occurred_at, t.ingested_at, t.source_event_id,
              src.external_ref AS source_account_ref,
              dst.external_ref AS destination_account_ref
       FROM transactions t
       INNER JOIN accounts src ON src.id = t.source_account_id
       INNER JOIN accounts dst ON dst.id = t.destination_account_id
       ${whereClause}
       ORDER BY t.occurred_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return result.rows.map(mapTransactionWithRefsRow);
  }

  async listByAccount(accountId: string, limit = 50): Promise<TransactionRecord[]> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_account_id, destination_account_id, amount, currency,
              occurred_at, ingested_at, source_event_id
       FROM transactions
       WHERE source_account_id = $1 OR destination_account_id = $1
       ORDER BY occurred_at DESC
       LIMIT $2`,
      [accountId, limit],
    );
    return result.rows.map(mapTransactionRow);
  }

  async listAccountWindow(
    accountId: string,
    sinceIso: string,
    untilIso: string,
    limit = 500,
  ): Promise<TransactionRecord[]> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_account_id, destination_account_id, amount, currency,
              occurred_at, ingested_at, source_event_id
       FROM transactions
       WHERE (source_account_id = $1 OR destination_account_id = $1)
         AND occurred_at >= $2
         AND occurred_at <= $3
       ORDER BY occurred_at ASC
       LIMIT $4`,
      [accountId, sinceIso, untilIso, limit],
    );
    return result.rows.map(mapTransactionRow);
  }

  async findBySourceEventId(sourceEventId: string): Promise<TransactionRecord | null> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_account_id, destination_account_id, amount, currency,
              occurred_at, ingested_at, source_event_id
       FROM transactions
       WHERE source_event_id = $1
       LIMIT 1`,
      [sourceEventId],
    );
    return result.rows[0] ? mapTransactionRow(result.rows[0]) : null;
  }

  async insertIdempotent(input: {
    id: string;
    sourceAccountId: string;
    destinationAccountId: string;
    amount: string | number;
    currency: string;
    occurredAt: string;
    sourceEventId: string;
  }): Promise<{ transaction: TransactionRecord | null; inserted: boolean }> {
    const result = await this.db.query<TransactionRow>(
      `INSERT INTO transactions (
         id, source_account_id, destination_account_id, amount, currency, occurred_at, source_event_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (source_event_id) DO NOTHING
       RETURNING id, source_account_id, destination_account_id, amount, currency,
                 occurred_at, ingested_at, source_event_id`,
      [
        input.id,
        input.sourceAccountId,
        input.destinationAccountId,
        input.amount,
        input.currency,
        input.occurredAt,
        input.sourceEventId,
      ],
    );

    if (!result.rows[0]) {
      return { transaction: null, inserted: false };
    }
    return { transaction: mapTransactionRow(result.rows[0]), inserted: true };
  }
}
