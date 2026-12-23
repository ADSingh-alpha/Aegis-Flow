import { z } from "zod";

const postgresUrlSchema = z
  .string()
  .trim()
  .min(1, "DATABASE_URL is required")
  .refine(
    (value) => value.startsWith("postgres://") || value.startsWith("postgresql://"),
    "DATABASE_URL must start with postgres:// or postgresql://",
  );

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  DATABASE_URL: postgresUrlSchema.optional(),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  PG_IDLE_TIMEOUT_MS: z.coerce.number().int().min(100).max(300000).default(30000),
  PG_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(5000),
});

const authEnvSchema = z.object({
  JWT_SECRET: z
    .string()
    .trim()
    .min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  BCRYPT_COST: z.coerce.number().int().min(8).max(14).default(10),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(10),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(900000),
});

export interface DatabaseConfig {
  connectionString: string;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}

export interface ApiNextConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  databaseUrl?: string;
  pool: Omit<DatabaseConfig, "connectionString">;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtAccessTtlSeconds: number;
  bcryptCost: number;
  loginRateLimitMax: number;
  loginRateLimitWindowMs: number;
  googleOAuth?: GoogleOAuthConfig;
}

/**
 * Parses server and optional database configuration for @aegis-flow/api-next.
 */
export function parseConfig(env: NodeJS.ProcessEnv = process.env): ApiNextConfig {
  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: env.NODE_ENV || undefined,
    PORT: env.PORT || undefined,
    DATABASE_URL: env.DATABASE_URL || undefined,
    PG_POOL_MAX: env.PG_POOL_MAX || undefined,
    PG_IDLE_TIMEOUT_MS: env.PG_IDLE_TIMEOUT_MS || undefined,
    PG_CONNECTION_TIMEOUT_MS: env.PG_CONNECTION_TIMEOUT_MS || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid api-next environment configuration: ${issues}`);
  }

  return {
    nodeEnv: parsed.data.NODE_ENV,
    port: parsed.data.PORT,
    databaseUrl: parsed.data.DATABASE_URL,
    pool: {
      max: parsed.data.PG_POOL_MAX,
      idleTimeoutMillis: parsed.data.PG_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: parsed.data.PG_CONNECTION_TIMEOUT_MS,
    },
  };
}

/**
 * Strictly requires and validates DATABASE_URL for PostgreSQL pool/migration/seed execution.
 */
export function parseDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const parsed = parseConfig(env);
  if (!parsed.databaseUrl) {
    throw new Error(
      "Invalid api-next database configuration: DATABASE_URL is required (e.g. postgresql://postgres:postgres@localhost:5432/aegis_flow_next)",
    );
  }

  return {
    connectionString: parsed.databaseUrl,
    ...parsed.pool,
  };
}

/**
 * Strictly requires and validates JWT & password hashing environment settings.
 */
export function parseAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const parsed = authEnvSchema.safeParse({
    JWT_SECRET: env.JWT_SECRET || undefined,
    JWT_ACCESS_TTL_SECONDS: env.JWT_ACCESS_TTL_SECONDS || undefined,
    BCRYPT_COST: env.BCRYPT_COST || undefined,
    LOGIN_RATE_LIMIT_MAX: env.LOGIN_RATE_LIMIT_MAX || undefined,
    LOGIN_RATE_LIMIT_WINDOW_MS: env.LOGIN_RATE_LIMIT_WINDOW_MS || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid api-next auth configuration: ${issues}`);
  }

  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const googleRedirectUri = env.GOOGLE_REDIRECT_URI?.trim();
  const googleOAuth =
    googleClientId && googleClientSecret && googleRedirectUri
      ? {
          clientId: googleClientId,
          clientSecret: googleClientSecret,
          redirectUri: googleRedirectUri,
        }
      : undefined;

  return {
    jwtSecret: parsed.data.JWT_SECRET,
    jwtAccessTtlSeconds: parsed.data.JWT_ACCESS_TTL_SECONDS,
    bcryptCost: parsed.data.BCRYPT_COST,
    loginRateLimitMax: parsed.data.LOGIN_RATE_LIMIT_MAX,
    loginRateLimitWindowMs: parsed.data.LOGIN_RATE_LIMIT_WINDOW_MS,
    googleOAuth,
  };
}
