import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClientError, apiClient, getStoredToken, setStoredToken } from "./api/client";
import type {
  AccountRecord,
  AlertSeverity,
  AlertStatus,
  AuthenticatedUser,
  CaseStatus,
  EnrichedAlertItem,
  EnrichedCaseItem,
  LoginResponse,
  OverviewSummary,
  TransactionRecord,
} from "./api/types";
import aegisLogo from "./assets/aegis-logo.jpg";
import { AccountProfileDrawer } from "./components/AccountProfileDrawer";
import { AlertInspectorDrawer } from "./components/AlertInspectorDrawer";
import { AuditTrailPanel } from "./components/AuditTrailPanel";
import { IngestPanel } from "./components/IngestPanel";
import { LoginView } from "./components/LoginView";
import { translations, type Language } from "./i18n";
import NetworkGraph from "./NetworkGraph";
import { buildLiveGraphData, formatMoney } from "./simulation";

type Section =
  | "Overview"
  | "Alert queue"
  | "Network graph"
  | "Investigations"
  | "Ingest & Accounts"
  | "Pattern breakdown"
  | "Audit trail";

const navItems: { label: Section; title: string; icon: string }[] = [
  { label: "Overview", title: "Overview", icon: "◫" },
  { label: "Alert queue", title: "Alert queue", icon: "◉" },
  { label: "Network graph", title: "Network graph", icon: "⌘" },
  { label: "Investigations", title: "Cases", icon: "▤" },
  { label: "Ingest & Accounts", title: "Ingest & Accounts", icon: "⚡" },
  { label: "Pattern breakdown", title: "Pattern breakdown", icon: "◔" },
  { label: "Audit trail", title: "Audit trail", icon: "⚑" },
];

const PATTERN_COLORS = ["mint", "violet", "amber", "blue"] as const;

