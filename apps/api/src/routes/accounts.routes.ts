import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AccountsService } from "../services/accounts.service.js";
import type { AuthService } from "../services/auth.service.js";
import {
  createAccountSchema,
  listAccountsQuerySchema,
  uuidParamSchema,
} from "../validators/accounts.schema.js";

export function createAccountsRouter(
  accountsService: AccountsService,
  authService: AuthService,
): Router {
  const router = Router();
  const requireAuth = authenticate(authService);

  router.get(
    "/api/accounts",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const query = listAccountsQuerySchema.parse(request.query);
        const result = await accountsService.listAccounts(query);
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/api/accounts",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const payload = createAccountSchema.parse(request.body);
        const account = await accountsService.createAccount(payload, request.user!);
        response.status(201).json({ account });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/api/accounts/:id",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const { id } = uuidParamSchema.parse(request.params);
        const profile = await accountsService.getAccountProfile(id);
        response.json(profile);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
