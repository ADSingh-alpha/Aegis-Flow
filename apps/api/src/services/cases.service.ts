import type {
  AccountRecord,
  AlertRecord,
  CaseNoteRecord,
  CaseRecord,
  DbClient,
  DbPool,
  RiskAssessmentRecord,
} from "../db/types.js";
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../errors/app-error.js";
import { createRepositories, type EnrichedCaseItem } from "../repositories/index.js";
import type {
  AddCaseNotePayload,
  CreateCasePayload,
  ListCasesQuery,
  UpdateCasePayload,
} from "../validators/cases.schema.js";
import type { AuthenticatedUser } from "./auth.service.js";

export interface CaseListResult {
  items: EnrichedCaseItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface CaseDetailResult {
  case: CaseRecord;
  alert: AlertRecord;
  account: AccountRecord;
  assessment: RiskAssessmentRecord;
  notes: CaseNoteRecord[];
}

export class CasesService {
  constructor(private readonly db: DbPool | null) {}

  private requireDb(): DbPool {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return this.db;
  }

  private async validateAssignee(txDb: DbClient, assigneeId: string): Promise<void> {
    const user = await createRepositories(txDb).users.findById(assigneeId);
    if (!user) {
      throw new NotFoundError(`Assignee user '${assigneeId}' not found`, "USER_NOT_FOUND");
    }
    if (!user.active) {
      throw new ValidationError("Cannot assign case to an inactive user");
    }
    if (user.role === "viewer") {
      throw new ValidationError("Cannot assign investigation case to a read-only viewer");
    }
  }

  async listCases(query: ListCasesQuery): Promise<CaseListResult> {
    const db = this.requireDb();
    const { items, total } = await createRepositories(db).cases.listFiltered(query);
    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async getCaseDetails(caseId: string): Promise<CaseDetailResult> {
    const db = this.requireDb();
    const repos = createRepositories(db);

    const caseRecord = await repos.cases.findById(caseId);
    if (!caseRecord) {
      throw new NotFoundError(`Case '${caseId}' not found`, "CASE_NOT_FOUND");
    }

    const alert = await repos.alerts.findById(caseRecord.alertId);
    if (!alert) {
      throw new NotFoundError("Linked alert not found", "ALERT_NOT_FOUND");
    }

    const [account, assessment, notes] = await Promise.all([
      repos.accounts.findById(alert.accountId),
      repos.assessments.findById(alert.assessmentId),
      repos.cases.listNotes(caseRecord.id),
    ]);

    if (!account || !assessment) {
      throw new NotFoundError("Linked case context missing", "CASE_CONTEXT_NOT_FOUND");
    }

    return {
      case: caseRecord,
      alert,
      account,
      assessment,
      notes,
    };
  }

  async createCase(
    payload: CreateCasePayload,
    actor: AuthenticatedUser,
  ): Promise<{ case: CaseRecord; notes: CaseNoteRecord[] }> {
    const db = this.requireDb();

    return db.withTransaction(async (txDb) => {
      const repos = createRepositories(txDb);

      const alert = await repos.alerts.findById(payload.alertId);
      if (!alert) {
        throw new NotFoundError(`Alert '${payload.alertId}' not found`, "ALERT_NOT_FOUND");
      }

      const existingCase = await repos.cases.findByAlertId(alert.id);
      if (existingCase) {
        throw new ConflictError(
          `A case already exists for alert '${alert.id}'`,
          "CASE_EXISTS",
          { caseId: existingCase.id },
        );
      }

      if (payload.assigneeId) {
        await this.validateAssignee(txDb, payload.assigneeId);
      }

      const createdCase = await repos.cases.create({
        alertId: alert.id,
        assigneeId: payload.assigneeId ?? null,
        status: payload.assigneeId ? "in_review" : "open",
      });

      if (alert.status === "needs_review") {
        await repos.alerts.updateStatus(alert.id, "investigating");
        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.email,
          action: "alert.status_updated",
          entity: "alert",
          entityId: alert.id,
          reason: "Case opened for investigation",
          metadata: { fromStatus: "needs_review", toStatus: "investigating", caseId: createdCase.id },
        });
      }

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.email,
        action: "case.created",
        entity: "case",
        entityId: createdCase.id,
        reason: "Investigation case opened",
        metadata: {
          alertId: alert.id,
          assigneeId: createdCase.assigneeId,
          status: createdCase.status,
        },
      });

