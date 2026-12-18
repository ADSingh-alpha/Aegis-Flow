export type DataMode = "demo" | "api-next";

export interface DataSourceConfig {
  mode: DataMode;
  apiNextBaseUrl: string;
}

export function resolveDataSourceConfig(
  env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>,
): DataSourceConfig {
  const rawMode = (env.VITE_DATA_MODE ?? "").trim().toLowerCase();
  const mode: DataMode = rawMode === "api-next" ? "api-next" : "demo";

  const rawBaseUrl = (env.VITE_API_NEXT_BASE_URL ?? "/api-next").trim();
  const apiNextBaseUrl = (rawBaseUrl || "/api-next").replace(/\/+$/, "");

  return {
    mode,
    apiNextBaseUrl,
  };
}

export const dataSourceConfig = resolveDataSourceConfig();
