import { Router } from "express";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole } from "../middleware/auth.js";
import { OverviewRepository } from "../repositories/overview-repository.js";

export function createOverviewRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const overviewRepo = new OverviewRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowInvestigators = requireRole("analyst", "reviewer", "admin");

  router.get("/overview", requireAuth, allowInvestigators, async (_request, response, next) => {
    try {
      const overview = await overviewRepo.getOverview();
      response.json(overview);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
