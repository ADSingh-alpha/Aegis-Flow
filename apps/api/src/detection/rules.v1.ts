import type { RiskLevel } from "../db/types.js";
import {
  ALERT_SCORE_THRESHOLD,
  RULE_VERSION_V1,
  type DetectionContext,
  type DetectionTransactionSample,
  type RiskEvaluationResult,
  type TriggeredRuleSignal,
} from "./types.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function scoreToLevel(score: number): RiskLevel {
  if (score >= 85) return "critical";
  if (score >= 65) return "high";
  if (score >= 40) return "medium";
  return "low";
}

function computeMinimumHoldingSeconds(
  accountId: string,
  txs24h: DetectionTransactionSample[],
): number | null {
  const inflows = txs24h
    .filter((t) => t.receiverId === accountId)
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const outflows = txs24h
    .filter((t) => t.senderId === accountId)
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

  let minSec: number | null = null;
  for (const outTx of outflows) {
    for (const inTx of inflows) {
      const diffMs = outTx.occurredAt.getTime() - inTx.occurredAt.getTime();
      if (diffMs >= 0) {
        const diffSec = Math.round(diffMs / 1000);
        if (minSec === null || diffSec < minSec) {
          minSec = diffSec;
        }
      }
    }
  }
  return minSec;
}

function countNearIdenticalAmounts(txs: DetectionTransactionSample[]): number {
  if (txs.length < 2) return 0;
  const amounts = txs.map((t) => t.amount);
  let maxCluster = 0;

  for (let i = 0; i < amounts.length; i += 1) {
    const base = amounts[i];
    if (base <= 0) continue;
    let matches = 0;
    for (let j = 0; j < amounts.length; j += 1) {
      if (Math.abs(amounts[j] - base) / base <= 0.02) {
        matches += 1;
      }
    }
    if (matches > maxCluster) {
      maxCluster = matches;
    }
  }

  return maxCluster >= 2 ? maxCluster : 0;
}

function mapRuleToPatternCode(ruleCode: string): string {
  switch (ruleCode) {
    case "short_holding_time":
    case "high_pass_through_ratio":
      return "rapid_pass_through";
    case "velocity_burst":
      return "velocity_burst";
    case "fan_in_concentration":
      return "fan_in_collection";
    case "fan_out_distribution":
      return "fan_out_distribution";
    case "cluster_relay_centrality":
      return "mule_cluster_relay";
    default:
      return "anomalous_behavior";
  }
}

