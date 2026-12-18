import { Router } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { CaseRepository } from "../repositories/case-repository.js";

const uuidSchema = z.string().uuid();

const createCaseSchema = z
  .object({
    alertId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid alertId"),
    assignedTo: z.string().uuid().optional(),
    note: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

const listCasesQuerySchema = z.object({
  status: z.enum(["needs_review", "investigating", "resolved", "dismissed"]).optional(),
  assignedTo: z.string().uuid().optional(),
  alertId: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const updateStatusSchema = z
  .object({
    status: z.enum(["needs_review", "investigating", "resolved", "dismissed"]),
    disposition: z.string().trim().min(1).max(1000).optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

const assignCaseSchema = z
  .object({
    assignedTo: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

const createNoteSchema = z
  .object({
    note: z.string().trim().min(1).max(2000),
  })
  .strict();

export function createCasesRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const caseRepo = new CaseRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const allowInvestigators = requireRole("analyst", "reviewer", "admin");
  const allowReviewers = requireRole("reviewer", "admin");

  router.post("/cases", requireAuth, allowInvestigators, async (request: AuthenticatedRequest, response, next) => {
    try {
      const parsed = createCaseSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid case payload" });
        return;
      }

      const created = await caseRepo.createCase({
        alertIdentifier: parsed.data.alertId,
        assignedTo: parsed.data.assignedTo,
        note: parsed.data.note,
        actorId: request.user!.id,
      });

      response.status(201).json({ case: created });
    } catch (error) {
      next(error);
    }
  });

  router.get("/cases", requireAuth, allowInvestigators, async (request, response, next) => {
    try {
      const parsed = listCasesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid case filter parameters" });
        return;
      }

      const cases = await caseRepo.listCases(parsed.data);
      response.json({
        cases,
        limit: parsed.data.limit,
        offset: parsed.data.offset,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/cases/:id", requireAuth, allowInvestigators, async (request, response, next) => {
    try {
      const caseId = uuidSchema.safeParse(request.params.id);
      if (!caseId.success) {
        response.status(400).json({ error: "Invalid case id" });
        return;
      }

      const found = await caseRepo.findById(caseId.data);
      if (!found) {
        response.status(404).json({ error: "Case not found" });
        return;
      }

      response.json({ case: found });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/cases/:id/status",
    requireAuth,
    allowInvestigators,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const caseId = uuidSchema.safeParse(request.params.id);
        if (!caseId.success) {
          response.status(400).json({ error: "Invalid case id" });
          return;
        }

        const parsed = updateStatusSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid status payload" });
          return;
        }

        const updated = await caseRepo.updateCaseStatus({
          caseId: caseId.data,
          nextStatus: parsed.data.status,
          disposition: parsed.data.disposition,
          reason: parsed.data.reason,
          actorId: request.user!.id,
          actorRole: request.user!.role,
        });

        response.json({ case: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/cases/:id/assign",
    requireAuth,
    allowReviewers,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const caseId = uuidSchema.safeParse(request.params.id);
        if (!caseId.success) {
          response.status(400).json({ error: "Invalid case id" });
          return;
        }

        const parsed = assignCaseSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid assignment payload" });
          return;
        }

        const updated = await caseRepo.assignCase({
          caseId: caseId.data,
          assignedTo: parsed.data.assignedTo,
          actorId: request.user!.id,
          reason: parsed.data.reason,
        });

        response.json({ case: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/cases/:id/notes",
    requireAuth,
    allowInvestigators,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const caseId = uuidSchema.safeParse(request.params.id);
        if (!caseId.success) {
          response.status(400).json({ error: "Invalid case id" });
          return;
        }

        const parsed = createNoteSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid note payload" });
          return;
        }

        const note = await caseRepo.addNote({
          caseId: caseId.data,
          authorId: request.user!.id,
          note: parsed.data.note,
        });

        response.status(201).json({ note });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/cases/:id/notes",
    requireAuth,
    allowInvestigators,
    async (request, response, next) => {
      try {
        const caseId = uuidSchema.safeParse(request.params.id);
        if (!caseId.success) {
          response.status(400).json({ error: "Invalid case id" });
          return;
        }

        const notes = await caseRepo.listNotes(caseId.data);
        if (!notes) {
          response.status(404).json({ error: "Case not found" });
          return;
        }

        response.json({ notes });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
