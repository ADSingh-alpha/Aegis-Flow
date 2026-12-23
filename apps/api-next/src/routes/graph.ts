import { Router } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole } from "../middleware/auth.js";
import { GraphRepository } from "../repositories/graph-repository.js";

const graphQuerySchema = z.object({
  limitNodes: z.coerce.number().int().min(1).max(200).default(50),
  limitEdges: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  sinceHours: z.coerce.number().int().min(1).max(720).optional(),
});

export function createGraphRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const graphRepo = new GraphRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowInvestigators = requireRole("analyst", "reviewer", "admin");

  router.get("/graph", requireAuth, allowInvestigators, async (request, response, next) => {
    try {
      const parsed = graphQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid graph query parameters" });
        return;
      }

      const graph = await graphRepo.getAccountGraph(parsed.data);
      response.json(graph);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
