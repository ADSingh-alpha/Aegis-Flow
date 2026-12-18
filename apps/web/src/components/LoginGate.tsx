import { useState, type FormEvent } from "react";
import type { Language } from "../i18n";
import { login, type AuthUser } from "../services/auth";
import { ApiNextError } from "../services/api-next";

interface LoginGateProps {
  language: Language;
  sessionExpiredNotice?: string | null;
  onAuthenticated: (user: AuthUser) => void;
  onEnableDemoFallback?: () => void;
}

export default function LoginGate({
  language,
  sessionExpiredNotice,
  onAuthenticated,
  onEnableDemoFallback,
}: LoginGateProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isHi = language === "hi";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError(isHi ? "ईमेल और पासवर्ड दोनों दर्ज करें।" : "Email and password are required.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await login(email.trim(), password);
      setPassword("");
      onAuthenticated(result.user);
    } catch (err) {
      if (err instanceof ApiNextError) {
        setError(err.message);
      } else {
        setError(isHi ? "साइन-इन विफल रहा।" : "Sign-in failed.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel live-auth-panel" aria-labelledby="api-next-login-title">
      <div className="panel-heading">
        <div>
          <div className="section-kicker">API-NEXT · POSTGRESQL AUTHENTICATION</div>
          <h2 id="api-next-login-title">
            {isHi ? "विश्लेषक साइन-इन आवश्यक है" : "Analyst Authentication Required"}
          </h2>
        </div>
        <span className="mode-pill live">LIVE BACKEND :4001</span>
      </div>

      {sessionExpiredNotice && (
        <div className="api-banner warning" role="status">
          {sessionExpiredNotice}
        </div>
      )}

      <p className="live-muted-note">
        {isHi
          ? "लाइव डेटाबेस अलर्ट, लेनदेन, केस और नेटवर्क ग्राफ़ देखने के लिए अपने अधिकृत Aegis Flow खाते से साइन इन करें।"
          : "Sign in with your authorized Aegis Flow analyst, reviewer, or administrator credentials to access PostgreSQL-backed monitoring data."}
      </p>

      <form className="live-auth-form" onSubmit={handleSubmit}>
        <label className="live-field">
          <span>{isHi ? "कार्य ईमेल" : "Work Email"}</span>
          <input
            type="email"
            autoComplete="username"
            placeholder="analyst@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            required
          />
        </label>

        <label className="live-field">
          <span>{isHi ? "पासवर्ड" : "Password"}</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
            required
          />
        </label>

        {error && (
          <div className="api-banner error" role="alert">
            {error}
          </div>
        )}

        <div className="live-auth-actions">
          <button type="submit" className="demo-btn normal active" disabled={submitting}>
            {submitting
              ? isHi
                ? "सत्यापन हो रहा है..."
                : "Signing in..."
              : isHi
                ? "साइन इन करें"
                : "Sign In to API-Next"}
          </button>

          {onEnableDemoFallback && (
            <button
              type="button"
              className="outline-button"
              onClick={onEnableDemoFallback}
              disabled={submitting}
            >
              {isHi ? "सिंथेटिक डेमो देखें" : "Preview Synthetic Demo Fallback"}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
