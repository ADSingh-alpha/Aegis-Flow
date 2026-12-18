export type AlertSeverity = "critical" | "high" | "medium";
export type AlertStatus = "needs_review" | "investigating" | "resolved" | "dismissed";

export type UserRole = "analyst" | "reviewer" | "admin";
export type CaseStatus = "needs_review" | "investigating" | "resolved" | "dismissed";

export interface Alert {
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
}

export interface Overview {
  transactionsPerSecond: number;
  alertsToday: number;
  accountsUnderReview: number;
  estimatedExposure: number;
  networkStatus: "operational" | "degraded";
  asOf: string;
}

export interface AccountRecord {
  id: string;
  externalRef: string;
  displayName: string;
  countryCode: string | null;
  createdAt: string;
}

export interface TransactionRecord {
  id: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amount: number;
  currency: string;
  occurredAt: string;
  ingestedAt: string;
  sourceEventId: string;
}

export interface AuditEventRecord {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  occurredAt: string;
}

export interface UserPublicRecord {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserAuthRecord extends UserPublicRecord {
  passwordHash: string;
}

export interface AuthSessionRecord {
  id: string;
  userId: string;
  tokenIdHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CaseRecord {
  id: string;
  alertId: string;
  alertCode: string;
  assignedTo: string | null;
  assignedToEmail: string | null;
  status: CaseStatus;
  disposition: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface CaseNoteRecord {
  id: string;
  caseId: string;
  authorId: string;
  authorEmail: string;
  authorRole: UserRole;
  note: string;
  createdAt: string;
}
