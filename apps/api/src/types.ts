export type AlertSeverity = "critical" | "high" | "medium";

export interface Alert {
  id: string;
  accountId: string;
  accountName: string;
  amount: number;
  currency: "USD";
  riskScore: number;
  severity: AlertSeverity;
  pattern: string;
  transactionCount: number;
  detectedAt: string;
  status: "needs_review" | "investigating";
}

export interface Overview {
  transactionsPerSecond: number;
  alertsToday: number;
  accountsUnderReview: number;
  estimatedExposure: number;
  networkStatus: "operational";
  asOf: string;
}
