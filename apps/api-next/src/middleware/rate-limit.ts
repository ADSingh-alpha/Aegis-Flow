import type { NextFunction, Request, Response } from "express";

interface WindowEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  maxAttempts: number;
  windowMs: number;
}

/**
 * Simple in-memory fixed-window rate limiter for authentication endpoints.
 */
export function createLoginRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, WindowEntry>();

  return function loginRateLimiter(
    request: Request,
    response: Response,
    next: NextFunction,
  ): void {
    const now = Date.now();
    const key = request.ip || request.socket.remoteAddress || "unknown";
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxAttempts) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      response.setHeader("Retry-After", String(retryAfterSeconds));
      response.status(429).json({ error: "Too many login attempts. Please try again later." });
      return;
    }

    existing.count += 1;
    next();
  };
}
