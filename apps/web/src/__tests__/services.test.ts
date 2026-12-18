import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAlerts, investigateAlert } from "../services/alerts";
import {
  ApiNextError,
  buildApiNextUrl,
  clearAccessToken,
  getAccessToken,
  onUnauthorized,
  requestApiNext,
  setAccessToken,
} from "../services/api-next";
import { getCurrentUser, login, logout } from "../services/auth";
import {
  addCaseNote,
  assignCase,
  createCase,
  fetchCaseNotes,
  fetchCases,
  updateCaseStatus,
} from "../services/cases";
import { resolveDataSourceConfig } from "../services/config";
import { adaptGraphResponseToVisual, fetchGraph, type GraphApiResponse } from "../services/graph";
import { fetchHealth, fetchOverview, fetchReadiness } from "../services/overview";
import { fetchTransactions, ingestTransaction } from "../services/transactions";
import { createInitialLinks, createInitialNodes } from "../simulation";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Milestone 5: Data Source Config & Demo Preservation", () => {
  it("defaults to synthetic demo mode and preserves initial demo nodes/links", () => {
    expect(resolveDataSourceConfig({})).toEqual({
      mode: "demo",
      apiNextBaseUrl: "/api-next",
    });
    expect(resolveDataSourceConfig({ VITE_DATA_MODE: "api-next", VITE_API_NEXT_BASE_URL: "https://api.example.com/api/" })).toEqual({
      mode: "api-next",
      apiNextBaseUrl: "https://api.example.com/api",
    });

    expect(createInitialNodes().length).toBeGreaterThan(0);
    expect(createInitialLinks().length).toBeGreaterThan(0);
  });
});

describe("Milestone 5: Centralized API-Next Client", () => {
  beforeEach(() => {
    clearAccessToken();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAccessToken();
    vi.unstubAllGlobals();
  });

  it("builds URLs with defined query parameters only", () => {
    expect(
      buildApiNextUrl("/transactions", { account: "AC-29017", currency: "", limit: 25, offset: 0 }, "/api-next"),
    ).toBe("/api-next/transactions?account=AC-29017&limit=25&offset=0");
  });

  it("attaches bearer token, invokes 401 listener on expired session, and handles network/timeouts", async () => {
    setAccessToken("tok-123");
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: "Token revoked" }, 401));
    vi.stubGlobal("fetch", fetchMock);

    const onExpired = vi.fn();
    const unsub = onUnauthorized(onExpired);

    await expect(requestApiNext("/overview")).rejects.toMatchObject({
      name: "ApiNextError",
      status: 401,
      message: "Token revoked",
    });
    unsub();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-123");
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();

    // Network failure
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")));
    await expect(requestApiNext("/health", { skipAuth: true })).rejects.toMatchObject({
      isNetworkError: true,
      isTimeout: false,
    });

    // Timeout
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(abortErr));
    await expect(requestApiNext("/health", { skipAuth: true, timeoutMs: 25 })).rejects.toBeInstanceOf(
      ApiNextError,
    );
  });
});

