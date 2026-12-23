import type { AlertSeverity, RiskCategory } from "../types.js";

export interface DetectionConfig {
  ruleVersion: string;
  windowsMs: {
    short: number; // 5 minutes
    medium: number; // 1 hour
    long: number; // 24 hours
  };
  weights: {
    velocity: number;
    passThrough: number;
    shortHoldingTime: number;
    unusualAmount: number;
    graph: number;
  };
  thresholds: {
    velocityShortCount: number;
    velocityMediumCount: number;
    passThroughMinRatio: number;
    passThroughMinIncomingCount: number;
    shortHoldingSeconds: number;
    shortHoldingMinPairs: number;
    repeatedAmountMinCount: number;
    nearIdenticalTolerance: number;
    amountSpikeMultiplier: number;
    fanInMinSenders: number;
    fanOutMinReceivers: number;
    alertMinScore: number;
  };
}

export const DEFAULT_DETECTION_CONFIG: DetectionConfig = {
  ruleVersion: "v1.0.0",
  windowsMs: {
    short: 5 * 60 * 1000,
    medium: 60 * 60 * 1000,
    long: 24 * 60 * 60 * 1000,
  },
  weights: {
    velocity: 25,
    passThrough: 25,
    shortHoldingTime: 20,
    unusualAmount: 15,
    graph: 15,
  },
  thresholds: {
    velocityShortCount: 4,
    velocityMediumCount: 10,
    passThroughMinRatio: 0.75,
    passThroughMinIncomingCount: 2,
    shortHoldingSeconds: 300,
    shortHoldingMinPairs: 2,
    repeatedAmountMinCount: 3,
    nearIdenticalTolerance: 0.03,
    amountSpikeMultiplier: 3,
    fanInMinSenders: 3,
    fanOutMinReceivers: 3,
    alertMinScore: 30,
  },
};

/**
 * Initial configurable advisory thresholds — not calibrated fraud probabilities.
 */
export function classifyRiskCategory(score: number): RiskCategory {
  if (score >= 80) return "Critical Risk";
  if (score >= 60) return "High Risk";
  if (score >= 30) return "Medium Risk";
  return "Low Risk";
}

export function severityFromRiskScore(score: number): AlertSeverity {
  if (score >= 80) return "critical";
  if (score >= 60) return "high";
  return "medium";
}
