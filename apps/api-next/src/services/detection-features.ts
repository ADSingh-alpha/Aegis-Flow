import type { TransactionRecord } from "../types.js";
import type { DetectionConfig } from "./detection-config.js";

export interface VelocityFeatures {
  incoming5m: number;
  outgoing5m: number;
  incoming1h: number;
  outgoing1h: number;
  total1h: number;
  total24h: number;
  burstDetected: boolean;
}

export interface PassThroughFeatures {
  incomingAmount1h: number;
  outgoingAmount1h: number;
  passThroughRatio1h: number;
  retentionRatio1h: number;
  isHighPassThrough: boolean;
}

export interface HoldingTimeFeatures {
  pairedCount: number;
  shortHoldingPairs: number;
  minHoldingSeconds: number | null;
  medianHoldingSeconds: number | null;
}

export interface AmountFeatures {
  maxIdenticalCount: number;
  nearIdenticalCount: number;
  hasHistoricalBaseline: boolean;
  baselineAverage: number | null;
  latestAmount: number;
  spikeRatio: number | null;
}

export interface GraphFeatures {
  distinctSenders24h: number;
  distinctReceivers24h: number;
  totalTransactions24h: number;
  repeatedCorridors: number;
}

export interface AccountDetectionFeatures {
  velocity: VelocityFeatures;
  passThrough: PassThroughFeatures;
  holdingTime: HoldingTimeFeatures;
  amounts: AmountFeatures;
  graph: GraphFeatures;
  supportingTransactionIds: string[];
}

function toMs(iso: string): number {
  return Date.parse(iso);
}

