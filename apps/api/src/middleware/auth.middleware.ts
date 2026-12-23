import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "../db/types.js";
import { ForbiddenError, UnauthorizedError } from "../errors/app-error.js";
import type { AuthenticatedUser, AuthService } from "../services/auth.service.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function authenticate(authService: AuthService) {
  return async (request: Request, _response: Response, next: NextFunction): Promise<void> => {
    try {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) {
        throw new UnauthorizedError("Missing Bearer authorization header");
      }

      const token = header.slice("Bearer ".length).trim();
      if (!token) {
        throw new UnauthorizedError("Empty Bearer token");
      }

      request.user = await authService.verifyToken(token);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    if (!request.user) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      next(
        new ForbiddenError(
          `Role '${request.user.role}' is not permitted to perform this action`,
        ),
      );
      return;
    }

    next();
  };
}
