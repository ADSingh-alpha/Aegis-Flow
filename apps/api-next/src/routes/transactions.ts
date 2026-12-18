import { Router } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { TransactionRepository } from "../repositories/transaction-repository.js";
import { IngestionService } from "../services/ingestion-service.js";

const listTransactionsQuerySchema = z.object({
  account: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(10000).optional(),
});

const ingestTransactionSchema = z
  .object({
    source_event_id: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_.:-]{1,128}$/, "Invalid source_event_id"),
    sender_account: z.string().trim().min(1).max(64),
    receiver_account: z.string().trim().min(1).max(64),
    amount: z
      .number()
      .finite()
      .positive("Amount must be greater than zero")
      .max(1_000_000_000_000, "Amount exceeds supported maximum"),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter uppercase ISO code"),
    occurred_at: z
      .string()
      .trim()
      .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid occurred_at timestamp"),
  })
  .strict();

export function createTransactionsRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const ingestionService = new IngestionService(pool);
  const transactionRepo = new TransactionRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowIngestors = requireRole("analyst", "reviewer", "admin");

  router.get(
    "/transactions",
    requireAuth,
    allowIngestors,
    async (request, response, next) => {
      try {
        const parsed = listTransactionsQuerySchema.safeParse(request.query);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid transaction query parameters" });
          return;
        }
        const items = await transactionRepo.listRecentWithRefs(parsed.data);
        response.json({ transactions: items, limit: parsed.data.limit ?? 50, offset: parsed.data.offset ?? 0 });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/transactions/ingest",
    requireAuth,
    allowIngestors,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const parsed = ingestTransactionSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid transaction payload" });
          return;
        }

        const result = await ingestionService.ingestTransaction(
          {
            sourceEventId: parsed.data.source_event_id,
            senderAccount: parsed.data.sender_account,
            receiverAccount: parsed.data.receiver_account,
            amount: parsed.data.amount,
            currency: parsed.data.currency,
            occurredAt: new Date(parsed.data.occurred_at).toISOString(),
          },
          request.user!.id,
        );

        response.status(result.duplicate ? 200 : 201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