export function extractAccountFeatures(
  accountId: string,
  transactions: readonly TransactionRecord[],
  referenceTimeIso: string,
  config: DetectionConfig,
): AccountDetectionFeatures {
  const refMs = toMs(referenceTimeIso);
  const txs24h = transactions
    .filter((tx) => {
      const ms = toMs(tx.occurredAt);
      return ms <= refMs && refMs - ms <= config.windowsMs.long;
    })
    .sort((a, b) => toMs(a.occurredAt) - toMs(b.occurredAt));

  const txs1h = txs24h.filter((tx) => refMs - toMs(tx.occurredAt) <= config.windowsMs.medium);
  const txs5m = txs1h.filter((tx) => refMs - toMs(tx.occurredAt) <= config.windowsMs.short);

  const incoming5m = txs5m.filter((tx) => tx.destinationAccountId === accountId).length;
  const outgoing5m = txs5m.filter((tx) => tx.sourceAccountId === accountId).length;
  const incoming1hList = txs1h.filter((tx) => tx.destinationAccountId === accountId);
  const outgoing1hList = txs1h.filter((tx) => tx.sourceAccountId === accountId);

  const velocity: VelocityFeatures = {
    incoming5m,
    outgoing5m,
    incoming1h: incoming1hList.length,
    outgoing1h: outgoing1hList.length,
    total1h: txs1h.length,
    total24h: txs24h.length,
    burstDetected:
      incoming5m + outgoing5m >= config.thresholds.velocityShortCount ||
      txs1h.length >= config.thresholds.velocityMediumCount,
  };

  // Pass-through within 1h window (uses aggregate incoming & outgoing evidence without asserting fund identity)
  const incomingAmount1h = incoming1hList.reduce((sum, tx) => sum + tx.amount, 0);
  const outgoingAmount1h = outgoing1hList.reduce((sum, tx) => sum + tx.amount, 0);
  const passThroughRatio1h =
    incomingAmount1h > 0 ? Math.min(outgoingAmount1h / incomingAmount1h, 1.5) : 0;
  const retentionRatio1h =
    incomingAmount1h > 0 ? Math.max(0, (incomingAmount1h - outgoingAmount1h) / incomingAmount1h) : 1;

  const passThrough: PassThroughFeatures = {
    incomingAmount1h,
    outgoingAmount1h,
    passThroughRatio1h,
    retentionRatio1h,
    isHighPassThrough:
      incoming1hList.length >= config.thresholds.passThroughMinIncomingCount &&
      outgoing1hList.length >= 1 &&
      passThroughRatio1h >= config.thresholds.passThroughMinRatio,
  };

  // Short holding-time: pair chronological incoming transfers to subsequent outgoing transfers
  const incoming24h = txs24h.filter((tx) => tx.destinationAccountId === accountId);
  const outgoing24h = txs24h.filter((tx) => tx.sourceAccountId === accountId);
  const holdingSeconds: number[] = [];
  let outIdx = 0;

  for (const inc of incoming24h) {
    const incMs = toMs(inc.occurredAt);
    while (outIdx < outgoing24h.length && toMs(outgoing24h[outIdx].occurredAt) < incMs) {
      outIdx += 1;
    }
    if (outIdx < outgoing24h.length) {
      const diffSec = (toMs(outgoing24h[outIdx].occurredAt) - incMs) / 1000;
      holdingSeconds.push(diffSec);
      outIdx += 1;
    }
  }

  const sortedHolding = [...holdingSeconds].sort((a, b) => a - b);
  const shortHoldingPairs = sortedHolding.filter(
    (sec) => sec <= config.thresholds.shortHoldingSeconds,
  ).length;
  const medianHoldingSeconds =
    sortedHolding.length > 0 ? sortedHolding[Math.floor(sortedHolding.length / 2)] : null;

  const holdingTime: HoldingTimeFeatures = {
    pairedCount: sortedHolding.length,
    shortHoldingPairs,
    minHoldingSeconds: sortedHolding.length > 0 ? sortedHolding[0] : null,
    medianHoldingSeconds,
  };

  // Unusual amounts: exact repeats, near-identical clusters, and historical baseline spikes
  const exactCounts = new Map<string, number>();
  for (const tx of txs24h) {
    const key = tx.amount.toFixed(2);
    exactCounts.set(key, (exactCounts.get(key) ?? 0) + 1);
  }
  const maxIdenticalCount = Math.max(0, ...exactCounts.values());

  let nearIdenticalCount = 0;
  for (let i = 0; i < txs24h.length; i += 1) {
    const base = txs24h[i].amount;
    let cluster = 1;
    for (let j = 0; j < txs24h.length; j += 1) {
      if (i === j) continue;
      if (Math.abs(txs24h[j].amount - base) / base <= config.thresholds.nearIdenticalTolerance) {
        cluster += 1;
      }
    }
    if (cluster > nearIdenticalCount) {
      nearIdenticalCount = cluster;
    }
  }

  const latestTx = txs24h[txs24h.length - 1];
  const priorTxs = txs24h.slice(0, -1);
  const hasHistoricalBaseline = priorTxs.length >= 3;
  const baselineAverage = hasHistoricalBaseline
    ? priorTxs.reduce((sum, tx) => sum + tx.amount, 0) / priorTxs.length
    : null;
  const spikeRatio =
    hasHistoricalBaseline && baselineAverage && baselineAverage > 0 && latestTx
      ? latestTx.amount / baselineAverage
      : null;

  const amounts: AmountFeatures = {
    maxIdenticalCount,
    nearIdenticalCount,
    hasHistoricalBaseline,
    baselineAverage,
    latestAmount: latestTx ? latestTx.amount : 0,
    spikeRatio,
  };

  // Graph connectivity within 24h
  const senders = new Set<string>();
  const receivers = new Set<string>();
  const corridorCounts = new Map<string, number>();

  for (const tx of txs24h) {
    if (tx.destinationAccountId === accountId) {
      senders.add(tx.sourceAccountId);
    }
    if (tx.sourceAccountId === accountId) {
      receivers.add(tx.destinationAccountId);
    }
    const corridor = `${tx.sourceAccountId}->${tx.destinationAccountId}`;
    corridorCounts.set(corridor, (corridorCounts.get(corridor) ?? 0) + 1);
  }

  const repeatedCorridors = Array.from(corridorCounts.values()).filter((c) => c >= 3).length;

  const graph: GraphFeatures = {
    distinctSenders24h: senders.size,
    distinctReceivers24h: receivers.size,
    totalTransactions24h: txs24h.length,
    repeatedCorridors,
  };

  return {
    velocity,
    passThrough,
    holdingTime,
    amounts,
    graph,
    supportingTransactionIds: txs24h.map((tx) => tx.id),
  };
}