function App() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [section, setSection] = useState<Section>("Overview");
  const [aboutOpen, setAboutOpen] = useState(false);
  const [language, setLanguage] = useState<Language>(() =>
    window.localStorage.getItem("aegis-flow-lang") === "hi" ? "hi" : "en",
  );
  const t = translations[language];

  useEffect(() => {
    window.localStorage.setItem("aegis-flow-lang", language);
    document.documentElement.lang = language;
  }, [language]);

  // Live backend state
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [alerts, setAlerts] = useState<EnrichedAlertItem[]>([]);
  const [alertsTotal, setAlertsTotal] = useState(0);
  const [cases, setCases] = useState<EnrichedCaseItem[]>([]);
  const [casesTotal, setCasesTotal] = useState(0);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [graphTransactions, setGraphTransactions] = useState<TransactionRecord[]>([]);
  const [users, setUsers] = useState<AuthenticatedUser[]>([]);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Alert filter/sort/pagination state
  const [alertSearch, setAlertSearch] = useState("");
  const [alertStatusFilter, setAlertStatusFilter] = useState<AlertStatus | "">("");
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<AlertSeverity | "">("");
  const [alertSortBy, setAlertSortBy] = useState<
    "created_at" | "severity" | "associated_amount" | "risk_score"
  >("created_at");
  const [alertSortOrder, setAlertSortOrder] = useState<"asc" | "desc">("desc");
  const [alertOffset, setAlertOffset] = useState(0);
  const alertLimit = 20;

  // Case filter state
  const [caseStatusFilter, setCaseStatusFilter] = useState<CaseStatus | "">("");

  // Inspector drawers
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  const appShellRef = useRef<HTMLDivElement>(null);

  // Bootstrap session if token exists
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }

    apiClient
      .me(token)
      .then((res) => {
        setUser(res.user);
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  const handleLoginSuccess = (session: LoginResponse) => {
    setStoredToken(session.token);
    setUser(session.user);
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setOverview(null);
    setAlerts([]);
    setCases([]);
    setAccounts([]);
    setGraphTransactions([]);
    setSelectedAlertId(null);
    setSelectedAccountId(null);
  };

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [ov, al, cs, accs] = await Promise.all([
        apiClient.getOverview(),
        apiClient.listAlerts({
          status: alertStatusFilter || undefined,
          severity: alertSeverityFilter || undefined,
          search: alertSearch.trim() || undefined,
          sortBy: alertSortBy,
          sortOrder: alertSortOrder,
          limit: alertLimit,
          offset: alertOffset,
        }),
        apiClient.listCases({
          status: caseStatusFilter || undefined,
          limit: 50,
          offset: 0,
        }),
        apiClient.listAccounts({ limit: 50, offset: 0 }),
      ]);

      setOverview(ov);
      setAlerts(al.items);
      setAlertsTotal(al.total);
      setCases(cs.items);
      setCasesTotal(cs.total);
      setAccounts(accs.items);

      if (user.role === "admin" || user.role === "analyst") {
        const usersRes = await apiClient.listUsers();
        setUsers(usersRes.items);
      } else {
        setUsers([]);
      }

      // Fetch recent transactions for up to 15 accounts to render live 3D graph links
      const sampleAccounts = accs.items.slice(0, 15);
      const profiles = await Promise.all(
        sampleAccounts.map((a) => apiClient.getAccountProfile(a.id).catch(() => null)),
      );
      const txMap = new Map<string, TransactionRecord>();
      for (const profile of profiles) {
        if (!profile) continue;
        for (const tx of profile.transactions) {
          txMap.set(tx.id, tx);
        }
      }
      setGraphTransactions(Array.from(txMap.values()));
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleLogout();
        return;
      }
      setLoadError(err instanceof ApiClientError ? err.message : "Failed to load workspace data");
    } finally {
      setLoading(false);
    }
  }, [
    user,
    alertStatusFilter,
    alertSeverityFilter,
    alertSearch,
    alertSortBy,
    alertSortOrder,
    alertOffset,
    caseStatusFilter,
  ]);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  // Cursor-proximity glass glow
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
        ".metric-card, .panel, .analyst-card, .about-button, .about-card",
      );
      targets.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
        const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
        const proximity = Math.max(0, 1 - Math.hypot(dx, dy) / 140);
        el.style.setProperty("--mx", `${x}px`);
        el.style.setProperty("--my", `${y}px`);
        el.style.setProperty("--glow-alpha", proximity.toFixed(3));
      });
    };

    const handlePointerMove = (e: PointerEvent) => {
      clientX = e.clientX;
      clientY = e.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(updateGlow);
    };

    shell.addEventListener("pointermove", handlePointerMove);
    return () => {
      shell.removeEventListener("pointermove", handlePointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [user]);

  const { nodes: graphNodes, links: graphLinks } = useMemo(
    () => buildLiveGraphData(accounts, graphTransactions, alerts),
    [accounts, graphTransactions, alerts],
  );

  const graphTopologyKey = useMemo(
    () =>
      `${graphNodes.map((n) => `${n.id}:${n.status}`).join(",")}|${graphLinks
        .map((l) => l.id)
        .join(",")}`,
    [graphNodes, graphLinks],
  );

  const handleGraphNodeSelect = (accountId: string) => {
    const matchingAlert = alerts.find(
      (a) =>
        a.accountId === accountId &&
        (a.status === "needs_review" || a.status === "investigating"),
    );
    if (matchingAlert) {
      setSelectedAlertId(matchingAlert.id);
    } else {
      setSelectedAccountId(accountId);
    }
  };

  if (authChecking) {
    return (
      <div className="app-shell login-shell">
        <div className="panel login-card">
          <p className="empty-state">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginView onSuccess={handleLoginSuccess} />;
  }

  const hasCriticalOpen = alerts.some(
    (a) => a.severity === "critical" && (a.status === "needs_review" || a.status === "investigating"),
  );

  return (
    <div ref={appShellRef} className={`app-shell ${hasCriticalOpen ? "attack-active" : ""}`}>
      <aside className="sidebar">
        <a
          className="brand"
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            setSection("Overview");
          }}
        >
          <img src={aegisLogo} alt="Aegis Flow logo" className="brand-logo" />
          <span className="brand-copy">
            <strong>
              Aegis<span>Flow</span>
            </strong>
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
              <span>
                {item.label in t.sections
                  ? t.sections[item.label as keyof typeof t.sections]
                  : item.title}
              </span>
              {item.label === "Alert queue" && (
                <span className={`nav-count ${(overview?.openAlerts ?? 0) > 0 ? "warning" : ""}`}>
                  {overview?.openAlerts ?? alertsTotal}
                </span>
              )}
              {item.label === "Investigations" && (
                <span className="nav-count">{overview?.openCases ?? casesTotal}</span>
              )}
              {item.label === "Ingest & Accounts" && (
                <span className="nav-count">{overview?.totalAccounts ?? accounts.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="analyst-card">
            <div className="analyst-avatar">{user.displayName.slice(0, 1).toUpperCase()}</div>
            <div className="analyst-info">
              <strong>{user.displayName}</strong>
              <span>{user.role.toUpperCase()}</span>
            </div>
            <div className="analyst-utility-icons" role="group" aria-label="Account actions">
              <button
                type="button"
                className="utility-icon-btn"
                title="Sign out"
                aria-label="Sign out"
                onClick={handleLogout}
              >
                ⎋
              </button>
            </div>
          </div>
          <div className="sidebar-footer">
            AEGIS FLOW <span>PERSISTED</span>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumbs">
            <strong>
              {section in t.sections
                ? t.sections[section as keyof typeof t.sections]
                : section}
            </strong>
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="outline-button"
              onClick={() => void refreshWorkspace()}
              disabled={loading}
            >
              {loading ? "Syncing..." : "↻ Refresh"}
            </button>
            <div className="lang-switch" role="group" aria-label="Language switcher">
              <button
                type="button"
                className={language === "en" ? "active" : ""}
                onClick={() => setLanguage("en")}
              >
                EN
              </button>
              <button
                type="button"
                className={language === "hi" ? "active" : ""}
                onClick={() => setLanguage("hi")}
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
                i
              </span>
              <span>{t.about}</span>
            </button>
            <div className="top-avatar">{user.displayName.slice(0, 1).toUpperCase()}</div>
          </div>
        </header>

        <div className="page-content">
          {loadError && (
            <div className="alert-banner error" role="alert">
              {loadError}{" "}
              <button type="button" className="link-btn" onClick={() => void refreshWorkspace()}>
                Retry
              </button>
            </div>
          )}

          {/* LIVE DB-BACKED KPI STRIP */}
          <section className="metrics-grid" aria-label="Persisted monitoring KPIs">
            <MetricCard
              label="PERSISTED TRANSACTIONS"
              value={String(overview?.totalTransactions ?? 0)}
              change={`${overview?.transactionsLast24h ?? 0} in last 24h`}
              icon="↗"
              tone="mint"
              sparkline="spark-one"
            />
            <MetricCard
              label="OPEN ADVISORY ALERTS"
              value={String(overview?.openAlerts ?? 0)}
              change={`${overview?.alertsToday ?? 0} created today · ${overview?.totalAlerts ?? 0} total`}
              icon="◎"
              tone={(overview?.openAlerts ?? 0) > 0 ? "crimson" : "violet"}
              sparkline="spark-two"
            />
            <MetricCard
              label="OPEN EXPOSURE (OPEN ALERTS)"
              value={formatMoney(overview?.estimatedExposure ?? 0, "USD")}
              change={`${overview?.accountsUnderReview ?? 0} accounts under review`}
              icon="$"
              tone="amber"
              sparkline="spark-three"
            />
            <MetricCard
              label="CASEWORK PROGRESS"
              value={`${overview?.openCases ?? 0} open`}
              change={`${overview?.closedCases ?? 0} closed cases · ${overview?.totalAccounts ?? 0} accounts`}
              icon="▤"
              tone="blue"
              sparkline="spark-four"
            />
          </section>

          {/* NETWORK GRAPH */}
          {section === "Network graph" && (
            <section className="insight-grid expanded">
              <div className="panel flow-panel">
                <div className="panel-heading">
                  <div>
                    <div className="section-kicker">LIVE DB ACCOUNT TOPOLOGY · THREE.JS</div>
                    <h2>{t.graph.title}</h2>
                  </div>
                </div>
                {graphNodes.length === 0 ? (
                  <p className="empty-state">
                    No accounts available to visualize yet. Add accounts or ingest transactions.
                  </p>
                ) : (
                  <NetworkGraph
                    key={graphTopologyKey}
                    nodes={graphNodes}
                    links={graphLinks}
                    mode={hasCriticalOpen ? "attack" : "normal"}
                    language={language}
                    selectedAccountId={selectedAccountId}
                    onSelectAccount={handleGraphNodeSelect}
                    heightClass="tall"
                  />
                )}
              </div>
            </section>
          )}

          {/* INGEST & ACCOUNTS */}
          {section === "Ingest & Accounts" && (
            <IngestPanel
              role={user.role}
              accounts={accounts}
              onDataChanged={refreshWorkspace}
              onSelectAccount={(accId) => setSelectedAccountId(accId)}
            />
          )}

          {/* PATTERN BREAKDOWN */}
          {section === "Pattern breakdown" && (
            <section className="insight-grid expanded">
              <div className="panel feed-panel">
                <div className="panel-heading">
                  <div>
                    <div className="section-kicker">PERSISTED ALERT PATTERNS</div>
                    <h2>{t.patterns.title}</h2>
                  </div>
                </div>
                {!overview || overview.patternBreakdown.length === 0 ? (
                  <p className="empty-state">No pattern aggregates recorded yet.</p>
                ) : (
                  <div className="patterns-wrap">
                    <div className="pattern-total">
                      <strong>{overview.totalAlerts}</strong>
                      <span>alerts across {overview.patternBreakdown.length} rule patterns</span>
                    </div>
                    <div className="pattern-list">
                      {overview.patternBreakdown.map((p, idx) => (
                        <PatternRow
                          key={p.patternCode}
                          name={p.patternCode}
                          count={p.count}
                          percent={p.percent}
                          color={PATTERN_COLORS[idx % PATTERN_COLORS.length]}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* AUDIT TRAIL */}
          {section === "Audit trail" && <AuditTrailPanel />}

          {/* CASES TABLE (Investigations) */}
          {section === "Investigations" && (
            <section className="panel alerts-panel">
              <div className="alerts-heading">
                <div>
                  <div className="section-kicker">
                    ANALYST CASEWORK <span className="heading-count">{casesTotal}</span>
                  </div>
                  <h2>Investigation Cases</h2>
                </div>
                <div className="alerts-actions-right">
                  <select
                    aria-label="Filter cases by status"
                    value={caseStatusFilter}
                    onChange={(e) => setCaseStatusFilter(e.target.value as CaseStatus | "")}
                  >
                    <option value="">All case statuses</option>
                    <option value="open">Open</option>
                    <option value="in_review">In review</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              </div>

              {cases.length === 0 ? (
                <p className="empty-state">
                  No cases match this filter. Open any alert to start a case.
                </p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ALERT</th>
                        <th>ACCOUNT</th>
                        <th>PATTERN</th>
                        <th>ASSIGNEE</th>
                        <th>CASE STATUS</th>
                        <th>DISPOSITION</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {cases.map((c) => (
                        <tr key={c.id} onClick={() => setSelectedAlertId(c.alertId)}>
                          <td><strong>{c.alertCode ?? c.alertId.slice(0, 8)}</strong></td>
                          <td>
                            <div className="account-cell">
                              <span>
                                <strong>{c.accountDisplayName}</strong>
                                <small>{c.accountExternalRef}</small>
                              </span>
                            </div>
                          </td>
                          <td><span className="pattern-name">{c.patternCode}</span></td>
                          <td>{c.assigneeName ?? "Unassigned"}</td>
                          <td>
                            <span className={`status-pill ${c.status === "closed" ? "normal" : "elevated"}`}>
                              {c.status.toUpperCase()}
                            </span>
                          </td>
                          <td>{c.disposition ?? "—"}</td>
                          <td>
                            <button
                              type="button"
                              className="row-inspect-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAlertId(c.alertId);
                              }}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* ALERTS TABLE (Overview & Alert queue) */}
          {(section === "Overview" || section === "Alert queue") && (
            <section className="panel alerts-panel">
              <div className="alerts-heading">
                <div>
                  <div className="section-kicker">
                    PERSISTED ADVISORY QUEUE <span className="heading-count">{alertsTotal}</span>
                  </div>
                  <h2>Advisory Alert Queue</h2>
                </div>
                <div className="alerts-actions-right">
                  <label className="search-field">
                    <span>⌕</span>
                    <input
                      aria-label="Search alerts"
                      onChange={(e) => {
                        setAlertOffset(0);
                        setAlertSearch(e.target.value);
                      }}
                      placeholder="Search code, account, pattern..."
                      value={alertSearch}
                    />
                  </label>
                  <select
                    aria-label="Filter by status"
                    value={alertStatusFilter}
                    onChange={(e) => {
                      setAlertOffset(0);
                      setAlertStatusFilter(e.target.value as AlertStatus | "");
                    }}
                  >
                    <option value="">All statuses</option>
                    <option value="needs_review">Needs review</option>
                    <option value="investigating">Investigating</option>
                    <option value="resolved">Resolved</option>
                    <option value="dismissed">Dismissed</option>
                  </select>
                  <select
                    aria-label="Filter by severity"
                    value={alertSeverityFilter}
                    onChange={(e) => {
                      setAlertOffset(0);
                      setAlertSeverityFilter(e.target.value as AlertSeverity | "");
                    }}
                  >
                    <option value="">All severities</option>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                  </select>
                  <select
                    aria-label="Sort alerts"
                    value={`${alertSortBy}:${alertSortOrder}`}
                    onChange={(e) => {
                      const [by, ord] = e.target.value.split(":") as [
                        typeof alertSortBy,
                        typeof alertSortOrder,
                      ];
                      setAlertSortBy(by);
                      setAlertSortOrder(ord);
                    }}
                  >
                    <option value="created_at:desc">Newest first</option>
                    <option value="risk_score:desc">Highest risk</option>
                    <option value="associated_amount:desc">Largest amount</option>
                    <option value="severity:desc">Highest severity</option>
                  </select>
                </div>
              </div>

              {loading && alerts.length === 0 ? (
                <p className="empty-state">Loading alerts from PostgreSQL...</p>
              ) : alerts.length === 0 ? (
                <p className="empty-state">
                  No alerts match the current filters. Submit transactions in Ingest & Accounts to
                  evaluate patterns.
                </p>
              ) : (
                <>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>ALERT</th>
                          <th>ACCOUNT</th>
                          <th>PATTERN</th>
                          <th>EXPOSURE</th>
                          <th>ADVISORY RISK</th>
                          <th>STATUS</th>
                          <th>CASE</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {alerts.map((al) => (
                          <tr
                            key={al.id}
                            className={selectedAlertId === al.id ? "selected-row" : ""}
                            onClick={() => setSelectedAlertId(al.id)}
                          >
                            <td>
                              <strong>{al.alertCode ?? al.id.slice(0, 8)}</strong>
                            </td>
                            <td>
                              <div className="account-cell">
                                <span>
                                  <strong>{al.accountDisplayName}</strong>
                                  <small>{al.accountExternalRef}</small>
                                </span>
                              </div>
                            </td>
                            <td>
                              <span className="pattern-name">{al.patternCode}</span>
                            </td>
                            <td className="amount-cell">
                              {formatMoney(Number(al.associatedAmount), al.currency)}
                            </td>
                            <td>
                              <RiskScore score={al.riskScore} />
                            </td>
                            <td>
                              <span
                                className={`status-pill ${
                                  al.status === "resolved" || al.status === "dismissed"
                                    ? "normal"
                                    : al.severity === "critical"
                                      ? "frozen"
                                      : "elevated"
                                }`}
                              >
                                {al.status}
                              </span>
                            </td>
                            <td>{al.caseStatus ? al.caseStatus.toUpperCase() : "None"}</td>
                            <td>
                              <button
                                className="row-inspect-btn"
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedAlertId(al.id);
                                }}
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="pagination-bar">
                    <span>
                      Showing {alertOffset + 1}–{Math.min(alertOffset + alertLimit, alertsTotal)} of{" "}
                      {alertsTotal}
                    </span>
                    <div className="pagination-btns">
                      <button
                        type="button"
                        className="outline-button"
                        disabled={alertOffset === 0}
                        onClick={() => setAlertOffset(Math.max(0, alertOffset - alertLimit))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="outline-button"
                        disabled={alertOffset + alertLimit >= alertsTotal}
                        onClick={() => setAlertOffset(alertOffset + alertLimit)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      </main>

      {selectedAlertId && (
        <AlertInspectorDrawer
          alertId={selectedAlertId}
          role={user.role}
          users={users}
          onClose={() => setSelectedAlertId(null)}
          onUpdated={refreshWorkspace}
        />
      )}

      {selectedAccountId && (
        <AccountProfileDrawer
          accountId={selectedAccountId}
          onClose={() => setSelectedAccountId(null)}
        />
      )}

      {aboutOpen && (
        <div className="modal-backdrop" onClick={() => setAboutOpen(false)} role="presentation">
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
            <p className="about-lead">
              Aegis Flow persists accounts, idempotent transactions, deterministic v1.0.0 advisory
              risk assessments, analyst casework, and append-only audit logs in PostgreSQL.
            </p>
            <div className="drawer-status-banner">
              Safety Notice: Advisory signals only. Never autonomously freezes real bank accounts
              or moves funds.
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
  icon,
  tone,
  sparkline,
}: {
  label: string;
  value: string;
  change: string;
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
      <div className="metric-value">{value}</div>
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
        <span>
          <i className={`legend-dot ${color}`} />
          {name}
        </span>
        <strong>
          {count} ({percent}%)
        </strong>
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
