import crypto from "node:crypto";
import type {
  AlertRecord,
  AlertSeverity,
  AlertStatus,
  CaseStatus,
  DbClient,
  RiskLevel,
} from "../db/types.js";

interface AlertRow {
  id: string;
  alert_code: string | null;
  account_id: string;
  assessment_id: string;
  severity: AlertSeverity;
  status: AlertStatus;
  pattern_code: string;
  associated_amount: string;
  currency: string;
  created_at: Date;
  updated_at: Date;
}

interface EnrichedAlertRow extends AlertRow {
  account_external_ref: string;
  account_display_name: string;
  risk_score: number;
  risk_level: RiskLevel;
  reasons: string[];
  case_id: string | null;
  case_status: CaseStatus | null;
  assignee_id: string | null;
}

export interface EnrichedAlertItem extends AlertRecord {
  accountExternalRef: string;
  accountDisplayName: string;
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
  caseId: string | null;
  caseStatus: CaseStatus | null;
  assigneeId: string | null;
}

function mapAlert(row: AlertRow): AlertRecord {
  return {
    id: row.id,
    alertCode: row.alert_code,
    accountId: row.account_id,
    assessmentId: row.assessment_id,
    severity: row.severity,
    status: row.status,
    patternCode: row.pattern_code,
    associatedAmount: String(row.associated_amount),
    currency: row.currency,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function mapEnrichedAlert(row: EnrichedAlertRow): EnrichedAlertItem {
  return {
    ...mapAlert(row),
    accountExternalRef: row.account_external_ref,
    accountDisplayName: row.account_display_name,
    riskScore: Number(row.risk_score),
    riskLevel: row.risk_level,
    reasons: Array.isArray(row.reasons) ? row.reasons : [],
    caseId: row.case_id,
    caseStatus: row.case_status,
    assigneeId: row.assignee_id,
  };
}

export interface CreateAlertInput {
  id?: string;
  alertCode?: string | null;
  accountId: string;
  assessmentId: string;
  severity: AlertSeverity;
  status?: AlertStatus;
  patternCode: string;
  associatedAmount: string | number;
  currency: string;
}

export interface ListAlertsFilter {
  status?: AlertStatus;
  severity?: AlertSeverity;
  accountId?: string;
  patternCode?: string;
  search?: string;
  sortBy?: "created_at" | "severity" | "associated_amount" | "risk_score";
  sortOrder?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

const SORT_EXPRESSIONS: Record<NonNullable<ListAlertsFilter["sortBy"]>, string> = {
  created_at: "al.created_at",
  severity:
    "CASE al.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
  associated_amount: "al.associated_amount",
  risk_score: "ra.score",
};

export class AlertsRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: CreateAlertInput): Promise<AlertRecord> {
    const id = input.id ?? crypto.randomUUID();
    const result = await this.db.query<AlertRow>(
      `INSERT INTO alerts (
         id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency, created_at, updated_at`,
      [
        id,
        input.alertCode ?? null,
        input.accountId,
        input.assessmentId,
        input.severity,
        input.status ?? "needs_review",
        input.patternCode.trim(),
        String(input.associatedAmount),
        input.currency.trim().toUpperCase(),
      ],
    );
    return mapAlert(result.rows[0]);
  }

  async linkTransaction(alertId: string, transactionId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO alert_transactions (alert_id, transaction_id)
       VALUES ($1, $2)
       ON CONFLICT (alert_id, transaction_id) DO NOTHING`,
      [alertId, transactionId],
    );
  }

  async findById(id: string): Promise<AlertRecord | null> {
    const result = await this.db.query<AlertRow>(
      `SELECT id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency, created_at, updated_at
       FROM alerts
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapAlert(result.rows[0]) : null;
  }

  async list(filter: ListAlertsFilter = {}): Promise<AlertRecord[]> {
    const { items } = await this.listEnriched(filter);
    return items;
  }

  async listEnriched(
    filter: ListAlertsFilter = {},
  ): Promise<{ items: EnrichedAlertItem[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`al.status = $${params.length}`);
    }
    if (filter.severity) {
      params.push(filter.severity);
      conditions.push(`al.severity = $${params.length}`);
    }
    if (filter.accountId) {
      params.push(filter.accountId);
      conditions.push(`al.account_id = $${params.length}`);
    }
    if (filter.patternCode) {
      params.push(filter.patternCode);
      conditions.push(`al.pattern_code = $${params.length}`);
    }
    if (filter.search) {
      params.push(`%${filter.search}%`);
      conditions.push(
        `(COALESCE(al.alert_code, '') ILIKE $${params.length} OR al.pattern_code ILIKE $${params.length} OR acc.external_ref ILIKE $${params.length} OR acc.display_name ILIKE $${params.length})`,
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countRes = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM alerts al
       JOIN accounts acc ON acc.id = al.account_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const sortExpr = SORT_EXPRESSIONS[filter.sortBy ?? "created_at"];
    const sortDirection = filter.sortOrder === "asc" ? "ASC" : "DESC";
    const limit = filter.limit ?? 50;
    const offset = filter.offset ?? 0;
    const listParams = [...params, limit, offset];

    const result = await this.db.query<EnrichedAlertRow>(
      `SELECT
         al.id, al.alert_code, al.account_id, al.assessment_id, al.severity, al.status,
         al.pattern_code, al.associated_amount, al.currency, al.created_at, al.updated_at,
         acc.external_ref AS account_external_ref,
         acc.display_name AS account_display_name,
         ra.score AS risk_score,
         ra.level AS risk_level,
         ra.reasons AS reasons,
         c.id AS case_id,
         c.status AS case_status,
         c.assignee_id AS assignee_id
       FROM alerts al
       JOIN accounts acc ON acc.id = al.account_id
       JOIN risk_assessments ra ON ra.id = al.assessment_id
       LEFT JOIN cases c ON c.alert_id = al.id
       ${whereClause}
       ORDER BY ${sortExpr} ${sortDirection}, al.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: result.rows.map(mapEnrichedAlert),
      total,
    };
  }

  async listLinkedTransactionIds(alertId: string): Promise<string[]> {
    const res = await this.db.query<{ transaction_id: string }>(
      `SELECT transaction_id
       FROM alert_transactions
       WHERE alert_id = $1`,
      [alertId],
    );
    return res.rows.map((r) => r.transaction_id);
  }

  async updateStatus(id: string, status: AlertStatus): Promise<AlertRecord | null> {
    const result = await this.db.query<AlertRow>(
      `UPDATE alerts
       SET status = $2, updated_at = now()
       WHERE id = $1
       RETURNING id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency, created_at, updated_at`,
      [id, status],
    );
    return result.rows[0] ? mapAlert(result.rows[0]) : null;
  }

  async findOpenByAccountId(accountId: string): Promise<AlertRecord | null> {
    const result = await this.db.query<AlertRow>(
      `SELECT id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency, created_at, updated_at
       FROM alerts
       WHERE account_id = $1 AND status IN ('needs_review', 'investigating')
       ORDER BY created_at DESC
       LIMIT 1`,
      [accountId],
    );
    return result.rows[0] ? mapAlert(result.rows[0]) : null;
  }

  async updateFromAssessment(input: {
    id: string;
    assessmentId: string;
    severity: AlertSeverity;
    patternCode: string;
    associatedAmount: string | number;
  }): Promise<AlertRecord | null> {
    const result = await this.db.query<AlertRow>(
      `UPDATE alerts
       SET assessment_id = $2,
           severity = $3,
           pattern_code = $4,
           associated_amount = GREATEST(associated_amount, $5::numeric),
           updated_at = now()
       WHERE id = $1
       RETURNING id, alert_code, account_id, assessment_id, severity, status, pattern_code, associated_amount, currency, created_at, updated_at`,
      [
        input.id,
        input.assessmentId,
        input.severity,
        input.patternCode.trim(),
        String(input.associatedAmount),
      ],
    );
    return result.rows[0] ? mapAlert(result.rows[0]) : null;
  }
}
