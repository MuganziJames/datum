import { localEngine } from "./localEngine";
import type {
  ApiConnectionMode,
  AuditIssue,
  AuditReport,
  BuildingGraph,
  DesignCode,
  DocumentRole,
  DocumentSpansResponse,
  ProjectSummary,
  ReviewStatus,
} from "./types";

export * from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");

let connectionMode: ApiConnectionMode = "live";
const modeListeners = new Set<(mode: ApiConnectionMode) => void>();

export function getConnectionMode(): ApiConnectionMode {
  return connectionMode;
}

export function subscribeConnectionMode(listener: (mode: ApiConnectionMode) => void): () => void {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

function setConnectionMode(next: ApiConnectionMode) {
  if (connectionMode !== next) {
    connectionMode = next;
    modeListeners.forEach((fn) => fn(next));
  }
}

function resolveApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (API_BASE) return `${API_BASE}${normalized}`;
  // Keep relative URL so reverse proxies and subpath deployments work without forcing an absolute origin
  return `.${normalized}`;
}

function isNetworkOrSandboxError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /sandbox|blocked|network|failed to fetch|load failed|cors|aborted|unreachable/i.test(msg);
}

async function apiFetch<T>(
  url: string,
  init: RequestInit | undefined,
  fallback: () => T | Promise<T>,
  preferLocal = false
): Promise<T> {
  if (preferLocal) {
    setConnectionMode("local");
    return fallback();
  }
  try {
    const res = await fetch(resolveApiUrl(url), init);
    if (!res.ok) {
      if (res.status === 403 || (res.status >= 502 && res.status <= 504)) {
        setConnectionMode("local");
        return fallback();
      }
      const errText = await res.text();
      let detail = errText;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.detail) detail = String(parsed.detail);
      } catch {
        // Use raw text
      }
      throw new Error(detail || `HTTP ${res.status}`);
    }
    setConnectionMode("live");
    return (await res.json()) as T;
  } catch (err) {
    if (isNetworkOrSandboxError(err)) {
      setConnectionMode("local");
      return fallback();
    }
    throw err;
  }
}

