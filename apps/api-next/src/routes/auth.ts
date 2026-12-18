import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { hashTokenId, signAccessToken, verifyPassword } from "../auth/security.js";
import type { AuthConfig } from "../config.js";
import type { PoolLike } from "../db/types.js";
import { createRequireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import { createLoginRateLimiter } from "../middleware/rate-limit.js";
import { SessionRepository } from "../repositories/session-repository.js";
import { UserRepository } from "../repositories/user-repository.js";

const loginSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1).max(200),
  })
  .strict();

export function createAuthRouter(pool: PoolLike, authConfig: AuthConfig): Router {
  const router = Router();
  const userRepo = new UserRepository(pool);
  const sessionRepo = new SessionRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const loginRateLimiter = createLoginRateLimiter({
    maxAttempts: authConfig.loginRateLimitMax,
    windowMs: authConfig.loginRateLimitWindowMs,
  });

  router.post("/auth/login", loginRateLimiter, async (request, response, next) => {
    try {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "Valid email and password are required" });
        return;
      }

      const user = await userRepo.findByEmailForAuth(parsed.data.email);
      if (!user || !user.isActive) {
        response.status(401).json({ error: "Invalid credentials" });
        return;
      }

      const passwordValid = await verifyPassword(parsed.data.password, user.passwordHash);
      if (!passwordValid) {
        response.status(401).json({ error: "Invalid credentials" });
        return;
      }

      const jti = randomUUID();
      const tokenIdHash = hashTokenId(jti);
      const expiresAt = new Date(Date.now() + authConfig.jwtAccessTtlSeconds * 1000);

      await sessionRepo.createSession({
        userId: user.id,
        tokenIdHash,
        expiresAt,
      });

      const accessToken = signAccessToken(
        { userId: user.id, role: user.role, jti },
        { jwtSecret: authConfig.jwtSecret, expiresInSeconds: authConfig.jwtAccessTtlSeconds },
      );

      response.json({
        accessToken,
        tokenType: "Bearer",
        expiresIn: authConfig.jwtAccessTtlSeconds,
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          isActive: user.isActive,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/auth/me", requireAuth, (request: AuthenticatedRequest, response) => {
    response.json({ user: request.user });
  });

  router.post("/auth/logout", requireAuth, async (request: AuthenticatedRequest, response, next) => {
    try {
      if (!request.tokenIdHash) {
        response.status(401).json({ error: "Authentication required" });
        return;
      }
      await sessionRepo.revokeByTokenIdHash(request.tokenIdHash);
      response.json({ status: "logged_out" });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
