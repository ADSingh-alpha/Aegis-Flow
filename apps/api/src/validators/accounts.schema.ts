import { z } from "zod";

export const uuidParamSchema = z.object({
  id: z.string().uuid("Invalid account UUID"),
});

export const createAccountSchema = z.object({
  externalRef: z
    .string()
    .trim()
    .min(1, "externalRef is required")
    .max(64, "externalRef must be at most 64 characters"),
  institutionRef: z
    .string()
    .trim()
    .min(1, "institutionRef must not be empty")
    .max(64)
    .default("INTERNAL"),
  displayName: z
    .string()
    .trim()
    .min(1, "displayName is required")
    .max(120),
  countryCode: z
    .string()
    .trim()
    .length(2, "countryCode must be an ISO-2 code")
    .transform((v) => v.toUpperCase())
    .nullable()
    .optional(),
  status: z.enum(["active", "monitored"]).default("active"),
});

export const listAccountsQuerySchema = z.object({
  status: z.enum(["active", "monitored", "simulated_hold", "closed"]).optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CreateAccountPayload = z.infer<typeof createAccountSchema>;
export type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;
