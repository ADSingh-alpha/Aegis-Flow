import { useMemo, useState } from "react";
import type { Language } from "../i18n";
import type { AlertSeverity, AlertStatus, ApiAlert } from "../services/alerts";

interface LiveAlertsPanelProps {
  alerts: ApiAlert[];
  loading: boolean;
  error: string | null;
  language: Language;
  compact?: boolean;
  actionPendingId: string | null;
  onRefresh: () => void;
  onInvestigate: (alertId: string) => Promise<void>;
  onCreateCase: (alertId: string) => Promise<void>;
  onSelectAccount: (accountId: string) => void;
  onViewAll?: () => void;
}

type SortKey = "risk_desc" | "risk_asc" | "date_desc" | "amount_desc";

export default function LiveAlertsPanel({
  alerts,
  loading,
  error,
  language,
  compact = false,
  actionPendingId,
  onRefresh,
  onInvestigate,
  onCreateCase,
  onSelectAccount,
  onViewAll,
}: LiveAlertsPanelProps) {
  const isHi = language === "hi";
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState<"all" | AlertSeverity>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | AlertStatus>("all");
  const [sortBy, setSortBy] = useState<SortKey>("risk_desc");
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = alerts.filter((al) => {
      if (severityFilter !== "all" && al.severity !== severityFilter) return false;
      if (statusFilter !== "all" && al.status !== statusFilter) return false;
      if (!q) return true;
      return (
        al.id.toLowerCase().includes(q) ||
        al.accountId.toLowerCase().includes(q) ||
        al.accountName.toLowerCase().includes(q) ||
        al.pattern.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === "risk_desc") return b.riskScore - a.riskScore;
      if (sortBy === "risk_asc") return a.riskScore - b.riskScore;
      if (sortBy === "amount_desc") return b.amount - a.amount;
      return new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime();
    });

    return compact ? list.slice(0, 6) : list;
  }, [alerts, search, severityFilter, statusFilter, sortBy, compact]);

  const expandedAlert = filteredAlerts.find((a) => a.id === expandedAlertId) ?? null;

  return (
    <section className="panel alerts-panel">
      <div className="alerts-heading">
        <div>
          <div className="section-kicker">
            {isHi ? "सलाहकार जोखिम अलर्ट" : "ADVISORY FRAUD ALERTS"}{" "}
            <span className="heading-count">{alerts.length}</span>
          </div>
          <h2>{isHi ? "पर्सिस्टेड अलर्ट कतार" : "Persisted Alert Queue"}</h2>
        </div>

        <div className="alerts-actions-right">
          <label className="search-field">
            <span>⌕</span>
            <input
              aria-label="Filter persisted alerts"
              placeholder={isHi ? "अलर्ट या खाता खोजें..." : "Filter alert, account, pattern..."}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>

          <select
            aria-label="Filter severity"
            className="live-select"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as "all" | AlertSeverity)}
          >
            <option value="all">{isHi ? "सभी गंभीरता" : "All severity"}</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
          </select>

          <select
            aria-label="Filter status"
            className="live-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | AlertStatus)}
          >
            <option value="all">{isHi ? "सभी स्थिति" : "All status"}</option>
            <option value="needs_review">needs_review</option>
            <option value="investigating">investigating</option>
            <option value="resolved">resolved</option>
            <option value="dismissed">dismissed</option>
          </select>

          <select
            aria-label="Sort alerts"
            className="live-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
          >
            <option value="risk_desc">Risk High → Low</option>
            <option value="risk_asc">Risk Low → High</option>
            <option value="date_desc">Newest First</option>
            <option value="amount_desc">Amount High → Low</option>
          </select>

          <button type="button" className="outline-button" onClick={onRefresh} disabled={loading}>
            {loading ? "..." : isHi ? "रीफ़्रेश" : "Refresh"}
          </button>

          {compact && onViewAll && (
            <button type="button" className="outline-button" onClick={onViewAll}>
              {isHi ? "सभी देखें" : "View all"} →
            </button>
          )}
        </div>
      </div>

      <div className="advisory-disclaimer">
        {isHi
          ? "सलाहकार सूचना: जोखिम स्कोर और सिग्नल केवल मानव जांच के संकेतक हैं; कोई भी खाता स्वचालित रूप से फ़्रीज़ नहीं किया जाता।"
          : "Advisory Signal Notice: Risk scores (0–100) are explainable indicators for human review only — they are not proof of fraud and never freeze accounts autonomously."}
      </div>

      {error && (
        <div className="api-banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="row-inspect-btn" onClick={onRefresh}>
            {isHi ? "पुनः प्रयास करें" : "Retry"}
          </button>
        </div>
      )}

      {loading && alerts.length === 0 ? (
        <div className="live-state-box">
          {isHi ? "डेटाबेस से अलर्ट लोड हो रहे हैं..." : "Loading persisted alerts from PostgreSQL..."}
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Alert</th>
                <th>Account</th>
                <th>Pattern</th>
                <th>Amount</th>
                <th>Advisory Score</th>
                <th>Severity</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredAlerts.map((alert) => {
                const isExpanded = expandedAlertId === alert.id;
                const isBusy = actionPendingId === alert.id;
                return (
                  <tr key={alert.id} className={isExpanded ? "selected-row" : ""}>
                    <td>
                      <strong>{alert.id}</strong>
                      <div className="live-subtext">
                        {new Date(alert.detectedAt).toLocaleString()} · {alert.transactionCount} tx
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link-inline-btn"
                        onClick={() => onSelectAccount(alert.accountId)}
                      >
                        <strong>{alert.accountId}</strong>
                      </button>
                      <div className="live-subtext">{alert.accountName}</div>
                    </td>
                    <td>
                      <span className="pattern-name">{alert.pattern}</span>
                      {alert.ruleVersion && (
                        <div className="live-subtext">Rule {alert.ruleVersion}</div>
                      )}
                    </td>
                    <td className="amount-cell">
                      {alert.currency} {alert.amount.toLocaleString()}
                    </td>
                    <td>
                      <span
                        className={`risk-score ${
                          alert.riskScore >= 80 ? "critical" : alert.riskScore >= 60 ? "high" : "low"
                        }`}
                      >
                        <i />
                        {alert.riskScore}
                      </span>
                      {alert.riskCategory && (
                        <div className="live-subtext">{alert.riskCategory}</div>
                      )}
                    </td>
                    <td>
                      <span className={`severity-badge ${alert.severity}`}>{alert.severity}</span>
                    </td>
                    <td>
                      <span
                        className={`status-pill ${
                          alert.status === "needs_review"
                            ? "elevated"
                            : alert.status === "investigating"
                              ? "frozen"
                              : "normal"
                        }`}
                      >
                        {alert.status}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions-group">
                        <button
                          type="button"
                          className="row-inspect-btn"
                          onClick={() => setExpandedAlertId(isExpanded ? null : alert.id)}
                        >
                          {isExpanded ? "Hide Signals" : "Explain"}
                        </button>
                        {alert.status === "needs_review" && (
                          <button
                            type="button"
                            className="row-inspect-btn primary"
                            disabled={isBusy}
                            onClick={() => void onInvestigate(alert.id)}
                          >
                            {isBusy ? "..." : "Investigate"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="row-inspect-btn"
                          disabled={isBusy}
                          onClick={() => void onCreateCase(alert.id)}
                        >
                          Open Case
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredAlerts.length === 0 && (
                <tr>
                  <td colSpan={8} className="empty-state">
                    {alerts.length === 0
                      ? "No persisted alerts yet. Ingest suspicious activity or run seed data."
                      : "No alerts match the current filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {expandedAlert && (
        <div className="detection-evidence-card" role="region" aria-label="Advisory risk explanation">
          <div className="evidence-head">
            <div>
              <strong>
                {expandedAlert.id} · {expandedAlert.accountId} ({expandedAlert.riskCategory ?? "Advisory Risk"})
              </strong>
              <span className="live-subtext">
                {" "}
                · Rule Version: {expandedAlert.ruleVersion ?? "v1.0.0"}
              </span>
            </div>
            <button
              type="button"
              className="row-inspect-btn"
              onClick={() => setExpandedAlertId(null)}
            >
              Close
            </button>
          </div>

          {expandedAlert.signalScores && Object.keys(expandedAlert.signalScores).length > 0 && (
            <div className="signal-chips">
              {Object.entries(expandedAlert.signalScores).map(([key, val]) => (
                <span key={key} className="signal-chip">
                  {key}: <strong>{val}</strong>
                </span>
              ))}
            </div>
          )}

          {expandedAlert.triggeredRules && expandedAlert.triggeredRules.length > 0 && (
            <div className="live-subtext">
              Triggered rules: {expandedAlert.triggeredRules.join(", ")}
            </div>
          )}

          {expandedAlert.explanations && expandedAlert.explanations.length > 0 ? (
            <ul className="explanation-list">
              {expandedAlert.explanations.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="live-muted-note">
              Matched pattern <code>{expandedAlert.pattern}</code> across{" "}
              {expandedAlert.transactionCount} supporting transaction(s).
            </p>
          )}

          {expandedAlert.supportingTransactionIds && expandedAlert.supportingTransactionIds.length > 0 && (
            <div className="live-subtext">
              Supporting TX IDs: {expandedAlert.supportingTransactionIds.slice(0, 6).join(", ")}
              {expandedAlert.supportingTransactionIds.length > 6
                ? ` (+${expandedAlert.supportingTransactionIds.length - 6} more)`
                : ""}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
