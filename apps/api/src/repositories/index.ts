import type { DbClient } from "../db/types.js";
import { AccountsRepository } from "./accounts.repo.js";
import { AlertsRepository } from "./alerts.repo.js";
import { RiskAssessmentsRepository } from "./assessments.repo.js";
import { AuditRepository } from "./audit.repo.js";
import { CasesRepository } from "./cases.repo.js";
import { DetectionQueriesRepository } from "./detection-queries.repo.js";
import { OverviewRepository } from "./overview.repo.js";
import { TransactionsRepository } from "./transactions.repo.js";
import { UsersRepository } from "./users.repo.js";

export * from "./accounts.repo.js";
export * from "./alerts.repo.js";
export * from "./assessments.repo.js";
export * from "./audit.repo.js";
export * from "./cases.repo.js";
export * from "./detection-queries.repo.js";
export * from "./overview.repo.js";
export * from "./transactions.repo.js";
export * from "./users.repo.js";

export interface RepositoryRegistry {
  users: UsersRepository;
  accounts: AccountsRepository;
  transactions: TransactionsRepository;
  assessments: RiskAssessmentsRepository;
  alerts: AlertsRepository;
  cases: CasesRepository;
  audit: AuditRepository;
  overview: OverviewRepository;
  detectionQueries: DetectionQueriesRepository;
}

export function createRepositories(db: DbClient): RepositoryRegistry {
  return {
    users: new UsersRepository(db),
    accounts: new AccountsRepository(db),
    transactions: new TransactionsRepository(db),
    assessments: new RiskAssessmentsRepository(db),
    alerts: new AlertsRepository(db),
    cases: new CasesRepository(db),
    audit: new AuditRepository(db),
    overview: new OverviewRepository(db),
    detectionQueries: new DetectionQueriesRepository(db),
  };
}
