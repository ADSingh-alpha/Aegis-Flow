import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AuthService } from "../services/auth.service.js";
import type { OverviewService } from "../services/overview.service.js";

export function createOverviewRouter(
  overviewService: OverviewService,
  authService: AuthService,
): Router {
  const router = Router();

  router.get(
    "/api/overview",
    authenticate(authService),
    requireRole("admin", "analyst", "viewer"),
    async (_request, response, next) => {
      try {
        const overview = await overviewService.getOverview();
        response.json(overview);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
