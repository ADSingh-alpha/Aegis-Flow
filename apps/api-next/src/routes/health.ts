import { Router } from "express";
import { checkDatabaseReadiness } from "../db/pool.js";
import type { PoolLike } from "../db/types.js";

export function createHealthRouter(pool: PoolLike): Router {
  const router = Router();

  router.get("/health", (_request, response) => {
    response.json({ status: "ok", mode: "postgres", service: "api-next" });
  });

  router.get("/ready", async (_request, response) => {
    const ready = await checkDatabaseReadiness(pool);
    if (!ready) {
      response.status(503).json({ status: "not_ready", database: "disconnected" });
      return;
    }
    response.json({ status: "ready", database: "connected" });
  });

  return router;
}
