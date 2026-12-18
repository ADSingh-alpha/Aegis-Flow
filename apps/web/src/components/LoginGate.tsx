import { useEffect, useMemo, useState, type FormEvent } from "react";
import aegisLogo from "../assets/aegis-logo.jpg";
import type { Language } from "../i18n";
import { ApiNextError } from "../services/api-next";
import {
  completeGoogleLogin,
  getGoogleAuthUrl,
  login,
  type AuthUser,
} from "../services/auth";
import LoginThreeBackdrop from "./LoginThreeBackdrop";

const GOOGLE_OAUTH_STATE_KEY = "aegis_google_oauth_state";

export interface DemoSessionProfile {
  name: string;
  email: string;
}

interface LoginGateProps {
  language: Language;
  dataMode?: "demo" | "api-next";
  sessionExpiredNotice?: string | null;
  onAuthenticated: (user: AuthUser) => void;
  onDemoEnter?: (profile: DemoSessionProfile) => void;
  onEnableDemoFallback?: () => void;
}

type AuthTab = "signin" | "demo";

function evaluateKeyStrength(secret: string): {
  score: number;
  labelEn: string;
  labelHi: string;
  tone: "weak" | "fair" | "good" | "strong";
} {
  if (!secret) {
    return { score: 0, labelEn: "Weak", labelHi: "कमज़ोर", tone: "weak" };
  }
  let points = 0;
  if (secret.length >= 6) points += 1;
  if (secret.length >= 10) points += 1;
  if (/[A-Z]/.test(secret) && /[a-z]/.test(secret)) points += 1;
  if (/\d/.test(secret)) points += 1;
  if (/[^A-Za-z0-9]/.test(secret)) points += 1;

  if (points <= 1) return { score: 1, labelEn: "Weak", labelHi: "कमज़ोर", tone: "weak" };
  if (points === 2) return { score: 2, labelEn: "Fair", labelHi: "सामान्य", tone: "fair" };
  if (points === 3 || points === 4) return { score: 4, labelEn: "Good", labelHi: "अच्छा", tone: "good" };
  return { score: 5, labelEn: "Strong", labelHi: "मज़बूत", tone: "strong" };
}