      const notes: CaseNoteRecord[] = [];
      if (payload.initialNote) {
        const note = await repos.cases.addNote(createdCase.id, actor.id, payload.initialNote);
        notes.push(note);
        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.email,
          action: "case.note_added",
          entity: "case",
          entityId: createdCase.id,
          reason: "Initial case note added",
          metadata: { noteId: note.id },
        });
      }

      return { case: createdCase, notes };
    });
  }

  async updateCase(
    caseId: string,
    payload: UpdateCasePayload,
    actor: AuthenticatedUser,
  ): Promise<CaseRecord> {
    const db = this.requireDb();

    return db.withTransaction(async (txDb) => {
      const repos = createRepositories(txDb);
      let current = await repos.cases.findById(caseId);
      if (!current) {
        throw new NotFoundError(`Case '${caseId}' not found`, "CASE_NOT_FOUND");
      }
      if (current.status === "closed") {
        throw new ConflictError("Closed cases cannot be modified", "CASE_CLOSED");
      }

      if (payload.assigneeId !== undefined) {
        if (payload.assigneeId !== null) {
          await this.validateAssignee(txDb, payload.assigneeId);
        }
        const assigned = await repos.cases.assign(current.id, payload.assigneeId);
        if (assigned) {
          current = assigned;
        }
        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.email,
          action: "case.assigned",
          entity: "case",
          entityId: current.id,
          reason: payload.reason ?? "Case assignment updated",
          metadata: { assigneeId: payload.assigneeId },
        });
      }

      if (payload.status === "closed" && payload.disposition) {
        const closed = await repos.cases.close(current.id, payload.disposition);
        if (!closed) {
          throw new NotFoundError(`Case '${caseId}' not found`, "CASE_NOT_FOUND");
        }
        current = closed;

        const linkedAlert = await repos.alerts.findById(current.alertId);
        if (linkedAlert && linkedAlert.status !== "resolved" && linkedAlert.status !== "dismissed") {
          const nextAlertStatus =
            payload.disposition === "false_positive" ? "dismissed" : "resolved";
          await repos.alerts.updateStatus(linkedAlert.id, nextAlertStatus);
          await repos.audit.append({
            actorId: actor.id,
            actorLabel: actor.email,
            action: "alert.status_updated",
            entity: "alert",
            entityId: linkedAlert.id,
            reason: `Case closed with disposition '${payload.disposition}'`,
            metadata: {
              fromStatus: linkedAlert.status,
              toStatus: nextAlertStatus,
              caseId: current.id,
            },
          });
        }

        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.email,
          action: "case.closed",
          entity: "case",
          entityId: current.id,
          reason: payload.reason ?? `Closed with disposition '${payload.disposition}'`,
          metadata: {
            disposition: payload.disposition,
            closedAt: current.closedAt?.toISOString() ?? null,
          },
        });
      } else if (payload.status && payload.status !== current.status) {
        const statusRes = await txDb.query<{ updated_at: Date }>(
          `UPDATE cases SET status = $2, updated_at = now() WHERE id = $1 RETURNING updated_at`,
          [current.id, payload.status],
        );
        current = {
          ...current,
          status: payload.status,
          updatedAt: new Date(statusRes.rows[0].updated_at),
        };
        await repos.audit.append({
          actorId: actor.id,
          actorLabel: actor.email,
          action: "case.status_updated",
          entity: "case",
          entityId: current.id,
          reason: payload.reason ?? `Case status updated to '${payload.status}'`,
          metadata: { status: payload.status },
        });
      }

      return current;
    });
  }

  async addNote(
    caseId: string,
    payload: AddCaseNotePayload,
    actor: AuthenticatedUser,
  ): Promise<CaseNoteRecord> {
    const db = this.requireDb();

    return db.withTransaction(async (txDb) => {
      const repos = createRepositories(txDb);
      const current = await repos.cases.findById(caseId);
      if (!current) {
        throw new NotFoundError(`Case '${caseId}' not found`, "CASE_NOT_FOUND");
      }
      if (current.status === "closed") {
        throw new ConflictError("Cannot add notes to a closed case", "CASE_CLOSED");
      }

      const note = await repos.cases.addNote(caseId, actor.id, payload.note);

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.email,
        action: "case.note_added",
        entity: "case",
        entityId: caseId,
        reason: "Analyst note added to case",
        metadata: { noteId: note.id },
      });

      return note;
    });
  }
}
