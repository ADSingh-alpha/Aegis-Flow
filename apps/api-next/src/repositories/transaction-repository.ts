import type { QueryExecutor } from "../db/types.js";
import type { TransactionRecord } from "../types.js";

interface TransactionRow {
  id: string;
  source_account_id: string;
  destination_account_id: string;
  amount: string | number;
  currency: string;
  occurred_at: Date | string;
  ingested_at: Date | string;
  source_event_id: string;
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
