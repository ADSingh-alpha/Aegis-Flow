import type { NextFunction, Request, Response } from "express";

interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

/**
 * Centralized JSON error handler for body-parser errors and unexpected server failures.
 */
export function errorHandler(
  error: HttpError,
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  const status = error.status ?? error.statusCode;

  if (error.type === "entity.parse.failed" || (error instanceof SyntaxError && status === 400)) {
    response.status(400).json({ error: "Invalid JSON payload" });
    return;
  }

  if (error.type === "entity.too.large" || status === 413) {
    response.status(413).json({ error: "Payload too large" });
    return;
  }

  if (typeof status === "number" && status >= 400 && status < 500) {
    response.status(status).json({ error: error.message || "Bad request" });
    return;
  }

  response.status(500).json({ error: "Internal server error" });
}
