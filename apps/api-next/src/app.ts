import express, { type Express } from "express";
import type { AuthConfig } from "./config.js";
import type { PoolLike } from "./db/types.js";
import { errorHandler } from "./middleware/error-handler.js";
import { createAlertsRouter } from "./routes/alerts.js";
import { createAuditRouter } from "./routes/audit.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCasesRouter } from "./routes/cases.js";
import { createGraphRouter } from "./routes/graph.js";
import { createHealthRouter } from "./routes/health.js";
import { createOverviewRouter } from "./routes/overview.js";
import { createTransactionsRouter } from "./routes/transactions.js";
import { createUsersRouter } from "./routes/users.js";

export function createApp(pool: PoolLike, authConfig: AuthConfig): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.use("/api", createHealthRouter(pool));
  app.use("/api", createAuthRouter(pool, authConfig));
  app.use("/api", createUsersRouter(pool, authConfig));
  app.use("/api", createOverviewRouter(pool, authConfig));
  app.use("/api", createAlertsRouter(pool, authConfig));
  app.use("/api", createCasesRouter(pool, authConfig));
  app.use("/api", createTransactionsRouter(pool, authConfig));
  app.use("/api", createGraphRouter(pool, authConfig));
  app.use("/api", createAuditRouter(pool, authConfig));

  app.use((_request, response) => {
    response.status(404).json({ error: "Not found" });
  });

  app.use(errorHandler);

  return app;
}
