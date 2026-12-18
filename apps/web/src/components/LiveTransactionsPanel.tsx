import { useState, type FormEvent } from "react";
import type { Language } from "../i18n";
import { ApiNextError } from "../services/api-next";
import {
  ingestTransaction,
  type ApiTransaction,
  type IngestTransactionResponse,
} from "../services/transactions";

interface LiveTransactionsPanelProps {
  transactions: ApiTransaction[];
  loading: boolean;
  error: string | null;
  accountFilter: string;
  currencyFilter: string;
  language: Language;
  onChangeFilters: (next: { account: string; currency: string }) => void;
  onRefresh: () => void;
  onIngested: () => Promise<void>;
  onSelectAccount: (accountRef: string) => void;
}

export default function LiveTransactionsPanel({
  transactions,
  loading,
  error,
  accountFilter,
  currencyFilter,
  language,
  onChangeFilters,
  onRefresh,
  onIngested,
  onSelectAccount,
}: LiveTransactionsPanelProps) {
  const isHi = language === "hi";

  const [sourceEventId, setSourceEventId] = useState(`EVT-${Date.now()}`);
  const [senderAccount, setSenderAccount] = useState("AC-10482");
  const [receiverAccount, setReceiverAccount] = useState("AC-29017");
  const [amount, setAmount] = useState("4500");
  const [currency, setCurrency] = useState("USD");
  const [occurredAt, setOccurredAt] = useState(() => new Date().toISOString().slice(0, 16));

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<IngestTransactionResponse | null>(null);

  const handleIngest = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setLastResult(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setSubmitError("Amount must be a positive finite number.");
      return;
    }
    if (senderAccount.trim() === receiverAccount.trim()) {
      setSubmitError("Sender and receiver accounts must be different.");
      return;
    }

    const parsedDate = Date.parse(occurredAt);
    if (Number.isNaN(parsedDate)) {
      setSubmitError("Valid occurred_at timestamp is required.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await ingestTransaction({
        source_event_id: sourceEventId.trim(),
        sender_account: senderAccount.trim(),
        receiver_account: receiverAccount.trim(),
        amount: parsedAmount,
        currency: currency.trim().toUpperCase(),
        occurred_at: new Date(parsedDate).toISOString(),
      });
      setLastResult(response);
      await onIngested();
    } catch (err) {
      if (err instanceof ApiNextError) {
        setSubmitError(err.message);
      } else {
        setSubmitError("Failed to ingest transaction.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="insight-grid expanded">
      <div className="panel feed-panel">
        <div className="alerts-heading">
          <div>
            <div className="section-kicker">API-NEXT · IDEMPOTENT TRANSACTION MONITOR</div>
            <h2>
              {isHi
                ? "पर्सिस्टेड लेनदेन और सलाहकार जांच"
                : "Persisted Transactions & Idempotent Ingestion"}
            </h2>
          </div>
          <div className="alerts-actions-right">
            <label className="search-field">
              <span>⌕</span>
              <input
                aria-label="Filter by account ref"
                placeholder="Account ref (e.g. AC-29017)"
                value={accountFilter}
                onChange={(e) => onChangeFilters({ account: e.target.value, currency: currencyFilter })}
              />
            </label>
            <select
              aria-label="Filter currency"
              className="live-select"
              value={currencyFilter}
              onChange={(e) => onChangeFilters({ account: accountFilter, currency: e.target.value })}
            >
              <option value="">All currencies</option>
              <option value="USD">USD</option>
              <option value="INR">INR</option>
              <option value="EUR">EUR</option>
            </select>
            <button type="button" className="outline-button" onClick={onRefresh} disabled={loading}>
              {loading ? "..." : "Refresh"}
            </button>
          </div>
        </div>

        <form className="ingest-form" onSubmit={handleIngest}>
          <div className="ingest-grid">
            <label className="live-field">
              <span>Source Event ID</span>
              <input
                value={sourceEventId}
                onChange={(e) => setSourceEventId(e.target.value)}
                required
              />
            </label>
            <label className="live-field">
              <span>Sender Account</span>
              <input
                value={senderAccount}
                onChange={(e) => setSenderAccount(e.target.value)}
                required
              />
            </label>
            <label className="live-field">
              <span>Receiver Account</span>
              <input
                value={receiverAccount}
                onChange={(e) => setReceiverAccount(e.target.value)}
                required
              />
            </label>
            <label className="live-field">
              <span>Amount</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </label>
            <label className="live-field">
              <span>Currency (ISO)</span>
              <input
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                required
              />
            </label>
            <label className="live-field">
              <span>Occurred At</span>
              <input
                type="datetime-local"
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                required
              />
            </label>
          </div>

          <div className="ingest-actions">
            <button type="submit" className="demo-btn normal active" disabled={submitting}>
              {submitting ? "Submitting..." : "Ingest Transaction"}
            </button>
            <button
              type="button"
              className="outline-button"
              onClick={() => setSourceEventId(`EVT-${Date.now()}`)}
              disabled={submitting}
            >
              New Event ID
            </button>
          </div>

          {submitError && (
            <div className="api-banner error" role="alert">
              {submitError}
            </div>
          )}

          {lastResult && (
            <div
              className={`api-banner ${lastResult.duplicate ? "warning" : "success"}`}
              role="status"
            >
              <div>
                <strong>
                  {lastResult.duplicate
                    ? `Duplicate event ignored (idempotent): ${lastResult.transaction.sourceEventId}`
                    : `Transaction persisted: ${lastResult.transaction.sourceEventId}`}
                </strong>
                {!lastResult.duplicate && lastResult.assessments.length > 0 && (
                  <div className="live-subtext">
                    Advisory Risk Assessments:{" "}
                    {lastResult.assessments
                      .map((a) => `${a.accountRef}: ${a.riskScore}/100 (${a.riskCategory})`)
                      .join(" · ")}
                  </div>
                )}
              </div>
            </div>
          )}
        </form>

        {error && (
          <div className="api-banner error" role="alert">
            <span>{error}</span>
            <button type="button" className="row-inspect-btn" onClick={onRefresh}>
              Retry
            </button>
          </div>
        )}

        {loading && transactions.length === 0 ? (
          <div className="live-state-box">Loading persisted transactions...</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Source Event ID</th>
                  <th>Sender</th>
                  <th>Receiver</th>
                  <th>Amount</th>
                  <th>Occurred At</th>
                  <th>Ingested At</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td>
                      <strong>{tx.sourceEventId}</strong>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link-inline-btn"
                        onClick={() => onSelectAccount(tx.sourceAccountRef)}
                      >
                        {tx.sourceAccountRef}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link-inline-btn"
                        onClick={() => onSelectAccount(tx.destinationAccountRef)}
                      >
                        {tx.destinationAccountRef}
                      </button>
                    </td>
                    <td className="amount-cell">
                      {tx.currency} {tx.amount.toLocaleString()}
                    </td>
                    <td className="time-cell">{new Date(tx.occurredAt).toLocaleString()}</td>
                    <td className="time-cell">{new Date(tx.ingestedAt).toLocaleString()}</td>
                  </tr>
                ))}
                {transactions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty-state">
                      No transactions match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
