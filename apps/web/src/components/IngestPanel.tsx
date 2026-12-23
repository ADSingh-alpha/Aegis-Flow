import { useState, type ChangeEvent, type FormEvent } from "react";
import { ApiClientError, apiClient } from "../api/client";
import type {
  AccountRecord,
  BulkIngestResponse,
  IngestSingleResponse,
  UserRole,
} from "../api/types";

interface IngestPanelProps {
  role: UserRole;
  accounts: AccountRecord[];
  onDataChanged: () => Promise<void>;
  onSelectAccount: (accountId: string) => void;
}

const SAMPLE_CSV = [
  "source_ref,sender_ref,receiver_ref,amount,currency,occurred_at",
  `CSV-${Date.now()}-1,AC-10482,AC-29017,4500.00,USD,${new Date().toISOString()}`,
  `CSV-${Date.now()}-2,AC-29017,AC-55129,4450.00,USD,${new Date().toISOString()}`,
].join("\n");

export function IngestPanel({
  role,
  accounts,
  onDataChanged,
  onSelectAccount,
}: IngestPanelProps) {
  const canMutate = role === "admin" || role === "analyst";

  // Single transaction state
  const [sourceRef, setSourceRef] = useState(`TX-${Date.now()}`);
  const [senderRef, setSenderRef] = useState(accounts[0]?.externalRef ?? "AC-10482");
  const [receiverRef, setReceiverRef] = useState(accounts[1]?.externalRef ?? "AC-29017");
  const [amount, setAmount] = useState("1500.00");
  const [currency, setCurrency] = useState("USD");
  const [occurredAt, setOccurredAt] = useState(new Date().toISOString());
  const [txSubmitting, setTxSubmitting] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [txResult, setTxResult] = useState<IngestSingleResponse | null>(null);

  // Bulk upload state
  const [bulkText, setBulkText] = useState("");
  const [bulkMode, setBulkMode] = useState<"csv" | "json">("csv");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkIngestResponse | null>(null);

  // Create account state
  const [extRef, setExtRef] = useState("");
  const [instRef, setInstRef] = useState("SYNTH-BANK-A");
  const [displayName, setDisplayName] = useState("");
  const [countryCode, setCountryCode] = useState("IN");
  const [accSubmitting, setAccSubmitting] = useState(false);
  const [accError, setAccError] = useState<string | null>(null);
  const [accSuccess, setAccSuccess] = useState<string | null>(null);

  const handleSingleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTxError(null);
    setTxResult(null);
    setTxSubmitting(true);
    try {
      const res = await apiClient.ingestTransaction({
        sourceRef: sourceRef.trim(),
        senderRef: senderRef.trim(),
        receiverRef: receiverRef.trim(),
        amount,
        currency: currency.trim().toUpperCase(),
        occurredAt: new Date(occurredAt).toISOString(),
      });
      setTxResult(res);
      setSourceRef(`TX-${Date.now()}`);
      await onDataChanged();
    } catch (err) {
      setTxError(err instanceof ApiClientError ? err.message : "Transaction ingestion failed");
    } finally {
      setTxSubmitting(false);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setBulkText(text);
    setBulkMode(file.name.toLowerCase().endsWith(".json") ? "json" : "csv");
  };

  const handleBulkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBulkError(null);
    setBulkResult(null);
    setBulkSubmitting(true);
    try {
      let res: BulkIngestResponse;
      if (bulkMode === "json") {
        const parsed = JSON.parse(bulkText) as unknown;
        const rows = Array.isArray(parsed)
          ? parsed
          : (parsed as { transactions?: unknown[] }).transactions;
        if (!Array.isArray(rows)) {
          throw new Error("JSON must be an array or { transactions: [...] }");
        }
        res = await apiClient.ingestBulkJson(rows);
      } else {
        res = await apiClient.ingestBulkCsv(bulkText);
      }
      setBulkResult(res);
      await onDataChanged();
    } catch (err) {
      setBulkError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Bulk ingestion failed",
      );
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    setAccError(null);
    setAccSuccess(null);
    setAccSubmitting(true);
    try {
      const res = await apiClient.createAccount({
        externalRef: extRef.trim(),
        institutionRef: instRef.trim(),
        displayName: displayName.trim(),
        countryCode: countryCode.trim() ? countryCode.trim().toUpperCase() : null,
      });
      setAccSuccess(`Created account ${res.account.externalRef}`);
      setExtRef("");
      setDisplayName("");
      await onDataChanged();
    } catch (err) {
      setAccError(err instanceof ApiClientError ? err.message : "Failed to create account");
    } finally {
      setAccSubmitting(false);
    }
  };

  return (
    <div className="ingest-grid">
      {!canMutate && (
        <div className="alert-banner info">
          Signed in as <strong>viewer</strong> (read-only). Account creation and transaction
          ingestion require <strong>analyst</strong> or <strong>admin</strong> role.
        </div>
      )}

      <div className="ingest-columns">
        {/* Single Transaction Ingestion */}
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">STAGE 1–4 · RECEIVE TO SCORE</div>
              <h2>Submit Single Transaction</h2>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleSingleSubmit}>
            <div className="form-row">
              <label className="form-field">
                <span>Idempotency Ref (sourceRef)</span>
                <input
                  required
                  value={sourceRef}
                  onChange={(e) => setSourceRef(e.target.value)}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
              <label className="form-field">
                <span>Currency</span>
                <input
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
            </div>

            <div className="form-row">
              <label className="form-field">
                <span>Sender External Ref</span>
                <input
                  required
                  list="account-refs-list"
                  value={senderRef}
                  onChange={(e) => setSenderRef(e.target.value)}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
              <label className="form-field">
                <span>Receiver External Ref</span>
                <input
                  required
                  list="account-refs-list"
                  value={receiverRef}
                  onChange={(e) => setReceiverRef(e.target.value)}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
            </div>

            <datalist id="account-refs-list">
              {accounts.map((a) => (
                <option key={a.id} value={a.externalRef}>
                  {a.displayName}
                </option>
              ))}
            </datalist>

            <div className="form-row">
              <label className="form-field">
                <span>Amount</span>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
              <label className="form-field">
                <span>Occurred At (ISO-8601)</span>
                <input
                  required
                  value={occurredAt}
                  onChange={(e) => setOccurredAt(e.target.value)}
                  disabled={!canMutate || txSubmitting}
                />
              </label>
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="primary-btn"
                disabled={!canMutate || txSubmitting}
              >
                {txSubmitting ? "Ingesting & Scoring..." : "Submit Transaction"}
              </button>
              <button
                type="button"
                className="outline-button"
                onClick={() => setSourceRef(`TX-${Date.now()}`)}
                disabled={!canMutate}
              >
                New Ref
              </button>
            </div>
          </form>

          {txError && <div className="alert-banner error">{txError}</div>}

          {txResult && (
            <div className="result-box">
              <div className="result-box-head">
                <strong>
                  {txResult.deduplicated
                    ? "Deduplicated (Existing Transaction)"
                    : "Persisted & Scored"}
                </strong>
                <span className={`status-pill ${txResult.deduplicated ? "normal" : "elevated"}`}>
                  {txResult.transaction.sourceRef}
                </span>
              </div>
              {txResult.assessments && txResult.assessments.length > 0 && (
                <div className="assessment-mini-list">
                  {txResult.assessments.map((a) => (
                    <div key={a.id} className="assessment-mini-item">
                      <span>
                        Score <strong>{a.score}</strong> ({a.level}) · {a.ruleVersion}
                      </span>
                      <small>{a.reasons[0] ?? "Evaluated"}</small>
                    </div>
                  ))}
                </div>
              )}
              {txResult.alerts && txResult.alerts.length > 0 && (
                <div className="alert-banner warning">
                  Generated / updated {txResult.alerts.length} advisory alert(s) for review.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Bulk CSV/JSON Upload */}
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">BATCH INGESTION · PARTIAL FAILURE SAFE</div>
              <h2>Bulk CSV / JSON Upload</h2>
            </div>
            <div className="lang-switch" role="group" aria-label="Bulk format">
              <button
                type="button"
                className={bulkMode === "csv" ? "active" : ""}
                onClick={() => setBulkMode("csv")}
              >
                CSV
              </button>
              <button
                type="button"
                className={bulkMode === "json" ? "active" : ""}
                onClick={() => setBulkMode("json")}
              >
                JSON
              </button>
            </div>
          </div>

          <form className="stacked-form" onSubmit={handleBulkSubmit}>
            <div className="form-row">
              <label className="form-field">
                <span>Upload File (.csv / .json)</span>
                <input
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  onChange={handleFileUpload}
                  disabled={!canMutate || bulkSubmitting}
                />
              </label>
              <div className="form-field align-end">
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => {
                    setBulkMode("csv");
                    setBulkText(SAMPLE_CSV);
                  }}
                  disabled={!canMutate}
                >
                  Load Sample CSV
                </button>
              </div>
            </div>

            <label className="form-field">
              <span>{bulkMode.toUpperCase()} Payload</span>
              <textarea
                rows={5}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={
                  bulkMode === "csv"
                    ? "source_ref,sender_ref,receiver_ref,amount,currency,occurred_at"
                    : '[{"sourceRef":"...","senderRef":"...","receiverRef":"...","amount":100,"currency":"USD","occurredAt":"2026-12-18T10:00:00Z"}]'
                }
                disabled={!canMutate || bulkSubmitting}
              />
            </label>

            <button
              type="submit"
              className="primary-btn"
              disabled={!canMutate || bulkSubmitting || !bulkText.trim()}
            >
              {bulkSubmitting ? "Uploading..." : "Process Bulk Upload"}
            </button>
          </form>

          {bulkError && <div className="alert-banner error">{bulkError}</div>}

          {bulkResult && (
            <div className="result-box">
              <div className="result-box-head">
                <strong>Batch Outcome</strong>
                <small>
                  Total {bulkResult.summary.total} · Created {bulkResult.summary.created} ·
                  Deduplicated {bulkResult.summary.deduplicated} · Failed {bulkResult.summary.failed}
                </small>
              </div>
              <div className="bulk-results-list">
                {bulkResult.results.map((r) => (
                  <div key={`${r.row}-${r.sourceRef ?? "na"}`} className={`bulk-row ${r.status}`}>
                    <span>
                      Row {r.row} ({r.sourceRef ?? "—"})
                    </span>
                    <span>
                      {r.status.toUpperCase()}
                      {r.error ? `: ${r.error.message}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Create Account + Directory */}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">MONITORED ENTITIES</div>
            <h2>Accounts Directory ({accounts.length})</h2>
          </div>
        </div>

        {canMutate && (
          <form className="inline-account-form" onSubmit={handleCreateAccount}>
            <input
              required
              placeholder="External Ref (e.g. AC-71001)"
              value={extRef}
              onChange={(e) => setExtRef(e.target.value)}
            />
            <input
              required
              placeholder="Institution Ref"
              value={instRef}
              onChange={(e) => setInstRef(e.target.value)}
            />
            <input
              required
              placeholder="Display Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <input
              maxLength={2}
              placeholder="CC"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
              className="cc-input"
            />
            <button type="submit" className="primary-btn" disabled={accSubmitting}>
              {accSubmitting ? "Creating..." : "Create Account"}
            </button>
          </form>
        )}

        {accError && <div className="alert-banner error">{accError}</div>}
        {accSuccess && <div className="alert-banner info">{accSuccess}</div>}

        {accounts.length === 0 ? (
          <p className="empty-state">No accounts found in database.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>EXTERNAL REF</th>
                  <th>DISPLAY NAME</th>
                  <th>INSTITUTION</th>
                  <th>COUNTRY</th>
                  <th>STATUS</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {accounts.map((acc) => (
                  <tr key={acc.id} onClick={() => onSelectAccount(acc.id)}>
                    <td><strong>{acc.externalRef}</strong></td>
                    <td>{acc.displayName}</td>
                    <td>{acc.institutionRef}</td>
                    <td>{acc.countryCode ?? "—"}</td>
                    <td>
                      <span className={`status-pill ${acc.status === "monitored" ? "elevated" : "normal"}`}>
                        {acc.status.toUpperCase()}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="row-inspect-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount(acc.id);
                        }}
                      >
                        Profile
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
