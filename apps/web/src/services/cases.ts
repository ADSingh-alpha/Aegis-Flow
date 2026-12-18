import { requestApiNext } from "./api-next";
import type { UserRole } from "./auth";

export type CaseStatus = "needs_review" | "investigating" | "resolved" | "dismissed";

export interface ApiCase {
  id: string;
  alertId: string;
  alertCode: string;
  assignedTo: string | null;
  assignedToEmail: string | null;
  status: CaseStatus;
  disposition: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface ApiCaseNote {
  id: string;
  caseId: string;
  authorId: string;
  authorEmail: string;
  authorRole: UserRole;
  note: string;
  createdAt: string;
}

export interface ListCasesParams {
  status?: CaseStatus;
  assignedTo?: string;
  alertId?: string;
  limit?: number;
  offset?: number;
}

export interface ListCasesResponse {
  cases: ApiCase[];
  limit: number;
  offset: number;
}

export interface AuditEventItem {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  occurredAt: string;
}

export async function fetchCases(params: ListCasesParams = {}): Promise<ListCasesResponse> {
  return requestApiNext<ListCasesResponse>("/cases", {
    query: {
      status: params.status,
      assignedTo: params.assignedTo,
      alertId: params.alertId,
      limit: params.limit,
      offset: params.offset,
    },
  });
}

export async function fetchCaseById(caseId: string): Promise<ApiCase> {
  const response = await requestApiNext<{ case: ApiCase }>(`/cases/${encodeURIComponent(caseId)}`);
  return response.case;
}

export async function createCase(input: {
  alertId: string;
  assignedTo?: string;
  note?: string;
}): Promise<ApiCase> {
  const response = await requestApiNext<{ case: ApiCase }>("/cases", {
    method: "POST",
    body: input,
  });
  return response.case;
}

export async function updateCaseStatus(
  caseId: string,
  input: {
    status: CaseStatus;
    disposition?: string;
    reason?: string;
  },
): Promise<ApiCase> {
  const response = await requestApiNext<{ case: ApiCase }>(
    `/cases/${encodeURIComponent(caseId)}/status`,
    {
      method: "PATCH",
      body: input,
    },
  );
  return response.case;
}

export async function assignCase(
  caseId: string,
  input: {
    assignedTo: string;
    reason?: string;
  },
): Promise<ApiCase> {
  const response = await requestApiNext<{ case: ApiCase }>(
    `/cases/${encodeURIComponent(caseId)}/assign`,
    {
      method: "PATCH",
      body: input,
    },
  );
  return response.case;
}

export async function fetchCaseNotes(caseId: string): Promise<ApiCaseNote[]> {
  const response = await requestApiNext<{ notes: ApiCaseNote[] }>(
    `/cases/${encodeURIComponent(caseId)}/notes`,
  );
  return response.notes;
}

export async function addCaseNote(caseId: string, note: string): Promise<ApiCaseNote> {
  const response = await requestApiNext<{ note: ApiCaseNote }>(
    `/cases/${encodeURIComponent(caseId)}/notes`,
    {
      method: "POST",
      body: { note },
    },
  );
  return response.note;
}

export async function fetchAuditEvents(params: {
  entityType?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ auditEvents: AuditEventItem[]; limit: number; offset: number }> {
  return requestApiNext("/audit-events", {
    query: {
      entityType: params.entityType,
      limit: params.limit,
      offset: params.offset,
    },
  });
}
