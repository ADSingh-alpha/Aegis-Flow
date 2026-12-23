import { z } from "zod";

const amountSchema = z
  .union([z.number(), z.string()])
  .transform((val, ctx) => {
    const raw = typeof val === "number" ? val.toString() : val.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "amount must be a positive number with at most 2 decimal places",
      });
      return z.NEVER;
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "amount must be greater than 0",
      });
      return z.NEVER;
    }
    return num.toFixed(2);
  });

export const ingestTransactionSchema = z
  .object({
    sourceRef: z.string().trim().min(1, "sourceRef is required").max(128),
    senderId: z.string().uuid().optional(),
    senderRef: z.string().trim().min(1).max(64).optional(),
    receiverId: z.string().uuid().optional(),
    receiverRef: z.string().trim().min(1).max(64).optional(),
    amount: amountSchema,
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/, "currency must be a 3-letter ISO code")
      .transform((v) => v.toUpperCase()),
    channel: z.string().trim().min(1).max(32).default("api"),
    occurredAt: z.string().datetime({ offset: true, message: "occurredAt must be an ISO-8601 timestamp" }),
  })
  .superRefine((data, ctx) => {
    if (!data.senderId && !data.senderRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["senderRef"],
        message: "Either senderId or senderRef is required",
      });
    }
    if (!data.receiverId && !data.receiverRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["receiverRef"],
        message: "Either receiverId or receiverRef is required",
      });
    }
    if (data.senderId && data.receiverId && data.senderId === data.receiverId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["receiverId"],
        message: "Sender and receiver accounts must differ",
      });
    }
    if (data.senderRef && data.receiverRef && data.senderRef === data.receiverRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["receiverRef"],
        message: "Sender and receiver accounts must differ",
      });
    }
  });

export const bulkTransactionsJsonSchema = z.union([
  z.object({
    transactions: z.array(z.unknown()).min(1, "transactions array must not be empty").max(1000),
  }),
  z.object({
    format: z.literal("csv"),
    csv: z.string().min(1, "csv payload must not be empty"),
  }),
]);

export type IngestTransactionPayload = z.infer<typeof ingestTransactionSchema>;
