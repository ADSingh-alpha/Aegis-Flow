import { randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { buildGoogleAuthUrl, verifyGoogleAuthCode } from "../auth/google.js";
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

const googleCallbackSchema = z
  .object({
    code: z.string().trim().min(1).max(2048),
    state: z.string().trim().min(16).max(128),
  })
  .strict();

const OAUTH_STATE_TTL_MS = 5 * 60 * 1000;

export function createAuthRouter(
  pool: PoolLike,
  authConfig: AuthConfig,
  googleVerify: typeof verifyGoogleAuthCode = verifyGoogleAuthCode,
): Router {
  const router = Router();
  const userRepo = new UserRepository(pool);
  const sessionRepo = new SessionRepository(pool);
  const requireAuth = createRequireAuth(pool, authConfig.jwtSecret);
  const loginRateLimiter = createLoginRateLimiter({
    maxAttempts: authConfig.loginRateLimitMax,
    windowMs: authConfig.loginRateLimitWindowMs,
  });
  const pendingOAuthStates = new Map<string, number>();

  async function issueSessionResponse(user: {
    id: string;
    email: string;
    role: "analyst" | "reviewer" | "admin";
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
  }) {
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

    return {
      accessToken,
      tokenType: "Bearer" as const,
      expiresIn: authConfig.jwtAccessTtlSeconds,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }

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

      response.json(await issueSessionResponse(user));
    } catch (error) {
      next(error);
    }
  });

  router.get("/auth/google/url", loginRateLimiter, (_request, response) => {
    if (!authConfig.googleOAuth) {
      response.status(503).json({ error: "Google Sign-In is not configured on the server" });
      return;
    }

    const now = Date.now();
    for (const [key, expiresAt] of pendingOAuthStates) {
      if (expiresAt <= now) pendingOAuthStates.delete(key);
    }

    const state = randomBytes(24).toString("hex");
    pendingOAuthStates.set(state, now + OAUTH_STATE_TTL_MS);

    response.json({
      authUrl: buildGoogleAuthUrl(authConfig.googleOAuth, state),
      state,
    });
  });

  router.post("/auth/google/callback", loginRateLimiter, async (request, response, next) => {
    try {
      if (!authConfig.googleOAuth) {
        response.status(503).json({ error: "Google Sign-In is not configured on the server" });
        return;
      }

      const parsed = googleCallbackSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "Valid Google authorization code and state are required" });
        return;
      }

      const expiresAt = pendingOAuthStates.get(parsed.data.state);
      pendingOAuthStates.delete(parsed.data.state);
      if (!expiresAt || expiresAt <= Date.now()) {
        response.status(401).json({ error: "Invalid or expired OAuth state" });
        return;
      }

      let identity;
      try {
        identity = await googleVerify(parsed.data.code, authConfig.googleOAuth);
      } catch {
        response.status(401).json({ error: "Google authentication failed" });
        return;
      }

      const user = await userRepo.findByEmailForAuth(identity.email);
      if (!user || !user.isActive) {
        response.status(401).json({ error: "Account not authorized for Aegis Flow" });
        return;
      }

      response.json(await issueSessionResponse(user));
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
