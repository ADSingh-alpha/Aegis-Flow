import type { AccountRecord, DbPool, RiskAssessmentRecord, TransactionRecord } from "../db/types.js";
import { ConflictError, NotFoundError, ServiceUnavailableError } from "../errors/app-error.js";
import { createRepositories } from "../repositories/index.js";
import type { CreateAccountPayload, ListAccountsQuery } from "../validators/accounts.schema.js";
import type { AuthenticatedUser } from "./auth.service.js";

export interface AccountListResult {
  items: AccountRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface AccountProfileResult {
  account: AccountRecord;
  transactions: TransactionRecord[];
  riskAssessments: RiskAssessmentRecord[];
}

export class AccountsService {
  constructor(private readonly db: DbPool | null) {}

  private requireDb(): DbPool {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return this.db;
  }

  async listAccounts(query: ListAccountsQuery): Promise<AccountListResult> {
    const db = this.requireDb();
    const repos = createRepositories(db);
    const { items, total } = await repos.accounts.listFiltered({
      status: query.status,
      search: query.search,
      limit: query.limit,
      offset: query.offset,
    });
    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async createAccount(
    payload: CreateAccountPayload,
    actor: AuthenticatedUser,
  ): Promise<AccountRecord> {
    const db = this.requireDb();

    return db.withTransaction(async (tx) => {
      const repos = createRepositories(tx);
      const existing = await repos.accounts.findByExternalRef(payload.externalRef);
      if (existing) {
        throw new ConflictError(
          `Account with externalRef '${payload.externalRef}' already exists`,
          "ACCOUNT_EXISTS",
        );
      }

      const account = await repos.accounts.create({
        externalRef: payload.externalRef,
        institutionRef: payload.institutionRef,
        displayName: payload.displayName,
        countryCode: payload.countryCode ?? null,
        status: payload.status,
      });

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.email,
        action: "account.created",
        entity: "account",
        entityId: account.id,
        reason: "Account created via API",
        metadata: {
          externalRef: account.externalRef,
          institutionRef: account.institutionRef,
          status: account.status,
        },
      });

      return account;
    });
  }

  async getAccountProfile(accountId: string): Promise<AccountProfileResult> {
    const db = this.requireDb();
    const repos = createRepositories(db);

    const account = await repos.accounts.findById(accountId);
    if (!account) {
      throw new NotFoundError(`Account '${accountId}' not found`, "ACCOUNT_NOT_FOUND");
    }

    const [transactions, riskAssessments] = await Promise.all([
      repos.transactions.listByAccount(account.id, 50),
      repos.assessments.listByAccount(account.id, 25),
    ]);

    return {
      account,
      transactions,
      riskAssessments,
    };
  }
}
