import { randomUUID } from "node:crypto";
import { withTransaction } from "../db/pool.js";
import type { PoolLike, QueryExecutor } from "../db/types.js";
import type { CaseNoteRecord, CaseRecord, CaseStatus, UserRole } from "../types.js";
import { AuditRepository } from "./audit-repository.js";

export class CaseDomainError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "CaseDomainError";
  }
}

export const ALLOWED_CASE_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  needs_review: ["investigating"],
  investigating: ["resolved", "dismissed"],
  resolved: [],
  dismissed: [],
};

interface CaseRow {
  id: string;
  alert_id: string;
  alert_code: string;
  assigned_to: string | null;
  assigned_to_email: string | null;
  status: CaseStatus;
  disposition: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  resolved_at: Date | string | null;
}

interface CaseNoteRow {
  id: string;
  case_id: string;
  author_id: string;
  author_email: string;
  author_role: UserRole;
  note: string;
  created_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapCaseRow(row: CaseRow): CaseRecord {
  return {
    id: row.id,
    alertId: row.alert_id,
    alertCode: row.alert_code,
    assignedTo: row.assigned_to,
    assignedToEmail: row.assigned_to_email,
    status: row.status,
    disposition: row.disposition,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : null,
  };
}

function mapCaseNoteRow(row: CaseNoteRow): CaseNoteRecord {
  return {
    id: row.id,
    caseId: row.case_id,
    authorId: row.author_id,
    authorEmail: row.author_email,
    authorRole: row.author_role,
    note: row.note,
    createdAt: toIso(row.created_at),
  };
}

const CASE_SELECT = `
  SELECT
    c.id,
    c.alert_id,
    al.alert_code,
    c.assigned_to,
    u.email AS assigned_to_email,
    c.status,
    c.disposition,
    c.created_at,
    c.updated_at,
    c.resolved_at
  FROM cases c
  INNER JOIN alerts al ON al.id = c.alert_id
  LEFT JOIN users u ON u.id = c.assigned_to
`;

export class CaseRepository {
  constructor(private readonly db: PoolLike) {}

  async findById(caseId: string, executor: QueryExecutor = this.db): Promise<CaseRecord | null> {
    const result = await executor.query<CaseRow>(
      `${CASE_SELECT}
       WHERE c.id = $1
       LIMIT 1`,
      [caseId],
    );
    return result.rows[0] ? mapCaseRow(result.rows[0]) : null;
  }

  async listCases(filters: {
    status?: CaseStatus;
    assignedTo?: string;
    alertId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<CaseRecord[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (filters.status) {
      values.push(filters.status);
      conditions.push(`c.status = $${values.length}`);
    }
    if (filters.assignedTo) {
      values.push(filters.assignedTo);
      conditions.push(`c.assigned_to = $${values.length}`);
    }
    if (filters.alertId) {
      values.push(filters.alertId);
      conditions.push(`(c.alert_id::text = $${values.length} OR al.alert_code = $${values.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    values.push(limit);
    const limitParam = `$${values.length}`;
    values.push(offset);
    const offsetParam = `$${values.length}`;

    const result = await this.db.query<CaseRow>(
      `${CASE_SELECT}
       ${whereClause}
       ORDER BY c.created_at DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      values,
    );
    return result.rows.map(mapCaseRow);
  }

  async createCase(input: {
    alertIdentifier: string;
    assignedTo?: string | null;
    note?: string;
    actorId: string;
  }): Promise<CaseRecord> {
    return withTransaction(this.db, async (client) => {
      const alertResult = await client.query<{ id: string; alert_code: string }>(
        `SELECT id, alert_code
         FROM alerts
         WHERE alert_code = $1 OR id::text = $1
         LIMIT 1`,
        [input.alertIdentifier],
      );

      const alert = alertResult.rows[0];
      if (!alert) {
        throw new CaseDomainError(404, "Alert not found");
      }

      if (input.assignedTo) {
        const assignee = await client.query<{ id: string; is_active: boolean }>(
          "SELECT id, is_active FROM users WHERE id = $1 LIMIT 1",
          [input.assignedTo],
        );
        if (!assignee.rows[0] || !assignee.rows[0].is_active) {
          throw new CaseDomainError(400, "Assigned user must be an active user");
        }
      }

      const caseId = randomUUID();
      await client.query(
        `INSERT INTO cases (id, alert_id, assigned_to, status)
         VALUES ($1, $2, $3, 'needs_review')`,
        [caseId, alert.id, input.assignedTo ?? null],
      );

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action: "case.created",
        entityType: "case",
        entityId: caseId,
        details: {
          alertId: alert.id,
          alertCode: alert.alert_code,
          assignedTo: input.assignedTo ?? null,
          advisoryOnly: true,
        },
      });

      if (input.note) {
        const noteId = randomUUID();
        await client.query(
          `INSERT INTO case_notes (id, case_id, author_id, note)
           VALUES ($1, $2, $3, $4)`,
          [noteId, caseId, input.actorId, input.note],
        );
        await auditRepo.recordEvent({
          actorId: input.actorId,
          action: "case.note_added",
          entityType: "case",
          entityId: caseId,
          details: { noteId },
        });
      }

      const created = await this.findById(caseId, client);
      if (!created) {
        throw new Error("Created case could not be loaded");
      }
      return created;
    });
  }

  async assignCase(input: {
    caseId: string;
    assignedTo: string;
    actorId: string;
    reason?: string;
  }): Promise<CaseRecord> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findById(input.caseId, client);
      if (!existing) {
        throw new CaseDomainError(404, "Case not found");
      }

      const targetUser = await client.query<{ id: string; email: string; is_active: boolean }>(
        "SELECT id, email, is_active FROM users WHERE id = $1 LIMIT 1",
        [input.assignedTo],
      );
      if (!targetUser.rows[0]) {
        throw new CaseDomainError(404, "Assignee user not found");
      }
      if (!targetUser.rows[0].is_active) {
        throw new CaseDomainError(400, "Cannot assign case to an inactive user");
      }

      await client.query(
        `UPDATE cases
         SET assigned_to = $2, updated_at = now()
         WHERE id = $1`,
        [input.caseId, input.assignedTo],
      );

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action: "case.assigned",
        entityType: "case",
        entityId: input.caseId,
        details: {
          previousAssignedTo: existing.assignedTo,
          assignedTo: input.assignedTo,
          assignedToEmail: targetUser.rows[0].email,
          reason: input.reason ?? null,
        },
      });

