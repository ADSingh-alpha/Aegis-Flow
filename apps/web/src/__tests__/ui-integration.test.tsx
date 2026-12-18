import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import CasesPanel from "../components/CasesPanel";
import LiveAlertsPanel from "../components/LiveAlertsPanel";
import LiveTransactionsPanel from "../components/LiveTransactionsPanel";
import LoginGate from "../components/LoginGate";
import type { ApiAlert } from "../services/alerts";
import type { AuthUser } from "../services/auth";
import type { ApiTransaction } from "../services/transactions";

describe("Milestone 6 Frontend QA: UI Components, Demo Mode, RBAC & States", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders full-screen Three.js Aegis Flow login page on initial load in default demo mode", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => undefined,
      },
    });
    vi.stubGlobal("document", {
      documentElement: { lang: "en" },
    });

    const html = renderToStaticMarkup(<App />);
    expect(html).toContain("login-three-canvas");
    expect(html).not.toContain("SYNTHETIC DEMO DATA");
    expect(html).toContain("Sign In");
    expect(html).toContain("Demo Access");
    expect(html).toContain("Analyst Email");
    expect(html).toContain("Aegis Advisory Charter");
    expect(html).toContain("Launch Analyst Workspace");
    expect(html).toContain("Continue with Google");
    expect(html).not.toContain("Sign Up");
  });

  it("renders LoginGate with password toggle, strength bar, and session-expired notice", () => {
    const html = renderToStaticMarkup(
      <LoginGate
        dataMode="api-next"
        language="en"
        sessionExpiredNotice="Session expired"
        onAuthenticated={() => undefined}
        onEnableDemoFallback={() => undefined}
      />,
    );
    expect(html).toContain("login-three-canvas");
    expect(html).toContain("LIVE API-NEXT :4001");
    expect(html).toContain("Session expired");
    expect(html).toContain('type="email"');
    expect(html).toContain('type="password"');
    expect(html).toContain("Security key strength");
    expect(html).toContain("Sign In to Aegis Flow");
    expect(html).toContain("Preview Synthetic Demo Fallback");
  });

  it("renders LiveAlertsPanel loading, empty, error, and advisory signal breakdown states", () => {
    const sampleAlert: ApiAlert = {
      id: "AF-9017",
      accountId: "AC-29017",
      accountName: "Hub Account",
      amount: 12000,
      currency: "USD",
      riskScore: 82,
      severity: "critical",
      pattern: "RAPID_PASS_THROUGH_RATIO",
      transactionCount: 4,
      detectedAt: "2026-12-18T10:00:00Z",
      status: "needs_review",
      riskCategory: "Critical Risk",
      ruleVersion: "v1.0.0",
      triggeredRules: ["RAPID_PASS_THROUGH_RATIO"],
      signalScores: { velocity: 25, passThrough: 30, graph: 27 },
      explanations: ["High pass-through ratio detected within 1h."],
      supportingTransactionIds: ["tx-a", "tx-b"],
    };

    const loadingHtml = renderToStaticMarkup(
      <LiveAlertsPanel
        alerts={[]}
        loading={true}
        error={null}
        language="en"
        actionPendingId={null}
        onRefresh={() => undefined}
        onInvestigate={async () => undefined}
        onCreateCase={async () => undefined}
        onSelectAccount={() => undefined}
      />,
    );
    expect(loadingHtml).toContain("Loading persisted alerts from PostgreSQL");

    const errorAndDataHtml = renderToStaticMarkup(
      <LiveAlertsPanel
        alerts={[sampleAlert]}
        loading={false}
        error="Unable to reach backend on port 4001"
        language="en"
        actionPendingId={null}
        onRefresh={() => undefined}
        onInvestigate={async () => undefined}
        onCreateCase={async () => undefined}
        onSelectAccount={() => undefined}
      />,
    );
    expect(errorAndDataHtml).toContain("Unable to reach backend on port 4001");
    expect(errorAndDataHtml).toContain("Retry");
    expect(errorAndDataHtml).toContain("Advisory Signal Notice");
    expect(errorAndDataHtml).toContain("AF-9017");
    expect(errorAndDataHtml).toContain("Investigate");
    expect(errorAndDataHtml).toContain("Open Case");
  });

  it("renders LiveTransactionsPanel with ingestion controls and persisted rows", () => {
    const txs: ApiTransaction[] = [
      {
        id: "tx-1",
        sourceAccountId: "s1",
        destinationAccountId: "d1",
        sourceAccountRef: "AC-10482",
        destinationAccountRef: "AC-29017",
        amount: 4500,
        currency: "USD",
        occurredAt: "2026-12-18T10:00:00Z",
        ingestedAt: "2026-12-18T10:00:02Z",
        sourceEventId: "EVT-UI-1",
      },
    ];

    const html = renderToStaticMarkup(
      <LiveTransactionsPanel
        transactions={txs}
        loading={false}
        error={null}
        accountFilter=""
        currencyFilter=""
        language="en"
        onChangeFilters={() => undefined}
        onRefresh={() => undefined}
        onIngested={async () => undefined}
        onSelectAccount={() => undefined}
      />,
    );
    expect(html).toContain("Ingest Transaction");
    expect(html).toContain("EVT-UI-1");
    expect(html).toContain("AC-10482");
    expect(html).toContain("AC-29017");
  });

  it("renders CasesPanel respecting role labels", () => {
    const analystUser: AuthUser = {
      id: "u1",
      email: "analyst@qa.local",
      role: "analyst",
      isActive: true,
      createdAt: "2026-12-18T00:00:00Z",
      updatedAt: "2026-12-18T00:00:00Z",
    };
    const html = renderToStaticMarkup(
      <CasesPanel currentUser={analystUser} alerts={[]} language="en" />,
    );
    expect(html).toContain("CASE MANAGEMENT (ANALYST)");
    expect(html).toContain("Create Case");
  });
});
