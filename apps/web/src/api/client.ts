import type {
  AccountProfileResponse,
  AccountRecord,
  AlertDetailResponse,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
  AuditEventRecord,
  AuthenticatedUser,
  BulkIngestResponse,
  CaseDisposition,
  CaseNoteRecord,
  CaseRecord,
  CaseStatus,
  EnrichedAlertItem,
  EnrichedCaseItem,
  IngestSingleResponse,
  LoginResponse,
  OverviewSummary,
  PaginatedResponse,
} from "./types";

const TOKEN_STORAGE_KEY = "aegis-flow-auth-token";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export function getStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    contentType?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = options.token ?? getStoredToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let bodyPayload: BodyInit | undefined;
  if (options.body !== undefined) {
    if (typeof options.body === "string") {
      headers["Content-Type"] = options.contentType ?? "text/csv";
      bodyPayload = options.body;
    } else {
      headers["Content-Type"] = options.contentType ?? "application/json";
      bodyPayload = JSON.stringify(options.body);
    }
  }

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: bodyPayload,
  });

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  if (!response.ok) {
    const errObj = parsed.error as Record<string, unknown> | undefined;
    throw new ApiClientError(
      response.status,
      String(errObj?.code ?? "HTTP_ERROR"),
      String(errObj?.message ?? `Request failed with status ${response.status}`),
      errObj?.details,
    );
  }

  return parsed as T;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).length > 0) {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export const apiClient = {
  login(email: string, password: string): Promise<LoginResponse> {
    return apiRequest<LoginResponse>("/api/auth/login", {
      method: "POST",
      token: null,
      body: { email, password },
    });
  },

  me(token?: string): Promise<{ user: AuthenticatedUser }> {
    return apiRequest<{ user: AuthenticatedUser }>("/api/auth/me", { token });
  },

  listUsers(): Promise<{ items: AuthenticatedUser[] }> {
    return apiRequest<{ items: AuthenticatedUser[] }>("/api/users");
  },

  getOverview(): Promise<OverviewSummary> {
    return apiRequest<OverviewSummary>("/api/overview");
  },

  listAccounts(params: {
    status?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<PaginatedResponse<AccountRecord>> {
    return apiRequest<PaginatedResponse<AccountRecord>>(
      `/api/accounts${buildQuery(params)}`,
    );
  },

  createAccount(payload: {
    externalRef: string;
    institutionRef: string;
    displayName: string;
    countryCode?: string | null;
    status?: "active" | "monitored";
  }): Promise<{ account: AccountRecord }> {
    return apiRequest<{ account: AccountRecord }>("/api/accounts", {
      method: "POST",
      body: payload,
    });
  },

  getAccountProfile(id: string): Promise<AccountProfileResponse> {
    return apiRequest<AccountProfileResponse>(`/api/accounts/${id}`);
  },

  ingestTransaction(payload: {
    sourceRef: string;
    senderRef: string;
    receiverRef: string;
    amount: string | number;
    currency: string;
    occurredAt: string;
    channel?: string;
  }): Promise<IngestSingleResponse> {
    return apiRequest<IngestSingleResponse>("/api/transactions", {
      method: "POST",
      body: payload,
    });
  },

  ingestBulkCsv(csv: string): Promise<BulkIngestResponse> {
    return apiRequest<BulkIngestResponse>("/api/transactions/bulk", {
      method: "POST",
      body: csv,
      contentType: "text/csv",
    });
  },

  ingestBulkJson(transactions: unknown[]): Promise<BulkIngestResponse> {
    return apiRequest<BulkIngestResponse>("/api/transactions/bulk", {
      method: "POST",
      body: { transactions },
    });
  },

  listAlerts(params: {
    status?: AlertStatus;
    severity?: AlertSeverity;
    search?: string;
    sortBy?: "created_at" | "severity" | "associated_amount" | "risk_score";
    sortOrder?: "asc" | "desc";
    limit?: number;
    offset?: number;
  } = {}): Promise<PaginatedResponse<EnrichedAlertItem>> {
    return apiRequest<PaginatedResponse<EnrichedAlertItem>>(
      `/api/alerts${buildQuery(params)}`,
    );
  },

  getAlertDetail(id: string): Promise<AlertDetailResponse> {
    return apiRequest<AlertDetailResponse>(`/api/alerts/${id}`);
  },

  updateAlertStatus(
    id: string,
    payload: { status: AlertStatus; reason?: string },
  ): Promise<{ alert: AlertRecord }> {
    return apiRequest<{ alert: AlertRecord }>(`/api/alerts/${id}`, {
      method: "PATCH",
      body: payload,
    });
  },

  listCases(params: {
    status?: CaseStatus;
    limit?: number;
    offset?: number;
  } = {}): Promise<PaginatedResponse<EnrichedCaseItem>> {
    return apiRequest<PaginatedResponse<EnrichedCaseItem>>(
      `/api/cases${buildQuery(params)}`,
    );
  },

  createCase(payload: {
    alertId: string;
    assigneeId?: string | null;
    initialNote?: string;
  }): Promise<{ case: CaseRecord; notes: CaseNoteRecord[] }> {
    return apiRequest<{ case: CaseRecord; notes: CaseNoteRecord[] }>("/api/cases", {
      method: "POST",
      body: payload,
    });
  },

  updateCase(
    id: string,
    payload: {
      assigneeId?: string | null;
      status?: CaseStatus;
      disposition?: CaseDisposition;
      reason?: string;
    },
  ): Promise<{ case: CaseRecord }> {
    return apiRequest<{ case: CaseRecord }>(`/api/cases/${id}`, {
      method: "PATCH",
      body: payload,
    });
  },

  addCaseNote(id: string, note: string): Promise<{ note: CaseNoteRecord }> {
    return apiRequest<{ note: CaseNoteRecord }>(`/api/cases/${id}/notes`, {
      method: "POST",
      body: { note },
    });
  },

  listAuditEvents(params: {
    entity?: string;
    action?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<PaginatedResponse<AuditEventRecord>> {
    return apiRequest<PaginatedResponse<AuditEventRecord>>(
      `/api/audit-events${buildQuery(params)}`,
    );
  },
};
