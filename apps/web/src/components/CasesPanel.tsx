import { useEffect, useState, type FormEvent } from "react";
import type { Language } from "../i18n";
import type { ApiAlert } from "../services/alerts";
import { ApiNextError } from "../services/api-next";
import { listUsers, type AuthUser } from "../services/auth";
import {
  addCaseNote,
  assignCase,
  createCase,
  fetchCaseNotes,
  fetchCases,
  updateCaseStatus,
  type ApiCase,
  type ApiCaseNote,
  type CaseStatus,
} from "../services/cases";

interface CasesPanelProps {
  currentUser: AuthUser;
  alerts: ApiAlert[];
  language: Language;
  onCaseMutated?: () => Promise<void>;
}

const PAGE_SIZE = 10;

export default function CasesPanel({
  currentUser,
  alerts,
  language,
  onCaseMutated,
}: CasesPanelProps) {
  const isHi = language === "hi";
  const isReviewerOrAdmin = currentUser.role === "reviewer" || currentUser.role === "admin";

  const [cases, setCases] = useState<ApiCase[]>([]);
  const [statusFilter, setStatusFilter] = useState<"" | CaseStatus>("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedCase, setSelectedCase] = useState<ApiCase | null>(null);
  const [notes, setNotes] = useState<ApiCaseNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);

  const [newAlertId, setNewAlertId] = useState("");
  const [newCaseNote, setNewCaseNote] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [assignUserId, setAssignUserId] = useState("");
  const [dispositionInput, setDispositionInput] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [adminUsers, setAdminUsers] = useState<AuthUser[]>([]);

  const loadCases = async (nextOffset = offset, nextStatus = statusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchCases({
        status: nextStatus || undefined,
        limit: PAGE_SIZE,
        offset: nextOffset,
      });
      setCases(res.cases);
      if (selectedCase) {
        const updated = res.cases.find((c) => c.id === selectedCase.id);
        if (updated) setSelectedCase(updated);
      }
    } catch (err) {
      setError(err instanceof ApiNextError ? err.message : "Failed to load cases.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCases(offset, statusFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset, statusFilter]);

  useEffect(() => {
    if (currentUser.role !== "admin") return;
    listUsers()
      .then((users) => setAdminUsers(users))
      .catch(() => {
        /* ignore non-critical directory load failure */
      });
  }, [currentUser.role]);

  useEffect(() => {
    if (!newAlertId && alerts.length > 0) {
      setNewAlertId(alerts[0].id);
    }
  }, [alerts, newAlertId]);

  const selectCaseAndLoadNotes = async (item: ApiCase) => {
    setSelectedCase(item);
    setActionError(null);
    setActionSuccess(null);
    setNotesLoading(true);
    try {
      const loadedNotes = await fetchCaseNotes(item.id);
      setNotes(loadedNotes);
    } catch (err) {
      setActionError(err instanceof ApiNextError ? err.message : "Failed to load case notes.");
    } finally {
      setNotesLoading(false);
    }
  };

  const handleCreateCase = async (e: FormEvent) => {
    e.preventDefault();
    if (!newAlertId.trim()) return;
    setActionBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const created = await createCase({
        alertId: newAlertId.trim(),
        note: newCaseNote.trim() || undefined,
      });
      setNewCaseNote("");
      setActionSuccess(`Created case for alert ${created.alertCode}.`);
      await loadCases(0, statusFilter);
      setOffset(0);
      await selectCaseAndLoadNotes(created);
      await onCaseMutated?.();
    } catch (err) {
      setActionError(err instanceof ApiNextError ? err.message : "Failed to create case.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !noteInput.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const createdNote = await addCaseNote(selectedCase.id, noteInput.trim());
      setNoteInput("");
      setNotes((prev) => [...prev, createdNote]);
      setActionSuccess("Investigation note appended.");
    } catch (err) {
      setActionError(err instanceof ApiNextError ? err.message : "Failed to append note.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleStatusTransition = async (nextStatus: CaseStatus) => {
    if (!selectedCase) return;
    if ((nextStatus === "resolved" || nextStatus === "dismissed") && !dispositionInput.trim()) {
      setActionError("A written disposition is required to resolve or dismiss a case.");
      return;
    }

    setActionBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const updated = await updateCaseStatus(selectedCase.id, {
        status: nextStatus,
        disposition:
          nextStatus === "resolved" || nextStatus === "dismissed"
            ? dispositionInput.trim()
            : undefined,
      });
      setSelectedCase(updated);
      setDispositionInput("");
      setActionSuccess(`Case transitioned to ${updated.status}.`);
      await loadCases(offset, statusFilter);
      await onCaseMutated?.();
    } catch (err) {
      setActionError(err instanceof ApiNextError ? err.message : "Status update failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignCase = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !assignUserId.trim()) return;
    setActionBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const updated = await assignCase(selectedCase.id, {
        assignedTo: assignUserId.trim(),
      });
      setSelectedCase(updated);
      setActionSuccess(`Case assigned to ${updated.assignedToEmail ?? updated.assignedTo}.`);
      await loadCases(offset, statusFilter);
    } catch (err) {
      setActionError(err instanceof ApiNextError ? err.message : "Assignment failed.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <section className="panel alerts-panel">
      <div className="alerts-heading">
        <div>
          <div className="section-kicker">
            API-NEXT · CASE MANAGEMENT ({currentUser.role.toUpperCase()})
          </div>
          <h2>
            {isHi ? "सलाहकार जांच केस वर्कफ़्लो" : "Advisory Investigation Cases"}
          </h2>
        </div>

        <div className="alerts-actions-right">
          <select
            aria-label="Filter case status"
            className="live-select"
            value={statusFilter}
            onChange={(e) => {
              setOffset(0);
              setStatusFilter(e.target.value as "" | CaseStatus);
            }}
          >
            <option value="">All statuses</option>
            <option value="needs_review">needs_review</option>
            <option value="investigating">investigating</option>
            <option value="resolved">resolved</option>
            <option value="dismissed">dismissed</option>
          </select>

          <button
            type="button"
            className="outline-button"
            onClick={() => void loadCases(offset, statusFilter)}
            disabled={loading}
          >
            {loading ? "..." : "Refresh"}
          </button>
        </div>
      </div>

      <form className="case-create-bar" onSubmit={handleCreateCase}>
        <select
          aria-label="Alert for new case"
          className="live-select"
          value={newAlertId}
          onChange={(e) => setNewAlertId(e.target.value)}
        >
          <option value="">Select alert...</option>
          {alerts.map((al) => (
            <option key={al.id} value={al.id}>
              {al.id} — {al.accountId} (Risk {al.riskScore})
            </option>
          ))}
        </select>
        <input
          className="case-note-input"
          placeholder="Optional initial investigation note..."
          value={newCaseNote}
          onChange={(e) => setNewCaseNote(e.target.value)}
        />
        <button
          type="submit"
          className="demo-btn normal active"
          disabled={actionBusy || !newAlertId}
        >
          Create Case
        </button>
      </form>

      {error && (
        <div className="api-banner error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="row-inspect-btn"
            onClick={() => void loadCases(offset, statusFilter)}
          >
            Retry
          </button>
        </div>
      )}

      {actionError && (
        <div className="api-banner error" role="alert">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="api-banner success" role="status">
          {actionSuccess}
        </div>
      )}

      <div className="cases-split">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Alert</th>
                <th>Status</th>
                <th>Assigned To</th>
                <th>Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cases.map((item) => (
                <tr
                  key={item.id}
                  className={selectedCase?.id === item.id ? "selected-row" : ""}
                  onClick={() => void selectCaseAndLoadNotes(item)}
                >
                  <td>
                    <strong>{item.alertCode}</strong>
                    <div className="live-subtext">{item.id.slice(0, 8)}…</div>
                  </td>
                  <td>
                    <span
                      className={`status-pill ${
                        item.status === "needs_review"
                          ? "elevated"
                          : item.status === "investigating"
                            ? "frozen"
                            : "normal"
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td>{item.assignedToEmail ?? "Unassigned"}</td>
                  <td className="time-cell">{new Date(item.updatedAt).toLocaleString()}</td>
                  <td>
                    <button
                      type="button"
                      className="row-inspect-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        void selectCaseAndLoadNotes(item);
                      }}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
              {cases.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty-state">
                    {loading ? "Loading cases..." : "No cases found for this filter."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="pagination-row">
            <button
              type="button"
              className="outline-button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            >
              ← Previous
            </button>
            <span className="live-subtext">Offset {offset}</span>
            <button
              type="button"
              className="outline-button"
              disabled={cases.length < PAGE_SIZE || loading}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
            >
              Next →
            </button>
          </div>
        </div>

        <aside className="case-detail-box" aria-label="Selected case workflow">
          {!selectedCase ? (
            <div className="live-state-box">
              Select a case to view investigation notes, transition status, or assign an analyst.
            </div>
          ) : (
            <>
              <div className="evidence-head">
                <div>
                  <strong>Case {selectedCase.alertCode}</strong>
                  <div className="live-subtext">ID: {selectedCase.id}</div>
                </div>
                <span className="status-pill elevated">{selectedCase.status}</span>
              </div>

              {selectedCase.disposition && (
                <div className="advisory-disclaimer">
                  Disposition: <strong>{selectedCase.disposition}</strong>
                </div>
              )}

              <div className="case-actions-block">
                {selectedCase.status === "needs_review" && (
                  <button
                    type="button"
                    className="demo-btn normal active"
                    disabled={actionBusy}
                    onClick={() => void handleStatusTransition("investigating")}
                  >
                    Start Investigating
                  </button>
                )}

                {selectedCase.status === "investigating" && isReviewerOrAdmin && (
                  <div className="case-resolution-controls">
                    <input
                      className="case-note-input"
                      placeholder="Mandatory disposition (e.g. Verified normal payroll)..."
                      value={dispositionInput}
                      onChange={(e) => setDispositionInput(e.target.value)}
                    />
                    <div className="row-actions-group">
                      <button
                        type="button"
                        className="row-inspect-btn primary"
                        disabled={actionBusy}
                        onClick={() => void handleStatusTransition("resolved")}
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        className="row-inspect-btn"
                        disabled={actionBusy}
                        onClick={() => void handleStatusTransition("dismissed")}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {selectedCase.status === "investigating" && !isReviewerOrAdmin && (
                  <div className="live-subtext">
                    Reviewer or admin role is required to resolve or dismiss this case.
                  </div>
                )}

                {isReviewerOrAdmin && (
                  <form className="case-assign-form" onSubmit={handleAssignCase}>
                    {adminUsers.length > 0 ? (
                      <select
                        className="live-select"
                        value={assignUserId}
                        onChange={(e) => setAssignUserId(e.target.value)}
                      >
                        <option value="">Assign user...</option>
                        {adminUsers
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.email} ({u.role})
                            </option>
                          ))}
                      </select>
                    ) : (
                      <input
                        className="case-note-input"
                        placeholder="Assignee User UUID..."
                        value={assignUserId}
                        onChange={(e) => setAssignUserId(e.target.value)}
                      />
                    )}
                    <button
                      type="submit"
                      className="outline-button"
                      disabled={actionBusy || !assignUserId.trim()}
                    >
                      Assign
                    </button>
                  </form>
                )}
              </div>

              <div className="case-notes-section">
                <div className="section-kicker">INVESTIGATION NOTES ({notes.length})</div>
                {notesLoading ? (
                  <div className="live-subtext">Loading notes...</div>
                ) : (
                  <ul className="explanation-list">
                    {notes.map((n) => (
                      <li key={n.id}>
                        <strong>{n.authorEmail}</strong> ({n.authorRole}): {n.note}{" "}
                        <span className="live-subtext">
                          · {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </li>
                    ))}
                    {notes.length === 0 && <li className="live-subtext">No notes recorded yet.</li>}
                  </ul>
                )}

                <form className="case-note-form" onSubmit={handleAddNote}>
                  <input
                    className="case-note-input"
                    placeholder="Add factual investigation note..."
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="outline-button"
                    disabled={actionBusy || !noteInput.trim()}
                  >
                    Add Note
                  </button>
                </form>
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
