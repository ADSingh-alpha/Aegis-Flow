import { Router } from "express";
import { ValidationError } from "../errors/app-error.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AuthService } from "../services/auth.service.js";
import { parseTransactionsCsv } from "../services/csv-parser.js";
import type { IngestionService } from "../services/ingestion.service.js";
import { bulkTransactionsJsonSchema } from "../validators/transactions.schema.js";

export function createTransactionsRouter(
  ingestionService: IngestionService,
  authService: AuthService,
): Router {
  const router = Router();
  const requireAuth = authenticate(authService);

  router.post(
    "/api/transactions",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const result = await ingestionService.ingestSingle(request.body, request.user!, "api");
        response.status(result.deduplicated ? 200 : 201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/api/transactions/bulk",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        if (typeof request.body === "string") {
          if (!request.body.trim()) {
            throw new ValidationError("CSV body must not be empty");
          }
          const rows = parseTransactionsCsv(request.body);
          const result = await ingestionService.ingestBulk(rows, request.user!, "csv_bulk");
          response.json(result);
          return;
        }

        const payload = bulkTransactionsJsonSchema.parse(request.body);
        if ("csv" in payload) {
          const rows = parseTransactionsCsv(payload.csv);
          const result = await ingestionService.ingestBulk(rows, request.user!, "csv_bulk");
          response.json(result);
          return;
        }

        const result = await ingestionService.ingestBulk(
          payload.transactions,
          request.user!,
          "json_bulk",
        );
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
