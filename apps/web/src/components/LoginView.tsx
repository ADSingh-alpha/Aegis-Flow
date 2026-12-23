import { useState, type FormEvent } from "react";
import aegisLogo from "../assets/aegis-logo.jpg";
import { ApiClientError, apiClient } from "../api/client";
import type { LoginResponse } from "../api/types";

interface LoginViewProps {
  onSuccess: (session: LoginResponse) => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [email, setEmail] = useState("analyst@aegisflow.local");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await apiClient.login(email.trim(), password);
      onSuccess(session);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Unable to reach authentication service.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-shell login-shell">
      <div className="login-card panel">
        <div className="login-brand">
          <img src={aegisLogo} alt="Aegis Flow logo" className="brand-logo" />
          <div>
            <div className="section-kicker">AUTHENTICATED WORKSPACE</div>
            <h1>
              Aegis<span>Flow</span> Monitoring
            </h1>
          </div>
        </div>

        <p className="login-subtitle">
          Sign in to access persisted transaction monitoring, explainable risk assessments,
          analyst casework, and the append-only audit trail.
        </p>

        {error && (
          <div className="alert-banner error" role="alert">
            {error}
          </div>
        )}

        <form className="login-form" onSubmit={handleSubmit}>
          <label className="form-field">
            <span>Email</span>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="analyst@aegisflow.local"
            />
          </label>

          <label className="form-field">
            <span>Password</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter workspace password"
            />
          </label>

          <button type="submit" className="primary-btn" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <div className="login-hint">
          <div className="section-kicker">SEEDED LOCAL ROLES</div>
          <ul>
            <li><code>admin@aegisflow.local</code> (admin)</li>
            <li><code>analyst@aegisflow.local</code> (analyst)</li>
            <li><code>viewer@aegisflow.local</code> (viewer · read-only)</li>
          </ul>
          <small>
            Use the password configured via <code>SEED_DEV_PASSWORD</code> (default local seed:
            <code> AegisDev!2026</code>).
          </small>
        </div>
      </div>
    </div>
  );
}
