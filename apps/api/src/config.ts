import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
});

export interface ApiConfig {
  nodeEnv: "development" | "test" | "production";
  apiPort: number;
}

/**
 * Validates environment variables for the API service and fails fast on invalid config.
 */
export function parseConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = envSchema.safeParse({
    NODE_ENV: env.NODE_ENV || undefined,
    API_PORT: env.API_PORT || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid API environment configuration: ${issues}`);
  }

  return {
    nodeEnv: parsed.data.NODE_ENV,
    apiPort: parsed.data.API_PORT,
  };
}

export const config: ApiConfig = parseConfig();
