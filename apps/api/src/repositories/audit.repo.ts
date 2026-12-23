import crypto from "node:crypto";
import type { AuditEventRecord, DbClient } from "../db/types.js";

interface AuditEventRow {
  id: string;
  actor_id: string | null;
  actor_label: string;
  action: string;
  entity: string;
  entity_id: string;
  reason: string | null;
  timestamp: Date;
  metadata: Record<string, unknown>;
}

function mapAuditEvent(row: AuditEventRow): AuditEventRecord {
  return {
    id: row.id,
    actorId: row.actor_id,
    actorLabel: row.actor_label,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    reason: row.reason,
    timestamp: new Date(row.timestamp),
    metadata: row.metadata ?? {},
  };
}

export interface AppendAuditEventInput {
  id?: string;
  actorId?: string | null;
  actorLabel?: string;
  action: string;
  entity: string;
  entityId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ListAuditEventsFilter {
  entity?: string;
  entityId?: string;
  actorId?: string;
  action?: string;
  limit?: number;
  offset?: number;
}

export class AuditRepository {
  constructor(private readonly db: DbClient) {}

  async append(input: AppendAuditEventInput): Promise<AuditEventRecord> {
    const id = input.id ?? crypto.randomUUID();
    const result = await this.db.query<AuditEventRow>(
      `INSERT INTO audit_events (id, actor_id, actor_label, action, entity, entity_id, reason, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING id, actor_id, actor_label, action, entity, entity_id, reason, timestamp, metadata`,
      [
        id,
        input.actorId ?? null,
        (input.actorLabel ?? (input.actorId ? "user" : "system")).trim(),
        input.action.trim(),
        input.entity.trim(),
        input.entityId,
        input.reason ?? null,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return mapAuditEvent(result.rows[0]);
  }

  async list(filter: ListAuditEventsFilter = {}): Promise<AuditEventRecord[]> {
    const { items } = await this.listFiltered(filter);
    return items;
  }

  async listFiltered(
    filter: ListAuditEventsFilter = {},
  ): Promise<{ items: AuditEventRecord[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.entity) {
      params.push(filter.entity);
      conditions.push(`entity = $${params.length}`);
    }
    if (filter.entityId) {
      params.push(filter.entityId);
      conditions.push(`entity_id = $${params.length}`);
    }
    if (filter.actorId) {
      params.push(filter.actorId);
      conditions.push(`actor_id = $${params.length}`);
    }
    if (filter.action) {
      params.push(filter.action);
      conditions.push(`action = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRes = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM audit_events ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const limit = filter.limit ?? 50;
    const offset = filter.offset ?? 0;
    const listParams = [...params, limit, offset];

    const result = await this.db.query<AuditEventRow>(
      `SELECT id, actor_id, actor_label, action, entity, entity_id, reason, timestamp, metadata
       FROM audit_events
       ${whereClause}
       ORDER BY timestamp DESC, id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );
    return {
      items: result.rows.map(mapAuditEvent),
      total,
    };
  }
}
