import { z } from "zod";

export const caseIdParamSchema = z.object({
  id: z.string().uuid("Invalid case UUID"),
});

export const createCaseSchema = z.object({
  alertId: z.string().uuid("Valid alertId UUID is required"),
  assigneeId: z.string().uuid("Invalid assigneeId UUID").nullable().optional(),
  initialNote: z.string().trim().min(1).max(2000).optional(),
});

export const listCasesQuerySchema = z.object({
  status: z.enum(["open", "in_review", "closed"]).optional(),
  assigneeId: z.string().uuid().optional(),
  disposition: z
    .enum(["confirmed_suspicious", "false_positive", "inconclusive", "escalated"])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const updateCaseSchema = z
  .object({
    assigneeId: z.string().uuid("Invalid assigneeId UUID").nullable().optional(),
    status: z.enum(["open", "in_review", "closed"]).optional(),
    disposition: z
      .enum(["confirmed_suspicious", "false_positive", "inconclusive", "escalated"])
      .optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.assigneeId === undefined &&
      data.status === undefined &&
      data.disposition === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least one field (assigneeId, status, or disposition) must be provided",
      });
    }
    if (data.status === "closed" && !data.disposition) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["disposition"],
        message: "disposition is required when closing a case",
      });
    }
    if (data.disposition && data.status !== "closed") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message: "status must be 'closed' when setting a disposition",
      });
    }
  });

export const addCaseNoteSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty").max(2000),
});

export type CreateCasePayload = z.infer<typeof createCaseSchema>;
export type ListCasesQuery = z.infer<typeof listCasesQuerySchema>;
export type UpdateCasePayload = z.infer<typeof updateCaseSchema>;
export type AddCaseNotePayload = z.infer<typeof addCaseNoteSchema>;
