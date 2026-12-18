import { randomUUID } from "node:crypto";
import type { QueryExecutor } from "../db/types.js";
import { severityFromRiskScore } from "../services/detection-config.js";
import type {
  AlertSeverity,
  AlertStatus,
  GeneratedAlertSummary,
  RiskAssessmentResult,
  RiskCategory,
} from "../types.js";
import { AuditRepository } from "./audit-repository.js";

interface ExistingOpenAlertRow {
  id: string;
  alert_code: string;
  status: AlertStatus;
  risk_score: number;
  associated_amount: string | number;
}

interface UpsertedAlertRow {
  id: string;
  alert_code: string;
  severity: AlertSeverity;
  status: AlertStatus;
  risk_score: number;
  risk_category: RiskCategory;
  pattern_code: string;
  rule_version: string;
}

export class RiskRepository {
  constructor(private readonly db: QueryExecutor) {}

  async saveAssessment(
    assessment: RiskAssessmentResult,
    triggerTransactionId: string | null,
    actorId: string,
  ): Promise<RiskAssessmentResult> {
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO risk_assessments (
         id, account_id, trigger_transaction_id, risk_score, risk_category, rule_version,
         triggered_rules, signal_scores, explanations, supporting_transaction_ids, assessed_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11)`,
      [
        id,
        assessment.accountId,
        triggerTransactionId,
        assessment.riskScore,
        assessment.riskCategory,
        assessment.ruleVersion,
        JSON.stringify(assessment.triggeredRules),
        JSON.stringify(assessment.signalScores),
        JSON.stringify(assessment.explanations),
        JSON.stringify(assessment.supportingTransactionIds),
        assessment.assessedAt,
      ],
    );

    const auditRepo = new AuditRepository(this.db);
    await auditRepo.recordEvent({
      actorId,
      action: "risk_assessment.completed",
      entityType: "account",
      entityId: assessment.accountId,
      details: {
        assessmentId: id,
        riskScore: assessment.riskScore,
        riskCategory: assessment.riskCategory,
        ruleVersion: assessment.ruleVersion,
        triggeredRules: assessment.triggeredRules,
        advisoryOnly: true,
      },
    });

    return {
      ...assessment,
      id,
    };
  }

  /**
   * Creates or updates an eligible open advisory alert using a stable deduplication key.
   * Links supporting transactions through alert_transactions and records audit events.
   */
  async upsertAdvisoryAlert(input: {
    assessment: RiskAssessmentResult;
    associatedAmount: number;
    currency: string;
    actorId: string;
  }): Promise<GeneratedAlertSummary> {
    const { assessment, associatedAmount, currency, actorId } = input;
    const dedupKey = `advisory:${assessment.accountId}:${assessment.ruleVersion}`;
    const severity = severityFromRiskScore(assessment.riskScore);
    const primaryPattern = assessment.triggeredRules[0] ?? "MULE_RISK_SIGNAL";

    const existingResult = await this.db.query<ExistingOpenAlertRow>(
      `SELECT id, alert_code, status, risk_score, associated_amount
       FROM alerts
       WHERE dedup_key = $1
         AND status IN ('needs_review', 'investigating')
       LIMIT 1`,
      [dedupKey],
    );

    const existing = existingResult.rows[0];
    const auditRepo = new AuditRepository(this.db);
    let savedAlert: UpsertedAlertRow;
    let action: "created" | "updated";

    if (existing) {
      action = "updated";
      const nextScore = Math.max(Number(existing.risk_score), assessment.riskScore);
      const nextSeverity = severityFromRiskScore(nextScore);
      const nextAmount = Math.max(Number(existing.associated_amount), associatedAmount);

      const updated = await this.db.query<UpsertedAlertRow>(
        `UPDATE alerts
         SET severity = $2,
             risk_score = $3,
             risk_category = $4,
             pattern_code = $5,
             associated_amount = $6,
             rule_version = $7,
             triggered_rules = $8::jsonb,
             signal_scores = $9::jsonb,
             explanations = $10::jsonb,
             updated_at = now()
         WHERE id = $1
         RETURNING id, alert_code, severity, status, risk_score, risk_category, pattern_code, rule_version`,
        [
          existing.id,
          nextSeverity,
          nextScore,
          assessment.riskCategory,
          primaryPattern,
          nextAmount.toFixed(2),
          assessment.ruleVersion,
          JSON.stringify(assessment.triggeredRules),
          JSON.stringify(assessment.signalScores),
          JSON.stringify(assessment.explanations),
        ],
      );
      savedAlert = updated.rows[0];
    } else {
      action = "created";
      const alertId = randomUUID();
      const alertCode = `AF-${alertId.slice(0, 8).toUpperCase()}`;

      const inserted = await this.db.query<UpsertedAlertRow>(
        `INSERT INTO alerts (
           id, alert_code, account_id, severity, status, risk_score, pattern_code,
           associated_amount, currency, detected_at, dedup_key, rule_version, risk_category,
           triggered_rules, signal_scores, explanations
         )
         VALUES ($1, $2, $3, $4, 'needs_review', $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb, $15::jsonb)
         RETURNING id, alert_code, severity, status, risk_score, risk_category, pattern_code, rule_version`,
        [
          alertId,
          alertCode,
          assessment.accountId,
          severity,
          assessment.riskScore,
          primaryPattern,
          associatedAmount.toFixed(2),
          currency,
          assessment.assessedAt,
          dedupKey,
          assessment.ruleVersion,
          assessment.riskCategory,
          JSON.stringify(assessment.triggeredRules),
          JSON.stringify(assessment.signalScores),
          JSON.stringify(assessment.explanations),
        ],
      );
      savedAlert = inserted.rows[0];
    }

    for (const txId of assessment.supportingTransactionIds) {
      await this.db.query(
        `INSERT INTO alert_transactions (alert_id, transaction_id)
         VALUES ($1, $2)
         ON CONFLICT (alert_id, transaction_id) DO NOTHING`,
        [savedAlert.id, txId],
      );
    }

    await auditRepo.recordEvent({
      actorId,
      action: action === "created" ? "alert.created" : "alert.updated",
      entityType: "alert",
      entityId: savedAlert.id,
      details: {
        alertCode: savedAlert.alert_code,
        accountId: assessment.accountId,
        accountRef: assessment.accountRef,
        riskScore: savedAlert.risk_score,
        riskCategory: savedAlert.risk_category,
        ruleVersion: savedAlert.rule_version,
        triggeredRules: assessment.triggeredRules,
        supportingTransactionCount: assessment.supportingTransactionIds.length,
        advisoryOnly: true,
      },
    });

    return {
      id: savedAlert.id,
      alertCode: savedAlert.alert_code,
      accountId: assessment.accountId,
      accountRef: assessment.accountRef,
      severity: savedAlert.severity,
      status: savedAlert.status,
      riskScore: Number(savedAlert.risk_score),
      riskCategory: savedAlert.risk_category,
      pattern: savedAlert.pattern_code,
      ruleVersion: savedAlert.rule_version,
      action,
    };
  }
}
