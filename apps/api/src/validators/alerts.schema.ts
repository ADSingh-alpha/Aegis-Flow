import { z } from "zod";

export const alertIdParamSchema = z.object({
  id: z.string().uuid("Invalid alert UUID"),
});

export const listAlertsQuerySchema = z.object({
  status: z.enum(["needs_review", "investigating", "resolved", "dismissed"]).optional(),
  severity: z.enum(["low", "medium", "high", "critical"]).optional(),
  accountId: z.string().uuid().optional(),
  patternCode: z.string().trim().min(1).max(64).optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z
    .enum(["created_at", "severity", "associated_amount", "risk_score"])
    .default("created_at"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const updateAlertStatusSchema = z
  .object({
    status: z.enum(["needs_review", "investigating", "resolved", "dismissed"]),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.status === "resolved" || data.status === "dismissed") &&
      (!data.reason || data.reason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "A reason (min 3 characters) is required when resolving or dismissing an alert",
      });
    }
  });

export type ListAlertsQuery = z.infer<typeof listAlertsQuerySchema>;
export type UpdateAlertStatusPayload = z.infer<typeof updateAlertStatusSchema>;
