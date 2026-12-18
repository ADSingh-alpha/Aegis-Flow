import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

const alertIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid alert id");

/**
 * Validates the `:id` route parameter on alert endpoints before invoking handlers.
 */
export function validateAlertIdParam(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const parsed = alertIdSchema.safeParse(request.params.id);
  if (!parsed.success) {
    response.status(400).json({ error: "Invalid alert id" });
    return;
  }

  next();
}
