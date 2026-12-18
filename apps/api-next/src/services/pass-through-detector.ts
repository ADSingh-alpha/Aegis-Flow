import type { RiskAssessmentResult, SignalScores, TransactionRecord } from "../types.js";
import {
  classifyRiskCategory,
  DEFAULT_DETECTION_CONFIG,
  type DetectionConfig,
} from "./detection-config.js";
import { extractAccountFeatures } from "./detection-features.js";

/**
 * Deterministic, explainable advisory mule-account risk assessment engine.
 * All scores and explanations are advisory indicators for human review — never autonomous freezes.
 */
export function evaluateAccountRisk(
  accountId: string,
  accountRef: string,
  transactions: readonly TransactionRecord[],
  referenceTimeIso: string,
  config: DetectionConfig = DEFAULT_DETECTION_CONFIG,
): RiskAssessmentResult {
  const features = extractAccountFeatures(accountId, transactions, referenceTimeIso, config);
  const triggeredRules: string[] = [];
  const explanations: string[] = [];

  // 1. Transaction Velocity Score (0..weights.velocity)
  let velocityScore = 0;
  const shortTotal = features.velocity.incoming5m + features.velocity.outgoing5m;
  if (shortTotal >= config.thresholds.velocityShortCount) {
    velocityScore += Math.round(config.weights.velocity * 0.65);
    triggeredRules.push("VELOCITY_SHORT_WINDOW_BURST");
    explanations.push(
      `Account ${accountRef} recorded ${shortTotal} transfers within a 5-minute window (${features.velocity.incoming5m} incoming, ${features.velocity.outgoing5m} outgoing).`,
    );
  }
  if (features.velocity.total1h >= config.thresholds.velocityMediumCount) {
    velocityScore += Math.round(config.weights.velocity * 0.35);
    triggeredRules.push("VELOCITY_1H_HIGH_FREQUENCY");
    explanations.push(
      `Account ${accountRef} observed ${features.velocity.total1h} total transactions within 1 hour.`,
    );
  }
  velocityScore = Math.min(velocityScore, config.weights.velocity);

  // 2. Pass-Through Score (0..weights.passThrough)
  let passThroughScore = 0;
  if (features.passThrough.isHighPassThrough) {
    const ratioPct = Math.round(Math.min(features.passThrough.passThroughRatio1h, 1) * 100);
    passThroughScore =
      features.passThrough.passThroughRatio1h >= 0.9
        ? config.weights.passThrough
        : Math.round(config.weights.passThrough * 0.8);
    triggeredRules.push("RAPID_PASS_THROUGH_RATIO");
    explanations.push(
      `Account ${accountRef} received ${features.velocity.incoming1h} incoming transfers in 1 hour and transferred out ~${ratioPct}% of received value, retaining unusually little balance.`,
    );
  }

  // 3. Short Holding-Time Score (0..weights.shortHoldingTime)
  let shortHoldingScore = 0;
  if (features.holdingTime.shortHoldingPairs >= config.thresholds.shortHoldingMinPairs) {
    shortHoldingScore =
      features.holdingTime.minHoldingSeconds !== null && features.holdingTime.minHoldingSeconds <= 60
        ? config.weights.shortHoldingTime
        : Math.round(config.weights.shortHoldingTime * 0.75);
    triggeredRules.push("SHORT_HOLDING_PERIOD");
    explanations.push(
      `Observed ${features.holdingTime.shortHoldingPairs} incoming-to-outgoing transfer intervals under ${config.thresholds.shortHoldingSeconds}s (minimum ${Math.round(features.holdingTime.minHoldingSeconds ?? 0)}s).`,
    );
  }

  // 4. Unusual Amount Score (0..weights.unusualAmount)
  let unusualAmountScore = 0;
  if (features.amounts.maxIdenticalCount >= config.thresholds.repeatedAmountMinCount) {
    unusualAmountScore += Math.round(config.weights.unusualAmount * 0.65);
    triggeredRules.push("REPEATED_IDENTICAL_AMOUNTS");
    explanations.push(
      `Detected ${features.amounts.maxIdenticalCount} transfers with identical amounts in 24 hours.`,
    );
  } else if (features.amounts.nearIdenticalCount >= config.thresholds.repeatedAmountMinCount) {
    unusualAmountScore += Math.round(config.weights.unusualAmount * 0.5);
    triggeredRules.push("NEAR_IDENTICAL_AMOUNTS");
    explanations.push(
      `Detected ${features.amounts.nearIdenticalCount} transfers with near-identical values within 3% tolerance.`,
    );
  }
  if (
    features.amounts.hasHistoricalBaseline &&
    features.amounts.spikeRatio !== null &&
    features.amounts.spikeRatio >= config.thresholds.amountSpikeMultiplier
  ) {
    unusualAmountScore += Math.round(config.weights.unusualAmount * 0.45);
    triggeredRules.push("HISTORICAL_AMOUNT_SPIKE");
    explanations.push(
      `Latest transfer (${features.amounts.latestAmount.toFixed(2)}) is ${features.amounts.spikeRatio.toFixed(1)}x above the prior 24h account average.`,
    );
  }
  unusualAmountScore = Math.min(unusualAmountScore, config.weights.unusualAmount);

  // 5. Graph-Based Relationship Score (0..weights.graph)
  let graphScore = 0;
  if (features.graph.distinctSenders24h >= config.thresholds.fanInMinSenders) {
    graphScore += Math.round(config.weights.graph * 0.55);
    triggeredRules.push("GRAPH_FAN_IN_CONCENTRATION");
    explanations.push(
      `Multiple counterparties (${features.graph.distinctSenders24h} distinct senders) transferred funds to ${accountRef} in 24 hours.`,
    );
  }
  if (features.graph.distinctReceivers24h >= config.thresholds.fanOutMinReceivers) {
    graphScore += Math.round(config.weights.graph * 0.55);
    triggeredRules.push("GRAPH_FAN_OUT_DISPERSION");
    explanations.push(
      `Account ${accountRef} distributed funds onward to ${features.graph.distinctReceivers24h} distinct downstream accounts in 24 hours.`,
    );
  }
  if (features.graph.repeatedCorridors > 0) {
    graphScore += Math.round(config.weights.graph * 0.25);
    triggeredRules.push("GRAPH_REPEATED_CORRIDOR");
    explanations.push(
      `Observed ${features.graph.repeatedCorridors} repeated account-to-account transfer corridor(s) in 24 hours.`,
    );
  }
  graphScore = Math.min(graphScore, config.weights.graph);

  const signalScores: SignalScores = {
    velocity: velocityScore,
    passThrough: passThroughScore,
    shortHoldingTime: shortHoldingScore,
    unusualAmount: unusualAmountScore,
    graph: graphScore,
  };

  const riskScore = Math.min(
    100,
    Math.max(
      0,
      signalScores.velocity +
        signalScores.passThrough +
        signalScores.shortHoldingTime +
        signalScores.unusualAmount +
        signalScores.graph,
    ),
  );

  const riskCategory = classifyRiskCategory(riskScore);

  if (explanations.length === 0) {
    explanations.push(
      `Account ${accountRef} activity remains within baseline advisory thresholds (${features.velocity.total24h} transaction(s) observed in 24h).`,
    );
  }

  return {
    accountId,
    accountRef,
    riskScore,
    riskCategory,
    triggeredRules,
    signalScores,
    explanations,
    supportingTransactionIds: features.supportingTransactionIds,
    ruleVersion: config.ruleVersion,
    assessedAt: referenceTimeIso,
    advisoryOnly: true,
  };
}
