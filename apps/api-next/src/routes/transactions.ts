import { Router } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { IngestionService } from "../services/ingestion-service.js";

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
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowIngestors = requireRole("analyst", "reviewer", "admin");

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
