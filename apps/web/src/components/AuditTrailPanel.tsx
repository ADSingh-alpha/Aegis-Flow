import { useCallback, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "../api/client";
import type { AuditEventRecord } from "../api/types";

export function AuditTrailPanel() {
  const [events, setEvents] = useState<AuditEventRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [entityFilter, setEntityFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const limit = 20;

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listAuditEvents({
        entity: entityFilter.trim() || undefined,
        action: actionFilter.trim() || undefined,
        limit,
        offset,
      });
      setEvents(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load audit events");
    } finally {
      setLoading(false);
    }
  }, [entityFilter, actionFilter, offset]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  return (
    <section className="panel alerts-panel">
      <div className="alerts-heading">
        <div>
          <div className="section-kicker">
            APPEND-ONLY COMPLIANCE LEDGER <span className="heading-count">{total}</span>
          </div>
          <h2>Audit Events</h2>
        </div>
        <div className="alerts-actions-right">
          <select
            aria-label="Filter by entity"
            value={entityFilter}
            onChange={(e) => {
              setOffset(0);
              setEntityFilter(e.target.value);
            }}
          >
            <option value="">All entities</option>
            <option value="user">user</option>
            <option value="account">account</option>
            <option value="transaction">transaction</option>
            <option value="transaction_batch">transaction_batch</option>
            <option value="risk_assessment">risk_assessment</option>
            <option value="alert">alert</option>
            <option value="case">case</option>
          </select>
          <input
            aria-label="Filter by action"
            placeholder="Filter action (e.g. case.closed)"
            value={actionFilter}
            onChange={(e) => {
              setOffset(0);
              setActionFilter(e.target.value);
            }}
          />
          <button type="button" className="outline-button" onClick={() => void loadEvents()}>
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="alert-banner error">{error}</div>}
      {loading ? (
        <p className="empty-state">Loading audit events...</p>
      ) : events.length === 0 ? (
        <p className="empty-state">No audit events match the current filter.</p>
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>TIMESTAMP</th>
                  <th>ACTOR</th>
                  <th>ACTION</th>
                  <th>ENTITY</th>
                  <th>REASON</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="time-cell">{new Date(ev.timestamp).toLocaleString()}</td>
                    <td>{ev.actorLabel}</td>
                    <td>
                      <span className="pattern-name">{ev.action}</span>
                    </td>
                    <td>
                      <strong>{ev.entity}</strong>
                      <small className="mono-sub"> · {ev.entityId.slice(0, 8)}</small>
                    </td>
                    <td>{ev.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>
              Showing {offset + 1}–{Math.min(offset + limit, total)} of {total}
            </span>
            <div className="pagination-btns">
              <button
                type="button"
                className="outline-button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >
                Previous
              </button>
              <button
                type="button"
                className="outline-button"
                disabled={offset + limit >= total}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
