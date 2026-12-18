export type DesignCode = "ec2" | "bs8110" | "aci318" | "custom";
export type DocumentRole =
  | "ga_drawing"
  | "detail_sheet"
  | "calc_pack"
  | "schedule_bbs"
  | "boq"
  | "bim_ifc"
  | "general_notes";
export type IssueSeverity = "critical" | "warning" | "info";
export type ReviewStatus = "open" | "fixed" | "false_positive" | "waived";

export interface BoundingBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SourcePointer {
  document_id: string;
  filename: string;
  doc_role: DocumentRole;
  page: number;
  bbox: BoundingBox | null;
  sheet_ref: string | null;
  raw_snippet: string;
  extraction_mode: string;
  confidence: number;
}

export interface EvidenceItem {
  label: string;
  field_name: string;
  value: number | string;
  unit: string;
  source: SourcePointer;
}

export interface CalculationTrace {
  rule_id: string;
  code: DesignCode;
  clause: string;
  formula: string;
  inputs: Record<string, number | string>;
  actual_value: number | string;
  threshold_value: number | string;
  unit: string;
  passed: boolean;
}

export interface ReviewDecision {
  status: ReviewStatus;
  reviewer_name: string | null;
  rationale: string | null;
  updated_at: string;
}

export interface AuditIssue {
  issue_id: string;
  fingerprint: string;
  member_id: string | null;
  storey: string | null;
  category: string;
  severity: IssueSeverity;
  rule_id: string;
  title: string;
  explanation: string;
  evidence: EvidenceItem[];
  calculation_trace: CalculationTrace | null;
  decision: ReviewDecision;
}

export interface AuditReport {
  project_id: string;
  project_name: string;
  revision_id: string;
  revision_label: string;
  design_code: DesignCode;
  share_token: string | null;
  counts: {
    total_members: number;
    total_documents: number;
    critical: number;
    warning: number;
    info: number;
    open_count: number;
    resolved_or_waived: number;
  };
  issues: AuditIssue[];
  revision_diff: {
    base_revision_id: string;
    target_revision_id: string;
    resolved_fingerprints: string[];
    new_regression_fingerprints: string[];
    persistent_fingerprints: string[];
  } | null;
  generated_at: string;
}

export interface CanonicalMember {
  member_id: string;
  aliases: string[];
  member_type: string;
  storey: string | null;
  grid_ref: string | null;
  assertions: Array<{
    assertion_id: string;
    raw_member_label: string;
    geometry: Record<string, number | null>;
    reinforcement: Record<string, unknown>;
    material: Record<string, unknown>;
    source: SourcePointer;
  }>;
  manual_overrides: Record<string, unknown>;
}

export interface BuildingGraph {
  project_id: string;
  revision_id: string;
  revision_label: string;
  design_code: DesignCode;
  storeys_ordered: string[];
  documents: Array<{
    document_id: string;
    filename: string;
    file_ext: string;
    doc_role: DocumentRole;
    page_count: number;
  }>;
  members: Record<string, CanonicalMember>;
}

export interface ProjectSummary {
  id: string;
  name: string;
  design_code: DesignCode;
  share_token: string;
  custom_rules_yaml: string;
  revisions: Array<{
    id: string;
    label: string;
    design_code: DesignCode;
    has_report: boolean;
    documents: Array<{
      id: string;
      filename: string;
      file_ext: string;
      doc_role: DocumentRole;
      page_count: number;
    }>;
  }>;
}

const API_BASE = import.meta.env.VITE_API_BASE ?? "";

function resolveApiUrl(path: string): string {
  if (API_BASE) return `${API_BASE}${path}`;
  const clean = path.replace(/^\//, "");
  return new URL(clean, window.location.origin + window.location.pathname).toString();
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), init);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const datumApi = {
  listProjects: () => apiFetch<ProjectSummary[]>("/api/projects"),
  getProject: (id: string) => apiFetch<ProjectSummary>(`/api/projects/${id}`),
  getSharedProject: (token: string) => apiFetch<ProjectSummary>(`/api/share/${token}`),
  createProject: (name: string, design_code: DesignCode) =>
    apiFetch<ProjectSummary>("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, design_code }),
    }),
  createDemoProject: () =>
    apiFetch<{ project_id: string; latest_revision_id: string; share_token: string }>(
      "/api/projects/demo",
      { method: "POST" }
    ),
  uploadRevision: (
    projectId: string,
    label: string,
    designCode: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => {
    const fd = new FormData();
    fd.append("label", label);
    fd.append("design_code", designCode);
    fd.append("doc_roles_json", JSON.stringify(roles));
    fd.append("auto_audit", "true");
    files.forEach((f) => fd.append("files", f));
    return apiFetch<{ revision_id: string; job_id: string }>(
      `/api/projects/${projectId}/revisions`,
      { method: "POST", body: fd }
    );
  },
  getJob: (jobId: string) =>
    apiFetch<{ status: string; progress: number; message: string }>(`/api/audits/${jobId}`),
  getReport: (revisionId: string) =>
    apiFetch<{ report: AuditReport; graph: BuildingGraph }>(
      `/api/revisions/${revisionId}/report`
    ),
  updateDecision: (
    revisionId: string,
    issueId: string,
    status: ReviewStatus,
    rationale: string,
    reviewerName: string
  ) =>
    apiFetch<AuditReport>(`/api/revisions/${revisionId}/issues/${issueId}/decision`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status,
        rationale: rationale || null,
        reviewer_name: reviewerName || null,
      }),
    }),
  mergeMembers: (revisionId: string, source_member_id: string, target_member_id: string) =>
    apiFetch<{ report: AuditReport; graph: BuildingGraph }>(
      `/api/revisions/${revisionId}/members/merge`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_member_id, target_member_id }),
      }
    ),
  switchProfile: (revisionId: string, design_code: DesignCode, custom_rules_yaml?: string) =>
    apiFetch<AuditReport>(`/api/revisions/${revisionId}/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ design_code, custom_rules_yaml }),
    }),
  testCustomRules: (revisionId: string, yaml_text: string) =>
    apiFetch<{ valid: boolean; matches: number; issues: AuditIssue[] }>(
      `/api/revisions/${revisionId}/rules/test`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml_text }),
      }
    ),
  documentFileUrl: (documentId: string) => resolveApiUrl(`/api/documents/${documentId}/file`),
  exportUrl: (revisionId: string, fmt: "pdf" | "csv" | "json" | "sarif") =>
    resolveApiUrl(`/api/revisions/${revisionId}/export/${fmt}`),
};
