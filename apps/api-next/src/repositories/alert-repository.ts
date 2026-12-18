import { withTransaction } from "../db/pool.js";
import type { PoolLike, QueryExecutor } from "../db/types.js";
import type {
  Alert,
  AlertSeverity,
  AlertStatus,
  RiskCategory,
  SignalScores,
} from "../types.js";
import { AuditRepository } from "./audit-repository.js";

interface AlertRow {
  internal_id: string;
  alert_code: string;
  account_ref: string;
  account_name: string;
  associated_amount: string | number;
  currency: string;
  risk_score: number;
  severity: AlertSeverity;
  pattern_code: string;
  transaction_count: string | number;
  detected_at: Date | string;
  status: AlertStatus;
  risk_category?: RiskCategory | null;
  rule_version?: string | null;
  triggered_rules?: unknown;
  signal_scores?: unknown;
  explanations?: unknown;
  supporting_transaction_ids?: unknown;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => String(item));
}

function asSignalScores(value: unknown): Partial<SignalScores> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const scores: Partial<SignalScores> = {};
  for (const key of ["velocity", "passThrough", "shortHoldingTime", "unusualAmount", "graph"] as const) {
    if (typeof record[key] === "number") {
      scores[key] = record[key];
    }
  }
  return Object.keys(scores).length > 0 ? scores : undefined;
}

function mapAlertRow(row: AlertRow): Alert {
  const alert: Alert = {
    id: row.alert_code,
    accountId: row.account_ref,
    accountName: row.account_name,
    amount: Number(row.associated_amount),
    currency: row.currency,
    riskScore: Number(row.risk_score),
    severity: row.severity,
    pattern: row.pattern_code,
    transactionCount: Number(row.transaction_count),
    detectedAt:
      row.detected_at instanceof Date ? row.detected_at.toISOString() : String(row.detected_at),
    status: row.status,
  };

  if (row.risk_category) alert.riskCategory = row.risk_category;
  if (row.rule_version) alert.ruleVersion = row.rule_version;
  const triggered = asStringArray(row.triggered_rules);
  if (triggered) alert.triggeredRules = triggered;
  const signalScores = asSignalScores(row.signal_scores);
  if (signalScores) alert.signalScores = signalScores;
  const explanations = asStringArray(row.explanations);
  if (explanations) alert.explanations = explanations;
  const supporting = asStringArray(row.supporting_transaction_ids);
  if (supporting) alert.supportingTransactionIds = supporting;

  return alert;
}

const ALERT_SELECT_COLUMNS = `
  SELECT
    al.id AS internal_id,
    al.alert_code,
    ac.external_ref AS account_ref,
    ac.display_name AS account_name,
    al.associated_amount,
    al.currency,
    al.risk_score,
    al.severity,
    al.pattern_code,
    COUNT(atx.transaction_id)::int AS transaction_count,
    al.detected_at,
    al.status,
    al.risk_category,
    al.rule_version,
    al.triggered_rules,
    al.signal_scores,
    al.explanations,
    COALESCE(
      ARRAY_AGG(atx.transaction_id::text) FILTER (WHERE atx.transaction_id IS NOT NULL),
      '{}'
    ) AS supporting_transaction_ids
  FROM alerts al
  INNER JOIN accounts ac ON ac.id = al.account_id
  LEFT JOIN alert_transactions atx ON atx.alert_id = al.id
`;

export class AlertRepository {
  constructor(private readonly db: PoolLike) {}

  async listAlerts(): Promise<Alert[]> {
    const result = await this.db.query<AlertRow>(
      `${ALERT_SELECT_COLUMNS}
       GROUP BY al.id, ac.external_ref, ac.display_name
       ORDER BY al.detected_at DESC`,
    );
    return result.rows.map(mapAlertRow);
  }

  async findByIdentifier(identifier: string, executor: QueryExecutor = this.db): Promise<{
    internalId: string;
    alert: Alert;
  } | null> {
    const result = await executor.query<AlertRow>(
      `${ALERT_SELECT_COLUMNS}
       WHERE al.alert_code = $1 OR al.id::text = $1
       GROUP BY al.id, ac.external_ref, ac.display_name
       LIMIT 1`,
      [identifier],
    );
    if (!result.rows[0]) return null;
    return {
      internalId: result.rows[0].internal_id,
      alert: mapAlertRow(result.rows[0]),
    };
  }

  /**
   * Transitions an alert to `investigating` and writes an immutable audit event in one transaction.
   * Advisory workflow only: does not freeze accounts or move funds.
   */
  async investigateAlert(identifier: string, actorId = "analyst-api"): Promise<Alert | null> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findByIdentifier(identifier, client);
      if (!existing) {
        return null;
      }

      const previousStatus = existing.alert.status;

      await client.query(
        `UPDATE alerts
         SET status = 'investigating',
             assigned_to = COALESCE(assigned_to, $2)
         WHERE id = $1`,
        [existing.internalId, actorId],
      );

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId,
        action: "alert.investigation_started",
        entityType: "alert",
        entityId: existing.internalId,
        details: {
          alertCode: existing.alert.id,
          previousStatus,
          nextStatus: "investigating",
          advisoryOnly: true,
        },
      });

      const updated = await this.findByIdentifier(existing.internalId, client);
      return updated ? updated.alert : null;
    });
  }
}
