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
  riskCategory?: RiskCategory;
  ruleVersion?: string;
  triggeredRules?: string[];
  signalScores?: Partial<SignalScores>;
  explanations?: string[];
  supportingTransactionIds?: string[];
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

export interface TransactionWithAccountRefs extends TransactionRecord {
  sourceAccountRef: string;
  destinationAccountRef: string;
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

export type RiskCategory = "Low Risk" | "Medium Risk" | "High Risk" | "Critical Risk";

export interface SignalScores {
  velocity: number;
  passThrough: number;
  shortHoldingTime: number;
  unusualAmount: number;
  graph: number;
}

export interface RiskAssessmentResult {
  id?: string;
  accountId: string;
  accountRef: string;
  riskScore: number;
  riskCategory: RiskCategory;
  triggeredRules: string[];
  signalScores: SignalScores;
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

export interface IngestTransactionResult {
  status: "ingested" | "duplicate";
  duplicate: boolean;
  transaction: TransactionRecord;
  assessments: RiskAssessmentResult[];
  alerts: GeneratedAlertSummary[];
}

export interface GraphNode {
  id: string;
  accountRef: string;
  displayName: string;
  countryCode: string | null;
  riskScore: number | null;
  riskCategory: RiskCategory | null;
  advisoryOnly: true;
}

export interface GraphEdge {
  source: string;
  sourceRef: string;
  target: string;
  targetRef: string;
  transactionCount: number;
  volume: number;
  currency: string;
  lastTransactionAt: string;
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  pagination: {
    limitNodes: number;
    limitEdges: number;
    offset: number;
  };
}
