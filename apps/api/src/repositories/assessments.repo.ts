import crypto from "node:crypto";
import type { DbClient, RiskAssessmentRecord, RiskLevel } from "../db/types.js";

interface RiskAssessmentRow {
  id: string;
  account_id: string;
  trigger_transaction_id: string | null;
  score: number;
  level: RiskLevel;
  rule_version: string;
  signals: Record<string, unknown>;
  reasons: string[];
  evidence: Record<string, unknown>;
  assessed_at: Date;
}

function mapAssessment(row: RiskAssessmentRow): RiskAssessmentRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    triggerTransactionId: row.trigger_transaction_id,
    score: Number(row.score),
    level: row.level,
    ruleVersion: row.rule_version,
    signals: row.signals ?? {},
    reasons: Array.isArray(row.reasons) ? row.reasons : [],
    evidence: row.evidence ?? {},
    assessedAt: new Date(row.assessed_at),
  };
}

export interface CreateRiskAssessmentInput {
  id?: string;
  accountId: string;
  triggerTransactionId?: string | null;
  score: number;
  level: RiskLevel;
  ruleVersion: string;
  signals: Record<string, unknown>;
  reasons: string[];
  evidence: Record<string, unknown>;
  assessedAt?: Date;
}

export class RiskAssessmentsRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: CreateRiskAssessmentInput): Promise<RiskAssessmentRecord> {
    const id = input.id ?? crypto.randomUUID();
    const result = await this.db.query<RiskAssessmentRow>(
      `INSERT INTO risk_assessments (
         id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, COALESCE($10, now()))
       RETURNING id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at`,
      [
        id,
        input.accountId,
        input.triggerTransactionId ?? null,
        input.score,
        input.level,
        input.ruleVersion,
        JSON.stringify(input.signals),
        JSON.stringify(input.reasons),
        JSON.stringify(input.evidence),
        input.assessedAt ?? null,
      ],
    );
    return mapAssessment(result.rows[0]);
  }

  async findById(id: string): Promise<RiskAssessmentRecord | null> {
    const result = await this.db.query<RiskAssessmentRow>(
      `SELECT id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at
       FROM risk_assessments
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapAssessment(result.rows[0]) : null;
  }

  async listByAccount(accountId: string, limit = 25): Promise<RiskAssessmentRecord[]> {
    const result = await this.db.query<RiskAssessmentRow>(
      `SELECT id, account_id, trigger_transaction_id, score, level, rule_version, signals, reasons, evidence, assessed_at
       FROM risk_assessments
       WHERE account_id = $1
       ORDER BY assessed_at DESC
       LIMIT $2`,
      [accountId, limit],
    );
    return result.rows.map(mapAssessment);
  }
}
