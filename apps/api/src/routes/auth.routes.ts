import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AuthService } from "../services/auth.service.js";
import { loginSchema } from "../validators/auth.schema.js";

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post("/api/auth/login", async (request, response, next) => {
    try {
      const payload = loginSchema.parse(request.body);
      const result = await authService.login(payload.email, payload.password);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/auth/me", authenticate(authService), (request, response) => {
    response.json({ user: request.user });
  });

  router.get(
    "/api/users",
    authenticate(authService),
    requireRole("admin", "analyst"),
    async (_request, response, next) => {
      try {
        const items = await authService.listUsers();
        response.json({ items });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
