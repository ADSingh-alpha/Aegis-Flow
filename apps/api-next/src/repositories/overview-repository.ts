import type { QueryExecutor } from "../db/types.js";
import type { Overview } from "../types.js";

interface OverviewAggregateRow {
  total_transactions: string | number;
  alerts_today: string | number;
  accounts_under_review: string | number;
  estimated_exposure: string | number;
}

export class OverviewRepository {
  constructor(private readonly db: QueryExecutor) {}

  async getOverview(): Promise<Overview> {
    const result = await this.db.query<OverviewAggregateRow>(
      `SELECT
         (SELECT COUNT(*)::int FROM transactions) AS total_transactions,
         (SELECT COUNT(*)::int FROM alerts) AS alerts_today,
         (SELECT COUNT(DISTINCT account_id)::int
          FROM alerts
          WHERE status IN ('needs_review', 'investigating')) AS accounts_under_review,
         (SELECT COALESCE(SUM(associated_amount), 0)::numeric(20, 2)
          FROM alerts
          WHERE status IN ('needs_review', 'investigating')) AS estimated_exposure`,
    );

    const row = result.rows[0];
    return {
      transactionsPerSecond: Number(row?.total_transactions ?? 0),
      alertsToday: Number(row?.alerts_today ?? 0),
      accountsUnderReview: Number(row?.accounts_under_review ?? 0),
      estimatedExposure: Number(row?.estimated_exposure ?? 0),
      networkStatus: "operational",
      asOf: new Date().toISOString(),
    };
  }
}
