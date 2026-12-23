import type { RiskLevel } from "../db/types.js";

export const RULE_VERSION_V1 = "v1.0.0";
export const ALERT_SCORE_THRESHOLD = 45;

export interface DetectionTransactionSample {
  id: string;
  sourceRef: string;
  senderId: string;
  receiverId: string;
  amount: number;
  currency: string;
  occurredAt: Date;
}

export interface DetectionBaselineStats {
  priorTxCount30d: number;
  priorAmounts30d: number[];
  priorHoursUtc30d: number[];
  previousTxAt: Date | null;
}

export interface DetectionGraphMetrics {
  uniqueSenders24h: number;
  uniqueReceivers24h: number;
  uniqueSenders7d: number;
  uniqueReceivers7d: number;
  twoHopCounterpartyCount7d: number;
}

export interface DetectionContext {
  accountId: string;
  triggerTransaction: DetectionTransactionSample;
  recentTransactions24h: DetectionTransactionSample[];
  baseline: DetectionBaselineStats;
  graph: DetectionGraphMetrics;
}

export interface TriggeredRuleSignal {
  code: string;
  category: "velocity" | "flow" | "behavior";
  points: number;
  maxPoints: number;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface RiskEvaluationResult {
  ruleVersion: string;
  score: number;
  level: RiskLevel;
  shouldAlert: boolean;
  primaryPatternCode: string;
  signals: Record<string, number | string | boolean | null>;
  triggeredRules: TriggeredRuleSignal[];
  reasons: string[];
  evidence: {
    triggerTransactionId: string;
    triggerSourceRef: string;
    evaluatedAt: string;
    window24hTransactionIds: string[];
    metrics: Record<string, number | string | boolean | null>;
  };
}
