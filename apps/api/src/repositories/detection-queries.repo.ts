import type { DbClient } from "../db/types.js";
import type {
  DetectionBaselineStats,
  DetectionContext,
  DetectionGraphMetrics,
  DetectionTransactionSample,
} from "../detection/types.js";

interface TxSampleRow {
  id: string;
  source_ref: string;
  sender_id: string;
  receiver_id: string;
  amount: string;
  currency: string;
  occurred_at: Date;
}

interface BaselineTxRow {
  amount: string;
  occurred_at: Date;
}

export class DetectionQueriesRepository {
  constructor(private readonly db: DbClient) {}

  async buildContext(
    accountId: string,
    triggerTransaction: DetectionTransactionSample,
  ): Promise<DetectionContext> {
    const refTime = triggerTransaction.occurredAt;

    const recentRes = await this.db.query<TxSampleRow>(
      `SELECT id, source_ref, sender_id, receiver_id, amount, currency, occurred_at
       FROM transactions
       WHERE (sender_id = $1 OR receiver_id = $1)
         AND occurred_at >= ($2::timestamptz - interval '24 hours')
         AND occurred_at <= $2::timestamptz
       ORDER BY occurred_at DESC
       LIMIT 500`,
      [accountId, refTime],
    );

    const recentTransactions24h: DetectionTransactionSample[] = recentRes.rows.map((r) => ({
      id: r.id,
      sourceRef: r.source_ref,
      senderId: r.sender_id,
      receiverId: r.receiver_id,
      amount: Number(r.amount),
      currency: r.currency,
      occurredAt: new Date(r.occurred_at),
    }));

    const priorRes = await this.db.query<BaselineTxRow>(
      `SELECT amount, occurred_at
       FROM transactions
       WHERE (sender_id = $1 OR receiver_id = $1)
         AND occurred_at >= ($2::timestamptz - interval '30 days')
         AND occurred_at < ($2::timestamptz - interval '24 hours')
       ORDER BY occurred_at DESC
       LIMIT 1000`,
      [accountId, refTime],
    );

    const prevRes = await this.db.query<{ previous_tx_at: Date | null }>(
      `SELECT MAX(occurred_at) AS previous_tx_at
       FROM transactions
       WHERE (sender_id = $1 OR receiver_id = $1)
         AND occurred_at < ($2::timestamptz - interval '24 hours')`,
      [accountId, refTime],
    );

    const baseline: DetectionBaselineStats = {
      priorTxCount30d: priorRes.rows.length,
      priorAmounts30d: priorRes.rows.map((r) => Number(r.amount)),
      priorHoursUtc30d: priorRes.rows.map((r) => new Date(r.occurred_at).getUTCHours()),
      previousTxAt: prevRes.rows[0]?.previous_tx_at
        ? new Date(prevRes.rows[0].previous_tx_at)
        : null,
    };

    const uniqueSenders24h = new Set(
      recentTransactions24h.filter((t) => t.receiverId === accountId).map((t) => t.senderId),
    ).size;
    const uniqueReceivers24h = new Set(
      recentTransactions24h.filter((t) => t.senderId === accountId).map((t) => t.receiverId),
    ).size;

    const sevenDayPeersRes = await this.db.query<{
      unique_senders_7d: string;
      unique_receivers_7d: string;
    }>(
      `SELECT
         COUNT(DISTINCT CASE WHEN receiver_id = $1 THEN sender_id END)::text AS unique_senders_7d,
         COUNT(DISTINCT CASE WHEN sender_id = $1 THEN receiver_id END)::text AS unique_receivers_7d
       FROM transactions
       WHERE (sender_id = $1 OR receiver_id = $1)
         AND occurred_at >= ($2::timestamptz - interval '7 days')
         AND occurred_at <= $2::timestamptz`,
      [accountId, refTime],
    );

    const twoHopRes = await this.db.query<{ count: string }>(
      `WITH one_hop AS (
         SELECT DISTINCT CASE WHEN sender_id = $1 THEN receiver_id ELSE sender_id END AS peer_id
         FROM transactions
         WHERE (sender_id = $1 OR receiver_id = $1)
           AND occurred_at >= ($2::timestamptz - interval '7 days')
           AND occurred_at <= $2::timestamptz
       ),
       two_hop AS (
         SELECT DISTINCT CASE WHEN t.sender_id = oh.peer_id THEN t.receiver_id ELSE t.sender_id END AS node_id
         FROM transactions t
         JOIN one_hop oh ON (t.sender_id = oh.peer_id OR t.receiver_id = oh.peer_id)
         WHERE t.occurred_at >= ($2::timestamptz - interval '7 days')
           AND t.occurred_at <= $2::timestamptz
       )
       SELECT COUNT(DISTINCT node_id)::text AS count
       FROM (
         SELECT peer_id AS node_id FROM one_hop
         UNION
         SELECT node_id FROM two_hop
       ) combined
       WHERE node_id <> $1`,
      [accountId, refTime],
    );

    const graph: DetectionGraphMetrics = {
      uniqueSenders24h,
      uniqueReceivers24h,
      uniqueSenders7d: Number(sevenDayPeersRes.rows[0]?.unique_senders_7d ?? 0),
      uniqueReceivers7d: Number(sevenDayPeersRes.rows[0]?.unique_receivers_7d ?? 0),
      twoHopCounterpartyCount7d: Number(twoHopRes.rows[0]?.count ?? 0),
    };

    return {
      accountId,
      triggerTransaction,
      recentTransactions24h,
      baseline,
      graph,
    };
  }
}