      const updated = await this.findById(input.caseId, client);
      if (!updated) {
        throw new Error("Updated case could not be loaded");
      }
      return updated;
    });
  }

  async updateCaseStatus(input: {
    caseId: string;
    nextStatus: CaseStatus;
    disposition?: string;
    reason?: string;
    actorId: string;
    actorRole: UserRole;
  }): Promise<CaseRecord> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findById(input.caseId, client);
      if (!existing) {
        throw new CaseDomainError(404, "Case not found");
      }

      const allowed = ALLOWED_CASE_TRANSITIONS[existing.status];
      if (!allowed.includes(input.nextStatus)) {
        throw new CaseDomainError(
          400,
          `Invalid case status transition: ${existing.status} -> ${input.nextStatus}`,
        );
      }

      const isClosing = input.nextStatus === "resolved" || input.nextStatus === "dismissed";
      if (isClosing && input.actorRole === "analyst") {
        throw new CaseDomainError(
          403,
          "Forbidden: reviewer or admin role required to resolve or dismiss cases",
        );
      }

      if (isClosing && (!input.disposition || input.disposition.trim().length === 0)) {
        throw new CaseDomainError(
          400,
          "Disposition is required when resolving or dismissing a case",
        );
      }

      const cleanDisposition = isClosing ? input.disposition!.trim() : existing.disposition;

      await client.query(
        `UPDATE cases
         SET status = $2,
             disposition = $3,
             resolved_at = CASE WHEN $2 IN ('resolved', 'dismissed') THEN now() ELSE resolved_at END,
             updated_at = now()
         WHERE id = $1`,
        [input.caseId, input.nextStatus, cleanDisposition],
      );

      const action =
        input.nextStatus === "resolved"
          ? "case.resolved"
          : input.nextStatus === "dismissed"
            ? "case.dismissed"
            : "case.status_updated";

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.actorId,
        action,
        entityType: "case",
        entityId: input.caseId,
        details: {
          previousStatus: existing.status,
          nextStatus: input.nextStatus,
          disposition: cleanDisposition,
          reason: input.reason ?? null,
          advisoryOnly: true,
        },
      });

      const updated = await this.findById(input.caseId, client);
      if (!updated) {
        throw new Error("Updated case could not be loaded");
      }
      return updated;
    });
  }

  async addNote(input: {
    caseId: string;
    authorId: string;
    note: string;
  }): Promise<CaseNoteRecord> {
    return withTransaction(this.db, async (client) => {
      const existing = await this.findById(input.caseId, client);
      if (!existing) {
        throw new CaseDomainError(404, "Case not found");
      }

      const noteId = randomUUID();
      await client.query(
        `INSERT INTO case_notes (id, case_id, author_id, note)
         VALUES ($1, $2, $3, $4)`,
        [noteId, input.caseId, input.authorId, input.note.trim()],
      );

      await client.query("UPDATE cases SET updated_at = now() WHERE id = $1", [input.caseId]);

      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId: input.authorId,
        action: "case.note_added",
        entityType: "case",
        entityId: input.caseId,
        details: {
          noteId,
        },
      });

      const noteResult = await client.query<CaseNoteRow>(
        `SELECT cn.id, cn.case_id, cn.author_id, u.email AS author_email, u.role AS author_role,
                cn.note, cn.created_at
         FROM case_notes cn
         INNER JOIN users u ON u.id = cn.author_id
         WHERE cn.id = $1`,
        [noteId],
      );
      return mapCaseNoteRow(noteResult.rows[0]);
    });
  }

  async listNotes(caseId: string): Promise<CaseNoteRecord[] | null> {
    const existing = await this.findById(caseId);
    if (!existing) return null;

    const result = await this.db.query<CaseNoteRow>(
      `SELECT cn.id, cn.case_id, cn.author_id, u.email AS author_email, u.role AS author_role,
              cn.note, cn.created_at
       FROM case_notes cn
       INNER JOIN users u ON u.id = cn.author_id
       WHERE cn.case_id = $1
       ORDER BY cn.created_at ASC`,
      [caseId],
    );
    return result.rows.map(mapCaseNoteRow);
  }
}
