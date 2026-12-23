import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AuditService } from "../services/audit.service.js";
import type { AuthService } from "../services/auth.service.js";
import { listAuditEventsQuerySchema } from "../validators/audit.schema.js";

export function createAuditRouter(
  auditService: AuditService,
  authService: AuthService,
): Router {
  const router = Router();

  router.get(
    "/api/audit-events",
    authenticate(authService),
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const query = listAuditEventsQuerySchema.parse(request.query);
        const result = await auditService.listAuditEvents(query);
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
