import type { NextFunction, Request, Response } from "express";
import { CaseDomainError } from "../repositories/case-repository.js";
import { IngestDomainError } from "../services/ingestion-service.js";

interface HttpOrDbError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  code?: string;
}

const PG_CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "57P01",
  "57P02",
  "57P03",
  "08000",
  "08001",
  "08006",
]);

export function errorHandler(
  error: HttpOrDbError,
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof CaseDomainError || error instanceof IngestDomainError) {
    response.status(error.statusCode).json({ error: error.message });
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

  if (error.code === "23505") {
    response.status(409).json({ error: "Resource already exists" });
    return;
  }

  if (error.code && PG_CONNECTION_ERROR_CODES.has(error.code)) {
    response.status(503).json({ error: "Database unavailable" });
    return;
  }

  if (error.code && error.code.startsWith("23")) {
    response.status(409).json({ error: "Database constraint violation" });
    return;
  }

  if (typeof status === "number" && status >= 400 && status < 500) {
    response.status(status).json({ error: error.message || "Bad request" });
    return;
  }

  response.status(500).json({ error: "Internal server error" });
}
