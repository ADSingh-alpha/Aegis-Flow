import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AuthConfig } from "../config.js";
import { errorHandler } from "../middleware/error-handler.js";
import { createAuthRouter } from "../routes/auth.js";
import { MockPool } from "./mock-pool.js";

const BASE_AUTH_CONFIG: AuthConfig = {
  jwtSecret: "google-oauth-test-super-secret-jwt-key-32-chars",
  jwtAccessTtlSeconds: 900,
  bcryptCost: 8,
  loginRateLimitMax: 20,
  loginRateLimitWindowMs: 60_000,
};

const GOOGLE_AUTH_CONFIG: AuthConfig = {
  ...BASE_AUTH_CONFIG,
  googleOAuth: {
    clientId: "test-google-client-id.apps.googleusercontent.com",
    clientSecret: "server-only-google-client-secret",
    redirectUri: "http://localhost:5173",
  },
};

describe("Google OAuth Sign-In (apps/api-next)", () => {
  it("returns 503 when Google OAuth is not configured on the server", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", createAuthRouter(new MockPool(async () => ({ rows: [], rowCount: 0 })), BASE_AUTH_CONFIG));
    app.use(errorHandler);

    const res = await request(app).get("/api/auth/google/url");
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("not configured");
  });

  it("generates OAuth URL with state, verifies code server-side, reuses sessions, and rejects replayed state or unauthorized email", async () => {
    const now = new Date().toISOString();
    const activeUser = {
      id: "10000000-0000-4000-8000-000000000010",
      email: "analyst@aegis-flow.local",
      password_hash: "unused-for-google-oauth",
      role: "analyst",
      is_active: true,
      created_at: now,
      updated_at: now,
    };

    const pool = new MockPool(async (sql, values) => {
      if (sql.includes("FROM users") && sql.includes("WHERE email = $1")) {
        const email = String(values?.[0]).toLowerCase();
        return {
          rows: email === activeUser.email ? [activeUser] : [],
          rowCount: email === activeUser.email ? 1 : 0,
        };
      }
      if (sql.startsWith("INSERT INTO auth_sessions")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const mockVerify = vi.fn().mockResolvedValueOnce({
      email: "analyst@aegis-flow.local",
      name: "Analyst",
      sub: "google-sub-123",
    });

    const app = express();
    app.use(express.json());
    app.use("/api", createAuthRouter(pool, GOOGLE_AUTH_CONFIG, mockVerify));
    app.use(errorHandler);

    // 1. Fetch Google OAuth URL (must never expose client secret)
    const urlRes = await request(app).get("/api/auth/google/url");
    expect(urlRes.status).toBe(200);
    expect(urlRes.body.authUrl).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(urlRes.body.authUrl).not.toContain("server-only-google-client-secret");
    expect(JSON.stringify(urlRes.body)).not.toContain("server-only-google-client-secret");

    const state = urlRes.body.state as string;

    // 2. Exchange authorization code & issue standard Bearer JWT session
    const cbRes = await request(app)
      .post("/api/auth/google/callback")
      .send({ code: "valid-auth-code", state });
    expect(cbRes.status).toBe(200);
    expect(cbRes.body.tokenType).toBe("Bearer");
    expect(typeof cbRes.body.accessToken).toBe("string");
    expect(cbRes.body.user.email).toBe("analyst@aegis-flow.local");
    expect(JSON.stringify(cbRes.body)).not.toContain("passwordHash");
    expect(JSON.stringify(cbRes.body)).not.toContain("server-only-google-client-secret");
    expect(mockVerify).toHaveBeenCalledTimes(1);

    // 3. Replaying the consumed state fails with 401
    const replayRes = await request(app)
      .post("/api/auth/google/callback")
      .send({ code: "valid-auth-code", state });
    expect(replayRes.status).toBe(401);

    // 4. Unprovisioned email rejected with 401
    const urlRes2 = await request(app).get("/api/auth/google/url");
    mockVerify.mockResolvedValueOnce({
      email: "stranger@external.example",
      sub: "google-sub-999",
    });
    const unauthRes = await request(app)
      .post("/api/auth/google/callback")
      .send({ code: "other-code", state: urlRes2.body.state });
    expect(unauthRes.status).toBe(401);
  });
});
