import { Router } from "express";
import type { DbPool } from "../db/types.js";

export function createHealthRouter(db: DbPool | null): Router {
  const router = Router();

  router.get("/api/health", (_request, response) => {
    response.json({
      status: "ok",
      mode: db ? "persistence-ready" : "demo",
      databaseConfigured: Boolean(db),
    });
  });

  router.get("/api/ready", async (_request, response) => {
    if (!db) {
      response.status(503).json({
        status: "not_ready",
        database: "unconfigured",
        migrationsApplied: 0,
        latencyMs: 0,
      });
      return;
    }

    const readiness = await db.checkReadiness();
    if (!readiness.ok) {
      response.status(503).json({
        status: "not_ready",
        ...readiness,
      });
      return;
    }

    response.json({
      status: "ready",
      ...readiness,
    });
  });

  return router;
}
