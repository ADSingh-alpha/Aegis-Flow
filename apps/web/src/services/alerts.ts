import { requestApiNext } from "./api-next";

export type AlertSeverity = "critical" | "high" | "medium";
export type AlertStatus = "needs_review" | "investigating" | "resolved" | "dismissed";
export type RiskCategory = "Low Risk" | "Medium Risk" | "High Risk" | "Critical Risk";

export interface SignalScores {
  velocity?: number;
  passThrough?: number;
  shortHoldingTime?: number;
  unusualAmount?: number;
  graph?: number;
}

export interface ApiAlert {
  id: string;
  accountId: string;
  accountName: string;
  amount: number;
  currency: string;
  riskScore: number;
  severity: AlertSeverity;
  pattern: string;
  transactionCount: number;
  detectedAt: string;
  status: AlertStatus;
  riskCategory?: RiskCategory;
  ruleVersion?: string;
  triggeredRules?: string[];
  signalScores?: SignalScores;
  explanations?: string[];
  supportingTransactionIds?: string[];
}

export async function fetchAlerts(): Promise<ApiAlert[]> {
  return requestApiNext<ApiAlert[]>("/alerts");
}

export async function investigateAlert(alertId: string): Promise<ApiAlert> {
  return requestApiNext<ApiAlert>(`/alerts/${encodeURIComponent(alertId)}/investigate`, {
    method: "POST",
    body: {},
  });
}
