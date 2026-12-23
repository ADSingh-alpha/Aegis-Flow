import type { AccountRecord, EnrichedAlertItem, TransactionRecord } from "./api/types";

export type AccountStatus = "normal" | "elevated" | "frozen";
export type DemoMode = "idle" | "normal" | "attack";

export interface GraphAccountNode {
  id: string;
  shortId: string;
  label: string;
  holder: string;
  position: [number, number, number];
  riskScore: number;
  status: AccountStatus;
  role: "source" | "mule" | "hub" | "retail";
  velocityFlag: string | null;
  balanceInr: number;
  blockedAmountInr: number;
  hops: string[];
  freezeLatencyMs: number | null;
}

export interface GraphLink {
  id: string;
  from: string;
  to: string;
  kind: "p2p" | "layering";
  active: boolean;
  amountInr: number;
}

export function formatMoney(amount: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency.toUpperCase()} ${amount.toFixed(2)}`;
  }
}

function deterministicPosition(index: number, total: number): [number, number, number] {
  const safeTotal = Math.max(1, total);
  const angle = (index / safeTotal) * Math.PI * 2;
  const radius = 4.2 + (index % 3) * 1.15;
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const y = ((index % 4) - 1.5) * 1.1;
  return [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(z.toFixed(2))];
}

export function buildLiveGraphData(
  accounts: AccountRecord[],
  transactions: TransactionRecord[],
  alerts: EnrichedAlertItem[],
): { nodes: GraphAccountNode[]; links: GraphLink[] } {
  const alertByAccount = new Map<string, EnrichedAlertItem>();
  for (const al of alerts) {
    const existing = alertByAccount.get(al.accountId);
    if (!existing || al.riskScore > existing.riskScore) {
      alertByAccount.set(al.accountId, al);
    }
  }

  const txVolumeByAccount = new Map<string, number>();
  for (const tx of transactions) {
    const amt = Number(tx.amount);
    txVolumeByAccount.set(tx.senderId, (txVolumeByAccount.get(tx.senderId) ?? 0) + amt);
    txVolumeByAccount.set(tx.receiverId, (txVolumeByAccount.get(tx.receiverId) ?? 0) + amt);
  }

  const nodes: GraphAccountNode[] = accounts.map((acc, index) => {
    const alert = alertByAccount.get(acc.id);
    const isSimulatedHold = acc.status === "simulated_hold";
    const isElevated =
      Boolean(alert && (alert.status === "needs_review" || alert.status === "investigating")) ||
      acc.status === "monitored";

    const status: AccountStatus = isSimulatedHold
      ? "frozen"
      : isElevated
        ? "elevated"
        : "normal";

    const shortId = acc.externalRef.slice(-4);
    const volume = txVolumeByAccount.get(acc.id) ?? 0;

    return {
      id: acc.id,
      shortId,
      label: acc.displayName,
      holder: `${acc.externalRef} · ${acc.institutionRef}`,
      position: deterministicPosition(index, accounts.length),
      riskScore: alert?.riskScore ?? (isElevated ? 65 : 15),
      status,
      role: alert ? "mule" : "retail",
      velocityFlag: alert?.patternCode ?? null,
      balanceInr: alert ? Number(alert.associatedAmount) : volume,
      blockedAmountInr: isSimulatedHold ? volume : 0,
      hops: [acc.externalRef],
      freezeLatencyMs: null,
    };
  });

  const nodeIds = new Set(nodes.map((n) => n.id));
  const seenEdges = new Set<string>();
  const links: GraphLink[] = [];

  for (const tx of transactions) {
    if (!nodeIds.has(tx.senderId) || !nodeIds.has(tx.receiverId)) continue;
    const edgeKey = `${tx.senderId}->${tx.receiverId}`;
    if (seenEdges.has(edgeKey)) continue;
    seenEdges.add(edgeKey);

    const hasAlertEndpoint =
      alertByAccount.has(tx.senderId) || alertByAccount.has(tx.receiverId);

    links.push({
      id: tx.id,
      from: tx.senderId,
      to: tx.receiverId,
      kind: hasAlertEndpoint ? "layering" : "p2p",
      active: true,
      amountInr: Number(tx.amount),
    });
  }

  return { nodes, links };
}
