import type { AlertSeverity, DbClient } from "../db/types.js";

export interface PatternAggregate {
  patternCode: string;
  count: number;
  percent: number;
}

export interface SeverityAggregate {
  severity: AlertSeverity;
  count: number;
}

export interface OverviewSummary {
  totalAccounts: number;
  totalTransactions: number;
  totalAlerts: number;
  openAlerts: number;
  alertsToday: number;
  accountsUnderReview: number;
  openCases: number;
  closedCases: number;
  estimatedExposure: number;
  transactionsLast24h: number;
  patternBreakdown: PatternAggregate[];
  severityBreakdown: SeverityAggregate[];
  asOf: string;
}

interface OverviewRow {
  total_accounts: string;
  total_transactions: string;
  total_alerts: string;
  open_alerts: string;
  alerts_today: string;
  accounts_under_review: string;
  open_cases: string;
  closed_cases: string;
  estimated_exposure: string;
  transactions_last_24h: string;
}

export class OverviewRepository {
  constructor(private readonly db: DbClient) {}

  async getSummary(): Promise<OverviewSummary> {
    const [summaryRes, patternRes, severityRes] = await Promise.all([
      this.db.query<OverviewRow>(`
        SELECT
          (SELECT COUNT(*)::text FROM accounts) AS total_accounts,
          (SELECT COUNT(*)::text FROM transactions) AS total_transactions,
          (SELECT COUNT(*)::text FROM alerts) AS total_alerts,
          (SELECT COUNT(*)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS open_alerts,
          (SELECT COUNT(*)::text FROM alerts WHERE created_at >= date_trunc('day', now())) AS alerts_today,
          (SELECT COUNT(DISTINCT account_id)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS accounts_under_review,
          (SELECT COUNT(*)::text FROM cases WHERE status IN ('open', 'in_review')) AS open_cases,
          (SELECT COUNT(*)::text FROM cases WHERE status = 'closed') AS closed_cases,
          (SELECT COALESCE(SUM(associated_amount), 0)::text FROM alerts WHERE status IN ('needs_review', 'investigating')) AS estimated_exposure,
          (SELECT COUNT(*)::text FROM transactions WHERE occurred_at >= now() - interval '24 hours') AS transactions_last_24h
      `),
      this.db.query<{ pattern_code: string; count: string }>(`
        SELECT pattern_code, COUNT(*)::text AS count
        FROM alerts
        GROUP BY pattern_code
        ORDER BY COUNT(*) DESC, pattern_code ASC
      `),
      this.db.query<{ severity: AlertSeverity; count: string }>(`
        SELECT severity, COUNT(*)::text AS count
        FROM alerts
        WHERE status IN ('needs_review', 'investigating')
        GROUP BY severity
      `),
    ]);

    const row = summaryRes.rows[0];
    const totalAlerts = Number(row?.total_alerts ?? 0);

    const patternBreakdown: PatternAggregate[] = patternRes.rows.map((p) => {
      const count = Number(p.count);
      return {
        patternCode: p.pattern_code,
        count,
        percent: totalAlerts > 0 ? Math.round((count / totalAlerts) * 100) : 0,
      };
    });

    const severityBreakdown: SeverityAggregate[] = severityRes.rows.map((s) => ({
      severity: s.severity,
      count: Number(s.count),
    }));

    return {
      totalAccounts: Number(row?.total_accounts ?? 0),
      totalTransactions: Number(row?.total_transactions ?? 0),
      totalAlerts,
      openAlerts: Number(row?.open_alerts ?? 0),
      alertsToday: Number(row?.alerts_today ?? 0),
      accountsUnderReview: Number(row?.accounts_under_review ?? 0),
      openCases: Number(row?.open_cases ?? 0),
      closedCases: Number(row?.closed_cases ?? 0),
      estimatedExposure: Number(row?.estimated_exposure ?? 0),
      transactionsLast24h: Number(row?.transactions_last_24h ?? 0),
      patternBreakdown,
      severityBreakdown,
      asOf: new Date().toISOString(),
    };
  }
}
