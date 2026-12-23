import { describe, expect, it } from "vitest";
import { evaluateAccountRiskV1 } from "../../src/detection/rules.v1.js";
import { RULE_VERSION_V1, type DetectionContext } from "../../src/detection/types.js";

const ACCOUNT = "00000000-0000-4000-8000-000000000010";

function makeTx(
  id: string,
  senderId: string,
  receiverId: string,
  amount: number,
  occurredAtIso: string,
) {
  return {
    id,
    sourceRef: `SRC-${id}`,
    senderId,
    receiverId,
    amount,
    currency: "USD",
    occurredAt: new Date(occurredAtIso),
  };
}

describe("evaluateAccountRiskV1", () => {
  it("scores normal P2P activity as low with no alert", () => {
    const trigger = makeTx("tx-1", ACCOUNT, "peer-1", 120, "2026-12-17T14:30:00Z");
    const ctx: DetectionContext = {
      accountId: ACCOUNT,
      triggerTransaction: trigger,
      recentTransactions24h: [trigger],
      baseline: {
        priorTxCount30d: 18,
        priorAmounts30d: [90, 110, 130, 140, 100, 115],
        priorHoursUtc30d: [12, 13, 14, 15, 16, 17],
        previousTxAt: new Date("2026-12-16T14:00:00Z"),
      },
      graph: {
        uniqueSenders24h: 0,
        uniqueReceivers24h: 1,
        uniqueSenders7d: 1,
        uniqueReceivers7d: 2,
        twoHopCounterpartyCount7d: 2,
      },
    };

    const result = evaluateAccountRiskV1(ctx);
    expect(result.ruleVersion).toBe(RULE_VERSION_V1);
    expect(result.score).toBe(0);
    expect(result.level).toBe("low");
    expect(result.shouldAlert).toBe(false);
    expect(result.primaryPatternCode).toBe("normal_activity");
  });

  it("scores synthetic rapid pass-through mule cluster as critical with explainable reasons", () => {
    const txs24h = [
      makeTx("in-1", "src-1", ACCOUNT, 5000, "2026-12-17T10:00:00Z"),
      makeTx("in-2", "src-2", ACCOUNT, 4950, "2026-12-17T10:01:00Z"),
      makeTx("in-3", "src-3", ACCOUNT, 5020, "2026-12-17T10:02:00Z"),
      makeTx("in-4", "src-4", ACCOUNT, 4980, "2026-12-17T10:03:00Z"),
      makeTx("in-5", "src-5", ACCOUNT, 5000, "2026-12-17T10:04:00Z"),
      makeTx("out-1", ACCOUNT, "dst-1", 4950, "2026-12-17T10:04:30Z"),
      makeTx("out-2", ACCOUNT, "dst-2", 4960, "2026-12-17T10:05:00Z"),
      makeTx("out-3", ACCOUNT, "dst-3", 4990, "2026-12-17T10:05:30Z"),
      makeTx("out-4", ACCOUNT, "dst-4", 4970, "2026-12-17T10:06:00Z"),
      makeTx("out-5", ACCOUNT, "dst-5", 4980, "2026-12-17T10:06:30Z"),
    ];
    const trigger = txs24h[txs24h.length - 1];

    const ctx: DetectionContext = {
      accountId: ACCOUNT,
      triggerTransaction: trigger,
      recentTransactions24h: txs24h,
      baseline: {
        priorTxCount30d: 2,
        priorAmounts30d: [150, 200],
        priorHoursUtc30d: [10, 11],
        previousTxAt: new Date("2026-11-25T10:00:00Z"),
      },
      graph: {
        uniqueSenders24h: 5,
        uniqueReceivers24h: 5,
        uniqueSenders7d: 5,
        uniqueReceivers7d: 5,
        twoHopCounterpartyCount7d: 10,
      },
    };

    const result = evaluateAccountRiskV1(ctx);
    expect(result.score).toBeGreaterThanOrEqual(85);
    expect(result.level).toBe("critical");
    expect(result.shouldAlert).toBe(true);

    const codes = result.triggeredRules.map((r) => r.code);
    expect(codes).toContain("velocity_burst");
    expect(codes).toContain("short_holding_time");
    expect(codes).toContain("high_pass_through_ratio");
    expect(codes).toContain("fan_in_concentration");
    expect(codes).toContain("fan_out_distribution");
    expect(codes).toContain("cluster_relay_centrality");
    expect(codes).toContain("repeated_amounts");
    expect(codes).toContain("dormant_to_active");
    expect(result.reasons.length).toBe(result.triggeredRules.length);
    expect(result.evidence.window24hTransactionIds).toHaveLength(10);
  });

  it("detects unusual amount and off-hours deviation when baseline is sufficient, and skips on sparse history", () => {
    const offHourTx = makeTx("tx-night", "peer-2", ACCOUNT, 6000, "2026-12-17T02:15:00Z");

    const richCtx: DetectionContext = {
      accountId: ACCOUNT,
      triggerTransaction: offHourTx,
      recentTransactions24h: [offHourTx],
      baseline: {
        priorTxCount30d: 6,
        priorAmounts30d: [100, 120, 110, 95, 105, 130],
        priorHoursUtc30d: [10, 11, 13, 14, 15, 16],
        previousTxAt: new Date("2026-12-15T12:00:00Z"),
      },
      graph: {
        uniqueSenders24h: 1,
        uniqueReceivers24h: 0,
        uniqueSenders7d: 1,
        uniqueReceivers7d: 0,
        twoHopCounterpartyCount7d: 1,
      },
    };

    const richResult = evaluateAccountRiskV1(richCtx);
    const richCodes = richResult.triggeredRules.map((r) => r.code);
    expect(richCodes).toContain("unusual_amount");
    expect(richCodes).toContain("time_of_day_deviation");

    const sparseCtx: DetectionContext = {
      ...richCtx,
      baseline: {
        priorTxCount30d: 2,
        priorAmounts30d: [100, 120],
        priorHoursUtc30d: [10, 11],
        previousTxAt: new Date("2026-12-15T12:00:00Z"),
      },
    };

    const sparseResult = evaluateAccountRiskV1(sparseCtx);
    const sparseCodes = sparseResult.triggeredRules.map((r) => r.code);
    expect(sparseCodes).not.toContain("unusual_amount");
    expect(sparseCodes).not.toContain("time_of_day_deviation");
    expect(sparseResult.signals.hasAmountBaseline).toBe(false);
  });
});
