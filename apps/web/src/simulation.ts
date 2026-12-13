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

export interface FeedItem {
  id: string;
  timestamp: string;
  accountId: string;
  accountLabel: string;
  counterpartyLabel: string;
  amountInr: number;
  riskScore: number;
  velocityFlag: string;
  kind: "p2p" | "anomaly" | "freeze";
  frozen: boolean;
}

export interface PatternMetric {
  name: string;
  count: number;
  percent: number;
  color: "mint" | "violet" | "amber" | "blue";
}

export const formatInr = (amount: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);

export const formatTimeNow = (): string => {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
};

export function createInitialNodes(): GraphAccountNode[] {
  return [
    {
      id: "AC-10482",
      shortId: "4821",
      label: "Account •• 4821",
      holder: "Aarav Traders (Demo)",
      position: [-6.8, 1.4, 2.2],
      riskScore: 42,
      status: "normal",
      role: "source",
      velocityFlag: null,
      balanceInr: 485000,
      blockedAmountInr: 0,
      hops: ["External IMPS Inflow", "AC-10482"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-29017",
      shortId: "9017",
      label: "Account •• 9017",
      holder: "Kestrel Shell Acc",
      position: [-3.2, 2.6, -1.6],
      riskScore: 68,
      status: "elevated",
      role: "mule",
      velocityFlag: "2 hops in 5 sec",
      balanceInr: 320000,
      blockedAmountInr: 0,
      hops: ["AC-10482", "AC-29017"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-55129",
      shortId: "5129",
      label: "Account •• 5129",
      holder: "Vortex Digital Hub",
      position: [0.2, 0.8, 1.8],
      riskScore: 74,
      status: "elevated",
      role: "mule",
      velocityFlag: "Rapid pass-through",
      balanceInr: 410000,
      blockedAmountInr: 0,
      hops: ["AC-29017", "AC-55129"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-33648",
      shortId: "3648",
      label: "Account •• 3648",
      holder: "Nova Layering Exit",
      position: [4.2, 2.3, -0.8],
      riskScore: 42,
      status: "normal",
      role: "hub",
      velocityFlag: null,
      balanceInr: 295000,
      blockedAmountInr: 0,
      hops: ["AC-55129", "AC-33648"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-67305",
      shortId: "7305",
      label: "Account •• 7305",
      holder: "Meera Logistics",
      position: [-4.4, -1.9, -2.9],
      riskScore: 28,
      status: "normal",
      role: "retail",
      velocityFlag: null,
      balanceInr: 145000,
      blockedAmountInr: 0,
      hops: ["AC-67305", "AC-88214"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-88214",
      shortId: "8214",
      label: "Account •• 8214",
      holder: "Zenith Payments",
      position: [-0.8, -2.1, -3.6],
      riskScore: 31,
      status: "normal",
      role: "mule",
      velocityFlag: null,
      balanceInr: 230000,
      blockedAmountInr: 0,
      hops: ["AC-67305", "AC-88214"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-11183",
      shortId: "1183",
      label: "Account •• 1183",
      holder: "Priya Retail Store",
      position: [5.9, -1.2, -3.4],
      riskScore: 19,
      status: "normal",
      role: "retail",
      velocityFlag: null,
      balanceInr: 86000,
      blockedAmountInr: 0,
      hops: ["AC-88214", "AC-11183"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-42056",
      shortId: "2056",
      label: "Account •• 2056",
      holder: "Horizon Crypto Desk",
      position: [6.8, 0.3, 2.7],
      riskScore: 38,
      status: "normal",
      role: "hub",
      velocityFlag: null,
      balanceInr: 360000,
      blockedAmountInr: 0,
      hops: ["AC-33648", "AC-42056"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-77742",
      shortId: "7742",
      label: "Account •• 7742",
      holder: "Surya FinServe",
      position: [3.1, -2.4, 3.3],
      riskScore: 36,
      status: "normal",
      role: "mule",
      velocityFlag: null,
      balanceInr: 190000,
      blockedAmountInr: 0,
      hops: ["AC-55129", "AC-77742"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-66093",
      shortId: "6093",
      label: "Account •• 6093",
      holder: "Indus UPI Merchant",
      position: [-1.4, -1.3, 4.4],
      riskScore: 18,
      status: "normal",
      role: "retail",
      velocityFlag: null,
      balanceInr: 64000,
      blockedAmountInr: 0,
      hops: ["AC-66093", "AC-77742"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-33361",
      shortId: "3361",
      label: "Account •• 3361",
      holder: "Rohan Verma (P2P)",
      position: [-6.1, -1.6, 3.8],
      riskScore: 15,
      status: "normal",
      role: "retail",
      velocityFlag: null,
      balanceInr: 42000,
      blockedAmountInr: 0,
      hops: ["AC-33361", "AC-66093"],
      freezeLatencyMs: null,
    },
    {
      id: "AC-91402",
      shortId: "1402",
      label: "Account •• 1402",
      holder: "Delta Mule Relay",
      position: [0.4, 3.1, -4.1],
      riskScore: 44,
      status: "normal",
      role: "mule",
      velocityFlag: null,
      balanceInr: 275000,
      blockedAmountInr: 0,
      hops: ["AC-29017", "AC-91402"],
      freezeLatencyMs: null,
    },
  ];
}

export function createInitialLinks(): GraphLink[] {
  return [
    { id: "L-1", from: "AC-33361", to: "AC-66093", kind: "p2p", active: true, amountInr: 4500 },
    { id: "L-2", from: "AC-66093", to: "AC-77742", kind: "p2p", active: true, amountInr: 12000 },
    { id: "L-3", from: "AC-67305", to: "AC-88214", kind: "p2p", active: true, amountInr: 18500 },
    { id: "L-4", from: "AC-88214", to: "AC-11183", kind: "p2p", active: true, amountInr: 9200 },
    { id: "L-5", from: "AC-67305", to: "AC-33361", kind: "p2p", active: true, amountInr: 6400 },
    { id: "L-6", from: "AC-11183", to: "AC-42056", kind: "p2p", active: true, amountInr: 24000 },
    { id: "L-7", from: "AC-77742", to: "AC-42056", kind: "p2p", active: true, amountInr: 15000 },
    // Layering attack links (progressively activate during Rapid Layering Attack)
    { id: "ATK-1", from: "AC-10482", to: "AC-29017", kind: "layering", active: false, amountInr: 485000 },
    { id: "ATK-2", from: "AC-29017", to: "AC-55129", kind: "layering", active: true, amountInr: 472000 },
    { id: "ATK-3", from: "AC-55129", to: "AC-33648", kind: "layering", active: false, amountInr: 460000 },
    { id: "ATK-4", from: "AC-33648", to: "AC-42056", kind: "layering", active: false, amountInr: 448000 },
    { id: "ATK-5", from: "AC-29017", to: "AC-91402", kind: "layering", active: false, amountInr: 215000 },
    { id: "ATK-6", from: "AC-91402", to: "AC-33648", kind: "layering", active: false, amountInr: 210000 },
    { id: "ATK-7", from: "AC-55129", to: "AC-77742", kind: "layering", active: false, amountInr: 185000 },
    { id: "ATK-8", from: "AC-88214", to: "AC-55129", kind: "layering", active: false, amountInr: 145000 },
  ];
}

export function createInitialFeed(): FeedItem[] {
  return [
    {
      id: "FD-1004",
      timestamp: "18:04:38",
      accountId: "AC-55129",
      accountLabel: "Account •• 5129",
      counterpartyLabel: "← •• 9017",
      amountInr: 410000,
      riskScore: 74,
      velocityFlag: "Rapid pass-through",
      kind: "anomaly",
      frozen: false,
    },
    {
      id: "FD-1003",
      timestamp: "18:04:19",
      accountId: "AC-29017",
      accountLabel: "Account •• 9017",
      counterpartyLabel: "→ •• 5129",
      amountInr: 128500,
      riskScore: 68,
      velocityFlag: "2 hops in 5 sec",
      kind: "anomaly",
      frozen: false,
    },
    {
      id: "FD-1002",
      timestamp: "18:03:54",
      accountId: "AC-66093",
      accountLabel: "Account •• 6093",
      counterpartyLabel: "→ •• 7742",
      amountInr: 12000,
      riskScore: 22,
      velocityFlag: "Normal P2P · UPI",
      kind: "p2p",
      frozen: false,
    },
    {
      id: "FD-1001",
      timestamp: "18:03:11",
      accountId: "AC-67305",
      accountLabel: "Account •• 7305",
      counterpartyLabel: "→ •• 8214",
      amountInr: 18500,
      riskScore: 28,
      velocityFlag: "Normal P2P · IMPS",
      kind: "p2p",
      frozen: false,
    },
  ];
}

export const basePatterns: PatternMetric[] = [
  { name: "Rapid pass-through", count: 14, percent: 38, color: "mint" },
  { name: "3+ Hop velocity burst", count: 10, percent: 27, color: "violet" },
  { name: "Shared mule beneficiary", count: 8, percent: 22, color: "amber" },
  { name: "New account high outflow", count: 5, percent: 13, color: "blue" },
];
