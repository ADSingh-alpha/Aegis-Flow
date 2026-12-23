export type UserRole = "admin" | "analyst" | "viewer";
export type AccountStatus = "active" | "monitored" | "simulated_hold" | "closed";
export type RiskLevel = "low" | "medium" | "high" | "critical";
export type AlertSeverity = "low" | "medium" | "high" | "critical";
export type AlertStatus = "needs_review" | "investigating" | "resolved" | "dismissed";
export type CaseStatus = "open" | "in_review" | "closed";
export type CaseDisposition =
  | "confirmed_suspicious"
  | "false_positive"
  | "inconclusive"
  | "escalated";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
}

export interface LoginResponse {
  token: string;
  expiresIn: string;
  user: AuthenticatedUser;
}

export interface AccountRecord {
  id: string;
  externalRef: string;
  institutionRef: string;
  displayName: string;
  countryCode: string | null;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionRecord {
  id: string;
  sourceRef: string;
  senderId: string;
  receiverId: string;
  amount: string;
  currency: string;
  channel: string;
  occurredAt: string;
  ingestedAt: string;
}

export interface RiskAssessmentRecord {
  id: string;
  accountId: string;
  triggerTransactionId: string | null;
  score: number;
  level: RiskLevel;
  ruleVersion: string;
  signals: Record<string, unknown>;
  reasons: string[];
  evidence: Record<string, unknown>;
  assessedAt: string;
}

export interface AlertRecord {
  id: string;
  alertCode: string | null;
  accountId: string;
  assessmentId: string;
  severity: AlertSeverity;
  status: AlertStatus;
  patternCode: string;
  associatedAmount: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnrichedAlertItem extends AlertRecord {
  accountExternalRef: string;
  accountDisplayName: string;
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
  caseId: string | null;
  caseStatus: CaseStatus | null;
  assigneeId: string | null;
}

export interface CaseRecord {
  id: string;
  alertId: string;
  assigneeId: string | null;
  status: CaseStatus;
  disposition: CaseDisposition | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface EnrichedCaseItem extends CaseRecord {
  alertCode: string | null;
  alertStatus: string;
  severity: string;
  patternCode: string;
  accountId: string;
  accountExternalRef: string;
  accountDisplayName: string;
  assigneeEmail: string | null;
  assigneeName: string | null;
}

export interface CaseNoteRecord {
  id: string;
  caseId: string;
  authorId: string;
  note: string;
  createdAt: string;
}

export interface AuditEventRecord {
  id: string;
  actorId: string | null;
  actorLabel: string;
  action: string;
  entity: string;
  entityId: string;
  reason: string | null;
  timestamp: string;
  metadata: Record<string, unknown>;
}

export interface OverviewSummary {
  totalAccounts: number;
  totalTransactions: number;
  totalAlerts: number;
  openAlerts: number;
  alertsToday: number;
  accountsUnderReview: number;
  openCases: number;
  closedCases: number;
  estimatedExposure: number;
  transactionsLast24h: number;
  patternBreakdown: { patternCode: string; count: number; percent: number }[];
  severityBreakdown: { severity: AlertSeverity; count: number }[];
  asOf: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface AlertDetailResponse {
  alert: AlertRecord;
  account: AccountRecord;
  assessment: RiskAssessmentRecord;
  transactions: TransactionRecord[];
  case: CaseRecord | null;
  notes: CaseNoteRecord[];
}

export interface AccountProfileResponse {
  account: AccountRecord;
  transactions: TransactionRecord[];
  riskAssessments: RiskAssessmentRecord[];
}

export interface IngestSingleResponse {
  status: "created" | "duplicate";
  deduplicated: boolean;
  transaction: TransactionRecord;
  assessments?: RiskAssessmentRecord[];
  alerts?: AlertRecord[];
}

export interface BulkIngestResponse {
  summary: {
    total: number;
    created: number;
    deduplicated: number;
    failed: number;
  };
  results: {
    row: number;
    sourceRef: string | null;
    status: "created" | "deduplicated" | "failed";
    transactionId?: string;
    alertsTriggered?: number;
    error?: { code: string; message: string };
  }[];
}