export default function LoginGate({
  language,
  dataMode = "api-next",
  sessionExpiredNotice,
  onAuthenticated,
  onDemoEnter,
  onEnableDemoFallback,
}: LoginGateProps) {
  const isHi = language === "hi";
  const [activeTab, setActiveTab] = useState<AuthTab>(dataMode === "demo" ? "demo" : "signin");
  const [analystName, setAnalystName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedCharter, setAcceptedCharter] = useState(true);
  const [showCharterInfo, setShowCharterInfo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => evaluateKeyStrength(password), [password]);

  useEffect(() => {
    if (dataMode !== "api-next") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) return;

    const expectedState = window.sessionStorage.getItem(GOOGLE_OAUTH_STATE_KEY);
    window.sessionStorage.removeItem(GOOGLE_OAUTH_STATE_KEY);
    window.history.replaceState({}, document.title, window.location.pathname);

    if (!expectedState || expectedState !== state) {
      setError(
        isHi
          ? "अमान्य Google OAuth सत्र स्थिति।"
          : "Invalid or expired Google OAuth session state.",
      );
      return;
    }

    setGoogleLoading(true);
    setError(null);
    completeGoogleLogin(code, state)
      .then((res) => onAuthenticated(res.user))
      .catch((err) => {
        setError(
          err instanceof ApiNextError
            ? err.message
            : isHi
              ? "Google साइन-इन विफल रहा।"
              : "Google sign-in failed.",
        );
      })
      .finally(() => setGoogleLoading(false));
  }, [dataMode, isHi, onAuthenticated]);

  const handleGoogleSignIn = async () => {
    setError(null);
    if (!acceptedCharter) {
      setError(
        isHi
          ? "कृपया जारी रखने के लिए Aegis सलाहकार चार्टर स्वीकार करें।"
          : "Please agree to the Aegis Advisory Charter & Privacy Protocol.",
      );
      return;
    }

    if (dataMode === "demo") {
      onDemoEnter?.({
        name: analystName.trim() || "Google Analyst",
        email: email.trim() || "google.analyst@aegisflow.local",
      });
      return;
    }

    setGoogleLoading(true);
    try {
      const { authUrl, state } = await getGoogleAuthUrl();
      window.sessionStorage.setItem(GOOGLE_OAUTH_STATE_KEY, state);
      window.location.assign(authUrl);
    } catch (err) {
      setGoogleLoading(false);
      setError(
        err instanceof ApiNextError
          ? err.message
          : isHi
            ? "Google साइन-इन उपलब्ध नहीं है।"
            : "Google Sign-In is currently unavailable.",
      );
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!acceptedCharter) {
      setError(
        isHi
          ? "कृपया जारी रखने के लिए Aegis सलाहकार चार्टर स्वीकार करें।"
          : "Please agree to the Aegis Advisory Charter & Privacy Protocol.",
      );
      return;
    }

    if (activeTab === "demo") {
      const cleanName = analystName.trim() || "Risk Analyst";
      const cleanEmail = email.trim() || "analyst@aegisflow.local";
      if (password && password.length < 6) {
        setError(
          isHi
            ? "डेमो सुरक्षा कुंजी कम से कम 6 वर्णों की होनी चाहिए (या खाली छोड़ें)।"
            : "Workspace key must be at least 6 characters (or leave blank for instant demo).",
        );
        return;
      }
      setPassword("");
      if (onDemoEnter) {
        onDemoEnter({ name: cleanName, email: cleanEmail });
      } else {
        onEnableDemoFallback?.();
      }
      return;
    }

    // Sign In tab
    if (!email.trim() || !password) {
      setError(
        isHi
          ? "कार्य ईमेल और सुरक्षा कुंजी दोनों आवश्यक हैं।"
          : "Analyst email and security key are required.",
      );
      return;
    }

    if (dataMode === "demo") {
      const cleanEmail = email.trim();
      const derivedName =
        analystName.trim() || cleanEmail.split("@")[0].replace(/[._-]+/g, " ");
      setPassword("");
      onDemoEnter?.({ name: derivedName, email: cleanEmail });
      return;
    }

    setSubmitting(true);
    try {
      const result = await login(email.trim(), password);
      setPassword("");
      onAuthenticated(result.user);
    } catch (err) {
      if (err instanceof ApiNextError) {
        setError(err.message);
      } else {
        setError(isHi ? "प्रमाणीकरण विफल रहा।" : "Sign-in failed.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-portal-screen">
      <LoginThreeBackdrop />

      <header className="login-brand-bar">
        <img src={aegisLogo} alt="Aegis Flow logo" className="login-brand-logo" />
        <div className="login-brand-text">
          <strong>
            Aegis<span>Flow</span>
          </strong>
          <small>FINNET AI · MULE DETECTION CONSOLE</small>
        </div>
      </header>

      {dataMode === "api-next" && (
        <div className="login-mode-corner">
          <span className="mode-pill live">LIVE API-NEXT :4001</span>
        </div>
      )}

      <div className="login-portal-center">

        <section
          className="login-glass-card"
          aria-labelledby="aegis-login-title"
        >
          <h1 id="aegis-login-title" className="sr-only">
            {isHi ? "Aegis Flow लॉगिन" : "Aegis Flow Sign In"}
          </h1>

          {/* Top Segmented Pill Switcher matching reference layout */}
          <div className="login-tab-track" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "signin"}
              className={`login-tab-btn ${activeTab === "signin" ? "active" : ""}`}
              onClick={() => {
                setError(null);
                setActiveTab("signin");
              }}
            >
              {isHi ? "साइन इन" : "Sign In"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "demo"}
              className={`login-tab-btn ${activeTab === "demo" ? "active" : ""}`}
              onClick={() => {
                setError(null);
                setActiveTab("demo");
              }}
            >
              {isHi ? "डेमो कार्यक्षेत्र" : "Demo Access"}
            </button>
          </div>

          {sessionExpiredNotice && (
            <div className="api-banner warning" role="status">
              {sessionExpiredNotice}
            </div>
          )}

          <form className="login-card-form" onSubmit={handleSubmit}>
            {activeTab === "demo" && (
              <label className="login-field-group">
                <span className="login-field-label">
                  {isHi ? "विश्लेषक का नाम" : "Analyst Name"}
                </span>
                <div className="login-input-shell">
                  <span className="login-input-icon" aria-hidden="true">
                    <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <circle cx="10" cy="6.5" r="3.2" />
                      <path d="M4 16.5c0-2.8 2.7-4.5 6-4.5s6 1.7 6 4.5" strokeLinecap="round" />
                    </svg>
                  </span>
                  <input
                    type="text"
                    placeholder="Risk Analyst · FinNet Ops"
                    value={analystName}
                    onChange={(e) => setAnalystName(e.target.value)}
                    disabled={submitting}
                  />
                </div>
              </label>
            )}

            <label className="login-field-group">
              <span className="login-field-label">
                {isHi ? "कार्य ईमेल" : "Analyst Email"}
              </span>
              <div className="login-input-shell">
                <span className="login-input-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
                    <path d="m3.5 6 6.5 4.8L16.5 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="analyst@aegisflow.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  required={activeTab === "signin"}
                />
              </div>
            </label>

            <label className="login-field-group">
              <span className="login-field-label">
                {activeTab === "signin"
                  ? isHi
                    ? "सुरक्षा कुंजी / पासवर्ड"
                    : "Security Key"
                  : isHi
                    ? "सत्र कुंजी (वैकल्पिक)"
                    : "Workspace Security Key"}
              </span>
              <div className="login-input-shell">
                <span className="login-input-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <rect x="4" y="8.5" width="12" height="8" rx="2" />
                    <path d="M6.8 8.5V6.2a3.2 3.2 0 1 1 6.4 0v2.3" strokeLinecap="round" />
                  </svg>
                </span>
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete={activeTab === "signin" ? "current-password" : "new-password"}
                  placeholder={
                    activeTab === "signin"
                      ? isHi
                        ? "अपना पासवर्ड दर्ज करें (कम से कम 8 वर्ण)"
                        : "At least 8 characters"
                      : isHi
                        ? "डेमो सत्र कुंजी (वैकल्पिक)"
                        : "At least 8 characters (optional in demo)"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required={activeTab === "signin"}
                />
                <button
                  type="button"
                  className="login-eye-btn"
                  aria-label={showPassword ? "Hide security key" : "Show security key"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? (
                    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d="M3 3l14 14M8.6 8.8a2 2 0 0 0 2.6 2.6" strokeLinecap="round" />
                      <path d="M10 4.5c4.3 0 7.4 3.5 8 5.5-.4 1.3-1.6 3-3.4 4.2M6.2 6.3C4.1 7.4 2.6 9.1 2 10c.7 2 3.8 5.5 8 5.5 1.1 0 2.1-.2 3-.6" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d="M2 10c.9-2.7 4-5.5 8-5.5s7.1 2.8 8 5.5c-.9 2.7-4 5.5-8 5.5S2.9 12.7 2 10Z" />
                      <circle cx="10" cy="10" r="2.2" />
                    </svg>
                  )}
                </button>
              </div>
            </label>

            {/* 5-segment strength bar matching reference layout */}
            <div className="login-strength-row" aria-label="Security key strength">
              <div className="login-strength-bars">
                {[1, 2, 3, 4, 5].map((idx) => (
                  <span
                    key={idx}
                    className={`strength-seg ${idx <= strength.score ? `filled ${strength.tone}` : ""}`}
                  />
                ))}
              </div>
              <span className={`strength-label ${strength.tone}`}>
                {isHi ? strength.labelHi : strength.labelEn}
              </span>
            </div>

            <label className="login-charter-row">
              <input
                type="checkbox"
                checked={acceptedCharter}
                onChange={(e) => setAcceptedCharter(e.target.checked)}
              />
              <span>
                {isHi ? "मैं " : "I agree to the "}
                <button
                  type="button"
                  className="charter-link"
                  onClick={() => setShowCharterInfo((prev) => !prev)}
                >
                  {isHi ? "Aegis सलाहकार चार्टर" : "Aegis Advisory Charter"}
                </button>
                {isHi ? " और गोपनीयता प्रोटोकॉल से सहमत हूं" : " & Privacy Protocol"}
              </span>
            </label>

            {showCharterInfo && (
              <div className="login-charter-note" role="note">
                {dataMode === "api-next"
                  ? "API-Next enforces server-side RBAC (analyst, reviewer, admin). Accounts are provisioned only by authorized administrators; risk scores are advisory indicators and never freeze live bank accounts."
                  : "Demo Access opens the in-browser synthetic pitch simulation (SYNTHETIC DEMO DATA). No live customer data or banking credentials are used."}
              </div>
            )}

            {error && (
              <div className="api-banner error" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="login-gold-cta"
              disabled={submitting || googleLoading}
            >
              {submitting
                ? isHi
                  ? "सत्यापन हो रहा है..."
                  : "Authenticating..."
                : activeTab === "demo"
                  ? isHi
                    ? "Aegis कार्यक्षेत्र खोलें"
                    : "Launch Analyst Workspace"
                  : dataMode === "api-next"
                    ? isHi
                      ? "API-Next में साइन इन करें"
                      : "Sign In to Aegis Flow"
                    : isHi
                      ? "विश्लेषक सत्र प्रारंभ करें"
                      : "Enter Aegis Flow Console"}
            </button>

            <button
              type="button"
              className="login-google-btn"
              onClick={() => void handleGoogleSignIn()}
              disabled={submitting || googleLoading}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.29A7.12 7.12 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.93.46 3.77 1.29 5.38l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>{googleLoading ? (isHi ? "कनेक्ट हो रहा है..." : "Connecting...") : "Continue with Google"}</span>
            </button>

            {dataMode === "api-next" && activeTab === "signin" && onEnableDemoFallback && (
              <button
                type="button"
                className="login-secondary-link"
                onClick={onEnableDemoFallback}
                disabled={submitting}
              >
                {isHi ? "सिंथेटिक डेमो प्रीव्यू खोलें" : "Preview Synthetic Demo Fallback"}
              </button>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
