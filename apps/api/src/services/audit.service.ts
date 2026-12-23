import type { AuditEventRecord, DbPool } from "../db/types.js";
import { ServiceUnavailableError } from "../errors/app-error.js";
import { createRepositories } from "../repositories/index.js";
import type { ListAuditEventsQuery } from "../validators/audit.schema.js";

export interface AuditEventsListResult {
  items: AuditEventRecord[];
  total: number;
  limit: number;
  offset: number;
}

export class AuditService {
  constructor(private readonly db: DbPool | null) {}

  async listAuditEvents(query: ListAuditEventsQuery): Promise<AuditEventsListResult> {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    const { items, total } = await createRepositories(this.db).audit.listFiltered(query);
    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }
}
