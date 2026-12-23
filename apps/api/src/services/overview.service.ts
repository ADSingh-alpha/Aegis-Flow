import type { DbPool } from "../db/types.js";
import { ServiceUnavailableError } from "../errors/app-error.js";
import { createRepositories, type OverviewSummary } from "../repositories/index.js";

export class OverviewService {
  constructor(private readonly db: DbPool | null) {}

  async getOverview(): Promise<OverviewSummary> {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return createRepositories(this.db).overview.getSummary();
  }
}
