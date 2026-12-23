import crypto from "node:crypto";
import type {
  AccountRecord,
  AlertRecord,
  DbClient,
  DbPool,
  RiskAssessmentRecord,
  TransactionRecord,
} from "../db/types.js";
import {
  AppError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../errors/app-error.js";
import { createRepositories, type RepositoryRegistry } from "../repositories/index.js";
import { ingestTransactionSchema } from "../validators/transactions.schema.js";
import type { AuthenticatedUser } from "./auth.service.js";
import type { TransactionDetectionOutcome } from "./detection.service.js";

export type TransactionCreatedHook = (
  txDb: DbClient,
  transaction: TransactionRecord,
  actor: AuthenticatedUser,
) => Promise<TransactionDetectionOutcome | void>;

export interface IngestSingleResult {
  status: "created" | "duplicate";
  deduplicated: boolean;
  transaction: TransactionRecord;
  assessments?: RiskAssessmentRecord[];
  alerts?: AlertRecord[];
}

export interface BulkRowOutcome {
  row: number;
  sourceRef: string | null;
  status: "created" | "deduplicated" | "failed";
  transactionId?: string;
  alertsTriggered?: number;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface BulkIngestResult {
  summary: {
    total: number;
    created: number;
    deduplicated: number;
    failed: number;
  };
  results: BulkRowOutcome[];
}

export class IngestionService {
  constructor(
    private readonly db: DbPool | null,
    private readonly onTransactionCreated?: TransactionCreatedHook,
  ) {}

  private requireDb(): DbPool {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return this.db;
  }

  private async resolveAccount(
    repos: RepositoryRegistry,
    id: string | undefined,
    externalRef: string | undefined,
    roleLabel: "sender" | "receiver",
  ): Promise<AccountRecord> {
    if (id) {
      const byId = await repos.accounts.findById(id);
      if (!byId) {
        throw new NotFoundError(
          `${roleLabel} account '${id}' not found`,
          "ACCOUNT_NOT_FOUND",
        );
      }
      if (externalRef && byId.externalRef !== externalRef) {
        throw new ValidationError(
          `${roleLabel}Id '${id}' does not match ${roleLabel}Ref '${externalRef}'`,
        );
      }
      return byId;
    }

    if (externalRef) {
      const byRef = await repos.accounts.findByExternalRef(externalRef);
      if (!byRef) {
        throw new NotFoundError(
          `${roleLabel} account '${externalRef}' not found`,
          "ACCOUNT_NOT_FOUND",
        );
      }
      return byRef;
    }

    throw new ValidationError(`Missing ${roleLabel} identifier`);
  }

  async ingestSingle(
    rawInput: unknown,
    actor: AuthenticatedUser,
    defaultChannel = "api",
  ): Promise<IngestSingleResult> {
    const db = this.requireDb();
    const inputObj =
      rawInput && typeof rawInput === "object" && !("channel" in rawInput)
        ? { ...(rawInput as Record<string, unknown>), channel: defaultChannel }
        : rawInput;

    const parsed = ingestTransactionSchema.safeParse(inputObj);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid transaction payload",
        parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      );
    }

    const payload = parsed.data;

    return db.withTransaction(async (txDb) => {
      const repos = createRepositories(txDb);

      const [sender, receiver] = await Promise.all([
        this.resolveAccount(repos, payload.senderId, payload.senderRef, "sender"),
        this.resolveAccount(repos, payload.receiverId, payload.receiverRef, "receiver"),
      ]);

      if (sender.id === receiver.id) {
        throw new ValidationError("Sender and receiver accounts must differ");
      }

      const { transaction, created } = await repos.transactions.insertIdempotent({
        sourceRef: payload.sourceRef,
        senderId: sender.id,
        receiverId: receiver.id,
        amount: payload.amount,
        currency: payload.currency,
        channel: payload.channel,
        occurredAt: new Date(payload.occurredAt),
      });

      if (!created) {
        const existingAmount = Number(transaction.amount).toFixed(2);
        if (
          transaction.senderId !== sender.id ||
          transaction.receiverId !== receiver.id ||
          existingAmount !== payload.amount ||
          transaction.currency !== payload.currency
        ) {
          throw new ConflictError(
            `sourceRef '${payload.sourceRef}' already exists with different transaction details`,
            "IDEMPOTENCY_CONFLICT",
          );
        }

        return {
          status: "duplicate",
          deduplicated: true,
          transaction,
        };
      }

      await repos.audit.append({
        actorId: actor.id,
        actorLabel: actor.email,
        action: "transaction.ingested",
        entity: "transaction",
        entityId: transaction.id,
        reason: "Transaction ingested via API",
        metadata: {
          sourceRef: transaction.sourceRef,
          senderId: transaction.senderId,
          receiverId: transaction.receiverId,
          amount: transaction.amount,
          currency: transaction.currency,
          channel: transaction.channel,
        },
      });

      const detectionOutcome = this.onTransactionCreated
        ? await this.onTransactionCreated(txDb, transaction, actor)
        : undefined;

      return {
        status: "created",
        deduplicated: false,
        transaction,
        ...(detectionOutcome
          ? {
              assessments: detectionOutcome.assessments,
              alerts: detectionOutcome.alerts,
            }
          : {}),
      };
    });
  }

  async ingestBulk(
    rawRows: unknown[],
    actor: AuthenticatedUser,
    channel: "json_bulk" | "csv_bulk" = "json_bulk",
  ): Promise<BulkIngestResult> {
    const db = this.requireDb();
    if (rawRows.length === 0) {
      throw new ValidationError("Bulk upload must include at least one transaction row");
    }

    const results: BulkRowOutcome[] = [];
    let created = 0;
    let deduplicated = 0;
    let failed = 0;

    for (let index = 0; index < rawRows.length; index += 1) {
      const row = rawRows[index];
      const sourceRef =
        row && typeof row === "object" && "sourceRef" in row && typeof row.sourceRef === "string"
          ? row.sourceRef.trim() || null
          : null;

      try {
        const outcome = await this.ingestSingle(row, actor, channel);
        if (outcome.deduplicated) {
          deduplicated += 1;
          results.push({
            row: index + 1,
            sourceRef: outcome.transaction.sourceRef,
            status: "deduplicated",
            transactionId: outcome.transaction.id,
          });
        } else {
          created += 1;
          results.push({
            row: index + 1,
            sourceRef: outcome.transaction.sourceRef,
            status: "created",
            transactionId: outcome.transaction.id,
            alertsTriggered: outcome.alerts?.length ?? 0,
          });
        }
      } catch (error) {
        failed += 1;
        if (error instanceof AppError) {
          results.push({
            row: index + 1,
            sourceRef,
            status: "failed",
            error: {
              code: error.code,
              message: error.message,
              ...(error.details !== undefined ? { details: error.details } : {}),
            },
          });
        } else {
          results.push({
            row: index + 1,
            sourceRef,
            status: "failed",
            error: {
              code: "ROW_PROCESSING_ERROR",
              message: error instanceof Error ? error.message : "Failed to process row",
            },
          });
        }
      }
    }

    const batchId = crypto.randomUUID();
    await createRepositories(db).audit.append({
      actorId: actor.id,
      actorLabel: actor.email,
      action: "transaction.bulk_ingested",
      entity: "transaction_batch",
      entityId: batchId,
      reason: `Bulk ${channel} upload processed`,
      metadata: {
        channel,
        total: rawRows.length,
        created,
        deduplicated,
        failed,
      },
    });

    return {
      summary: {
        total: rawRows.length,
        created,
        deduplicated,
        failed,
      },
      results,
    };
  }
}