function triggerBlobDownload(content: BlobPart, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

export const datumApi = {
  listProjects: () =>
    apiFetch<ProjectSummary[]>("/api/projects", undefined, () => localEngine.listProjects()),

  getProject: (id: string) =>
    apiFetch<ProjectSummary>(
      `/api/projects/${id}`,
      undefined,
      () => localEngine.getProject(id),
      localEngine.isLocalId(id)
    ),

  getSharedProject: (token: string) =>
    apiFetch<ProjectSummary>(
      `/api/share/${token}`,
      undefined,
      () => localEngine.getSharedProject(token),
      localEngine.isLocalId(token)
    ),

  createProject: (name: string, design_code: DesignCode) =>
    apiFetch<ProjectSummary>(
      "/api/projects",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, design_code }),
      },
      () => localEngine.createProject(name, design_code),
      connectionMode === "local"
    ),

  createDemoProject: () =>
    apiFetch<{ project_id: string; latest_revision_id: string; share_token: string }>(
      "/api/projects/demo",
      { method: "POST" },
      () => localEngine.createDemoProject()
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
      { method: "POST", body: fd },
      () => localEngine.uploadRevision(projectId, label, designCode, files, roles),
      localEngine.isLocalId(projectId)
    );
  },

  appendDocuments: (revisionId: string, files: File[], roles: DocumentRole[]) => {
    const fd = new FormData();
    fd.append("doc_roles_json", JSON.stringify(roles));
    files.forEach((f) => fd.append("files", f));
    return apiFetch<{ revision_id: string; job_id: string }>(
      `/api/revisions/${revisionId}/documents`,
      { method: "POST", body: fd },
      () => localEngine.appendDocuments(revisionId, files, roles),
      localEngine.isLocalId(revisionId)
    );
  },

  getSampleFilesForUploader: () => localEngine.getSampleFilesForUploader(),

  getJob: (jobId: string) =>
    apiFetch<{ status: string; progress: number; message: string }>(
      `/api/audits/${jobId}`,
      undefined,
      () => localEngine.getJob(jobId),
      localEngine.isLocalId(jobId)
    ),

  getReport: (revisionId: string) =>
    apiFetch<{ report: AuditReport; graph: BuildingGraph }>(
      `/api/revisions/${revisionId}/report`,
      undefined,
      () => localEngine.getReport(revisionId),
      localEngine.isLocalId(revisionId)
    ),

  updateDecision: (
    revisionId: string,
    issueId: string,
    status: ReviewStatus,
    rationale: string,
    reviewerName: string
  ) =>
    apiFetch<AuditReport>(
      `/api/revisions/${revisionId}/issues/${issueId}/decision`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          rationale: rationale || null,
          reviewer_name: reviewerName || null,
        }),
      },
      () => localEngine.updateDecision(revisionId, issueId, status, rationale, reviewerName),
      localEngine.isLocalId(revisionId)
    ),

  mergeMembers: (revisionId: string, source_member_id: string, target_member_id: string) =>
    apiFetch<{ report: AuditReport; graph: BuildingGraph }>(
      `/api/revisions/${revisionId}/members/merge`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_member_id, target_member_id }),
      },
      () => localEngine.mergeMembers(revisionId, source_member_id, target_member_id),
      localEngine.isLocalId(revisionId)
    ),

  overrideMember: (revisionId: string, memberId: string, overrides: Record<string, unknown>) =>
    apiFetch<{ report: AuditReport; graph: BuildingGraph }>(
      `/api/revisions/${revisionId}/members/${memberId}/override`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides }),
      },
      () => localEngine.overrideMember(revisionId, memberId, overrides),
      localEngine.isLocalId(revisionId)
    ),

  switchProfile: (revisionId: string, design_code: DesignCode, custom_rules_yaml?: string) =>
    apiFetch<AuditReport>(
      `/api/revisions/${revisionId}/profile`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ design_code, custom_rules_yaml }),
      },
      () => localEngine.switchProfile(revisionId, design_code, custom_rules_yaml),
      localEngine.isLocalId(revisionId)
    ),

  testCustomRules: (revisionId: string, yaml_text: string) =>
    apiFetch<{ valid: boolean; matches: number; issues: AuditIssue[] }>(
      `/api/revisions/${revisionId}/rules/test`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml_text }),
      },
      () => localEngine.testCustomRules(revisionId, yaml_text),
      localEngine.isLocalId(revisionId)
    ),

  getDocumentSpans: (documentId: string) =>
    apiFetch<DocumentSpansResponse | null>(
      `/api/documents/${documentId}/spans`,
      undefined,
      () => localEngine.getDocumentSpans(documentId),
      localEngine.isLocalId(documentId)
    ),

  getDocumentPdfBytes: async (documentId: string): Promise<Uint8Array | null> => {
    if (localEngine.isLocalId(documentId) || connectionMode === "local") {
      return localEngine.getDocumentPdfBytes(documentId);
    }
    try {
      const res = await fetch(resolveApiUrl(`/api/documents/${documentId}/file`));
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (isNetworkOrSandboxError(err)) {
        setConnectionMode("local");
        return localEngine.getDocumentPdfBytes(documentId);
      }
      return null;
    }
  },

  downloadExport: async (revisionId: string, fmt: "pdf" | "csv" | "json" | "sarif") => {
    if (!localEngine.isLocalId(revisionId) && connectionMode === "live") {
      try {
        const res = await fetch(resolveApiUrl(`/api/revisions/${revisionId}/export/${fmt}`));
        if (res.ok) {
          const blob = await res.blob();
          const disp = res.headers.get("Content-Disposition") ?? "";
          const match = disp.match(/filename="([^"]+)"/);
          const filename = match?.[1] ?? `datum-audit.${fmt}`;
          triggerBlobDownload(blob, blob.type || "application/octet-stream", filename);
          return;
        }
      } catch (err) {
        if (!isNetworkOrSandboxError(err)) throw err;
        setConnectionMode("local");
      }
    }
    const payload = localEngine.generateExport(revisionId, fmt);
    triggerBlobDownload(payload.content, payload.mime, payload.filename);
  },

  documentFileUrl: (documentId: string) => resolveApiUrl(`/api/documents/${documentId}/file`),
  exportUrl: (revisionId: string, fmt: "pdf" | "csv" | "json" | "sarif") =>
    resolveApiUrl(`/api/revisions/${revisionId}/export/${fmt}`),
};
