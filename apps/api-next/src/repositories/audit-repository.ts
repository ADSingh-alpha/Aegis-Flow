import { randomUUID } from "node:crypto";
import type { QueryExecutor } from "../db/types.js";
import type { AuditEventRecord } from "../types.js";

interface AuditRow {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  occurred_at: Date | string;
}

function mapAuditRow(row: AuditRow): AuditEventRecord {
  return {
    id: row.id,
    actorId: row.actor_id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: row.details ?? {},
    occurredAt: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at),
  };
}

export class AuditRepository {
  constructor(private readonly db: QueryExecutor) {}

  async recordEvent(input: {
    id?: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  }): Promise<AuditEventRecord> {
    const id = input.id ?? randomUUID();
    const result = await this.db.query<AuditRow>(
      `INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING id, actor_id, action, entity_type, entity_id, details, occurred_at`,
      [
        id,
        input.actorId,
        input.action,
        input.entityType,
        input.entityId,
        JSON.stringify(input.details ?? {}),
      ],
    );
    return mapAuditRow(result.rows[0]);
  }

  async listByEntity(entityType: string, entityId: string): Promise<AuditEventRecord[]> {
    const result = await this.db.query<AuditRow>(
      `SELECT id, actor_id, action, entity_type, entity_id, details, occurred_at
       FROM audit_events
       WHERE entity_type = $1 AND entity_id = $2
       ORDER BY occurred_at DESC`,
      [entityType, entityId],
    );
    return result.rows.map(mapAuditRow);
  }

  async listEvents(filters: {
    entityType?: string;
    actorId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<AuditEventRecord[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (filters.entityType) {
      values.push(filters.entityType);
      conditions.push(`entity_type = $${values.length}`);
    }
    if (filters.actorId) {
      values.push(filters.actorId);
      conditions.push(`actor_id = $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    values.push(limit);
    const limitParam = `$${values.length}`;
    values.push(offset);
    const offsetParam = `$${values.length}`;

    const result = await this.db.query<AuditRow>(
      `SELECT id, actor_id, action, entity_type, entity_id, details, occurred_at
       FROM audit_events
       ${whereClause}
       ORDER BY occurred_at DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      values,
    );
    return result.rows.map(mapAuditRow);
  }
}
