import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { UserRole } from "../types.js";

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  jti: string;
  exp: number;
  iat: number;
}

export async function hashPassword(password: string, cost = 10): Promise<string> {
  return bcrypt.hash(password, cost);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function hashTokenId(tokenId: string): string {
  return createHash("sha256").update(tokenId).digest("hex");
}

export function signAccessToken(
  payload: { userId: string; role: UserRole; jti: string },
  options: { jwtSecret: string; expiresInSeconds: number },
): string {
  return jwt.sign(
    { role: payload.role },
    options.jwtSecret,
    {
      algorithm: "HS256",
      subject: payload.userId,
      jwtid: payload.jti,
      expiresIn: options.expiresInSeconds,
    },
  );
}

export function verifyAccessToken(token: string, jwtSecret: string): AccessTokenClaims {
  const decoded = jwt.verify(token, jwtSecret, {
    algorithms: ["HS256"],
  });

  if (
    typeof decoded !== "object" ||
    decoded === null ||
    typeof decoded.sub !== "string" ||
    typeof decoded.jti !== "string" ||
    (decoded.role !== "analyst" && decoded.role !== "reviewer" && decoded.role !== "admin") ||
    typeof decoded.exp !== "number"
  ) {
    throw new Error("Invalid token claims");
  }

  return {
    sub: decoded.sub,
    role: decoded.role,
    jti: decoded.jti,
    exp: decoded.exp,
    iat: typeof decoded.iat === "number" ? decoded.iat : 0,
  };
}
