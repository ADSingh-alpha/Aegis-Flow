import crypto from "node:crypto";
import type {
  AlertRecord,
  AlertSeverity,
  DbClient,
  RiskAssessmentRecord,
  TransactionRecord,
} from "../db/types.js";
import { evaluateAccountRiskV1 } from "../detection/rules.v1.js";
import type { DetectionTransactionSample } from "../detection/types.js";
import { createRepositories } from "../repositories/index.js";

export interface DetectionActorContext {
  id: string | null;
  label: string;
}

export interface TransactionDetectionOutcome {
  assessments: RiskAssessmentRecord[];
  alerts: AlertRecord[];
}

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function generateAlertCode(): string {
  const suffix = crypto.randomInt(100000, 999999);
  return `AF-${suffix}`;
}

export class DetectionService {
  async analyseAndScoreTransaction(
    txDb: DbClient,
    transaction: TransactionRecord,
    actor: DetectionActorContext = { id: null, label: "detection-engine" },
  ): Promise<TransactionDetectionOutcome> {
    const repos = createRepositories(txDb);
    const sample: DetectionTransactionSample = {
      id: transaction.id,
      sourceRef: transaction.sourceRef,
      senderId: transaction.senderId,
      receiverId: transaction.receiverId,
      amount: Number(transaction.amount),
      currency: transaction.currency,
      occurredAt: transaction.occurredAt,
    };

    const assessments: RiskAssessmentRecord[] = [];
    const alerts: AlertRecord[] = [];
    const targetAccountIds = [transaction.senderId, transaction.receiverId];

    for (const accountId of targetAccountIds) {
      const ctx = await repos.detectionQueries.buildContext(accountId, sample);
      const evaluation = evaluateAccountRiskV1(ctx);

      const assessment = await repos.assessments.create({
        accountId,
        triggerTransactionId: transaction.id,
        score: evaluation.score,
        level: evaluation.level,
        ruleVersion: evaluation.ruleVersion,
        signals: evaluation.signals,
        reasons: evaluation.reasons,
        evidence: evaluation.evidence,
      });
      assessments.push(assessment);

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.label,
        action: "risk.assessed",
        entity: "risk_assessment",
        entityId: assessment.id,
        reason: `Advisory risk score ${assessment.score} (${assessment.level}) under ${assessment.ruleVersion}`,
        metadata: {
          accountId,
          score: assessment.score,
          level: assessment.level,
          ruleVersion: assessment.ruleVersion,
          triggerTransactionId: transaction.id,
          triggeredRules: evaluation.triggeredRules.map((r) => r.code),
        },
      });

      if (!evaluation.shouldAlert) {
        continue;
      }

      const existingAlert = await repos.alerts.findOpenByAccountId(accountId);
      if (!existingAlert) {
        const alert = await repos.alerts.create({
          alertCode: generateAlertCode(),
          accountId,
          assessmentId: assessment.id,
          severity: evaluation.level,
          status: "needs_review",
          patternCode: evaluation.primaryPatternCode,
          associatedAmount: transaction.amount,
          currency: transaction.currency,
        });
        await repos.alerts.linkTransaction(alert.id, transaction.id);
        alerts.push(alert);

        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.label,
          action: "alert.generated",
          entity: "alert",
          entityId: alert.id,
          reason: `Advisory alert generated for ${evaluation.primaryPatternCode} (score ${assessment.score})`,
          metadata: {
            alertCode: alert.alertCode,
            accountId,
            assessmentId: assessment.id,
            severity: alert.severity,
            patternCode: alert.patternCode,
            transactionId: transaction.id,
          },
        });
      } else {
        await repos.alerts.linkTransaction(existingAlert.id, transaction.id);
        const nextSeverity =
          SEVERITY_RANK[evaluation.level] >= SEVERITY_RANK[existingAlert.severity]
            ? evaluation.level
            : existingAlert.severity;

        const updated = await repos.alerts.updateFromAssessment({
          id: existingAlert.id,
          assessmentId: assessment.id,
          severity: nextSeverity,
          patternCode: evaluation.primaryPatternCode,
          associatedAmount: transaction.amount,
        });
        const finalAlert = updated ?? existingAlert;
        alerts.push(finalAlert);

        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.label,
          action: "alert.linked_transaction",
          entity: "alert",
          entityId: finalAlert.id,
          reason: `Linked subsequent transaction to open alert (score ${assessment.score})`,
          metadata: {
            accountId,
            assessmentId: assessment.id,
            severity: finalAlert.severity,
            transactionId: transaction.id,
          },
        });
      }
    }

    return { assessments, alerts };
  }
}
