import request from "supertest";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../config.js";
import { app } from "../server.js";

describe("API environment config", () => {
  it("defaults to development on port 4000", () => {
    expect(parseConfig({})).toEqual({
      nodeEnv: "development",
      apiPort: 4000,
    });
  });

  it("accepts valid API_PORT and NODE_ENV overrides", () => {
    expect(parseConfig({ NODE_ENV: "production", API_PORT: "4500" })).toEqual({
      nodeEnv: "production",
      apiPort: 4500,
    });
  });

  it("rejects out-of-range or non-numeric API_PORT", () => {
    expect(() => parseConfig({ API_PORT: "not-a-port" })).toThrow(/Invalid API environment configuration/);
    expect(() => parseConfig({ API_PORT: "70000" })).toThrow(/Invalid API environment configuration/);
    expect(() => parseConfig({ API_PORT: "0" })).toThrow(/Invalid API environment configuration/);
  });

  it("rejects unsupported NODE_ENV", () => {
    expect(() => parseConfig({ NODE_ENV: "staging" })).toThrow(/Invalid API environment configuration/);
  });
});

describe("Existing API routes and safety behavior", () => {
  it("GET /api/health returns ok demo payload without x-powered-by", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.body).toEqual({ status: "ok", mode: "demo" });
  });

  it("GET /api/overview returns demo monitoring overview", async () => {
    const res = await request(app).get("/api/overview");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      transactionsPerSecond: 1284,
      alertsToday: 37,
      accountsUnderReview: 12,
      estimatedExposure: 48250,
      networkStatus: "operational",
    });
    expect(typeof res.body.asOf).toBe("string");
  });

  it("GET /api/alerts returns synthetic alert queue", async () => {
    const res = await request(app).get("/api/alerts");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(5);
    expect(res.body[0]).toMatchObject({
      id: "AF-2084",
      accountId: "AC-10482",
      status: "needs_review",
    });
  });

  it("POST /api/alerts/:id/investigate updates an existing alert status to investigating", async () => {
    const res = await request(app).post("/api/alerts/AF-2084/investigate");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: "AF-2084",
      status: "investigating",
    });
  });

  it("POST /api/alerts/:id/investigate returns 404 for unknown valid alert id", async () => {
    const res = await request(app).post("/api/alerts/AF-9999/investigate");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Alert not found" });
  });

  it("POST /api/alerts/:id/investigate rejects malformed alert id with 400", async () => {
    const res = await request(app).post("/api/alerts/bad$id!/investigate");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid alert id" });
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
  });

  it("returns JSON 400 for malformed JSON request bodies", async () => {
    const res = await request(app)
      .post("/api/alerts/AF-2084/investigate")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid JSON payload" });
  });

  it("returns JSON 413 for payloads exceeding 16kb limit", async () => {
    const oversized = JSON.stringify({ pad: "x".repeat(20 * 1024) });
    const res = await request(app)
      .post("/api/alerts/AF-2084/investigate")
      .set("Content-Type", "application/json")
      .send(oversized);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Payload too large" });
  });
});
