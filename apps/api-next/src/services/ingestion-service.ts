import { randomUUID } from "node:crypto";
import { withTransaction } from "../db/pool.js";
import type { PoolLike } from "../db/types.js";
import { AuditRepository } from "../repositories/audit-repository.js";
import { RiskRepository } from "../repositories/risk-repository.js";
import { TransactionRepository } from "../repositories/transaction-repository.js";
import type {
  GeneratedAlertSummary,
  IngestTransactionResult,
  RiskAssessmentResult,
} from "../types.js";
import { DEFAULT_DETECTION_CONFIG, type DetectionConfig } from "./detection-config.js";
import { evaluateAccountRisk } from "./pass-through-detector.js";

export class IngestDomainError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "IngestDomainError";
  }
}

interface ResolvedAccountRow {
  id: string;
  external_ref: string;
}

export interface IngestTransactionInput {
  sourceEventId: string;
  senderAccount: string;
  receiverAccount: string;
  amount: number;
  currency: string;
  occurredAt: string;
}

export class IngestionService {
  constructor(
    private readonly pool: PoolLike,
    private readonly detectionConfig: DetectionConfig = DEFAULT_DETECTION_CONFIG,
  ) {}

  async ingestTransaction(
    input: IngestTransactionInput,
    actorId: string,
  ): Promise<IngestTransactionResult> {
    if (input.senderAccount.trim() === input.receiverAccount.trim()) {
      throw new IngestDomainError(400, "Self-transfers are not supported");
    }

    return withTransaction(this.pool, async (client) => {
      // 1. Verify referenced sender and receiver accounts exist
      const senderResult = await client.query<ResolvedAccountRow>(
        `SELECT id, external_ref
         FROM accounts
         WHERE external_ref = $1 OR id::text = $1
         LIMIT 1`,
        [input.senderAccount],
      );
      const sender = senderResult.rows[0];
      if (!sender) {
        throw new IngestDomainError(404, "Sender account not found");
      }

      const receiverResult = await client.query<ResolvedAccountRow>(
        `SELECT id, external_ref
         FROM accounts
         WHERE external_ref = $1 OR id::text = $1
         LIMIT 1`,
        [input.receiverAccount],
      );
      const receiver = receiverResult.rows[0];
      if (!receiver) {
        throw new IngestDomainError(404, "Receiver account not found");
      }

      if (sender.id === receiver.id) {
        throw new IngestDomainError(400, "Self-transfers are not supported");
      }

      // 2. Atomic idempotent insert keyed on unique source_event_id
      const txRepo = new TransactionRepository(client);
      const insertResult = await txRepo.insertIdempotent({
        id: randomUUID(),
        sourceAccountId: sender.id,
        destinationAccountId: receiver.id,
        amount: input.amount.toFixed(2),
        currency: input.currency,
        occurredAt: input.occurredAt,
        sourceEventId: input.sourceEventId,
      });

      if (!insertResult.inserted || !insertResult.transaction) {
        const existingTx = await txRepo.findBySourceEventId(input.sourceEventId);
        if (!existingTx) {
          throw new Error("Duplicate transaction conflict occurred but existing record was not found");
        }
        // Retry / duplicate submission: return existing transaction without duplicating alerts or audit rows
        return {
          status: "duplicate",
          duplicate: true,
          transaction: existingTx,
          assessments: [],
          alerts: [],
        };
      }

      const transaction = insertResult.transaction;

      // 3. Record ingestion audit event
      const auditRepo = new AuditRepository(client);
      await auditRepo.recordEvent({
        actorId,
        action: "transaction.ingested",
        entityType: "transaction",
        entityId: transaction.id,
        details: {
          sourceEventId: transaction.sourceEventId,
          sourceAccountId: sender.id,
          destinationAccountId: receiver.id,
          amount: transaction.amount,
          currency: transaction.currency,
        },
      });

      // 4. Deterministic row lock on involved accounts to serialize concurrent detection & alert deduplication
      const orderedIds = [sender.id, receiver.id].sort();
      await client.query(
        `SELECT id FROM accounts WHERE id IN ($1, $2) ORDER BY id ASC FOR UPDATE`,
        [orderedIds[0], orderedIds[1]],
      );

      // 5. Evaluate explainable risk for both sender and receiver accounts within 24h window
      const refMs = Date.parse(transaction.occurredAt);
      const sinceIso = new Date(refMs - this.detectionConfig.windowsMs.long).toISOString();
      const riskRepo = new RiskRepository(client);

      const assessments: RiskAssessmentResult[] = [];
      const alerts: GeneratedAlertSummary[] = [];

      const accountsToEvaluate = [receiver, sender];
      for (const account of accountsToEvaluate) {
        const accountTxs = await txRepo.listAccountWindow(
          account.id,
          sinceIso,
          transaction.occurredAt,
          500,
        );
        const computed = evaluateAccountRisk(
          account.id,
          account.external_ref,
          accountTxs,
          transaction.occurredAt,
          this.detectionConfig,
        );

        const savedAssessment = await riskRepo.saveAssessment(computed, transaction.id, actorId);
        assessments.push(savedAssessment);

        if (
          savedAssessment.riskScore >= this.detectionConfig.thresholds.alertMinScore &&
          savedAssessment.triggeredRules.length > 0
        ) {
          const totalWindowAmount = accountTxs.reduce((sum, tx) => sum + tx.amount, 0);
          const alertSummary = await riskRepo.upsertAdvisoryAlert({
            assessment: savedAssessment,
            associatedAmount: Math.max(transaction.amount, totalWindowAmount),
            currency: transaction.currency,
            actorId,
          });
          alerts.push(alertSummary);
        }
      }

      return {
        status: "ingested",
        duplicate: false,
        transaction,
        assessments,
        alerts,
      };
    });
  }
}
