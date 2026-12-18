import { Router } from "express";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { validateAlertIdParam, validateInvestigateBody } from "../middleware/validate.js";
import { AlertRepository } from "../repositories/alert-repository.js";

export function createAlertsRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const alertRepo = new AlertRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowInvestigators = requireRole("analyst", "reviewer", "admin");

  router.get("/alerts", requireAuth, allowInvestigators, async (_request, response, next) => {
    try {
      const alerts = await alertRepo.listAlerts();
      response.json(alerts);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/alerts/:id/investigate",
    requireAuth,
    allowInvestigators,
    validateAlertIdParam,
    validateInvestigateBody,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const rawId = request.params.id;
        const alertId = Array.isArray(rawId) ? rawId[0] : rawId;
        const actorId = request.user!.id;
        const updated = await alertRepo.investigateAlert(alertId, actorId);
        if (!updated) {
          response.status(404).json({ error: "Alert not found" });
          return;
        }
        response.json(updated);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
