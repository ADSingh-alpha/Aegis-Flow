import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import type { AuthService } from "../services/auth.service.js";
import type { CasesService } from "../services/cases.service.js";
import {
  addCaseNoteSchema,
  caseIdParamSchema,
  createCaseSchema,
  listCasesQuerySchema,
  updateCaseSchema,
} from "../validators/cases.schema.js";

export function createCasesRouter(
  casesService: CasesService,
  authService: AuthService,
): Router {
  const router = Router();
  const requireAuth = authenticate(authService);

  router.get(
    "/api/cases",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const query = listCasesQuerySchema.parse(request.query);
        const result = await casesService.listCases(query);
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/api/cases",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const payload = createCaseSchema.parse(request.body);
        const created = await casesService.createCase(payload, request.user!);
        response.status(201).json(created);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/api/cases/:id",
    requireAuth,
    requireRole("admin", "analyst", "viewer"),
    async (request, response, next) => {
      try {
        const { id } = caseIdParamSchema.parse(request.params);
        const details = await casesService.getCaseDetails(id);
        response.json(details);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/api/cases/:id",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const { id } = caseIdParamSchema.parse(request.params);
        const payload = updateCaseSchema.parse(request.body);
        const updated = await casesService.updateCase(id, payload, request.user!);
        response.json({ case: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/api/cases/:id/notes",
    requireAuth,
    requireRole("admin", "analyst"),
    async (request, response, next) => {
      try {
        const { id } = caseIdParamSchema.parse(request.params);
        const payload = addCaseNoteSchema.parse(request.body);
        const note = await casesService.addNote(id, payload, request.user!);
        response.status(201).json({ note });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
