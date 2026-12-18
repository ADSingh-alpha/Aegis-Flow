import type { GoogleOAuthConfig } from "../config.js";

export interface VerifiedGoogleIdentity {
  email: string;
  name?: string;
  sub: string;
}

const VALID_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export function buildGoogleAuthUrl(config: GoogleOAuthConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function verifyGoogleAuthCode(
  code: string,
  config: GoogleOAuthConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<VerifiedGoogleIdentity> {
  const tokenResponse = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });

  if (!tokenResponse.ok) {
    throw new Error("Google token exchange failed");
  }

  const tokenData = (await tokenResponse.json()) as { id_token?: unknown };
  if (typeof tokenData.id_token !== "string" || !tokenData.id_token) {
    throw new Error("Missing Google ID token");
  }

  const infoResponse = await fetchImpl(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenData.id_token)}`,
  );
  if (!infoResponse.ok) {
    throw new Error("Google ID token verification failed");
  }

  const info = (await infoResponse.json()) as {
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: string | boolean;
    exp?: string | number;
    name?: string;
  };

  if (info.aud !== config.clientId) {
    throw new Error("Google token audience mismatch");
  }
  if (!info.iss || !VALID_ISSUERS.has(info.iss)) {
    throw new Error("Google token issuer invalid");
  }
  const emailVerified = info.email_verified === true || info.email_verified === "true";
  if (!emailVerified || typeof info.email !== "string" || !info.email.trim()) {
    throw new Error("Google email is not verified");
  }
  const expSeconds = Number(info.exp);
  if (!Number.isFinite(expSeconds) || expSeconds * 1000 <= Date.now()) {
    throw new Error("Google ID token expired");
  }
  if (typeof info.sub !== "string" || !info.sub.trim()) {
    throw new Error("Missing Google subject identifier");
  }

  return {
    email: info.email.trim().toLowerCase(),
    name: typeof info.name === "string" ? info.name.trim() : undefined,
    sub: info.sub.trim(),
  };
}
