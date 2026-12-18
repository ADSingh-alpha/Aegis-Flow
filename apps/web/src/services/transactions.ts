import type { AlertSeverity, AlertStatus, RiskCategory, SignalScores } from "./alerts";
import { requestApiNext } from "./api-next";

export interface ApiTransaction {
  id: string;
  sourceAccountId: string;
  destinationAccountId: string;
  sourceAccountRef: string;
  destinationAccountRef: string;
  amount: number;
  currency: string;
  occurredAt: string;
  ingestedAt: string;
  sourceEventId: string;
}

export interface ListTransactionsResponse {
  transactions: ApiTransaction[];
  limit: number;
  offset: number;
}

export interface IngestTransactionPayload {
  source_event_id: string;
  sender_account: string;
  receiver_account: string;
  amount: number;
  currency: string;
  occurred_at: string;
}

export interface RiskAssessmentItem {
  id?: string;
  accountId: string;
  accountRef: string;
  riskScore: number;
  riskCategory: RiskCategory;
  triggeredRules: string[];
  signalScores: Required<SignalScores>;
  explanations: string[];
  supportingTransactionIds: string[];
  ruleVersion: string;
  assessedAt: string;
  advisoryOnly: true;
}

export interface GeneratedAlertSummary {
  id: string;
  alertCode: string;
  accountId: string;
  accountRef: string;
  severity: AlertSeverity;
  status: AlertStatus;
  riskScore: number;
  riskCategory: RiskCategory;
  pattern: string;
  ruleVersion: string;
  action: "created" | "updated";
}

export interface IngestTransactionResponse {
  status: "ingested" | "duplicate";
  duplicate: boolean;
  transaction: Omit<ApiTransaction, "sourceAccountRef" | "destinationAccountRef">;
  assessments: RiskAssessmentItem[];
  alerts: GeneratedAlertSummary[];
}

export async function fetchTransactions(params: {
  account?: string;
  currency?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<ListTransactionsResponse> {
  return requestApiNext<ListTransactionsResponse>("/transactions", {
    query: {
      account: params.account,
      currency: params.currency,
      limit: params.limit,
      offset: params.offset,
    },
  });
}

export async function ingestTransaction(
  payload: IngestTransactionPayload,
): Promise<IngestTransactionResponse> {
  return requestApiNext<IngestTransactionResponse>("/transactions/ingest", {
    method: "POST",
    body: payload,
  });
}
