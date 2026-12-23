import type {
  AccountRecord,
  AlertRecord,
  AlertStatus,
  CaseNoteRecord,
  CaseRecord,
  DbPool,
  RiskAssessmentRecord,
  TransactionRecord,
} from "../db/types.js";
import { ConflictError, NotFoundError, ServiceUnavailableError } from "../errors/app-error.js";
import { createRepositories, type EnrichedAlertItem } from "../repositories/index.js";
import type { ListAlertsQuery, UpdateAlertStatusPayload } from "../validators/alerts.schema.js";
import type { AuthenticatedUser } from "./auth.service.js";

const ALLOWED_ALERT_TRANSITIONS: Record<AlertStatus, readonly AlertStatus[]> = {
  needs_review: ["investigating", "resolved", "dismissed"],
  investigating: ["needs_review", "resolved", "dismissed"],
  resolved: ["investigating"],
  dismissed: ["investigating"],
};

export interface AlertListResult {
  items: EnrichedAlertItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AlertDetailResult {
  alert: AlertRecord;
  account: AccountRecord;
  assessment: RiskAssessmentRecord;
  transactions: TransactionRecord[];
  case: CaseRecord | null;
  notes: CaseNoteRecord[];
}

export class AlertsService {
  constructor(private readonly db: DbPool | null) {}

  private requireDb(): DbPool {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return this.db;
  }

  async listAlerts(query: ListAlertsQuery): Promise<AlertListResult> {
    const db = this.requireDb();
    const repos = createRepositories(db);
    const { items, total } = await repos.alerts.listEnriched(query);
    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async getAlertDetails(alertId: string): Promise<AlertDetailResult> {
    const db = this.requireDb();
    const repos = createRepositories(db);

    const alert = await repos.alerts.findById(alertId);
    if (!alert) {
      throw new NotFoundError(`Alert '${alertId}' not found`, "ALERT_NOT_FOUND");
    }

    const [account, assessment, txIds, caseRecord] = await Promise.all([
      repos.accounts.findById(alert.accountId),
      repos.assessments.findById(alert.assessmentId),
      repos.alerts.listLinkedTransactionIds(alert.id),
      repos.cases.findByAlertId(alert.id),
    ]);

    if (!account || !assessment) {
      throw new NotFoundError("Linked alert context missing", "ALERT_CONTEXT_NOT_FOUND");
    }

    const [transactions, notes] = await Promise.all([
      repos.transactions.findByIds(txIds),
      caseRecord ? repos.cases.listNotes(caseRecord.id) : Promise.resolve([]),
    ]);

    return {
      alert,
      account,
      assessment,
      transactions,
      case: caseRecord,
      notes,
    };
  }

  async transitionStatus(
    alertId: string,
    payload: UpdateAlertStatusPayload,
    actor: AuthenticatedUser,
  ): Promise<AlertRecord> {
    const db = this.requireDb();

    return db.withTransaction(async (txDb) => {
      const repos = createRepositories(txDb);
      const current = await repos.alerts.findById(alertId);
      if (!current) {
        throw new NotFoundError(`Alert '${alertId}' not found`, "ALERT_NOT_FOUND");
      }

      const allowed = ALLOWED_ALERT_TRANSITIONS[current.status];
      if (!allowed.includes(payload.status)) {
        throw new ConflictError(
          `Cannot transition alert from '${current.status}' to '${payload.status}'`,
          "INVALID_STATUS_TRANSITION",
        );
      }

      const updated = await repos.alerts.updateStatus(alertId, payload.status);
      if (!updated) {
        throw new NotFoundError(`Alert '${alertId}' not found`, "ALERT_NOT_FOUND");
      }

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.email,
        action: "alert.status_updated",
        entity: "alert",
        entityId: updated.id,
        reason: payload.reason ?? `Status changed from ${current.status} to ${updated.status}`,
        metadata: {
          fromStatus: current.status,
          toStatus: updated.status,
        },
      });

      return updated;
    });
  }
}
