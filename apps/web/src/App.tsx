import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import aegisLogo from "./assets/aegis-logo.jpg";
import CasesPanel from "./components/CasesPanel";
import LiveAlertsPanel from "./components/LiveAlertsPanel";
import LiveTransactionsPanel from "./components/LiveTransactionsPanel";
import LoginGate, { type DemoSessionProfile } from "./components/LoginGate";
import { translations, type Language } from "./i18n";
import NetworkGraph from "./NetworkGraph";
import { ApiNextError, getAccessToken, onUnauthorized } from "./services/api-next";
import { fetchAlerts, investigateAlert, type ApiAlert } from "./services/alerts";
import { getCurrentUser, logout, type AuthUser } from "./services/auth";
import { createCase } from "./services/cases";
import { dataSourceConfig } from "./services/config";
import { adaptGraphResponseToVisual, fetchGraph } from "./services/graph";
import { fetchOverview, type OverviewResponse } from "./services/overview";
import { fetchTransactions, type ApiTransaction } from "./services/transactions";
import {
  createInitialFeed,
  createInitialLinks,
  createInitialNodes,
  formatInr,
  formatTimeNow,
  type DemoMode,
  type FeedItem,
  type GraphAccountNode,
  type GraphLink,
  type PatternMetric,
} from "./simulation";

type Section =
  | "Overview"
  | "Alert queue"
  | "Network graph"
  | "Investigations"
  | "Live Alert & Tx Feed"
  | "Pattern breakdown";

const navItems: { label: Section; icon: string }[] = [
  { label: "Overview", icon: "◫" },
  { label: "Alert queue", icon: "◉" },
  { label: "Network graph", icon: "⌘" },
  { label: "Investigations", icon: "▤" },
  { label: "Live Alert & Tx Feed", icon: "⚡" },
  { label: "Pattern breakdown", icon: "◔" },
];

