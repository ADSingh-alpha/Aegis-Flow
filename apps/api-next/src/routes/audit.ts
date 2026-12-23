import { Router } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole } from "../middleware/auth.js";
import { AuditRepository } from "../repositories/audit-repository.js";

const auditQuerySchema = z.object({
  entityType: z.string().trim().min(1).max(64).optional(),
  actorId: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export function createAuditRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const auditRepo = new AuditRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const requireAdmin = requireRole("admin");

  router.get("/audit-events", requireAuth, requireAdmin, async (request, response, next) => {
    try {
      const parsed = auditQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid audit query parameters" });
        return;
      }

      const auditEvents = await auditRepo.listEvents(parsed.data);
      response.json({
        auditEvents,
        limit: parsed.data.limit,
        offset: parsed.data.offset,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
