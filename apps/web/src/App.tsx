import { useEffect, useMemo, useState } from "react";
import NetworkGraph from "./NetworkGraph";

type Severity = "critical" | "high" | "medium";

interface Alert {
  id: string;
  accountId: string;
  accountName: string;
  amount: number;
  currency: "USD";
  riskScore: number;
  severity: Severity;
  pattern: string;
  transactionCount: number;
  detectedAt: string;
  status: "needs_review" | "investigating";
}

interface Overview {
  transactionsPerSecond: number;
  alertsToday: number;
  accountsUnderReview: number;
  estimatedExposure: number;
  networkStatus: "operational";
  asOf: string;
}

type Section = "Overview" | "Alert queue" | "Network graph" | "Investigations";
type AlertFilter = "all" | Severity;

const navItems: { label: Section; icon: string }[] = [
  { label: "Overview", icon: "◫" },
  { label: "Alert queue", icon: "◉" },
  { label: "Network graph", icon: "⌘" },
  { label: "Investigations", icon: "▤" },
];

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function App() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<AlertFilter>("all");
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<Section>("Overview");
  const [selectedAlert, setSelectedAlert] = useState<Alert | null>(null);
  const [updatingAlert, setUpdatingAlert] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const loadDashboard = async () => {
      try {
        const [overviewResponse, alertsResponse] = await Promise.all([
          fetch("/api/overview"),
          fetch("/api/alerts"),
        ]);
        if (!overviewResponse.ok || !alertsResponse.ok) {
          throw new Error("The monitoring service returned an error.");
        }
        const [overviewData, alertData] = await Promise.all([
          overviewResponse.json() as Promise<Overview>,
          alertsResponse.json() as Promise<Alert[]>,
        ]);
        setOverview(overviewData);
        setAlerts(alertData);
        setError("");
      } catch {
        setError("Could not load monitoring data. Check that the API is running.");
      }
    };

    void loadDashboard();
  }, []);

  const visibleAlerts = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return alerts.filter((alert) => {
      const matchesFilter = filter === "all" || alert.severity === filter;
      const matchesQuery =
        normalizedQuery.length === 0 ||
        `${alert.id} ${alert.accountId} ${alert.accountName} ${alert.pattern}`
          .toLowerCase()
          .includes(normalizedQuery);
      return matchesFilter && matchesQuery;
    });
  }, [alerts, filter, query]);

  const updateStatus = async (alert: Alert) => {
    setUpdatingAlert(alert.id);
    setActionError("");
    try {
      const response = await fetch(`/api/alerts/${encodeURIComponent(alert.id)}/investigate`, {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error("The alert could not be updated.");
      }
      const updatedAlert = (await response.json()) as Alert;
      setAlerts((current) =>
        current.map((item) => item.id === updatedAlert.id ? updatedAlert : item),
      );
      setSelectedAlert(updatedAlert);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The alert could not be updated.");
    } finally {
      setUpdatingAlert(null);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="Aegis Flow home">
          <span className="brand-mark">A</span>
          <span className="brand-copy">
            <strong>Aegis<span>Flow</span></strong>
            <small>FINANCIAL INTELLIGENCE</small>
          </span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              className={`nav-item ${section === item.label ? "active" : ""}`}
              key={item.label}
              onClick={() => setSection(item.label)}
              type="button"
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
              {item.label === "Alert queue" && (
                <span className="nav-count">{alerts.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="analyst-card">
            <div className="analyst-avatar">JD</div>
            <div className="analyst-info">
              <strong>Jordan Davis</strong>
              <span>Risk analyst</span>
            </div>
            <span className="more-icon">···</span>
          </div>
          <div className="sidebar-footer">AEGIS FLOW <span>v0.1.0</span></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Monitoring</span><span className="crumb-slash">/</span>
            <strong>{section}</strong>
          </div>
          <div className="topbar-right">
            <span className="demo-pill"><span /> DEMO ENVIRONMENT</span>
            <button className="icon-button notification-button" aria-label="Notifications" type="button">
              ♧<i />
            </button>
            <div className="top-avatar">JD</div>
          </div>
        </header>

        <div className="page-content">
          <section className="welcome-row">
            <div>
              <div className="eyebrow"><span className="pulse-dot" /> MONITORING PREVIEW</div>
              <h1>Good morning, Jordan <span className="wave">✳</span></h1>
              <p className="page-subtitle">Here’s what’s happening across your transaction network.</p>
            </div>
            <div className="updated-label">
              <span className="live-indicator" />
              {overview ? "Demo feed connected" : "Connecting to demo API"}
              <button className="date-button" type="button">Today <span>⌄</span></button>
            </div>
          </section>

          {error && <div className="error-banner" role="alert">{error}</div>}

          <section className="metrics-grid" aria-label="Monitoring metrics">
            <MetricCard
              label="TRANSACTIONS / SEC"
              value={overview ? overview.transactionsPerSecond.toLocaleString() : "—"}
              change="Demo throughput estimate"
              icon="↗"
              tone="mint"
              sparkline="spark-one"
            />
            <MetricCard
              label="ALERTS TODAY"
              value={overview ? String(overview.alertsToday).padStart(2, "0") : "—"}
              change="Across all monitored signals"
              icon="◎"
              tone="violet"
              sparkline="spark-two"
            />
            <MetricCard
              label="ACCOUNTS UNDER REVIEW"
              value={overview ? String(overview.accountsUnderReview).padStart(2, "0") : "—"}
              change="Awaiting analyst resolution"
              icon="◉"
              tone="amber"
              sparkline="spark-three"
            />
            <MetricCard
              label="FLAGGED FLOW"
              value={overview ? money.format(overview.estimatedExposure) : "—"}
              change="Value associated with alerts"
              icon="$"
              tone="blue"
              sparkline="spark-four"
            />
          </section>

          <section className="insight-grid">
            <div className="panel flow-panel">
              <div className="panel-heading">
                <div>
                  <div className="section-kicker">WEBGL RELATIONSHIP MAP</div>
                  <h2>Account network</h2>
                </div>
                <span className="graph-live-pill"><i /> DEMO GRAPH</span>
              </div>
              <div className="graph-summary">
                <strong>11 <span>accounts</span></strong>
                <span className="graph-summary-divider" />
                <strong>19 <span>observed links</span></strong>
                <span className="graph-summary-note">Illustrative relationship map</span>
              </div>
              <NetworkGraph />
            </div>

            <div className="panel pattern-panel">
              <div className="panel-heading">
                <div>
                  <div className="section-kicker">RISK SIGNALS</div>
                  <h2>Pattern breakdown</h2>
                </div>
                <button className="more-button" aria-label="More pattern options" type="button">···</button>
              </div>
              <div className="pattern-total"><strong>37</strong><span>signals detected today</span></div>
              <div className="pattern-list">
                <PatternRow name="Rapid pass-through" count={14} percent={38} color="mint" />
                <PatternRow name="Unusual velocity" count={10} percent={27} color="violet" />
                <PatternRow name="Shared beneficiary" count={8} percent={22} color="amber" />
                <PatternRow name="Other indicators" count={5} percent={13} color="blue" />
              </div>
              <button className="text-link" type="button" onClick={() => setSection("Network graph")}>Explore network patterns <span>→</span></button>
            </div>
          </section>

          <section className="panel alerts-panel">
            <div className="alerts-heading">
              <div>
                <div className="section-kicker">NEEDS ATTENTION <span className="heading-count">{alerts.length}</span></div>
                <h2>Priority alerts</h2>
                <p>Review and triage suspicious activity detected by your monitoring rules.</p>
              </div>
              <button className="outline-button" type="button" onClick={() => setSection("Alert queue")}>View alert queue <span>→</span></button>
            </div>
            <div className="table-controls">
              <div className="filter-tabs" role="group" aria-label="Filter alerts by severity">
                {(["all", "critical", "high", "medium"] as AlertFilter[]).map((item) => (
                  <button
                    className={filter === item ? "selected" : ""}
                    key={item}
                    onClick={() => setFilter(item)}
                    type="button"
                  >
                    {item === "all" ? "All alerts" : `${item[0].toUpperCase()}${item.slice(1)}`}
                  </button>
                ))}
              </div>
              <label className="search-field">
                <span>⌕</span>
                <input
                  aria-label="Search alerts"
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search alerts..."
                  value={query}
                />
                <kbd>⌘ K</kbd>
              </label>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>ALERT ID</th><th>ACCOUNT</th><th>DETECTED PATTERN</th><th>AMOUNT</th><th>RISK SCORE</th><th>DETECTED</th><th>STATUS</th><th /></tr>
                </thead>
                <tbody>
                  {visibleAlerts.map((alert) => (
                    <tr key={alert.id}>
                      <td><button className="alert-id" onClick={() => setSelectedAlert(alert)} type="button">{alert.id}</button></td>
                      <td><div className="account-cell"><span className="account-avatar">{alert.accountName.slice(-2)}</span><span><strong>{alert.accountName}</strong><small>{alert.accountId}</small></span></div></td>
                      <td><span className="pattern-name">{alert.pattern}</span><small className="transaction-count">{alert.transactionCount} linked transactions</small></td>
                      <td className="amount-cell">{money.format(alert.amount)}</td>
                      <td><RiskScore score={alert.riskScore} /></td>
                      <td className="time-cell">{alert.detectedAt}</td>
                      <td><span className={`status-pill ${alert.status}`}>{alert.status === "needs_review" ? "Needs review" : "Investigating"}</span></td>
                      <td><button className="row-action" aria-label={`Review alert ${alert.id}`} onClick={() => setSelectedAlert(alert)} type="button">···</button></td>
                    </tr>
                  ))}
                  {visibleAlerts.length === 0 && (
                    <tr><td className="empty-state" colSpan={8}>No alerts match your filters.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-footer"><span>Showing <strong>{visibleAlerts.length}</strong> of <strong>{alerts.length}</strong> alerts</span><button type="button" onClick={() => setSection("Alert queue")}>View all alerts <span>→</span></button></div>
          </section>

          <footer className="page-footer">
            <span>DEMO DATA · Synthetic records for interface evaluation only</span>
            <span>Signals support analyst review and are not determinations of wrongdoing.</span>
          </footer>
        </div>
      </main>

      {selectedAlert && (
        <div className="modal-backdrop" onClick={() => setSelectedAlert(null)} role="presentation">
          <section
            aria-labelledby="alert-detail-title"
            aria-modal="true"
            className="detail-modal"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="modal-top">
              <div><div className="section-kicker">ANALYST REVIEW</div><h2 id="alert-detail-title">{selectedAlert.id}</h2></div>
              <button className="modal-close" aria-label="Close alert details" onClick={() => setSelectedAlert(null)} type="button">×</button>
            </div>
            <div className="review-notice">This is a synthetic demo alert. A risk signal is not proof of wrongdoing.</div>
            {actionError && <div className="error-banner modal-error" role="alert">{actionError}</div>}
            <dl className="detail-list">
              <div><dt>Account</dt><dd>{selectedAlert.accountName} <small>({selectedAlert.accountId})</small></dd></div>
              <div><dt>Pattern</dt><dd>{selectedAlert.pattern}</dd></div>
              <div><dt>Associated amount</dt><dd>{money.format(selectedAlert.amount)}</dd></div>
              <div><dt>Risk score</dt><dd><RiskScore score={selectedAlert.riskScore} /></dd></div>
              <div><dt>Linked transactions</dt><dd>{selectedAlert.transactionCount}</dd></div>
              <div><dt>Current status</dt><dd>{selectedAlert.status === "needs_review" ? "Needs review" : "Investigating"}</dd></div>
            </dl>
            <div className="modal-actions">
              <button className="outline-button" onClick={() => setSelectedAlert(null)} type="button">Close</button>
              <button
                className="primary-button"
                disabled={selectedAlert.status === "investigating" || updatingAlert === selectedAlert.id}
                onClick={() => void updateStatus(selectedAlert)}
                type="button"
              >
                {updatingAlert === selectedAlert.id ? "Starting..." : selectedAlert.status === "investigating" ? "Investigation started" : "Start investigation"}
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
      <div className="metric-bottom"><span>{change}</span><span className={`mini-sparkline ${sparkline}`} /></div>
    </article>
  );
}

function PatternRow({ name, count, percent, color }: { name: string; count: number; percent: number; color: string }) {
  return (
    <div className="pattern-row">
      <div className="pattern-label"><span><i className={`legend-dot ${color}`} />{name}</span><strong>{count}</strong></div>
      <div className="progress-track"><span className={color} style={{ width: `${percent}%` }} /></div>
    </div>
  );
}

function RiskScore({ score }: { score: number }) {
  const tone = score >= 90 ? "critical" : score >= 75 ? "high" : "medium";
  return <span className={`risk-score ${tone}`}><i />{score}</span>;
}

export default App;
