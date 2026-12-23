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

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
}

export interface DbReadiness {
  ok: boolean;
  database: "connected" | "disconnected" | "unconfigured";
  migrationsApplied: number;
  latencyMs: number;
  error?: string;
}

export interface DbPool extends DbClient {
  withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  checkReadiness(): Promise<DbReadiness>;
  end(): Promise<void>;
}

export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountRecord {
  id: string;
  externalRef: string;
  institutionRef: string;
  displayName: string;
  countryCode: string | null;
  status: AccountStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionRecord {
  id: string;
  sourceRef: string;
  senderId: string;
  receiverId: string;
  amount: string;
  currency: string;
  channel: string;
  occurredAt: Date;
  ingestedAt: Date;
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
  assessedAt: Date;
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
  createdAt: Date;
  updatedAt: Date;
}

export interface CaseRecord {
  id: string;
  alertId: string;
  assigneeId: string | null;
  status: CaseStatus;
  disposition: CaseDisposition | null;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
}

export interface CaseNoteRecord {
  id: string;
  caseId: string;
  authorId: string;
  note: string;
  createdAt: Date;
}

export interface AuditEventRecord {
  id: string;
  actorId: string | null;
  actorLabel: string;
  action: string;
  entity: string;
  entityId: string;
  reason: string | null;
  timestamp: Date;
  metadata: Record<string, unknown>;
}