describe("Milestone 5: Auth, Overview, Alerts, Transactions, Graph & Cases Services", () => {
  beforeEach(() => {
    clearAccessToken();
  });

  afterEach(() => {
    clearAccessToken();
    vi.unstubAllGlobals();
  });

  it("handles login, profile lookup, and token-clearing logout", async () => {
    const user = {
      id: "u-1",
      email: "analyst@aegis.local",
      role: "analyst" as const,
      isActive: true,
      createdAt: "2026-12-18T00:00:00Z",
      updatedAt: "2026-12-18T00:00:00Z",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ accessToken: "jwt-abc", tokenType: "Bearer", expiresIn: 900, user }),
      )
      .mockResolvedValueOnce(jsonResponse({ user }))
      .mockResolvedValueOnce(jsonResponse({ status: "logged_out" }));
    vi.stubGlobal("fetch", fetchMock);

    const loginRes = await login("analyst@aegis.local", "SuperSecretPass123!");
    expect(loginRes.user.role).toBe("analyst");
    expect(getAccessToken()).toBe("jwt-abc");

    const me = await getCurrentUser();
    expect(me.email).toBe("analyst@aegis.local");

    await logout();
    expect(getAccessToken()).toBeNull();
  });

  it("loads overview/health/readiness and alerts with explainable advisory fields", async () => {
    const overviewPayload = {
      transactionsPerSecond: 42,
      alertsToday: 3,
      accountsUnderReview: 2,
      estimatedExposure: 18500,
      networkStatus: "operational",
      asOf: "2026-12-18T10:00:00Z",
    };
    const alertsPayload = [
      {
        id: "AL-29017",
        accountId: "AC-29017",
        accountName: "Mule Suspect",
        amount: 9900,
        currency: "USD",
        riskScore: 84,
        severity: "critical",
        pattern: "PASS_THROUGH_VELOCITY",
        transactionCount: 4,
        detectedAt: "2026-12-18T09:59:00Z",
        status: "needs_review",
        riskCategory: "Critical Risk",
        ruleVersion: "v1.0.0",
        triggeredRules: ["HIGH_VELOCITY_1H", "PASS_THROUGH_RATIO"],
        signalScores: { velocity: 80, passThrough: 92 },
        explanations: ["Received rapid inbound transfers followed by outbound hops."],
        supportingTransactionIds: ["tx-1", "tx-2"],
      },
    ];

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(overviewPayload))
      .mockResolvedValueOnce(jsonResponse({ status: "ok", mode: "postgres", service: "api-next" }))
      .mockResolvedValueOnce(jsonResponse({ status: "ready", database: "connected" }))
      .mockResolvedValueOnce(jsonResponse(alertsPayload))
      .mockResolvedValueOnce(jsonResponse({ ...alertsPayload[0], status: "investigating" }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchOverview()).toEqual(overviewPayload);
    expect((await fetchHealth()).service).toBe("api-next");
    expect((await fetchReadiness()).database).toBe("connected");

    const alerts = await fetchAlerts();
    expect(alerts[0].explanations).toHaveLength(1);
    const updated = await investigateAlert("AL-29017");
    expect(updated.status).toBe("investigating");
  });

  it("handles transaction listing and idempotent/duplicate ingestion", async () => {
    const sampleTx = {
      id: "tx-1",
      sourceAccountId: "a1",
      destinationAccountId: "a2",
      sourceAccountRef: "AC-10482",
      destinationAccountRef: "AC-29017",
      amount: 4500,
      currency: "USD",
      occurredAt: "2026-12-18T10:00:00Z",
      ingestedAt: "2026-12-18T10:00:01Z",
      sourceEventId: "EVT-100",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ transactions: [sampleTx], limit: 50, offset: 0 }))
      .mockResolvedValueOnce(
        jsonResponse({ status: "duplicate", duplicate: true, transaction: sampleTx, assessments: [], alerts: [] }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const list = await fetchTransactions({ account: "AC-29017", currency: "USD" });
    expect(list.transactions[0].sourceAccountRef).toBe("AC-10482");

    const ingestRes = await ingestTransaction({
      source_event_id: "EVT-100",
      sender_account: "AC-10482",
      receiver_account: "AC-29017",
      amount: 4500,
      currency: "USD",
      occurred_at: "2026-12-18T10:00:00Z",
    });
    expect(ingestRes.duplicate).toBe(true);
  });

  it("maps empty and populated GET /api/graph payloads into advisory 3D graph structures without frozen status", async () => {
    const emptyAdapted = adaptGraphResponseToVisual({
      nodes: [],
      edges: [],
      pagination: { limitNodes: 50, limitEdges: 100, offset: 0 },
    });
    expect(emptyAdapted).toEqual({ nodes: [], links: [] });

    const populated: GraphApiResponse = {
      nodes: [
        {
          id: "u1",
          accountRef: "AC-10482",
          displayName: "Sender",
          countryCode: "IN",
          riskScore: 18,
          riskCategory: "Low Risk",
          advisoryOnly: true,
        },
        {
          id: "u2",
          accountRef: "AC-29017",
          displayName: "Mule Hub",
          countryCode: "IN",
          riskScore: 88,
          riskCategory: "Critical Risk",
          advisoryOnly: true,
        },
      ],
      edges: [
        {
          source: "u1",
          sourceRef: "AC-10482",
          target: "u2",
          targetRef: "AC-29017",
          transactionCount: 3,
          volume: 15000,
          currency: "USD",
          lastTransactionAt: "2026-12-18T10:05:00Z",
        },
      ],
      pagination: { limitNodes: 50, limitEdges: 100, offset: 0 },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse(populated)));
    const fetched = await fetchGraph({ limitNodes: 50 });
    const visual = adaptGraphResponseToVisual(fetched);

    expect(visual.nodes).toHaveLength(2);
    expect(visual.nodes.some((n) => n.status === "frozen")).toBe(false);
    expect(visual.nodes.find((n) => n.id === "AC-29017")?.status).toBe("elevated");
    expect(visual.links).toHaveLength(1);
    expect(visual.links[0].kind).toBe("layering");
  });

  it("supports case workflow endpoints (create, list, assign, status, notes)", async () => {
    const baseCase = {
      id: "c1",
      alertId: "a1",
      alertCode: "AL-29017",
      assignedTo: null,
      assignedToEmail: null,
      status: "needs_review" as const,
      disposition: null,
      createdAt: "2026-12-18T10:00:00Z",
      updatedAt: "2026-12-18T10:00:00Z",
      resolvedAt: null,
    };
    const note = {
      id: "n1",
      caseId: "c1",
      authorId: "u1",
      authorEmail: "reviewer@aegis.local",
      authorRole: "reviewer" as const,
      note: "Checked invoice documents",
      createdAt: "2026-12-18T10:05:00Z",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ case: baseCase }))
      .mockResolvedValueOnce(jsonResponse({ cases: [baseCase], limit: 10, offset: 0 }))
      .mockResolvedValueOnce(jsonResponse({ case: { ...baseCase, assignedTo: "u1", assignedToEmail: "reviewer@aegis.local" } }))
      .mockResolvedValueOnce(jsonResponse({ case: { ...baseCase, status: "investigating" } }))
      .mockResolvedValueOnce(jsonResponse({ note }))
      .mockResolvedValueOnce(jsonResponse({ notes: [note] }));
    vi.stubGlobal("fetch", fetchMock);

    const created = await createCase({ alertId: "AL-29017" });
    expect(created.alertCode).toBe("AL-29017");
    expect((await fetchCases({ limit: 10 })).cases).toHaveLength(1);
    expect((await assignCase("c1", { assignedTo: "u1" })).assignedTo).toBe("u1");
    expect((await updateCaseStatus("c1", { status: "investigating" })).status).toBe("investigating");
    expect((await addCaseNote("c1", "Checked invoice documents")).note).toBe("Checked invoice documents");
    expect(await fetchCaseNotes("c1")).toHaveLength(1);
  });
});
