import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

const alertIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid alert id");

const investigateBodySchema = z
  .object({
    actorId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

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

export function validateInvestigateBody(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (request.body === undefined) {
    next();
    return;
  }
  const parsed = investigateBodySchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Invalid request payload" });
    return;
  }
  next();
}
