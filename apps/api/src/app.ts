import express, { type Express } from "express";
import type { DbPool } from "./db/types.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { createAccountsRouter } from "./routes/accounts.routes.js";
import { createAlertsRouter } from "./routes/alerts.routes.js";
import { createAuditRouter } from "./routes/audit.routes.js";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createCasesRouter } from "./routes/cases.routes.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { createOverviewRouter } from "./routes/overview.routes.js";
import { createTransactionsRouter } from "./routes/transactions.routes.js";
import { AccountsService } from "./services/accounts.service.js";
import { AlertsService } from "./services/alerts.service.js";
import { AuditService } from "./services/audit.service.js";
import { AuthService, type AuthConfig } from "./services/auth.service.js";
import { CasesService } from "./services/cases.service.js";
import { DetectionService } from "./services/detection.service.js";
import { IngestionService } from "./services/ingestion.service.js";
import { OverviewService } from "./services/overview.service.js";

export interface AppDependencies {
  db: DbPool | null;
  authConfig?: AuthConfig;
}

export function createApp({ db, authConfig }: AppDependencies): Express {
  const app = express();

  const resolvedAuthConfig: AuthConfig = authConfig ?? {
    jwtSecret: process.env.JWT_SECRET,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "8h",
    bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 10),
  };

  const authService = new AuthService(db, resolvedAuthConfig);
  const accountsService = new AccountsService(db);
  const detectionService = new DetectionService();
  const ingestionService = new IngestionService(db, (txDb, transaction, actor) =>
    detectionService.analyseAndScoreTransaction(txDb, transaction, {
      id: actor.id,
      label: actor.email,
    }),
  );
  const alertsService = new AlertsService(db);
  const casesService = new CasesService(db);
  const overviewService = new OverviewService(db);
  const auditService = new AuditService(db);

  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));
  app.use(express.text({ type: ["text/csv", "text/plain"], limit: "2mb" }));

  app.use(createHealthRouter(db));
  app.use(createAuthRouter(authService));
  app.use(createAccountsRouter(accountsService, authService));
  app.use(createTransactionsRouter(ingestionService, authService));
  app.use(createAlertsRouter(alertsService, authService));
  app.use(createCasesRouter(casesService, authService));
  app.use(createOverviewRouter(overviewService, authService));
  app.use(createAuditRouter(auditService, authService));

  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  app.use(errorHandler);

  return app;
}
