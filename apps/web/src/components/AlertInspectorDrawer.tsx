import { useEffect, useState, type FormEvent } from "react";
import { ApiClientError, apiClient } from "../api/client";
import type {
  AlertDetailResponse,
  AlertStatus,
  AuthenticatedUser,
  CaseDisposition,
  UserRole,
} from "../api/types";

interface AlertInspectorDrawerProps {
  alertId: string;
  role: UserRole;
  users: AuthenticatedUser[];
  onClose: () => void;
  onUpdated: () => Promise<void>;
}

const DISPOSITIONS: { value: CaseDisposition; label: string }[] = [
  { value: "confirmed_suspicious", label: "Confirmed Suspicious" },
  { value: "false_positive", label: "False Positive" },
  { value: "inconclusive", label: "Inconclusive" },
  { value: "escalated", label: "Escalated" },
];

export function AlertInspectorDrawer({
  alertId,
  role,
  users,
  onClose,
  onUpdated,
}: AlertInspectorDrawerProps) {
  const canMutate = role === "admin" || role === "analyst";
  const assignableUsers = users.filter((u) => u.active && u.role !== "viewer");

  const [detail, setDetail] = useState<AlertDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [statusReason, setStatusReason] = useState("");
  const [initialNote, setInitialNote] = useState("");
  const [selectedAssignee, setSelectedAssignee] = useState("");
  const [noteText, setNoteText] = useState("");
  const [disposition, setDisposition] = useState<CaseDisposition>("confirmed_suspicious");
  const [closeReason, setCloseReason] = useState("");

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getAlertDetail(alertId);
      setDetail(res);
      setSelectedAssignee(res.case?.assigneeId ?? "");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load alert details");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [alertId]);

  const handleStatusChange = async (nextStatus: AlertStatus) => {
    setActionError(null);
    setBusy(true);
    try {
      await apiClient.updateAlertStatus(alertId, {
        status: nextStatus,
        reason: statusReason.trim() || undefined,
      });
      setStatusReason("");
      await loadDetail();
      await onUpdated();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : "Status update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenCase = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setBusy(true);
    try {
      await apiClient.createCase({
        alertId,
        assigneeId: selectedAssignee || null,
        initialNote: initialNote.trim() || undefined,
      });
      setInitialNote("");
      await loadDetail();
      await onUpdated();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : "Failed to open case");
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (assigneeId: string) => {
    if (!detail?.case) return;
    setActionError(null);
    setBusy(true);
    try {
      await apiClient.updateCase(detail.case.id, {
        assigneeId: assigneeId || null,
      });
      await loadDetail();
      await onUpdated();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : "Failed to assign case");
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail?.case || !noteText.trim()) return;
    setActionError(null);
    setBusy(true);
    try {
      await apiClient.addCaseNote(detail.case.id, noteText.trim());
      setNoteText("");
      await loadDetail();
      await onUpdated();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : "Failed to add note");
    } finally {
      setBusy(false);
    }
  };

  const handleCloseCase = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail?.case) return;
    setActionError(null);
    setBusy(true);
    try {
      await apiClient.updateCase(detail.case.id, {
        status: "closed",
        disposition,
        reason: closeReason.trim() || undefined,
      });
      setCloseReason("");
      await loadDetail();
      await onUpdated();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : "Failed to close case");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose} role="presentation">
      <aside
        aria-labelledby="alert-inspector-title"
        aria-modal="true"
        className="inspector-drawer wide"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
      >
        <div className="drawer-header">
          <div>
            <div className="section-kicker">ALERT & CASEWORK INSPECTOR</div>
            <h2 id="alert-inspector-title">
              {detail?.alert.alertCode ?? "Alert Detail"}
            </h2>
            {detail && (
              <p className="drawer-subtitle">
                {detail.account.displayName} ({detail.account.externalRef}) ·{" "}
                {detail.alert.patternCode}
              </p>
            )}
          </div>
          <button className="modal-close" aria-label="Close" onClick={onClose} type="button">
            ×
          </button>
        </div>

        {loading && <div className="alert-banner info">Loading alert & assessment details...</div>}
        {error && (
          <div className="alert-banner error">
            {error}{" "}
            <button type="button" className="link-btn" onClick={() => void loadDetail()}>
              Retry
            </button>
          </div>
        )}

        {detail && (
          <div className="inspector-body">
            <div className={`drawer-status-banner ${detail.alert.severity}`}>
              ADVISORY RISK SCORE {detail.assessment.score}/100 ({detail.assessment.level.toUpperCase()}) ·{" "}
              Rule {detail.assessment.ruleVersion} · Status {detail.alert.status.toUpperCase()}
            </div>

            <p className="advisory-disclaimer">
              Advisory signal only — human review and case disposition required before any action.
            </p>

            {actionError && <div className="alert-banner error">{actionError}</div>}

            {/* Explainability: Reasons & Signals */}
            <section className="inspector-section">
              <div className="section-kicker">EXPLAINABLE REASONS</div>
              <ul className="reasons-list">
                {detail.assessment.reasons.map((reason, idx) => (
                  <li key={`${idx}-${reason}`}>{reason}</li>
                ))}
              </ul>

              <div className="section-kicker">COMPUTED SIGNALS</div>
              <dl className="signals-grid">
                {Object.entries(detail.assessment.signals).map(([key, val]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{val === null ? "—" : String(val)}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* Linked Transactions */}
            <section className="inspector-section">
              <div className="section-kicker">
                EVIDENCE TRANSACTIONS ({detail.transactions.length})
              </div>
              {detail.transactions.length === 0 ? (
                <p className="muted-copy">No linked transactions recorded.</p>
              ) : (
                <div className="mini-tx-list">
                  {detail.transactions.map((tx) => (
                    <div key={tx.id} className="mini-tx-row">
                      <span>
                        <strong>{tx.sourceRef}</strong> · {tx.channel}
                      </span>
                      <span>
                        {tx.amount} {tx.currency}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Alert Status Transitions */}
            {canMutate && (
              <section className="inspector-section">
                <div className="section-kicker">ALERT STATUS TRANSITION</div>
                <input
                  className="full-input"
                  placeholder="Reason (required when resolving or dismissing)"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  disabled={busy}
                />
                <div className="status-btn-row">
                  {(["needs_review", "investigating", "resolved", "dismissed"] as AlertStatus[]).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        className="outline-button"
                        disabled={busy || detail.alert.status === st}
                        onClick={() => void handleStatusChange(st)}
                      >
                        {st}
                      </button>
                    ),
                  )}
                </div>
              </section>
            )}

            {/* Casework & Notes */}
            <section className="inspector-section">
              <div className="section-kicker">INVESTIGATION CASEWORK</div>
              {!detail.case ? (
                canMutate ? (
                  <form className="stacked-form" onSubmit={handleOpenCase}>
                    <select
                      value={selectedAssignee}
                      onChange={(e) => setSelectedAssignee(e.target.value)}
                      disabled={busy}
                    >
                      <option value="">Unassigned</option>
                      {assignableUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} ({u.role})
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="Optional initial investigation note"
                      value={initialNote}
                      onChange={(e) => setInitialNote(e.target.value)}
                      disabled={busy}
                    />
                    <button type="submit" className="primary-btn" disabled={busy}>
                      Open Investigation Case
                    </button>
                  </form>
                ) : (
                  <p className="muted-copy">No case opened for this alert yet.</p>
                )
              ) : (
                <div className="case-box">
                  <div className="case-meta-row">
                    <span>
                      Case Status: <strong>{detail.case.status.toUpperCase()}</strong>
                    </span>
                    {detail.case.disposition && (
                      <span>
                        Disposition: <strong>{detail.case.disposition}</strong>
                      </span>
                    )}
                  </div>

                  {canMutate && detail.case.status !== "closed" && (
                    <label className="form-field">
                      <span>Assigned Analyst</span>
                      <select
                        value={selectedAssignee}
                        onChange={(e) => {
                          setSelectedAssignee(e.target.value);
                          void handleAssign(e.target.value);
                        }}
                        disabled={busy}
                      >
                        <option value="">Unassigned</option>
                        {assignableUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.displayName} ({u.role})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <div className="notes-list">
                    {detail.notes.length === 0 ? (
                      <p className="muted-copy">No case notes yet.</p>
                    ) : (
                      detail.notes.map((n) => (
                        <div key={n.id} className="note-item">
                          <p>{n.note}</p>
                          <small>{new Date(n.createdAt).toLocaleString()}</small>
                        </div>
                      ))
                    )}
                  </div>

                  {canMutate && detail.case.status !== "closed" && (
                    <>
                      <form className="inline-note-form" onSubmit={handleAddNote}>
                        <input
                          required
                          placeholder="Add investigation note..."
                          value={noteText}
                          onChange={(e) => setNoteText(e.target.value)}
                          disabled={busy}
                        />
                        <button type="submit" className="outline-button" disabled={busy}>
                          Add Note
                        </button>
                      </form>

                      <form className="close-case-form" onSubmit={handleCloseCase}>
                        <div className="section-kicker">CLOSE CASE</div>
                        <select
                          value={disposition}
                          onChange={(e) => setDisposition(e.target.value as CaseDisposition)}
                          disabled={busy}
                        >
                          {DISPOSITIONS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                        <input
                          placeholder="Closure rationale (recorded in audit log)"
                          value={closeReason}
                          onChange={(e) => setCloseReason(e.target.value)}
                          disabled={busy}
                        />
                        <button type="submit" className="freeze-button" disabled={busy}>
                          Close Case with Disposition
                        </button>
                      </form>
                    </>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
