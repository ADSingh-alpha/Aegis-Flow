import { requestApiNext } from "./api-next";

export interface OverviewResponse {
  transactionsPerSecond: number;
  alertsToday: number;
  accountsUnderReview: number;
  estimatedExposure: number;
  networkStatus: "operational" | "degraded";
  asOf: string;
}

export interface HealthResponse {
  status: string;
  mode: string;
  service: string;
}

export interface ReadinessResponse {
  status: "ready" | "not_ready";
  database: "connected" | "disconnected";
}

export async function fetchOverview(): Promise<OverviewResponse> {
  return requestApiNext<OverviewResponse>("/overview");
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestApiNext<HealthResponse>("/health", { skipAuth: true });
}

export async function fetchReadiness(): Promise<ReadinessResponse> {
  return requestApiNext<ReadinessResponse>("/ready", { skipAuth: true });
}
