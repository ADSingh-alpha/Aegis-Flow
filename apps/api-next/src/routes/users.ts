import { Router } from "express";
import { z } from "zod";
import { hashPassword } from "../auth/security.js";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { UserRepository } from "../repositories/user-repository.js";

const uuidSchema = z.string().uuid();

const createUserSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(12, "Password must be at least 12 characters").max(200),
    role: z.enum(["analyst", "reviewer", "admin"]),
    isActive: z.boolean().optional(),
  })
  .strict();

const updateRoleSchema = z
  .object({
    role: z.enum(["analyst", "reviewer", "admin"]),
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

const updateStatusSchema = z
  .object({
    isActive: z.boolean(),
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export function createUsersRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const userRepo = new UserRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const requireAdmin = requireRole("admin");

  router.post("/users", requireAuth, requireAdmin, async (request: AuthenticatedRequest, response, next) => {
    try {
      const parsed = createUserSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid user creation payload" });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password, authConfig.bcryptCost);
      const user = await userRepo.createUser({
        email: parsed.data.email,
        passwordHash,
        role: parsed.data.role,
        isActive: parsed.data.isActive,
        actorId: request.user!.id,
      });

      response.status(201).json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.get("/users", requireAuth, requireAdmin, async (_request, response, next) => {
    try {
      const users = await userRepo.listUsers();
      response.json({ users });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/users/:id/role",
    requireAuth,
    requireAdmin,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const userId = uuidSchema.safeParse(request.params.id);
        if (!userId.success) {
          response.status(400).json({ error: "Invalid user id" });
          return;
        }

        const parsed = updateRoleSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid role payload" });
          return;
        }

        const updated = await userRepo.updateRole({
          userId: userId.data,
          role: parsed.data.role,
          actorId: request.user!.id,
          reason: parsed.data.reason,
        });
        if (!updated) {
          response.status(404).json({ error: "User not found" });
          return;
        }

        response.json({ user: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/users/:id/status",
    requireAuth,
    requireAdmin,
    async (request: AuthenticatedRequest, response, next) => {
      try {
        const userId = uuidSchema.safeParse(request.params.id);
        if (!userId.success) {
          response.status(400).json({ error: "Invalid user id" });
          return;
        }

        const parsed = updateStatusSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid status payload" });
          return;
        }

        const updated = await userRepo.updateStatus({
          userId: userId.data,
          isActive: parsed.data.isActive,
          actorId: request.user!.id,
          reason: parsed.data.reason,
        });
        if (!updated) {
          response.status(404).json({ error: "User not found" });
          return;
        }

        response.json({ user: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
