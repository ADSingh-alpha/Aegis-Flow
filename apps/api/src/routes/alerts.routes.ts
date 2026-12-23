import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AlertsService } from "../services/alerts.service.js";
import type { AuthService } from "../services/auth.service.js";
import {
  alertIdParamSchema,
  listAlertsQuerySchema,
  updateAlertStatusSchema,
} from "../validators/alerts.schema.js";

export function createAlertsRouter(
  alertsService: AlertsService,
  authService: AuthService,
): Router {
  const router = Router();
  const requireAuth = authenticate(authService);

  router.get(
    "/api/alerts",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const query = listAlertsQuerySchema.parse(request.query);
        const result = await alertsService.listAlerts(query);
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/api/alerts/:id",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const { id } = alertIdParamSchema.parse(request.params);
        const details = await alertsService.getAlertDetails(id);
        response.json(details);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/api/alerts/:id",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const { id } = alertIdParamSchema.parse(request.params);
        const payload = updateAlertStatusSchema.parse(request.body);
        const alert = await alertsService.transitionStatus(id, payload, request.user!);
        response.json({ alert });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/api/alerts/:id/investigate",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const { id } = alertIdParamSchema.parse(request.params);
        const alert = await alertsService.transitionStatus(
          id,
          { status: "investigating", reason: "Investigation started via /investigate" },
          request.user!,
        );
        response.json({ alert });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
