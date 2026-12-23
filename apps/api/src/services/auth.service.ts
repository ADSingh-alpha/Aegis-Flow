import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import type { DbPool, UserRecord, UserRole } from "../db/types.js";
import {
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "../errors/app-error.js";
import { createRepositories } from "../repositories/index.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
}

export interface LoginResult {
  token: string;
  expiresIn: string;
  user: AuthenticatedUser;
}

export interface AuthConfig {
  jwtSecret?: string;
  jwtExpiresIn: string;
  bcryptRounds: number;
}

const JWT_ISSUER = "aegis-flow-api";
// Precomputed dummy bcrypt hash used to keep failed login timing uniform when user does not exist.
const DUMMY_BCRYPT_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8hX9k8J5E1oQ0E1N6E2t2f7fG7s7eW";

function toPublicUser(user: UserRecord): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    active: user.active,
  };
}

export class AuthService {
  private readonly secretKey: Uint8Array | null;

  constructor(
    private readonly db: DbPool | null,
    private readonly config: AuthConfig,
  ) {
    this.secretKey = config.jwtSecret ? new TextEncoder().encode(config.jwtSecret) : null;
  }

  private requireDb(): DbPool {
    if (!this.db) {
      throw new ServiceUnavailableError("Database is not configured");
    }
    return this.db;
  }

  private requireSecret(): Uint8Array {
    if (!this.secretKey) {
      throw new ServiceUnavailableError("Authentication is not configured (missing JWT_SECRET)");
    }
    return this.secretKey;
  }

  async hashPassword(plainPassword: string): Promise<string> {
    return bcrypt.hash(plainPassword, this.config.bcryptRounds);
  }

  async verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
    if (storedHash.startsWith("scrypt:")) {
      const [, salt, hex] = storedHash.split(":");
      if (!salt || !hex) return false;
      const derived = crypto.scryptSync(plainPassword, salt, 64);
      const expected = Buffer.from(hex, "hex");
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    }
    return bcrypt.compare(plainPassword, storedHash);
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const db = this.requireDb();
    const secret = this.requireSecret();
    const repos = createRepositories(db);

    const user = await repos.users.findByEmail(email);
    const hashToCheck = user?.passwordHash ?? DUMMY_BCRYPT_HASH;
    const passwordMatches = await this.verifyPassword(password, hashToCheck);

    if (!user || !passwordMatches) {
      throw new UnauthorizedError("Invalid email or password", "INVALID_CREDENTIALS");
    }

    if (!user.active) {
      throw new ForbiddenError("User account is disabled", "ACCOUNT_DISABLED");
    }

    const token = await new SignJWT({
      email: user.email,
      role: user.role,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer(JWT_ISSUER)
      .setIssuedAt()
      .setExpirationTime(this.config.jwtExpiresIn)
      .sign(secret);

    await repos.audit.append({
      actorId: user.id,
      actorLabel: user.email,
      action: "user.login",
      entity: "user",
      entityId: user.id,
      reason: "User authenticated via password login",
      metadata: { role: user.role },
    });

    return {
      token,
      expiresIn: this.config.jwtExpiresIn,
      user: toPublicUser(user),
    };
  }

  async verifyToken(token: string): Promise<AuthenticatedUser> {
    const db = this.requireDb();
    const secret = this.requireSecret();

    let sub: string | undefined;
    try {
      const { payload } = await jwtVerify(token, secret, {
        issuer: JWT_ISSUER,
      });
      sub = payload.sub;
    } catch {
      throw new UnauthorizedError("Invalid or expired token", "INVALID_TOKEN");
    }

    if (!sub) {
      throw new UnauthorizedError("Invalid token subject", "INVALID_TOKEN");
    }

    const user = await createRepositories(db).users.findById(sub);
    if (!user || !user.active) {
      throw new UnauthorizedError("User session is no longer active", "INVALID_TOKEN");
    }

    return toPublicUser(user);
  }

  async listUsers(): Promise<AuthenticatedUser[]> {
    const db = this.requireDb();
    const users = await createRepositories(db).users.list();
    return users.map(toPublicUser);
  }
}