function App() {
  const [section, setSection] = useState<Section>("Overview");
  const [mode, setMode] = useState<DemoMode>("idle");
  const [attackStage, setAttackStage] = useState<
    "ready" | "p2p" | "deposit" | "layering" | "frozen"
  >("ready");

  const [nodes, setNodes] = useState<GraphAccountNode[]>(createInitialNodes);
  const [links, setLinks] = useState<GraphLink[]>(createInitialLinks);
  const [feed, setFeed] = useState<FeedItem[]>(createInitialFeed);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [alertMuted, setAlertMuted] = useState(false);
  const [language, setLanguage] = useState<Language>(() =>
    window.localStorage.getItem("aegis-flow-lang") === "hi" ? "hi" : "en",
  );
  const t = translations[language];

  useEffect(() => {
    window.localStorage.setItem("aegis-flow-lang", language);
    document.documentElement.lang = language;
  }, [language]);

  const [tps, setTps] = useState(1284);
  const [avgLatencyMs, setAvgLatencyMs] = useState(16);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [feedPaused, setFeedPaused] = useState(false);
  const [query, setQuery] = useState("");

  // API-NEXT mode state (PostgreSQL backend on port 4001)
  const configuredMode = dataSourceConfig.mode;
  const [explicitDemoFallback, setExplicitDemoFallback] = useState(false);
  const activeDataSource =
    configuredMode === "api-next" && !explicitDemoFallback ? "api-next" : "demo";

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [demoProfile, setDemoProfile] = useState<DemoSessionProfile | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const [liveOverview, setLiveOverview] = useState<OverviewResponse | null>(null);
  const [liveAlerts, setLiveAlerts] = useState<ApiAlert[]>([]);
  const [liveTransactions, setLiveTransactions] = useState<ApiTransaction[]>([]);
  const [liveGraphVisual, setLiveGraphVisual] = useState<{
    nodes: GraphAccountNode[];
    links: GraphLink[];
  }>({ nodes: [], links: [] });
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveConnectionError, setLiveConnectionError] = useState<string | null>(null);
  const [alertActionPendingId, setAlertActionPendingId] = useState<string | null>(null);
  const [liveActionNotice, setLiveActionNotice] = useState<string | null>(null);
  const [txFilters, setTxFilters] = useState<{ account: string; currency: string }>({
    account: "",
    currency: "",
  });

  useEffect(() => {
    const unsubscribe = onUnauthorized(() => {
      setAuthUser(null);
      setSessionExpiredNotice("Your session expired or was revoked. Please sign in again.");
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (activeDataSource !== "api-next") return;
    if (!getAccessToken() || authUser) return;
    getCurrentUser()
      .then((user) => setAuthUser(user))
      .catch(() => {
        /* unauthenticated until user signs in */
      });
  }, [activeDataSource, authUser]);

  const refreshLiveWorkspace = useCallback(async () => {
    if (activeDataSource !== "api-next" || !authUser) return;
    setLiveLoading(true);
    setLiveConnectionError(null);
    try {
      const [overviewRes, alertsRes, graphRes, txRes] = await Promise.all([
        fetchOverview(),
        fetchAlerts(),
        fetchGraph({ limitNodes: 60, limitEdges: 120 }),
        fetchTransactions({
          account: txFilters.account.trim() || undefined,
          currency: txFilters.currency || undefined,
          limit: 50,
          offset: 0,
        }),
      ]);
      setLiveOverview(overviewRes);
      setLiveAlerts(alertsRes);
      setLiveGraphVisual(adaptGraphResponseToVisual(graphRes));
      setLiveTransactions(txRes.transactions);
    } catch (err) {
      if (err instanceof ApiNextError && err.status === 401) {
        return;
      }
      setLiveConnectionError(
        err instanceof ApiNextError
          ? err.message
          : "Unable to connect to the API-Next backend.",
      );
    } finally {
      setLiveLoading(false);
    }
  }, [activeDataSource, authUser, txFilters.account, txFilters.currency]);

  useEffect(() => {
    if (activeDataSource === "api-next" && authUser) {
      void refreshLiveWorkspace();
    }
  }, [activeDataSource, authUser, refreshLiveWorkspace]);

  const handleLogout = async () => {
    try {
      if (activeDataSource === "api-next" && authUser) {
        await logout();
      }
    } finally {
      setAuthUser(null);
      setDemoProfile(null);
      setUserMenuOpen(false);
      setLiveOverview(null);
      setLiveAlerts([]);
      setLiveTransactions([]);
      setLiveGraphVisual({ nodes: [], links: [] });
      setLiveConnectionError(null);
      setSessionExpiredNotice(null);
    }
  };

  const handleInvestigateLiveAlert = async (alertId: string) => {
    setAlertActionPendingId(alertId);
    setLiveActionNotice(null);
    try {
      const updated = await investigateAlert(alertId);
      setLiveActionNotice(`Alert ${updated.id} marked as investigating.`);
      await refreshLiveWorkspace();
    } catch (err) {
      setLiveConnectionError(err instanceof ApiNextError ? err.message : "Investigation action failed.");
    } finally {
      setAlertActionPendingId(null);
    }
  };

  const handleCreateCaseFromAlert = async (alertId: string) => {
    setAlertActionPendingId(alertId);
    setLiveActionNotice(null);
    try {
      const created = await createCase({ alertId });
      setLiveActionNotice(`Case opened for ${created.alertCode}.`);
      setSection("Investigations");
      await refreshLiveWorkspace();
    } catch (err) {
      setLiveConnectionError(err instanceof ApiNextError ? err.message : "Could not create case.");
    } finally {
      setAlertActionPendingId(null);
    }
  };

  const appShellRef = useRef<HTMLDivElement>(null);
  const feedListRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);

  // Cursor-proximity glass glow across elevated cards & user card
  useEffect(() => {
    const shell = appShellRef.current;
    if (!shell) return;

    let rafId = 0;
    let clientX = -999;
    let clientY = -999;

    const updateGlow = () => {
      rafId = 0;
      shell.style.setProperty("--gx", `${clientX}px`);
      shell.style.setProperty("--gy", `${clientY}px`);

      const targets = shell.querySelectorAll<HTMLElement>(
        ".metric-card, .panel, .analyst-card, .feed-item, .demo-control-bar, .demo-btn, .about-button, .about-card",
      );
      targets.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        // Proximity distance to card bounds (0 when inside)
        const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
        const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
        const dist = Math.hypot(dx, dy);
        const proximity = Math.max(0, 1 - dist / 140);
        el.style.setProperty("--mx", `${x}px`);
        el.style.setProperty("--my", `${y}px`);
        el.style.setProperty("--glow-alpha", proximity.toFixed(3));
      });
    };

    const handlePointerMove = (e: PointerEvent) => {
      clientX = e.clientX;
      clientY = e.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateGlow);
      }
    };

    const handlePointerLeave = () => {
      const targets = shell.querySelectorAll<HTMLElement>(
        ".metric-card, .panel, .analyst-card, .feed-item, .demo-control-bar, .demo-btn, .about-button, .about-card",
      );
      targets.forEach((el) => el.style.setProperty("--glow-alpha", "0"));
    };

    shell.addEventListener("pointermove", handlePointerMove);
    shell.addEventListener("pointerleave", handlePointerLeave);

    return () => {
      shell.removeEventListener("pointermove", handlePointerMove);
      shell.removeEventListener("pointerleave", handlePointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const clearScheduledTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  // Auto-scroll Live Alert & Transaction Feed smoothly to top/bottom stream
  useEffect(() => {
    const el = feedListRef.current;
    if (!el || feedPaused) return;
    el.scrollTo({ top: 0, behavior: "smooth" });
  }, [feed, feedPaused]);

  // Normal P2P Flow continuous ticker
  useEffect(() => {
    if (mode !== "normal") return;

    const p2pPairs: [string, string, number][] = [
      ["AC-33361", "AC-66093", 4500],
      ["AC-66093", "AC-77742", 11800],
      ["AC-67305", "AC-88214", 16200],
      ["AC-88214", "AC-11183", 8900],
      ["AC-11183", "AC-42056", 22400],
      ["AC-77742", "AC-42056", 14100],
    ];

    let step = 0;
    const interval = window.setInterval(() => {
      const [fromId, toId, baseAmt] = p2pPairs[step % p2pPairs.length];
      step += 1;
      const jitter = Math.round((Math.random() - 0.5) * 2400);
      const amount = Math.max(1200, baseAmt + jitter);
      const score = 14 + Math.floor(Math.random() * 19);

      setTps(1210 + Math.floor(Math.random() * 180));
      setFeed((prev) => [
        {
          id: `FD-${Date.now()}-${step}`,
          timestamp: formatTimeNow(),
          accountId: fromId,
          accountLabel: `Account •• ${fromId.slice(-4)}`,
          counterpartyLabel: `→ •• ${toId.slice(-4)}`,
          amountInr: amount,
          riskScore: score,
          velocityFlag: "Normal P2P · Verified",
          kind: "p2p",
          frozen: false,
        },
        ...prev.slice(0, 29),
      ]);
    }, 1500);

    return () => window.clearInterval(interval);
  }, [mode]);

  // Cleanup timers on unmount
  useEffect(() => () => clearScheduledTimers(), [clearScheduledTimers]);

  const handleStartNormalP2P = () => {
    clearScheduledTimers();
    setMode("normal");
    setAttackStage("p2p");
    setTps(1265);
    setNodes((prev) =>
      prev.map((n) =>
        n.status === "frozen"
          ? n
          : {
              ...n,
              status: "normal",
              riskScore: Math.min(n.riskScore, 36),
              velocityFlag: null,
            },
      ),
    );
    setLinks((prev) =>
      prev.map((l) => ({
        ...l,
        active: l.kind === "p2p",
      })),
    );
  };

  const handleStartAttack = () => {
    clearScheduledTimers();
    setMode("attack");
    setAttackStage("deposit");
    setTps(2480);

    // Stage 1 (T+0ms): Anomalous deposit hits source account AC-10482
    setNodes((prev) =>
      prev.map((n) =>
        n.id === "AC-10482"
          ? {
              ...n,
              status: "elevated",
              riskScore: 81,
              balanceInr: 485000,
              velocityFlag: "Anomalous deposit ₹4,85,000",
              hops: ["External IMPS Inflow", "AC-10482"],
            }
          : n,
      ),
    );
    setLinks((prev) =>
      prev.map((l) =>
        l.id === "ATK-1" ? { ...l, active: true } : l,
      ),
    );
    setFeed((prev) => [
      {
        id: `FD-${Date.now()}-dep`,
        timestamp: formatTimeNow(),
        accountId: "AC-10482",
        accountLabel: "Account •• 4821",
        counterpartyLabel: "← IMPS Anomalous Inflow",
        amountInr: 485000,
        riskScore: 81,
        velocityFlag: "Anomalous deposit spike",
        kind: "anomaly",
        frozen: false,
      },
      ...prev.slice(0, 29),
    ]);

    // Stage 2 (T+1200ms): Rapid layering hops connect across 3D graph
    const t1 = window.setTimeout(() => {
      setAttackStage("layering");
      setTps(3190);
      setLinks((prev) =>
        prev.map((l) =>
          ["ATK-1", "ATK-2", "ATK-5"].includes(l.id) ? { ...l, active: true } : l,
        ),
      );
      setNodes((prev) =>
        prev.map((n) => {
          if (n.id === "AC-29017") {
            return {
              ...n,
              status: "elevated",
              riskScore: 89,
              velocityFlag: "2 hops in 4 sec",
              hops: ["AC-10482", "AC-29017", "AC-55129"],
            };
          }
          if (n.id === "AC-55129" || n.id === "AC-91402") {
            return {
              ...n,
              status: "elevated",
              riskScore: 86,
              velocityFlag: "Layering relay active",
            };
          }
          return n;
        }),
      );
      setFeed((prev) => [
        {
          id: `FD-${Date.now()}-hop2`,
          timestamp: formatTimeNow(),
          accountId: "AC-29017",
          accountLabel: "Account •• 9017",
          counterpartyLabel: "→ •• 5129 & •• 1402",
          amountInr: 472000,
          riskScore: 89,
          velocityFlag: "2 hops in 4 sec",
          kind: "anomaly",
          frozen: false,
        },
        ...prev.slice(0, 29),
      ]);
    }, 1200);

    // Stage 3 (T+2500ms): Threshold crossed -> Mule Ring Auto-Freezes (Red + Lock Icon) in < 25ms
    const t2 = window.setTimeout(() => {
      setAttackStage("frozen");
      setTps(2940);
      setAvgLatencyMs(14);
      const freezeTargets = new Set(["AC-10482", "AC-29017", "AC-55129", "AC-33648", "AC-91402"]);

      setLinks((prev) =>
        prev.map((l) =>
          ["ATK-1", "ATK-2", "ATK-3", "ATK-4", "ATK-5", "ATK-6"].includes(l.id)
            ? { ...l, active: true }
            : l,
        ),
      );

      setNodes((prev) =>
        prev.map((n) => {
          if (!freezeTargets.has(n.id)) return n;
          const latency = 12 + Math.floor(Math.random() * 9); // 12-20ms (< 25 ms)
          return {
            ...n,
            status: "frozen",
            riskScore: n.id === "AC-55129" ? 99 : 95,
            velocityFlag: "3 hops in 8 sec",
            blockedAmountInr: n.balanceInr,
            freezeLatencyMs: latency,
            hops: ["AC-10482", "AC-29017", "AC-55129", "AC-33648"],
          };
        }),
      );

      setFeed((prev) => [
        {
          id: `FD-${Date.now()}-frz1`,
          timestamp: formatTimeNow(),
          accountId: "AC-55129",
          accountLabel: "Account •• 5129",
          counterpartyLabel: "→ •• 3648 (Mule Ring #1)",
          amountInr: 460000,
          riskScore: 99,
          velocityFlag: "3 hops in 8 sec · Auto-frozen (14 ms)",
          kind: "freeze",
          frozen: true,
        },
        {
          id: `FD-${Date.now()}-frz2`,
          timestamp: formatTimeNow(),
          accountId: "AC-33648",
          accountLabel: "Account •• 3648",
          counterpartyLabel: "Exit Hub Blocked",
          amountInr: 295000,
          riskScore: 95,
          velocityFlag: "Threshold crossed · Locked",
          kind: "freeze",
          frozen: true,
        },
        ...prev.slice(0, 28),
      ]);
    }, 2500);

    // Stage 4 (T+4400ms): Secondary ripple across cluster 2
    const t3 = window.setTimeout(() => {
      setLinks((prev) =>
        prev.map((l) =>
          ["ATK-7", "ATK-8"].includes(l.id) ? { ...l, active: true } : l,
        ),
      );
      setNodes((prev) =>
        prev.map((n) =>
          n.id === "AC-77742" || n.id === "AC-88214"
            ? {
                ...n,
                status: "frozen",
                riskScore: 93,
                velocityFlag: "4 hops in 9 sec",
                blockedAmountInr: n.balanceInr,
                freezeLatencyMs: 18,
              }
            : n,
        ),
      );
      setAvgLatencyMs(16);
      setFeed((prev) => [
        {
          id: `FD-${Date.now()}-frz3`,
          timestamp: formatTimeNow(),
          accountId: "AC-77742",
          accountLabel: "Account •• 7742",
          counterpartyLabel: "← •• 5129 (Mule Ring #2)",
          amountInr: 190000,
          riskScore: 93,
          velocityFlag: "4 hops in 9 sec · Auto-frozen (18 ms)",
          kind: "freeze",
          frozen: true,
        },
        ...prev.slice(0, 29),
      ]);
    }, 4400);

    timersRef.current.push(t1, t2, t3);
  };

  const handleReset = () => {
    clearScheduledTimers();
    setMode("idle");
    setAttackStage("ready");
    setNodes(createInitialNodes());
    setLinks(createInitialLinks());
    setFeed(createInitialFeed());
    setTps(1284);
    setAvgLatencyMs(16);
    setSelectedAccountId(null);
  };

  const handleToggleFreeze = (accountId: string) => {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== accountId) return node;
        const willFreeze = node.status !== "frozen";
        const latency = 14;

        setFeed((currFeed) => [
          {
            id: `FD-${Date.now()}-man`,
            timestamp: formatTimeNow(),
            accountId: node.id,
            accountLabel: node.label,
            counterpartyLabel: willFreeze ? "Manual Analyst Lock" : "Manual Analyst Unfreeze",
            amountInr: node.balanceInr,
            riskScore: willFreeze ? Math.max(node.riskScore, 92) : 35,
            velocityFlag: willFreeze
              ? `Manual freeze · ${latency} ms`
              : "Account unfrozen by analyst",
            kind: willFreeze ? "freeze" : "p2p",
            frozen: willFreeze,
          },
          ...currFeed.slice(0, 29),
        ]);

        return {
          ...node,
          status: willFreeze ? "frozen" : "normal",
          riskScore: willFreeze ? Math.max(node.riskScore, 92) : 35,
          blockedAmountInr: willFreeze ? node.balanceInr : 0,
          freezeLatencyMs: willFreeze ? latency : null,
          velocityFlag: willFreeze ? node.velocityFlag ?? "Manual freeze" : null,
        };
      }),
    );
  };

  const frozenNodes = useMemo(() => nodes.filter((n) => n.status === "frozen"), [nodes]);
  const blockedAmountInr = useMemo(
    () => frozenNodes.reduce((sum, n) => sum + n.blockedAmountInr, 0),
    [frozenNodes],
  );
  const activeMuleRings = useMemo(() => {
    if (frozenNodes.length >= 6) return 2;
    if (frozenNodes.length >= 2) return 1;
    return attackStage === "layering" ? 1 : 0;
  }, [frozenNodes.length, attackStage]);

  const activeNodesForDrawer = activeDataSource === "api-next" ? liveGraphVisual.nodes : nodes;

  const selectedAccount = useMemo(
    () => activeNodesForDrawer.find((n) => n.id === selectedAccountId) ?? null,
    [activeNodesForDrawer, selectedAccountId],
  );

  const flaggedAccounts = useMemo(
    () =>
      nodes
        .filter((n) => n.status !== "normal")
        .sort((a, b) => b.riskScore - a.riskScore),
    [nodes],
  );

  const attentionAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flaggedAccounts.filter(
      (n) =>
        q.length === 0 ||
        `${n.id} ${n.label} ${n.holder} ${n.velocityFlag ?? ""}`.toLowerCase().includes(q),
    );
  }, [flaggedAccounts, query]);

  const alertFeedCount = useMemo(
    () => feed.filter((item) => item.kind !== "p2p").length,
    [feed],
  );

  const livePatterns = useMemo<PatternMetric[]>(() => {
    const rapidCount = Math.max(
      1,
      flaggedAccounts.filter((n) => n.role === "mule" || n.velocityFlag?.includes("pass-through")).length,
    );
    const velocityCount =
      feed.filter((f) => f.velocityFlag.includes("hops") || f.kind === "freeze").length +
      frozenNodes.length;
    const activeLayering = links.filter((l) => l.kind === "layering" && l.active).length;
    const sharedMuleCount = Math.max(1, activeLayering + flaggedAccounts.filter((n) => n.role === "hub").length);
    const outflowCount =
      flaggedAccounts.filter((n) => n.role === "source" || n.velocityFlag?.includes("deposit")).length +
      feed.filter((f) => f.velocityFlag.includes("deposit")).length;

    const total = Math.max(1, rapidCount + velocityCount + sharedMuleCount + outflowCount);
    const pct = (val: number) => Math.round((val / total) * 100);

    return [
      { name: t.patterns.names.rapid, count: rapidCount, percent: pct(rapidCount), color: "mint" },
      { name: t.patterns.names.velocity, count: velocityCount, percent: pct(velocityCount), color: "violet" },
      { name: t.patterns.names.shared, count: sharedMuleCount, percent: pct(sharedMuleCount), color: "amber" },
      { name: t.patterns.names.outflow, count: outflowCount, percent: pct(outflowCount), color: "blue" },
    ];
  }, [flaggedAccounts, frozenNodes.length, links, feed, t]);

  const liveApiPatterns = useMemo<PatternMetric[]>(() => {
    const counts = new Map<string, number>();
    for (const al of liveAlerts) {
      const rules = al.triggeredRules && al.triggeredRules.length > 0 ? al.triggeredRules : [al.pattern];
      for (const r of rules) {
        counts.set(r, (counts.get(r) ?? 0) + 1);
      }
    }
    const entries = Array.from(counts.entries());
    const total = Math.max(
      1,
      entries.reduce((sum, [, count]) => sum + count, 0),
    );
    const colors: PatternMetric["color"][] = ["mint", "violet", "amber", "blue"];
    return entries.map(([name, count], idx) => ({
      name,
      count,
      percent: Math.round((count / total) * 100),
      color: colors[idx % colors.length],
    }));
  }, [liveAlerts]);

  const livePatternTotal = useMemo(
    () => livePatterns.reduce((sum, item) => sum + item.count, 0),
    [livePatterns],
  );

  const isSignedIn = activeDataSource === "api-next" ? authUser !== null : demoProfile !== null;

  if (!isSignedIn) {
    return (
      <LoginGate
        dataMode={activeDataSource}
        language={language}
        sessionExpiredNotice={sessionExpiredNotice}
        onAuthenticated={(user) => {
          setSessionExpiredNotice(null);
          setAuthUser(user);
        }}
        onDemoEnter={(profile) => {
          setSessionExpiredNotice(null);
          setDemoProfile(profile);
        }}
        onEnableDemoFallback={() => {
          setExplicitDemoFallback(true);
          setDemoProfile({ name: "Demo Presenter", email: "demo@aegisflow.local" });
        }}
      />
    );
  }

  return (
    <div
      ref={appShellRef}
      className={`app-shell ${attackStage === "frozen" || attackStage === "layering" ? "attack-active" : ""}`}
    >
      {/* Sidebar matching wireframe */}
      <aside className="sidebar">
        <a className="brand" href="#overview" onClick={(e) => { e.preventDefault(); setSection("Overview"); }}>
          <img src={aegisLogo} alt="Aegis Flow logo" className="brand-logo" />
          <span className="brand-copy">
            <strong>Aegis<span>Flow</span></strong>
          </span>
        </a>

        <div className="workspace-label">{t.monitor}</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              className={`nav-item ${section === item.label ? "active" : ""}`}
              key={item.label}
              onClick={() => setSection(item.label)}
              type="button"
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{t.sections[item.label]}</span>
              {item.label === "Alert queue" && (
                <span
                  className={`nav-count ${
                    activeDataSource === "api-next"
                      ? liveAlerts.length > 0
                        ? "warning"
                        : ""
                      : frozenNodes.length > 0
                        ? "frozen"
                        : flaggedAccounts.length > 0
                          ? "warning"
                          : ""
                  }`}
                >
                  {activeDataSource === "api-next" ? liveAlerts.length : flaggedAccounts.length}
                </span>
              )}
              {item.label === "Investigations" && (
                <span className={`nav-count ${activeDataSource === "demo" && frozenNodes.length > 0 ? "frozen" : ""}`}>
                  {activeDataSource === "api-next"
                    ? liveAlerts.filter((a) => a.status === "investigating").length
                    : frozenNodes.length}
                </span>
              )}
              {item.label === "Live Alert & Tx Feed" && (
                <span className={`nav-count ${activeDataSource === "demo" && alertFeedCount > 2 ? "warning" : ""}`}>
                  {activeDataSource === "api-next" ? liveTransactions.length : alertFeedCount}
                </span>
              )}
              {item.label === "Pattern breakdown" && (
                <span className="nav-count">
                  {activeDataSource === "api-next"
                    ? liveApiPatterns.reduce((s, p) => s + p.count, 0)
                    : livePatternTotal}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          {userMenuOpen && (
            <div className="user-profile-popover" role="dialog" aria-label="Logged in user details">
              <div className="user-popover-head">
                <div className="analyst-avatar">
                  {activeDataSource === "api-next" && authUser
                    ? authUser.email[0].toUpperCase()
                    : demoProfile?.name?.[0]?.toUpperCase() ?? "U"}
                </div>
                <div className="user-popover-title">
                  <strong>
                    {activeDataSource === "api-next" && authUser
                      ? authUser.email.split("@")[0]
                      : demoProfile?.name ?? t.analystName}
                  </strong>
                  <span>
                    {activeDataSource === "api-next" && authUser
                      ? authUser.email
                      : demoProfile?.email ?? "analyst@aegisflow.local"}
                  </span>
                </div>
                <button
                  type="button"
                  className="modal-close user-popover-close"
                  aria-label={language === "hi" ? "बंद करें" : "Close"}
                  onClick={() => setUserMenuOpen(false)}
                >
                  ×
                </button>
              </div>

              <dl className="user-popover-details">
                <div>
                  <dt>{language === "hi" ? "भूमिका" : "Role"}</dt>
                  <dd>
                    {activeDataSource === "api-next" && authUser
                      ? authUser.role.toUpperCase()
                      : t.analystRole}
                  </dd>
                </div>
                <div>
                  <dt>{language === "hi" ? "सत्र" : "Status"}</dt>
                  <dd className="user-status-active">
                    <i /> {language === "hi" ? "सक्रिय" : "Active"}
                  </dd>
                </div>
                <div>
                  <dt>{language === "hi" ? "मोड" : "Workspace"}</dt>
                  <dd>{activeDataSource === "api-next" ? "API-Next (:4001)" : "Console"}</dd>
                </div>
              </dl>

              <div className="user-popover-actions">
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setAboutOpen(true);
                  }}
                >
                  {t.platformInfo}
                </button>
                <button
                  type="button"
                  className="user-signout-btn"
                  onClick={() => void handleLogout()}
                >
                  {language === "hi" ? "साइन आउट" : "Sign Out"}
                </button>
              </div>
            </div>
          )}

          <div
            className={`analyst-card clickable ${userMenuOpen ? "menu-open" : ""}`}
            role="button"
            tabIndex={0}
            aria-expanded={userMenuOpen}
            aria-label={language === "hi" ? "उपयोगकर्ता विवरण खोलें" : "Open logged-in user details"}
            onClick={() => setUserMenuOpen((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setUserMenuOpen((prev) => !prev);
              }
            }}
          >
            <div className="analyst-avatar">
              {activeDataSource === "api-next" && authUser
                ? authUser.email[0].toUpperCase()
                : demoProfile?.name?.[0]?.toUpperCase() ?? "U"}
            </div>
            <div className="analyst-info">
              <strong>
                {activeDataSource === "api-next" && authUser
                  ? authUser.email
                  : demoProfile?.name ?? t.analystName}
              </strong>
              <span>
                {activeDataSource === "api-next" && authUser
                  ? `API-NEXT · ${authUser.role.toUpperCase()}`
                  : demoProfile?.email ?? t.analystRole}
              </span>
            </div>
            <div className="analyst-utility-icons" role="group" aria-label="Workspace quick actions">
              <button
                type="button"
                className={`utility-icon-btn ${alertMuted ? "muted" : ""}`}
                data-tooltip={alertMuted ? t.unmuteAlerts : t.muteAlerts}
                aria-label={alertMuted ? t.unmuteAlerts : t.muteAlerts}
                onClick={(e) => {
                  e.stopPropagation();
                  setAlertMuted((prev) => !prev);
                }}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                  <path d="M8 1.5a2.5 2.5 0 0 0-2.5 2.5v3.5a2.5 2.5 0 0 0 5 0V4A2.5 2.5 0 0 0 8 1.5ZM3.8 7.5a.7.7 0 0 0-1.4 0 5.6 5.6 0 0 0 4.9 5.56V14.5H5.5a.7.7 0 0 0 0 1.4h5a.7.7 0 0 0 0-1.4H8.7v-1.44A5.6 5.6 0 0 0 13.6 7.5a.7.7 0 0 0-1.4 0 4.2 4.2 0 1 1-8.4 0Z" />
                </svg>
              </button>
              <button
                type="button"
                className="utility-icon-btn"
                data-tooltip={language === "hi" ? "उपयोगकर्ता और साइन आउट" : "Account & Sign Out"}
                aria-label={language === "hi" ? "उपयोगकर्ता और साइन आउट" : "Account & Sign Out"}
                onClick={(e) => {
                  e.stopPropagation();
                  setUserMenuOpen((prev) => !prev);
                }}
              >
                ···
              </button>
            </div>
          </div>
          <div className="sidebar-footer">AEGIS FLOW <span>v0.1.0</span></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumbs">
            <strong>{t.sections[section]}</strong>
            {(activeDataSource === "api-next" || explicitDemoFallback) && (
              <span
                className={`mode-pill ${activeDataSource === "api-next" ? "live" : "demo"}`}
                title={
                  activeDataSource === "api-next"
                    ? "Connected to PostgreSQL-backed apps/api-next"
                    : "Explicit synthetic demo fallback active"
                }
              >
                {activeDataSource === "api-next" ? "LIVE API-NEXT" : "SYNTHETIC DEMO DATA"}
              </span>
            )}
          </div>
          <div className="topbar-right">
            {configuredMode === "api-next" && explicitDemoFallback && (
              <button
                type="button"
                className="outline-button"
                onClick={() => setExplicitDemoFallback(false)}
              >
                {language === "hi" ? "लाइव API-Next पर लौटें" : "Return to API-Next"}
              </button>
            )}
            <div className="lang-switch" role="group" aria-label="Language switcher">
              <button
                type="button"
                className={language === "en" ? "active" : ""}
                onClick={() => setLanguage("en")}
                title="Switch to English"
              >
                EN
              </button>
              <button
                type="button"
                className={language === "hi" ? "active" : ""}
                onClick={() => setLanguage("hi")}
                title="हिन्दी में बदलें"
              >
                हिं
              </button>
            </div>
            <button
              type="button"
              className="about-button"
              aria-label={t.about}
              onClick={() => setAboutOpen(true)}
            >
              <span className="about-icon" aria-hidden="true">
                <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                  <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm0 3.1a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8ZM6.8 7.2h2v4.6h1v1H6.2v-1h.9V8.2h-.3v-1Z" />
                </svg>
              </span>
              <span>{t.about}</span>
            </button>
            <div className="top-avatar">
              {activeDataSource === "api-next" && authUser
                ? authUser.email[0].toUpperCase()
                : demoProfile?.name?.[0]?.toUpperCase() ?? "U"}
            </div>
          </div>
        </header>

        <div className="page-content">
          {activeDataSource === "api-next" && authUser ? (
              <>
                {liveConnectionError && (
                  <div className="api-banner error" role="alert">
                    <div>
                      <strong>Backend Connection Error:</strong> {liveConnectionError}
                    </div>
                    <div className="row-actions-group">
                      <button
                        type="button"
                        className="row-inspect-btn primary"
                        onClick={() => void refreshLiveWorkspace()}
                      >
                        Retry
                      </button>
                      <button
                        type="button"
                        className="row-inspect-btn"
                        onClick={() => setExplicitDemoFallback(true)}
                      >
                        Switch to Synthetic Demo Fallback
                      </button>
                    </div>
                  </div>
                )}

                {liveActionNotice && (
                  <div className="api-banner success" role="status">
                    <span>{liveActionNotice}</span>
                    <button
                      type="button"
                      className="row-inspect-btn"
                      onClick={() => setLiveActionNotice(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {/* SECTION 1: LIVE API-NEXT KPI STRIP */}
                <section className="metrics-grid" aria-label="Live PostgreSQL monitoring KPIs">
                  <MetricCard
                    label="Persisted Transactions"
                    value={
                      liveOverview
                        ? liveOverview.transactionsPerSecond.toLocaleString("en-IN")
                        : liveLoading
                          ? "..."
                          : "—"
                    }
                    change="PostgreSQL transaction store"
                    icon="↗"
                    tone="mint"
                    sparkline="spark-one"
                  />
                  <MetricCard
                    label="Persisted Alerts"
                    value={
                      liveOverview
                        ? String(liveOverview.alertsToday).padStart(2, "0")
                        : liveLoading
                          ? "..."
                          : "—"
                    }
                    change={
                      liveOverview
                        ? `${liveOverview.accountsUnderReview} accounts under review`
                        : "Waiting for overview"
                    }
                    icon="◎"
                    tone={liveOverview && liveOverview.accountsUnderReview > 0 ? "crimson" : "violet"}
                    sparkline="spark-two"
                  />
                  <MetricCard
                    label="Open Alert Exposure"
                    value={
                      liveOverview
                        ? liveOverview.estimatedExposure.toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })
                        : liveLoading
                          ? "..."
                          : "—"
                    }
                    change="Needs review + investigating"
                    icon="₹"
                    tone="amber"
                    sparkline="spark-three"
                  />
                  <MetricCard
                    label="API-Next Network"
                    value={
                      liveOverview
                        ? liveOverview.networkStatus.toUpperCase()
                        : liveLoading
                          ? "..."
                          : "OFFLINE"
                    }
                    change={
                      liveOverview
                        ? `Updated ${new Date(liveOverview.asOf).toLocaleTimeString()}`
                        : "Check port 4001"
                    }
                    badge="Advisory"
                    icon="⚡"
                    tone="blue"
                    sparkline="spark-four"
                  />
                </section>

                {(section === "Overview" || section === "Alert queue") && (
                  <LiveAlertsPanel
                    alerts={liveAlerts}
                    loading={liveLoading}
                    error={liveConnectionError}
                    language={language}
                    compact={section === "Overview"}
                    actionPendingId={alertActionPendingId}
                    onRefresh={() => void refreshLiveWorkspace()}
                    onInvestigate={handleInvestigateLiveAlert}
                    onCreateCase={handleCreateCaseFromAlert}
                    onSelectAccount={(accId) => setSelectedAccountId(accId)}
                    onViewAll={section === "Overview" ? () => setSection("Alert queue") : undefined}
                  />
                )}

                {section === "Network graph" && (
                  <section className="insight-grid expanded">
                    <div className="panel flow-panel">
                      <div className="panel-heading">
                        <div>
                          <div className="section-kicker">API-NEXT · POSTGRESQL GRAPH</div>
                          <h2>{t.graph.title}</h2>
                        </div>
                        <div className="graph-pills">
                          <span className="graph-live-pill">
                            <i /> LIVE DATABASE GRAPH
                          </span>
                          <button
                            type="button"
                            className="outline-button"
                            onClick={() => void refreshLiveWorkspace()}
                            disabled={liveLoading}
                          >
                            {liveLoading ? "..." : "Refresh Graph"}
                          </button>
                        </div>
                      </div>
                      <div className="graph-summary">
                        <strong>
                          {liveGraphVisual.nodes.length} <span>{t.graph.accounts}</span>
                        </strong>
                        <span className="graph-summary-divider" />
                        <strong>
                          {liveGraphVisual.links.length} <span>{t.graph.activeHops}</span>
                        </strong>
                        <span className="graph-summary-note">
                          Persisted account relationships from GET /api/graph (bounded query).
                        </span>
                      </div>
                      <NetworkGraph
                        isLiveMode
                        nodes={liveGraphVisual.nodes}
                        links={liveGraphVisual.links}
                        mode="idle"
                        language={language}
                        selectedAccountId={selectedAccountId}
                        onSelectAccount={(id) => setSelectedAccountId(id)}
                        heightClass="tall"
                        emptyMessage="No persisted account transactions returned by GET /api/graph yet."
                      />
                    </div>
                  </section>
                )}

                {section === "Live Alert & Tx Feed" && (
                  <LiveTransactionsPanel
                    transactions={liveTransactions}
                    loading={liveLoading}
                    error={liveConnectionError}
                    accountFilter={txFilters.account}
                    currencyFilter={txFilters.currency}
                    language={language}
                    onChangeFilters={setTxFilters}
                    onRefresh={() => void refreshLiveWorkspace()}
                    onIngested={refreshLiveWorkspace}
                    onSelectAccount={(accRef) => setSelectedAccountId(accRef)}
                  />
                )}

                {section === "Investigations" && (
                  <CasesPanel
                    currentUser={authUser}
                    alerts={liveAlerts}
                    language={language}
                    onCaseMutated={refreshLiveWorkspace}
                  />
                )}

                {section === "Pattern breakdown" && (
                  <section className="insight-grid expanded">
                    <div className="panel feed-panel">
                      <div className="panel-heading">
                        <div>
                          <div className="section-kicker">API-NEXT · TRIGGERED RULES</div>
                          <h2>{t.patterns.title}</h2>
                        </div>
                      </div>
                      <div className="patterns-wrap">
                        <div className="pattern-total">
                          <strong>{liveApiPatterns.reduce((s, p) => s + p.count, 0)}</strong>
                          <span>
                            Aggregated rule signals across {liveAlerts.length} persisted alert(s).
                          </span>
                        </div>
                        <div className="pattern-list">
                          {liveApiPatterns.length > 0 ? (
                            liveApiPatterns.map((p) => <PatternRow key={p.name} {...p} />)
                          ) : (
                            <p className="live-muted-note">
                              No triggered detection rule signals recorded in persisted alerts yet.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                )}
              </>
          ) : (
            <>
          {/* SECTION 1: TOP KPI STRIP */}
          <section className="metrics-grid" aria-label="Live monitoring KPIs">
            <MetricCard
              label={t.kpi.tpsLabel}
              value={tps.toLocaleString("en-IN")}
              change={mode === "attack" ? t.kpi.tpsBurst : t.kpi.tpsNormal}
              icon="↗"
              tone="mint"
              sparkline="spark-one"
            />
            <MetricCard
              label={t.kpi.ringsLabel}
              value={String(activeMuleRings).padStart(2, "0")}
              change={activeMuleRings > 0 ? t.kpi.ringsIsolated(frozenNodes.length) : t.kpi.ringsEmpty}
              icon="◎"
              tone={activeMuleRings > 0 ? "crimson" : "violet"}
              sparkline="spark-two"
            />
            <MetricCard
              label={t.kpi.blockedLabel}
              value={formatInr(blockedAmountInr)}
              change={blockedAmountInr > 0 ? t.kpi.blockedProtected : t.kpi.blockedWait}
              icon="₹"
              tone="amber"
              sparkline="spark-three"
            />
            <MetricCard
              label={t.kpi.latencyLabel}
              value={`${avgLatencyMs} ms`}
              change={t.kpi.latencySla}
              badge="< 25 ms"
              icon="⚡"
              tone="blue"
              sparkline="spark-four"
            />
          </section>

          {/* Dedicated 3D Live Fraud Graph (opens on Network graph navbar click) */}
          {section === "Network graph" && (
            <section className="insight-grid expanded">
              <div className="panel flow-panel">
                <div className="panel-heading">
                  <div>
                    <div className="section-kicker">{t.graph.kicker}</div>
                    <h2>{t.graph.title}</h2>
                  </div>
                  <div className="graph-pills">
                    <span className={`graph-live-pill ${attackStage === "frozen" ? "frozen" : ""}`}>
                      <i />{" "}
                      {attackStage === "frozen"
                        ? t.graph.lockedPill(frozenNodes.length)
                        : t.graph.realtimePill}
                    </span>
                  </div>
                </div>
                <div className="graph-summary">
                  <strong>{nodes.length} <span>{t.graph.accounts}</span></strong>
                  <span className="graph-summary-divider" />
                  <strong>{links.filter((l) => l.active).length} <span>{t.graph.activeHops}</span></strong>
                  <span className="graph-summary-note">{t.graph.hint}</span>
                </div>
                <NetworkGraph
                  nodes={nodes}
                  links={links}
                  mode={mode}
                  language={language}
                  selectedAccountId={selectedAccountId}
                  onSelectAccount={(id) => setSelectedAccountId(id)}
                  heightClass="tall"
                />
              </div>
            </section>
          )}

          {/* Dedicated Live Alert & Tx Feed (opens from MONITOR navbar) */}
          {section === "Live Alert & Tx Feed" && (
            <section className="insight-grid expanded">
              <div className="panel feed-panel">
                <div className="panel-heading">
                  <div>
                    <div className="section-kicker">{t.feed.kicker}</div>
                    <h2>{t.feed.title}</h2>
                  </div>
                  <span className="feed-status-dot">
                    {feedPaused ? t.feed.paused : t.feed.autoStream}
                  </span>
                </div>
                <div className="feed-meta-row">
                  <span>{t.feed.hint}</span>
                  <span>{feed.length} {t.feed.events}</span>
                </div>
                <div
                  className="feed-list expanded-feed"
                  ref={feedListRef}
                  onMouseEnter={() => setFeedPaused(true)}
                  onMouseLeave={() => setFeedPaused(false)}
                >
                  {feed.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`feed-item ${item.kind} ${selectedAccountId === item.accountId ? "selected" : ""}`}
                      onClick={() => setSelectedAccountId(item.accountId)}
                    >
                      <div className="feed-item-top">
                        <span className="feed-account">
                          {item.frozen && (
                            <span className="mini-lock" aria-hidden="true">🔒</span>
                          )}
                          <strong>{item.accountLabel}</strong>
                          <small>{item.counterpartyLabel}</small>
                        </span>
                        <span className="feed-amount">{formatInr(item.amountInr)}</span>
                      </div>
                      <div className="feed-item-bottom">
                        <span className={`velocity-pill ${item.kind}`}>
                          {item.velocityFlag}
                        </span>
                        <span className="feed-right-meta">
                          <RiskScore score={item.riskScore} />
                          <small>{item.timestamp}</small>
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* Dedicated Pattern Breakdown (opens from MONITOR navbar) */}
          {section === "Pattern breakdown" && (
            <section className="insight-grid expanded">
              <div className="panel feed-panel">
                <div className="panel-heading">
                  <div>
                    <div className="section-kicker">{t.patterns.kicker}</div>
                    <h2>{t.patterns.title}</h2>
                  </div>
                </div>
                <div className="patterns-wrap">
                  <div className="pattern-total">
                    <strong>{livePatternTotal}</strong>
                    <span>{t.patterns.summary(flaggedAccounts.length)}</span>
                  </div>
                  <div className="pattern-list">
                    {livePatterns.map((p) => (
                      <PatternRow key={p.name} {...p} />
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* NEEDS ATTENTION / INVESTIGATIONS TABLE */}
          {(section === "Overview" || section === "Alert queue" || section === "Investigations") && (
            <section className="panel alerts-panel">
              <div className="alerts-heading">
                <div>
                  <div className="section-kicker">
                    {section === "Investigations" ? t.table.frozenKicker : t.table.attentionKicker}{" "}
                    <span className="heading-count">
                      {section === "Investigations" ? frozenNodes.length : flaggedAccounts.length}
                    </span>
                  </div>
                  <h2>{section === "Investigations" ? t.table.frozenTitle : t.table.attentionTitle}</h2>
                </div>
                <div className="alerts-actions-right">
                  <label className="search-field">
                    <span>⌕</span>
                    <input
                      aria-label={t.table.searchPlaceholder}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t.table.searchPlaceholder}
                      value={query}
                    />
                  </label>
                  {section === "Overview" && (
                    <button
                      className="outline-button"
                      type="button"
                      onClick={() => setSection("Alert queue")}
                    >
                      {t.table.viewAll} <span>→</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{t.table.cols.account}</th>
                      <th>{t.table.cols.role}</th>
                      <th>{t.table.cols.signal}</th>
                      <th>{t.table.cols.exposure}</th>
                      <th>{t.table.cols.risk}</th>
                      <th>{t.table.cols.latency}</th>
                      <th>{t.table.cols.status}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {(section === "Investigations" ? frozenNodes : attentionAccounts).map((acc) => (
                      <tr
                        key={acc.id}
                        className={selectedAccountId === acc.id ? "selected-row" : ""}
                        onClick={() => setSelectedAccountId(acc.id)}
                      >
                        <td>
                          <div className="account-cell">
                            <span className={`account-avatar ${acc.status}`}>
                              {acc.status === "frozen" ? "🔒" : acc.shortId.slice(-2)}
                            </span>
                            <span>
                              <strong>{acc.label}</strong>
                              <small>{acc.holder}</small>
                            </span>
                          </div>
                        </td>
                        <td className="role-cell">{acc.role.toUpperCase()}</td>
                        <td>
                          <span className="pattern-name">{acc.velocityFlag ?? t.table.elevatedDefault}</span>
                        </td>
                        <td className="amount-cell">{formatInr(acc.balanceInr)}</td>
                        <td><RiskScore score={acc.riskScore} /></td>
                        <td className="time-cell">
                          {acc.freezeLatencyMs ? `${acc.freezeLatencyMs} ms` : "—"}
                        </td>
                        <td>
                          <span className={`status-pill ${acc.status}`}>
                            {acc.status === "frozen"
                              ? t.table.statusFrozen
                              : acc.status === "elevated"
                                ? t.table.statusFlagged
                                : t.table.statusNormal}
                          </span>
                        </td>
                        <td>
                          <button
                            className="row-inspect-btn"
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedAccountId(acc.id);
                            }}
                          >
                            {t.table.inspect}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {(section === "Investigations" ? frozenNodes : attentionAccounts).length === 0 && (
                      <tr>
                        <td className="empty-state" colSpan={8}>
                          {section === "Investigations"
                            ? t.table.emptyFrozen
                            : t.table.emptySearch}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
            </>
          )}
        </div>

        {/* SECTION 4: BOTTOM — LIVE DEMO CONTROL BAR (demo mode) or LIVE STATUS BAR (api-next mode) */}
        {activeDataSource === "demo" ? (
          <footer className="demo-control-bar" aria-label={t.demoBar.kicker}>
            <div className="demo-bar-left">
              <span className="demo-bar-kicker">{t.demoBar.kicker}</span>
              {attackStage !== "ready" && (
                <span className="demo-bar-hint">
                  {attackStage === "frozen"
                    ? t.demoBar.hintFrozen
                    : attackStage === "layering"
                      ? t.demoBar.hintLayering
                      : t.demoBar.hintP2p}
                </span>
              )}
            </div>
            <div className="demo-bar-buttons">
              <button
                type="button"
                className={`demo-btn normal ${mode === "normal" ? "active" : ""}`}
                onClick={handleStartNormalP2P}
              >
                {t.demoBar.normalBtn}
              </button>
              <button
                type="button"
                className={`demo-btn attack ${mode === "attack" ? "active" : ""}`}
                onClick={handleStartAttack}
              >
                {t.demoBar.attackBtn}
              </button>
              <button
                type="button"
                className="demo-btn reset"
                onClick={handleReset}
              >
                {t.demoBar.resetBtn}
              </button>
            </div>
          </footer>
        ) : (
          <footer className="demo-control-bar" aria-label="Live API-Next workspace controls">
            <div className="demo-bar-left">
              <span className="demo-bar-kicker">API-NEXT POSTGRESQL MODE</span>
              <span className="demo-bar-hint">
                {authUser
                  ? `Authenticated as ${authUser.email} (${authUser.role}) · Advisory risk scoring only`
                  : "Sign in to load live PostgreSQL monitoring views"}
              </span>
            </div>
            <div className="demo-bar-buttons">
              {authUser && (
                <button
                  type="button"
                  className="demo-btn normal active"
                  onClick={() => void refreshLiveWorkspace()}
                  disabled={liveLoading}
                >
                  {liveLoading ? "Refreshing..." : "Refresh Live Data"}
                </button>
              )}
            </div>
          </footer>
        )}
      </main>

      {/* ACCOUNT INSPECTOR DRAWER (opens on clicking Feed item, 3D Node, or Table Row) */}
      {selectedAccount && (
        <div
          className="drawer-backdrop"
          onClick={() => setSelectedAccountId(null)}
          role="presentation"
        >
          <aside
            aria-labelledby="inspector-title"
            aria-modal="true"
            className="inspector-drawer"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
          >
            <div className="drawer-header">
              <div>
                <div className="section-kicker">{t.drawer.kicker}</div>
                <h2 id="inspector-title">
                  {selectedAccount.status === "frozen" ? "🔒 " : ""}
                  {selectedAccount.label}
                </h2>
                <p className="drawer-subtitle">{selectedAccount.holder} · {selectedAccount.id}</p>
              </div>
              <button
                className="modal-close"
                aria-label={t.drawer.close}
                onClick={() => setSelectedAccountId(null)}
                type="button"
              >
                ×
              </button>
            </div>

            <div className={`drawer-status-banner ${selectedAccount.status}`}>
              {selectedAccount.status === "frozen"
                ? t.drawer.frozenBanner(selectedAccount.freezeLatencyMs ?? 14)
                : selectedAccount.status === "elevated"
                  ? t.drawer.elevatedBanner
                  : t.drawer.normalBanner}
            </div>

            <dl className="detail-list">
              <div>
                <dt>{t.drawer.riskScore}</dt>
                <dd><RiskScore score={selectedAccount.riskScore} /></dd>
              </div>
              <div>
                <dt>{t.drawer.velocityFlag}</dt>
                <dd>{selectedAccount.velocityFlag ?? t.drawer.noFlag}</dd>
              </div>
              <div>
                <dt>{t.drawer.exposure}</dt>
                <dd>{formatInr(selectedAccount.balanceInr)}</dd>
              </div>
              <div>
                <dt>{t.drawer.blocked}</dt>
                <dd>{formatInr(selectedAccount.blockedAmountInr)}</dd>
              </div>
              <div>
                <dt>{t.drawer.latency}</dt>
                <dd>
                  {selectedAccount.freezeLatencyMs
                    ? `${selectedAccount.freezeLatencyMs} ms (< 25 ms SLA)`
                    : t.drawer.readySla}
                </dd>
              </div>
            </dl>

            <div className="hop-trace">
              <div className="section-kicker">{t.drawer.hopPath}</div>
              <div className="hop-chain">
                {selectedAccount.hops.map((hop, idx) => (
                  <span key={`${hop}-${idx}`} className="hop-chip">
                    {idx > 0 && <em>→ </em>}
                    {hop}
                  </span>
                ))}
              </div>
            </div>

            <div className="drawer-actions">
              {activeDataSource === "demo" ? (
                <button
                  type="button"
                  className={selectedAccount.status === "frozen" ? "unfreeze-button" : "freeze-button"}
                  onClick={() => handleToggleFreeze(selectedAccount.id)}
                >
                  {selectedAccount.status === "frozen"
                    ? t.drawer.unfreezeBtn
                    : t.drawer.freezeBtn}
                </button>
              ) : (
                <span className="live-subtext">
                  Advisory view only — real account actions require external authorized review.
                </span>
              )}
              <button
                type="button"
                className="outline-button"
                onClick={() => setSelectedAccountId(null)}
              >
                {t.drawer.close}
              </button>
            </div>
          </aside>
        </div>
      )}

      {aboutOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setAboutOpen(false)}
          role="presentation"
        >
          <section
            aria-labelledby="about-modal-title"
            aria-modal="true"
            className="about-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
          >
            <div className="drawer-header">
              <div>
                <div className="section-kicker">{t.aboutModal.kicker}</div>
                <h2 id="about-modal-title">{t.aboutModal.title}</h2>
              </div>
              <button
                className="modal-close"
                aria-label={t.drawer.close}
                onClick={() => setAboutOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>

            <div className="about-cards-grid">
              {/* Card 1: About App */}
              <article className="about-card">
                <div className="about-card-head">
                  <img src={aegisLogo} alt="Aegis Flow logo" className="about-app-logo" />
                  <div>
                    <div className="section-kicker">{t.aboutModal.appKicker}</div>
                    <h3>{t.aboutModal.appTitle}</h3>
                  </div>
                </div>
                <p className="about-lead">{t.aboutModal.appDesc}</p>
                <dl className="detail-list compact">
                  <div>
                    <dt>{t.aboutModal.engine}</dt>
                    <dd>Three.js + OrbitControls</dd>
                  </div>
                  <div>
                    <dt>{t.aboutModal.stack}</dt>
                    <dd>React 18 · TypeScript · Express</dd>
                  </div>
                  <div>
                    <dt>{t.aboutModal.sla}</dt>
                    <dd>&lt; 25 ms SLA</dd>
                  </div>
                  <div>
                    <dt>{t.aboutModal.version}</dt>
                    <dd>{t.aboutModal.versionVal}</dd>
                  </div>
                </dl>
              </article>

              {/* Card 2: About My Team */}
              <article className="about-card">
                <div className="about-card-head">
                  <span className="metric-icon violet">✦</span>
                  <div>
                    <div className="section-kicker">{t.aboutModal.teamKicker}</div>
                    <h3>{t.aboutModal.teamTitle}</h3>
                  </div>
                </div>
                <p className="about-lead">{t.aboutModal.teamDesc}</p>
                <div className="team-list">
                  <div className="team-member">
                    <span className="team-avatar mint">NS</span>
                    <div>
                      <strong>Nishant Singh</strong>
                      <small>{t.aboutModal.roleNishant}</small>
                    </div>
                  </div>
                  <div className="team-member">
                    <span className="team-avatar blue">AD</span>
                    <div>
                      <strong>ADSingh-alpha</strong>
                      <small>{t.aboutModal.roleAd}</small>
                    </div>
                  </div>
                </div>
                <div className="team-tags">
                  <span>FinTech Security</span>
                  <span>Graph Analytics</span>
                  <span>3D WebGL</span>
                </div>
              </article>
            </div>

            <div className="drawer-status-banner">
              {t.aboutModal.notice}
            </div>

            <div className="about-actions">
              <button
                type="button"
                className="outline-button"
                onClick={() => setAboutOpen(false)}
              >
                {t.drawer.close}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  change,
  badge,
  icon,
  tone,
  sparkline,
}: {
  label: string;
  value: string;
  change: string;
  badge?: string;
  icon: string;
  tone: string;
  sparkline: string;
}) {
  return (
    <article className="metric-card">
      <div className="metric-top">
        <span className="metric-label">{label}</span>
        <span className={`metric-icon ${tone}`}>{icon}</span>
      </div>
      <div className="metric-value">
        {value}
        {badge && <span className="kpi-sla-badge">{badge}</span>}
      </div>
      <div className="metric-bottom">
        <span>{change}</span>
        <span className={`mini-sparkline ${sparkline}`} />
      </div>
    </article>
  );
}

function PatternRow({
  name,
  count,
  percent,
  color,
}: {
  name: string;
  count: number;
  percent: number;
  color: string;
}) {
  return (
    <div className="pattern-row">
      <div className="pattern-label">
        <span><i className={`legend-dot ${color}`} />{name}</span>
        <strong>{count}</strong>
      </div>
      <div className="progress-track">
        <span className={color} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function RiskScore({ score }: { score: number }) {
  const tone = score >= 85 ? "critical" : score >= 50 ? "high" : "low";
  return (
    <span className={`risk-score ${tone}`}>
      <i />
      {score}
    </span>
  );
}

export default App;