export function evaluateAccountRiskV1(ctx: DetectionContext): RiskEvaluationResult {
  const refMs = ctx.triggerTransaction.occurredAt.getTime();
  const txs24h = ctx.recentTransactions24h;
  const txs1h = txs24h.filter((t) => refMs - t.occurredAt.getTime() <= HOUR_MS);

  const inflow24h = txs24h
    .filter((t) => t.receiverId === ctx.accountId)
    .reduce((sum, t) => sum + t.amount, 0);
  const outflow24h = txs24h
    .filter((t) => t.senderId === ctx.accountId)
    .reduce((sum, t) => sum + t.amount, 0);

  const triggeredRules: TriggeredRuleSignal[] = [];

  // --- A. VELOCITY SIGNALS (max 35 pts) ---
  const txCount1h = txs1h.length;
  const baselineHourlyRate = ctx.baseline.priorTxCount30d / (30 * 24);
  const burstRatio = baselineHourlyRate > 0 ? txCount1h / baselineHourlyRate : txCount1h;
  if (txCount1h >= 4 && (baselineHourlyRate === 0 || burstRatio >= 4)) {
    const points = txCount1h >= 8 ? 10 : 6;
    triggeredRules.push({
      code: "velocity_burst",
      category: "velocity",
      points,
      maxPoints: 10,
      reason: `Velocity burst: ${txCount1h} transactions in 1h vs ${round2(baselineHourlyRate)}/h 30-day baseline`,
      metrics: { txCount1h, baselineHourlyRate: round2(baselineHourlyRate), burstRatio: round2(burstRatio) },
    });
  }

  const minHoldingSeconds = computeMinimumHoldingSeconds(ctx.accountId, txs24h);
  if (minHoldingSeconds !== null && minHoldingSeconds <= 3600) {
    const points = minHoldingSeconds <= 120 ? 13 : minHoldingSeconds <= 900 ? 9 : 5;
    triggeredRules.push({
      code: "short_holding_time",
      category: "velocity",
      points,
      maxPoints: 13,
      reason: `Short holding time: funds transferred onward within ${minHoldingSeconds}s of inflow`,
      metrics: { minHoldingSeconds },
    });
  }

  const passThroughRatio = inflow24h > 0 ? outflow24h / inflow24h : 0;
  if (inflow24h >= 500 && outflow24h > 0 && passThroughRatio >= 0.75 && passThroughRatio <= 1.25) {
    const points = passThroughRatio >= 0.85 && passThroughRatio <= 1.1 ? 12 : 8;
    triggeredRules.push({
      code: "high_pass_through_ratio",
      category: "velocity",
      points,
      maxPoints: 12,
      reason: `High pass-through ratio (${round2(passThroughRatio * 100)}% of 24h inflow transferred out)`,
      metrics: {
        inflow24h: round2(inflow24h),
        outflow24h: round2(outflow24h),
        passThroughRatio: round2(passThroughRatio),
      },
    });
  }

  // --- B. FLOW / GRAPH SIGNALS (max 35 pts) ---
  const { uniqueSenders24h, uniqueReceivers24h, uniqueSenders7d, uniqueReceivers7d, twoHopCounterpartyCount7d } =
    ctx.graph;

  if (uniqueSenders24h >= 3) {
    const points = uniqueSenders24h >= 5 ? 12 : 7;
    triggeredRules.push({
      code: "fan_in_concentration",
      category: "flow",
      points,
      maxPoints: 12,
      reason: `Fan-in concentration: ${uniqueSenders24h} distinct senders transferred into this account within 24h`,
      metrics: { uniqueSenders24h },
    });
  }

  if (uniqueReceivers24h >= 3) {
    const points = uniqueReceivers24h >= 5 ? 12 : 7;
    triggeredRules.push({
      code: "fan_out_distribution",
      category: "flow",
      points,
      maxPoints: 12,
      reason: `Fan-out dispersion: funds sent to ${uniqueReceivers24h} distinct receivers within 24h`,
      metrics: { uniqueReceivers24h },
    });
  }

  const isRelayNode = uniqueSenders7d >= 2 && uniqueReceivers7d >= 2;
  if (isRelayNode && twoHopCounterpartyCount7d >= 4) {
    const points = twoHopCounterpartyCount7d >= 6 ? 11 : 7;
    triggeredRules.push({
      code: "cluster_relay_centrality",
      category: "flow",
      points,
      maxPoints: 11,
      reason: `Connected relay cluster: bridges ${uniqueSenders7d} senders and ${uniqueReceivers7d} receivers across ${twoHopCounterpartyCount7d} 2-hop counterparties (7d)`,
      metrics: { uniqueSenders7d, uniqueReceivers7d, twoHopCounterpartyCount7d },
    });
  } else if (twoHopCounterpartyCount7d >= 8) {
    triggeredRules.push({
      code: "cluster_relay_centrality",
      category: "flow",
      points: 5,
      maxPoints: 11,
      reason: `Elevated 2-hop counterparty density (${twoHopCounterpartyCount7d} connected accounts in 7d)`,
      metrics: { uniqueSenders7d, uniqueReceivers7d, twoHopCounterpartyCount7d },
    });
  }

  // --- C. BEHAVIOURAL SIGNALS (max 30 pts) ---
  const priorMedian = median(ctx.baseline.priorAmounts30d);
  const amountRatio = priorMedian > 0 ? ctx.triggerTransaction.amount / priorMedian : null;
  const hasAmountBaseline = ctx.baseline.priorAmounts30d.length >= 3 && priorMedian > 0;

  if (hasAmountBaseline && amountRatio !== null && amountRatio >= 3 && ctx.triggerTransaction.amount >= 500) {
    const points = amountRatio >= 5 && ctx.triggerTransaction.amount >= 1000 ? 10 : 6;
    triggeredRules.push({
      code: "unusual_amount",
      category: "behavior",
      points,
      maxPoints: 10,
      reason: `Unusual transaction amount (${round2(amountRatio)}x account 30d median of ${round2(priorMedian)})`,
      metrics: {
        amount: ctx.triggerTransaction.amount,
        priorMedian30d: round2(priorMedian),
        amountRatio: round2(amountRatio),
      },
    });
  }

  const nearIdenticalCount24h = countNearIdenticalAmounts(txs24h);
  if (nearIdenticalCount24h >= 2) {
    const points = nearIdenticalCount24h >= 3 ? 8 : 4;
    triggeredRules.push({
      code: "repeated_amounts",
      category: "behavior",
      points,
      maxPoints: 8,
      reason: `Repeated or near-identical transaction amounts (${nearIdenticalCount24h} transactions within ±2% in 24h)`,
      metrics: { nearIdenticalCount24h },
    });
  }

  const dormancyDays = ctx.baseline.previousTxAt
    ? round2((refMs - ctx.baseline.previousTxAt.getTime()) / DAY_MS)
    : null;
  if (dormancyDays !== null && dormancyDays >= 14 && (txs24h.length >= 2 || ctx.triggerTransaction.amount >= 1000)) {
    triggeredRules.push({
      code: "dormant_to_active",
      category: "behavior",
      points: 7,
      maxPoints: 7,
      reason: `Dormant-to-active shift after ${dormancyDays} days of inactivity`,
      metrics: { dormancyDays, txCount24h: txs24h.length },
    });
  }

  const txHourUtc = ctx.triggerTransaction.occurredAt.getUTCHours();
  const isOffHour = txHourUtc >= 0 && txHourUtc <= 4;
  const hadOffHourHistory = ctx.baseline.priorHoursUtc30d.some((h) => h >= 0 && h <= 4);
  if (ctx.baseline.priorHoursUtc30d.length >= 5 && isOffHour && !hadOffHourHistory) {
    triggeredRules.push({
      code: "time_of_day_deviation",
      category: "behavior",
      points: 5,
      maxPoints: 5,
      reason: `Time-of-day deviation: activity at ${String(txHourUtc).padStart(2, "0")}:00 UTC outside prior 30d schedule`,
      metrics: { txHourUtc, priorHistoryCount: ctx.baseline.priorHoursUtc30d.length },
    });
  }

  const totalPoints = triggeredRules.reduce((sum, rule) => sum + rule.points, 0);
  const score = Math.min(100, Math.max(0, Math.round(totalPoints)));
  const level = scoreToLevel(score);
  const shouldAlert = score >= ALERT_SCORE_THRESHOLD;

  const sortedRules = [...triggeredRules].sort((a, b) => b.points - a.points);
  const primaryPatternCode = sortedRules[0]
    ? mapRuleToPatternCode(sortedRules[0].code)
    : "normal_activity";

  const reasons =
    sortedRules.length > 0
      ? sortedRules.map((r) => r.reason)
      : ["No elevated pass-through, flow, or behavioural anomalies triggered under current rules."];

  const signals: Record<string, number | string | boolean | null> = {
    txCount1h,
    txCount24h: txs24h.length,
    baselineTxCount30d: ctx.baseline.priorTxCount30d,
    inflow24h: round2(inflow24h),
    outflow24h: round2(outflow24h),
    passThroughRatio: round2(passThroughRatio),
    minHoldingSeconds,
    uniqueSenders24h,
    uniqueReceivers24h,
    twoHopCounterpartyCount7d,
    hasAmountBaseline,
    amountRatio: amountRatio !== null ? round2(amountRatio) : null,
    nearIdenticalCount24h,
    dormancyDays,
    txHourUtc,
  };

  return {
    ruleVersion: RULE_VERSION_V1,
    score,
    level,
    shouldAlert,
    primaryPatternCode,
    signals,
    triggeredRules: sortedRules,
    reasons,
    evidence: {
      triggerTransactionId: ctx.triggerTransaction.id,
      triggerSourceRef: ctx.triggerTransaction.sourceRef,
      evaluatedAt: ctx.triggerTransaction.occurredAt.toISOString(),
      window24hTransactionIds: txs24h.map((t) => t.id),
      metrics: signals,
    },
  };
}
