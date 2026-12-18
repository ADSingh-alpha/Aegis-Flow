import { clearAccessToken, requestApiNext, setAccessToken } from "./api-next";

export type UserRole = "analyst" | "reviewer" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoginResponse {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: AuthUser;
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  const response = await requestApiNext<LoginResponse>("/auth/login", {
    method: "POST",
    body: { email, password },
    skipAuth: true,
  });
  setAccessToken(response.accessToken);
  return response;
}

export interface GoogleAuthUrlResponse {
  authUrl: string;
  state: string;
}

export async function getGoogleAuthUrl(): Promise<GoogleAuthUrlResponse> {
  return requestApiNext<GoogleAuthUrlResponse>("/auth/google/url", {
    method: "GET",
    skipAuth: true,
  });
}

export async function completeGoogleLogin(code: string, state: string): Promise<LoginResponse> {
  const response = await requestApiNext<LoginResponse>("/auth/google/callback", {
    method: "POST",
    body: { code, state },
    skipAuth: true,
  });
  setAccessToken(response.accessToken);
  return response;
}

export async function getCurrentUser(): Promise<AuthUser> {
  const response = await requestApiNext<{ user: AuthUser }>("/auth/me");
  return response.user;
}

export async function logout(): Promise<void> {
  try {
    await requestApiNext<{ status: string }>("/auth/logout", {
      method: "POST",
    });
  } finally {
    clearAccessToken();
  }
}

export async function listUsers(): Promise<AuthUser[]> {
  const response = await requestApiNext<{ users: AuthUser[] }>("/users");
  return response.users;
}
