import crypto from "node:crypto";
import type { CaseDisposition, CaseNoteRecord, CaseRecord, CaseStatus, DbClient } from "../db/types.js";

interface CaseRow {
  id: string;
  alert_id: string;
  assignee_id: string | null;
  status: CaseStatus;
  disposition: CaseDisposition | null;
  created_at: Date;
  updated_at: Date;
  closed_at: Date | null;
}

interface CaseNoteRow {
  id: string;
  case_id: string;
  author_id: string;
  note: string;
  created_at: Date;
}

function mapCase(row: CaseRow): CaseRecord {
  return {
    id: row.id,
    alertId: row.alert_id,
    assigneeId: row.assignee_id,
    status: row.status,
    disposition: row.disposition,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
  };
}

function mapCaseNote(row: CaseNoteRow): CaseNoteRecord {
  return {
    id: row.id,
    caseId: row.case_id,
    authorId: row.author_id,
    note: row.note,
    createdAt: new Date(row.created_at),
  };
}

export interface ListCasesFilter {
  status?: CaseStatus;
  assigneeId?: string;
  disposition?: CaseDisposition;
  limit?: number;
  offset?: number;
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

interface EnrichedCaseRow extends CaseRow {
  alert_code: string | null;
  alert_status: string;
  severity: string;
  pattern_code: string;
  account_id: string;
  account_external_ref: string;
  account_display_name: string;
  assignee_email: string | null;
  assignee_name: string | null;
}

function mapEnrichedCase(row: EnrichedCaseRow): EnrichedCaseItem {
  return {
    ...mapCase(row),
    alertCode: row.alert_code,
    alertStatus: row.alert_status,
    severity: row.severity,
    patternCode: row.pattern_code,
    accountId: row.account_id,
    accountExternalRef: row.account_external_ref,
    accountDisplayName: row.account_display_name,
    assigneeEmail: row.assignee_email,
    assigneeName: row.assignee_name,
  };
}

export interface CreateCaseInput {
  id?: string;
  alertId: string;
  assigneeId?: string | null;
  status?: CaseStatus;
}

export class CasesRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: CreateCaseInput): Promise<CaseRecord> {
    const id = input.id ?? crypto.randomUUID();
    const result = await this.db.query<CaseRow>(
      `INSERT INTO cases (id, alert_id, assignee_id, status)
       VALUES ($1, $2, $3, $4)
       RETURNING id, alert_id, assignee_id, status, disposition, created_at, updated_at, closed_at`,
      [id, input.alertId, input.assigneeId ?? null, input.status ?? "open"],
    );
    return mapCase(result.rows[0]);
  }

  async findById(id: string): Promise<CaseRecord | null> {
    const result = await this.db.query<CaseRow>(
      `SELECT id, alert_id, assignee_id, status, disposition, created_at, updated_at, closed_at
       FROM cases
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ? mapCase(result.rows[0]) : null;
  }

  async findByAlertId(alertId: string): Promise<CaseRecord | null> {
    const result = await this.db.query<CaseRow>(
      `SELECT id, alert_id, assignee_id, status, disposition, created_at, updated_at, closed_at
       FROM cases
       WHERE alert_id = $1`,
      [alertId],
    );
    return result.rows[0] ? mapCase(result.rows[0]) : null;
  }

  async assign(caseId: string, assigneeId: string | null): Promise<CaseRecord | null> {
    const result = await this.db.query<CaseRow>(
      `UPDATE cases
       SET assignee_id = $2::uuid,
           status = CASE WHEN status = 'open' AND $2::uuid IS NOT NULL THEN 'in_review'::case_status ELSE status END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, alert_id, assignee_id, status, disposition, created_at, updated_at, closed_at`,
      [caseId, assigneeId],
    );
    return result.rows[0] ? mapCase(result.rows[0]) : null;
  }

  async close(caseId: string, disposition: CaseDisposition): Promise<CaseRecord | null> {
    const result = await this.db.query<CaseRow>(
      `UPDATE cases
       SET status = 'closed',
           disposition = $2,
           closed_at = now(),
           updated_at = now()
       WHERE id = $1
       RETURNING id, alert_id, assignee_id, status, disposition, created_at, updated_at, closed_at`,
      [caseId, disposition],
    );
    return result.rows[0] ? mapCase(result.rows[0]) : null;
  }

  async addNote(caseId: string, authorId: string, note: string, id?: string): Promise<CaseNoteRecord> {
    const noteId = id ?? crypto.randomUUID();
    const result = await this.db.query<CaseNoteRow>(
      `INSERT INTO case_notes (id, case_id, author_id, note)
       VALUES ($1, $2, $3, $4)
       RETURNING id, case_id, author_id, note, created_at`,
      [noteId, caseId, authorId, note.trim()],
    );
    return mapCaseNote(result.rows[0]);
  }

  async listNotes(caseId: string): Promise<CaseNoteRecord[]> {
    const result = await this.db.query<CaseNoteRow>(
      `SELECT id, case_id, author_id, note, created_at
       FROM case_notes
       WHERE case_id = $1
       ORDER BY created_at ASC`,
      [caseId],
    );
    return result.rows.map(mapCaseNote);
  }

  async listFiltered(
    filter: ListCasesFilter = {},
  ): Promise<{ items: EnrichedCaseItem[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`c.status = $${params.length}`);
    }
    if (filter.assigneeId) {
      params.push(filter.assigneeId);
      conditions.push(`c.assignee_id = $${params.length}`);
    }
    if (filter.disposition) {
      params.push(filter.disposition);
      conditions.push(`c.disposition = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRes = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM cases c ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const limit = filter.limit ?? 50;
    const offset = filter.offset ?? 0;
    const listParams = [...params, limit, offset];

    const res = await this.db.query<EnrichedCaseRow>(
      `SELECT
         c.id, c.alert_id, c.assignee_id, c.status, c.disposition, c.created_at, c.updated_at, c.closed_at,
         al.alert_code, al.status AS alert_status, al.severity, al.pattern_code,
         acc.id AS account_id, acc.external_ref AS account_external_ref, acc.display_name AS account_display_name,
         u.email AS assignee_email, u.display_name AS assignee_name
       FROM cases c
       JOIN alerts al ON al.id = c.alert_id
       JOIN accounts acc ON acc.id = al.account_id
       LEFT JOIN users u ON u.id = c.assignee_id
       ${whereClause}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: res.rows.map(mapEnrichedCase),
      total,
    };
  }
}
