import crypto from "node:crypto";
import type { DbClient, TransactionRecord } from "../db/types.js";

interface TransactionRow {
  id: string;
  source_ref: string;
  sender_id: string;
  receiver_id: string;
  amount: string;
  currency: string;
  channel: string;
  occurred_at: Date;
  ingested_at: Date;
}

function mapTransaction(row: TransactionRow): TransactionRecord {
  return {
    id: row.id,
    sourceRef: row.source_ref,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    amount: String(row.amount),
    currency: row.currency,
    channel: row.channel,
    occurredAt: new Date(row.occurred_at),
    ingestedAt: new Date(row.ingested_at),
  };
}

export interface CreateTransactionInput {
  id?: string;
  sourceRef: string;
  senderId: string;
  receiverId: string;
  amount: string | number;
  currency: string;
  channel?: string;
  occurredAt: Date;
}

export interface IdempotentInsertResult {
  transaction: TransactionRecord;
  created: boolean;
}

export class TransactionsRepository {
  constructor(private readonly db: DbClient) {}

  async insertIdempotent(input: CreateTransactionInput): Promise<IdempotentInsertResult> {
    const id = input.id ?? crypto.randomUUID();
    const sourceRef = input.sourceRef.trim();
    const inserted = await this.db.query<TransactionRow>(
      `INSERT INTO transactions (id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (source_ref) DO NOTHING
       RETURNING id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at, ingested_at`,
      [
        id,
        sourceRef,
        input.senderId,
        input.receiverId,
        String(input.amount),
        input.currency.trim().toUpperCase(),
        (input.channel ?? "api").trim(),
        input.occurredAt,
      ],
    );

    if (inserted.rows[0]) {
      return { transaction: mapTransaction(inserted.rows[0]), created: true };
    }

    const existing = await this.findBySourceRef(sourceRef);
    if (!existing) {
      throw new Error(`Idempotent lookup failed for source_ref=${sourceRef}`);
    }
    return { transaction: existing, created: false };
  }

  async findBySourceRef(sourceRef: string): Promise<TransactionRecord | null> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at, ingested_at
       FROM transactions
       WHERE source_ref = $1`,
      [sourceRef.trim()],
    );
    return result.rows[0] ? mapTransaction(result.rows[0]) : null;
  }

  async listByAccount(accountId: string, limit = 50): Promise<TransactionRecord[]> {
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at, ingested_at
       FROM transactions
       WHERE sender_id = $1 OR receiver_id = $1
       ORDER BY occurred_at DESC
       LIMIT $2`,
      [accountId, limit],
    );
    return result.rows.map(mapTransaction);
  }

  async findByIds(ids: string[]): Promise<TransactionRecord[]> {
    if (ids.length === 0) return [];
    const result = await this.db.query<TransactionRow>(
      `SELECT id, source_ref, sender_id, receiver_id, amount, currency, channel, occurred_at, ingested_at
       FROM transactions
       WHERE id = ANY($1::uuid[])
       ORDER BY occurred_at DESC`,
      [ids],
    );
    return result.rows.map(mapTransaction);
  }
}
