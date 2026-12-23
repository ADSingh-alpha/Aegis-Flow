import { useEffect, useState } from "react";
import { ApiClientError, apiClient } from "../api/client";
import type { AccountProfileResponse } from "../api/types";

interface AccountProfileDrawerProps {
  accountId: string;
  onClose: () => void;
}

export function AccountProfileDrawer({ accountId, onClose }: AccountProfileDrawerProps) {
  const [profile, setProfile] = useState<AccountProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiClient
      .getAccountProfile(accountId)
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiClientError ? err.message : "Failed to load account profile");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return (
    <div className="drawer-backdrop" onClick={onClose} role="presentation">
      <aside
        aria-labelledby="account-profile-title"
        aria-modal="true"
        className="inspector-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
      >
        <div className="drawer-header">
          <div>
            <div className="section-kicker">ACCOUNT PROFILE</div>
            <h2 id="account-profile-title">
              {profile?.account.displayName ?? "Account Details"}
            </h2>
            {profile && (
              <p className="drawer-subtitle">
                {profile.account.externalRef} · {profile.account.institutionRef}
              </p>
            )}
          </div>
          <button className="modal-close" aria-label="Close" onClick={onClose} type="button">
            ×
          </button>
        </div>

        {loading && <div className="alert-banner info">Loading account profile...</div>}
        {error && <div className="alert-banner error">{error}</div>}

        {profile && (
          <div className="inspector-body">
            <dl className="detail-list">
              <div>
                <dt>Status</dt>
                <dd>{profile.account.status.toUpperCase()}</dd>
              </div>
              <div>
                <dt>Country</dt>
                <dd>{profile.account.countryCode ?? "—"}</dd>
              </div>
              <div>
                <dt>Transactions</dt>
                <dd>{profile.transactions.length}</dd>
              </div>
              <div>
                <dt>Assessments</dt>
                <dd>{profile.riskAssessments.length}</dd>
              </div>
            </dl>

            <section className="inspector-section">
              <div className="section-kicker">RECENT RISK ASSESSMENTS</div>
              {profile.riskAssessments.length === 0 ? (
                <p className="muted-copy">No risk assessments recorded yet.</p>
              ) : (
                <div className="assessment-mini-list">
                  {profile.riskAssessments.slice(0, 5).map((ra) => (
                    <div key={ra.id} className="assessment-mini-item">
                      <span>
                        Score <strong>{ra.score}</strong> ({ra.level}) · {ra.ruleVersion}
                      </span>
                      <small>{ra.reasons[0] ?? "Evaluated"}</small>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="inspector-section">
              <div className="section-kicker">RECENT TRANSACTIONS</div>
              {profile.transactions.length === 0 ? (
                <p className="muted-copy">No transactions recorded yet.</p>
              ) : (
                <div className="mini-tx-list">
                  {profile.transactions.slice(0, 10).map((tx) => (
                    <div key={tx.id} className="mini-tx-row">
                      <span>
                        <strong>{tx.sourceRef}</strong> ·{" "}
                        {tx.senderId === accountId ? "OUTFLOW" : "INFLOW"}
                      </span>
                      <span>
                        {tx.amount} {tx.currency}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
