import { z } from "zod";

export const listAuditEventsQuerySchema = z.object({
  entity: z.string().trim().min(1).max(64).optional(),
  entityId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  action: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListAuditEventsQuery = z.infer<typeof listAuditEventsQuerySchema>;
