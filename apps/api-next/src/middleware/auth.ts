import type { NextFunction, Request, Response } from "express";
import { hashTokenId, verifyAccessToken } from "../auth/security.js";
import type { PoolLike } from "../db/types.js";
import { SessionRepository } from "../repositories/session-repository.js";
import type { UserPublicRecord, UserRole } from "../types.js";

export interface AuthenticatedRequest extends Request {
  user?: UserPublicRecord;
  tokenIdHash?: string;
}

/**
 * Verifies the Bearer JWT signature/expiration and checks an unrevoked DB session for an active user.
 */
export function createRequireAuth(pool: PoolLike, jwtSecret: string) {
  const sessionRepo = new SessionRepository(pool);

  return async function requireAuth(
    request: AuthenticatedRequest,
    response: Response,
    next: NextFunction,
  ): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      response.status(401).json({ error: "Authentication required" });
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      response.status(401).json({ error: "Authentication required" });
      return;
    }

    let claims;
    try {
      claims = verifyAccessToken(token, jwtSecret);
    } catch {
      response.status(401).json({ error: "Invalid or expired token" });
      return;
    }

    try {
      const tokenIdHash = hashTokenId(claims.jti);
      const active = await sessionRepo.findActiveSessionWithUser(tokenIdHash);
      if (!active || active.user.id !== claims.sub) {
        response.status(401).json({ error: "Invalid or expired token" });
        return;
      }

      request.user = active.user;
      request.tokenIdHash = tokenIdHash;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Enforces backend RBAC, denying access by default when role is missing or unpermitted.
 */
export function requireRole(...allowedRoles: readonly UserRole[]) {
  return function roleGuard(
    request: AuthenticatedRequest,
    response: Response,
    next: NextFunction,
  ): void {
    if (!request.user) {
      response.status(401).json({ error: "Authentication required" });
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      response.status(403).json({ error: "Forbidden" });
      return;
    }

    next();
  };
}
