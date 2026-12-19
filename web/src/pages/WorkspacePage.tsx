import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Columns,
  Download,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Layers,
  Plus,
  Search,
  Share2,
  Table2,
  X,
} from "lucide-react";
import {
  datumApi,
  type AuditIssue,
  type AuditReport,
  type BuildingGraph,
  type DesignCode,
  type DocumentRole,
  type ProjectSummary,
  type ReviewStatus,
} from "../api/client";
import { useWorkspaceStore } from "../store/workspaceStore";
import { DatumLogo, ThemeToggleButton } from "../components/DatumMark";
import { SheetCanvas } from "../components/viewer/SheetCanvas";
import { SplitEvidenceView } from "../components/viewer/SplitEvidenceView";
import { MemberTable } from "../components/inspector/MemberTable";
import { ClauseDrawer, formatCategoryLabel } from "../components/inspector/ClauseDrawer";
import { CustomRuleEditor } from "../components/rules/CustomRuleEditor";
import { PackageDropzone } from "../components/upload/PackageDropzone";

function quickIssuePreview(issue: AuditIssue): string | null {
  if (issue.calculation_trace) {
    const t = issue.calculation_trace;
    return `Found ${t.actual_value} ${t.unit} · Limit ${t.threshold_value} ${t.unit}`.trim();
  }
  if (issue.evidence.length >= 2) {
    const distinct = Array.from(
      new Set(issue.evidence.map((e) => `${e.value} ${e.unit}`.trim()))
    );
    if (distinct.length >= 2) {
      return `${distinct[0]} vs ${distinct[distinct.length - 1]}`;
    }
  }
  return null;
}

export const WorkspacePage: React.FC<{ isShareView?: boolean }> = ({ isShareView }) => {
  const { projectId, shareToken } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [activeRevId, setActiveRevId] = useState<string | null>(searchParams.get("rev"));
  const [report, setReport] = useState<AuditReport | null>(null);
  const [graph, setGraph] = useState<BuildingGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Two distinct upload flows: "append" (add more files to THIS revision) vs "new_rev" (upload Rev B)
  const [uploadModalMode, setUploadModalMode] = useState<"append" | "new_rev" | null>(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [inlineSplitMode, setInlineSplitMode] = useState(false);

  const {
    activeTab,
    activeDocumentId,
    activePage,
    selectedIssue,
    severityFilter,
    statusFilter,
    diffFilter,
    searchQuery,
    setActiveTab,
    setActiveDocumentId,
    setActivePage,
    setSelectedIssue,
    setSeverityFilter,
    setStatusFilter,
    setDiffFilter,
    setSearchQuery,
    resetForProject,
  } = useWorkspaceStore();

  const loadWorkspace = async (targetRevId?: string | null, resetSelection = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      const proj =
        isShareView && shareToken
          ? await datumApi.getSharedProject(shareToken)
          : await datumApi.getProject(projectId!);
      setProject(proj);

      const revId =
        targetRevId ??
        proj.revisions[proj.revisions.length - 1]?.id ??
        null;
      setActiveRevId(revId);

      if (revId) {
        const data = await datumApi.getReport(revId);
        setReport(data.report);
        setGraph(data.graph);
        if (resetSelection || !activeDocumentId) {
          const firstIssue = data.report.issues[0] ?? null;
          setSelectedIssue(firstIssue, true);
          if (!firstIssue?.evidence[0]?.source.document_id && data.graph.documents.length > 0) {
            setActiveDocumentId(data.graph.documents[0].document_id, 1);
          }
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load structural workspace.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    resetForProject();
    setInlineSplitMode(false);
    loadWorkspace(searchParams.get("rev"), true);
  }, [projectId, shareToken]);

  const handleRevisionSwitch = async (revId: string) => {
    setActiveRevId(revId);
    setSearchParams({ rev: revId });
    setDiffFilter("all");
    setInlineSplitMode(false);
    const data = await datumApi.getReport(revId);
    setReport(data.report);
    setGraph(data.graph);
    const firstIssue = data.report.issues[0] ?? null;
    setSelectedIssue(firstIssue, true);
    if (!firstIssue?.evidence[0]?.source.document_id && data.graph.documents.length > 0) {
      setActiveDocumentId(data.graph.documents[0].document_id, 1);
    }
  };

  const handleDecision = async (
    issueId: string,
    status: ReviewStatus,
    rationale: string,
    reviewer: string
  ) => {
    if (!activeRevId) return;
    const updated = await datumApi.updateDecision(activeRevId, issueId, status, rationale, reviewer);
    setReport(updated);
    const refreshed = updated.issues.find((i) => i.issue_id === issueId) ?? null;
    setSelectedIssue(refreshed, false);
  };

  const handleMerge = async (sourceId: string, targetId: string) => {
    if (!activeRevId) return;
    const data = await datumApi.mergeMembers(activeRevId, sourceId, targetId);
    setReport(data.report);
    setGraph(data.graph);
  };

  const handleOverride = async (memberId: string, overrides: Record<string, unknown>) => {
    if (!activeRevId) return;
    const data = await datumApi.overrideMember(activeRevId, memberId, overrides);
    setReport(data.report);
    setGraph(data.graph);
  };

  const handleModalUpload = async (
    _name: string,
    label: string,
    code: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => {
    if (!project || !activeRevId) return;
    setUploadingFiles(true);
    try {
      const res =
        uploadModalMode === "append"
          ? await datumApi.appendDocuments(activeRevId, files, roles)
          : await datumApi.uploadRevision(project.id, label, code, files, roles);

      for (let i = 0; i < 40; i++) {
        const job = await datumApi.getJob(res.job_id);
        if (job.status === "completed") break;
        if (job.status === "failed") throw new Error(job.message);
        await new Promise((r) => setTimeout(r, 350));
      }
      setUploadModalMode(null);
      setSearchParams({ rev: res.revision_id });
      await loadWorkspace(res.revision_id, true);
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleCopyShare = () => {
    if (!project) return;
    const base = `${window.location.origin}${window.location.pathname}`;
    const url = `${base}#/share/${project.share_token}`;
    navigator.clipboard?.writeText(url);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2000);
  };

  const regressionSet = useMemo(
    () => new Set(report?.revision_diff?.new_regression_fingerprints ?? []),
    [report?.revision_diff]
  );
  const persistentSet = useMemo(
    () => new Set(report?.revision_diff?.persistent_fingerprints ?? []),
    [report?.revision_diff]
  );

  const filteredIssues: AuditIssue[] = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.issues.filter((i) => {
      if (severityFilter !== "all" && i.severity !== severityFilter) return false;
      if (statusFilter === "open" && i.decision.status !== "open") return false;
      if (statusFilter === "fixed" && i.decision.status === "open") return false;
      if (diffFilter === "regression" && !regressionSet.has(i.fingerprint)) return false;
      if (diffFilter === "persistent" && !persistentSet.has(i.fingerprint)) return false;
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        i.rule_id.toLowerCase().includes(q) ||
        (i.member_id ?? "").toLowerCase().includes(q) ||
        i.explanation.toLowerCase().includes(q)
      );
    });
  }, [report, severityFilter, statusFilter, diffFilter, searchQuery, regressionSet, persistentSet]);

  const currentIssueIdx = useMemo(() => {
    if (!selectedIssue) return -1;
    return filteredIssues.findIndex((i) => i.issue_id === selectedIssue.issue_id);
  }, [filteredIssues, selectedIssue?.issue_id]);

  // Keyboard Up/Down convenience navigation when reviewing findings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (activeTab !== "sheet" || filteredIssues.length === 0) return;
      if (e.key === "ArrowDown" && currentIssueIdx < filteredIssues.length - 1) {
        e.preventDefault();
        setSelectedIssue(filteredIssues[currentIssueIdx + 1], true);
      } else if (e.key === "ArrowUp" && currentIssueIdx > 0) {
        e.preventDefault();
        setSelectedIssue(filteredIssues[currentIssueIdx - 1], true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTab, filteredIssues, currentIssueIdx]);

  if (loadError) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <div className="datum-surface max-w-md space-y-3 rounded-xl p-6">
          <h2 className="text-base font-bold" style={{ color: "var(--ink-primary)" }}>
            Unable to open structural check
          </h2>
          <p className="text-xs" style={{ color: "var(--critical)" }}>
            {loadError}
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => loadWorkspace(activeRevId, true)}
              className="datum-btn-primary rounded-lg px-4 py-2 text-xs"
            >
              Try Again
            </button>
            <Link to="/" className="datum-btn-secondary rounded-lg px-4 py-2 text-xs">
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !project || !report || !graph) {
    return (
      <div
        className="flex min-h-screen items-center justify-center text-sm font-medium"
        style={{ backgroundColor: "var(--bg-canvas)", color: "var(--ink-muted)" }}
      >
        Checking drawings, calculations &amp; schedules...
      </div>
    );
  }

  const activeDoc =
    graph.documents.find((d) => d.document_id === activeDocumentId) ?? graph.documents[0];

  const docPinCounts = new Map<string, number>();
  for (const iss of filteredIssues) {
    const seen = new Set<string>();
    for (const ev of iss.evidence) {
      if (!seen.has(ev.source.document_id)) {
        seen.add(ev.source.document_id);
        docPinCounts.set(ev.source.document_id, (docPinCounts.get(ev.source.document_id) ?? 0) + 1);
      }
    }
  }

  const isSingleFileRevision = graph.documents.length === 1;

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--bg-canvas)" }}>
      {/* Clean Single Top Header */}
      <header
        className="sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 94%, transparent)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/"
              className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
              title="Back to Home & File Uploader"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Home</span>
            </Link>
            <DatumLogo compact />
            <span style={{ color: "var(--border-strong)" }}>/</span>
            <h1
              className="text-sm font-bold tracking-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              {project.name}
            </h1>

            <select
              aria-label="Select revision"
              value={activeRevId ?? ""}
              onChange={(e) => handleRevisionSwitch(e.target.value)}
              className="datum-input rounded-lg px-2.5 py-1 text-xs font-semibold"
              style={{ color: "var(--accent)" }}
            >
              {project.revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} ({r.design_code.toUpperCase()})
                </option>
              ))}
            </select>

            {!isShareView && (
              <>
                <button
                  id="add-files-to-rev-btn"
                  type="button"
                  onClick={() => setUploadModalMode("append")}
                  className="datum-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                  title="Add more drawings, calcs, or schedules into this revision to compare them"
                >
                  <FilePlus2 className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                  <span>Add Files to Compare</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUploadModalMode("new_rev")}
                  className="datum-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                  title="Upload a revised package (e.g. Rev B) to track which issues were fixed"
                >
                  <Plus className="h-3.5 w-3.5" style={{ color: "var(--pass)" }} />
                  <span className="hidden md:inline">Upload Revised Pack</span>
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRevId && (
              <>
                <button
                  type="button"
                  onClick={() => datumApi.downloadExport(activeRevId, "pdf")}
                  className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  title="Download printable PDF Engineering Audit Report"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>PDF Report</span>
                </button>
                <div
                  className="flex items-center overflow-hidden rounded-lg"
                  style={{ border: "1px solid var(--border-strong)" }}
                >
                  {(["csv", "json", "sarif"] as const).map((fmt, idx) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => datumApi.downloadExport(activeRevId, fmt)}
                      className="px-2 py-1.5 font-mono text-[11px] uppercase transition hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        color: "var(--ink-secondary)",
                        borderLeft: idx > 0 ? "1px solid var(--border-subtle)" : "none",
                      }}
                      title={`Export ${fmt.toUpperCase()}`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={handleCopyShare}
              className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
            >
              {copiedShare ? (
                <Check className="h-3.5 w-3.5" style={{ color: "var(--pass)" }} />
              ) : (
                <Share2 className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              )}
              <span>{copiedShare ? "Link Copied" : "Share"}</span>
            </button>

            <ThemeToggleButton />
          </div>
        </div>

        {/* Navigation Tabs + Interactive Click-to-Filter Summary Pills */}
        <div
          className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs"
          style={{
            backgroundColor: "var(--bg-inset)",
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center gap-1">
            {[
              {
                id: "sheet" as const,
                label: `Review Issues (${report.issues.length})`,
                icon: Layers,
              },
              { id: "split" as const, label: "Side-by-Side Compare", icon: Columns },
              {
                id: "members" as const,
                label: `Member Schedule (${report.counts.total_members})`,
                icon: Table2,
              },
              {
                id: "rules" as const,
                label: `Code & Rules (${report.design_code.toUpperCase()})`,
                icon: FileCode2,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition"
                  style={{
                    backgroundColor: active ? "var(--bg-surface)" : "transparent",
                    color: active ? "var(--accent)" : "var(--ink-secondary)",
                    border: active
                      ? "1px solid var(--accent-border)"
                      : "1px solid transparent",
                    boxShadow: active ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Clickable Summary Pills that directly filter the issue list */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
            <button
              type="button"
              onClick={() => {
                setSeverityFilter("all");
                setDiffFilter("all");
                setStatusFilter("all");
                setActiveTab("sheet");
              }}
              className="rounded-md px-2.5 py-1 transition"
              style={{
                backgroundColor:
                  severityFilter === "all" && diffFilter === "all" && statusFilter === "all"
                    ? "var(--accent-soft)"
                    : "var(--bg-surface)",
                color:
                  severityFilter === "all" && diffFilter === "all" && statusFilter === "all"
                    ? "var(--accent)"
                    : "var(--ink-secondary)",
                border: `1px solid ${
                  severityFilter === "all" && diffFilter === "all" && statusFilter === "all"
                    ? "var(--accent-border)"
                    : "var(--border-subtle)"
                }`,
              }}
            >
              All ({report.issues.length})
            </button>

            <button
              type="button"
              onClick={() => {
                setSeverityFilter(severityFilter === "critical" ? "all" : "critical");
                setActiveTab("sheet");
              }}
              className="datum-sev-critical rounded-md px-2.5 py-1 transition"
              style={{
                outline: severityFilter === "critical" ? "2px solid var(--critical)" : "none",
              }}
            >
              {report.counts.critical} Critical
            </button>

            <button
              type="button"
              onClick={() => {
                setSeverityFilter(severityFilter === "warning" ? "all" : "warning");
                setActiveTab("sheet");
              }}
              className="datum-sev-warning rounded-md px-2.5 py-1 transition"
              style={{
                outline: severityFilter === "warning" ? "2px solid var(--warning)" : "none",
              }}
            >
              {report.counts.warning} Warnings
            </button>

            {report.counts.info > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSeverityFilter(severityFilter === "info" ? "all" : "info");
                  setActiveTab("sheet");
                }}
                className="datum-sev-info rounded-md px-2.5 py-1 transition"
                style={{
                  outline: severityFilter === "info" ? "2px solid var(--info)" : "none",
                }}
              >
                {report.counts.info} Info
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === "fixed" ? "all" : "fixed");
                setActiveTab("sheet");
              }}
              className="rounded-md px-2.5 py-1 transition"
              style={{
                backgroundColor: statusFilter === "fixed" ? "var(--pass-soft)" : "var(--bg-surface)",
                color: statusFilter === "fixed" ? "var(--pass)" : "var(--ink-secondary)",
                border: `1px solid ${statusFilter === "fixed" ? "var(--pass-border)" : "var(--border-subtle)"}`,
              }}
            >
              {report.counts.resolved_or_waived} Reviewed
            </button>

            {report.revision_diff && (
              <button
                type="button"
                onClick={() => {
                  setDiffFilter(diffFilter === "regression" ? "all" : "regression");
                  setActiveTab("sheet");
                }}
                className="datum-sev-pass inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition"
                style={{
                  outline: diffFilter === "regression" ? "2px solid var(--critical)" : "none",
                }}
                title="Click to filter to newly introduced regressions in this revision"
              >
                <GitCompare className="h-3 w-3" />
                <span>
                  {report.revision_diff.resolved_fingerprints.length} Fixed ·{" "}
                  {report.revision_diff.new_regression_fingerprints.length} New
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="mx-auto max-w-[1640px] space-y-4 p-4">
        {/* Helpful Single-File Prompt Banner */}
        {isSingleFileRevision && !isShareView && (
          <div
            className="datum-surface flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
            style={{ borderLeft: "4px solid var(--accent)" }}
          >
            <div style={{ color: "var(--ink-secondary)" }}>
              <strong style={{ color: "var(--ink-primary)" }}>
                Single-file check ({graph.documents[0]?.filename}):
              </strong>{" "}
              Checked standalone design code &amp; schedule rules across{" "}
              <strong>{report.counts.total_members} structural members</strong>. Add your{" "}
              <strong>GA Drawing</strong> or <strong>Calculation Sheet</strong> to cross-check
              dimensions and bar areas across files.
            </div>
            <button
              type="button"
              onClick={() => setUploadModalMode("append")}
              className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Add Drawing or Calc Sheet to Compare
            </button>
          </div>
        )}

        {/* TAB 1: Guided Review Issues (Left = Prioritized Issue Checklist | Right = Diagnosis + Live Sheet) */}
        {activeTab === "sheet" && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            {/* Left Column: Full-Height Scannable Checklist */}
            <aside className="xl:col-span-4">
              <div className="datum-surface flex flex-col overflow-hidden rounded-xl">
                <div
                  className="space-y-2.5 p-3.5"
                  style={{
                    backgroundColor: "var(--bg-inset)",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-bold tabular-nums"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      Issues to Review ({filteredIssues.length})
                    </span>
                    {(severityFilter !== "all" ||
                      statusFilter !== "all" ||
                      diffFilter !== "all" ||
                      searchQuery.trim() !== "") && (
                      <button
                        type="button"
                        onClick={() => {
                          setSeverityFilter("all");
                          setStatusFilter("all");
                          setDiffFilter("all");
                          setSearchQuery("");
                        }}
                        className="text-[11px] font-medium hover:underline"
                        style={{ color: "var(--accent)" }}
                      >
                        Reset filters
                      </button>
                    )}
                  </div>

                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5"
                      style={{ color: "var(--ink-muted)" }}
                    />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search member (B12, C4), width, cover, links..."
                      className="datum-input w-full rounded-lg py-1.5 pl-8 pr-2.5 text-xs"
                    />
                  </div>
                </div>

                <div className="max-h-[calc(100vh-230px)] min-h-[420px] space-y-1.5 overflow-y-auto p-2.5">
                  {filteredIssues.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <CheckCircle2
                        className="mb-2 h-8 w-8"
                        style={{ color: "var(--pass)" }}
                      />
                      <div
                        className="text-sm font-bold"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {report.issues.length === 0
                          ? "No issues detected in this check!"
                          : "No issues match your current filter"}
                      </div>
                      <p
                        className="mt-1 max-w-xs text-xs"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {report.issues.length === 0
                          ? `Verified ${report.counts.total_members} members across ${graph.documents.length} file(s).`
                          : "Click 'Reset filters' above to view all findings."}
                      </p>
                    </div>
                  ) : (
                    filteredIssues.map((issue) => {
                      const active = selectedIssue?.issue_id === issue.issue_id;
                      const isRegression = regressionSet.has(issue.fingerprint);
                      const isReviewed = issue.decision.status !== "open";
                      const preview = quickIssuePreview(issue);

                      return (
                        <button
                          key={issue.issue_id}
                          type="button"
                          onClick={() => setSelectedIssue(issue, true)}
                          className="w-full rounded-xl p-3 text-left transition"
                          style={{
                            backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)",
                            border: `1.5px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                  issue.severity === "critical"
                                    ? "datum-sev-critical"
                                    : issue.severity === "warning"
                                      ? "datum-sev-warning"
                                      : "datum-sev-info"
                                }`}
                              >
                                {issue.severity}
                              </span>
                              <span
                                className="text-[11px] font-medium"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                {formatCategoryLabel(issue.category)}
                              </span>
                              {isRegression && (
                                <span className="datum-sev-critical rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase">
                                  NEW
                                </span>
                              )}
                            </div>

                            {isReviewed ? (
                              <span className="datum-sev-pass inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize">
                                <Check className="h-2.5 w-2.5" />
                                {issue.decision.status.replace("_", " ")}
                              </span>
                            ) : (
                              issue.member_id && (
                                <span
                                  className="font-mono text-[11px] font-bold"
                                  style={{ color: "var(--accent)" }}
                                >
                                  {issue.member_id}
                                </span>
                              )
                            )}
                          </div>

                          <div
                            className="mt-1.5 text-xs font-bold leading-snug"
                            style={{ color: "var(--ink-primary)" }}
                          >
                            {issue.title}
                          </div>

                          {preview && (
                            <div
                              className="mt-1 truncate font-mono text-[11px] tabular-nums"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {preview}
                            </div>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </aside>

            {/* Right Column: Plain-English Diagnosis & Fix Card + Highlighted Sheet Viewer */}
            <section className="space-y-3 xl:col-span-8">
              <ClauseDrawer
                issue={selectedIssue}
                issueIndex={Math.max(0, currentIssueIdx)}
                totalIssues={filteredIssues.length}
                onPrevIssue={() => {
                  if (currentIssueIdx > 0) {
                    setSelectedIssue(filteredIssues[currentIssueIdx - 1], true);
                  }
                }}
                onNextIssue={() => {
                  if (currentIssueIdx >= 0 && currentIssueIdx < filteredIssues.length - 1) {
                    setSelectedIssue(filteredIssues[currentIssueIdx + 1], true);
                  }
                }}
                onUpdateDecision={handleDecision}
                onOpenSplitView={() => {
                  if (graph.documents.length >= 2) {
                    setInlineSplitMode(true);
                  } else {
                    setActiveTab("split");
                  }
                }}
                onJumpToEvidence={(docId, page) => {
                  setInlineSplitMode(false);
                  setActiveDocumentId(docId, page);
                }}
              />

              {/* Document Tabs + Inline Single vs Side-by-Side Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {graph.documents.map((doc) => {
                    const isActive = !inlineSplitMode && activeDoc?.document_id === doc.document_id;
                    const pinCount = docPinCounts.get(doc.document_id) ?? 0;
                    const isSheet = doc.file_ext === ".xlsx" || doc.file_ext === ".csv";
                    return (
                      <button
                        key={doc.document_id}
                        type="button"
                        onClick={() => {
                          setInlineSplitMode(false);
                          setActiveDocumentId(doc.document_id, 1);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
                        style={{
                          backgroundColor: isActive ? "var(--bg-surface)" : "var(--bg-inset)",
                          color: isActive ? "var(--accent)" : "var(--ink-secondary)",
                          border: `1px solid ${isActive ? "var(--accent)" : "var(--border-subtle)"}`,
                          boxShadow: isActive ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                        }}
                      >
                        {isSheet ? (
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                        ) : (
                          <FileText className="h-3.5 w-3.5" />
                        )}
                        <span>{doc.filename}</span>
                        {pinCount > 0 && (
                          <span
                            className="rounded px-1.5 py-0.2 font-mono text-[10px] font-bold tabular-nums"
                            style={{
                              backgroundColor: isActive ? "var(--accent-soft)" : "var(--bg-surface)",
                              color: isActive ? "var(--accent)" : "var(--ink-muted)",
                            }}
                          >
                            {pinCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {graph.documents.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => setInlineSplitMode((v) => !v)}
                    className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  >
                    <Columns className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                    <span>
                      {inlineSplitMode ? "Back to Single Sheet" : "Side-by-Side Split View"}
                    </span>
                  </button>
                )}
              </div>

              {inlineSplitMode ? (
                <SplitEvidenceView
                  graph={graph}
                  issues={filteredIssues}
                  selectedIssue={selectedIssue}
                  onSelectIssue={(iss) => setSelectedIssue(iss, false)}
                />
              ) : (
                activeDoc && (
                  <SheetCanvas
                    documentId={activeDoc.document_id}
                    filename={activeDoc.filename}
                    graph={graph}
                    issues={filteredIssues}
                    selectedIssue={selectedIssue}
                    onSelectIssue={(iss) => setSelectedIssue(iss, false)}
                    page={activePage}
                    onPageChange={setActivePage}
                    height={520}
                  />
                )
              )}
            </section>
          </div>
        )}

        {/* TAB 2: Full-Width Side-by-Side Compare */}
        {activeTab === "split" && (
          <SplitEvidenceView
            graph={graph}
            issues={filteredIssues}
            selectedIssue={selectedIssue}
            onSelectIssue={(iss) => setSelectedIssue(iss, false)}
          />
        )}

        {/* TAB 3: Detected Member Schedule */}
        {activeTab === "members" && (
          <MemberTable
            graph={graph}
            issues={report.issues}
            onMergeMembers={handleMerge}
            onOverrideMember={handleOverride}
            onJumpToDocument={(docId, page = 1) => {
              setActiveDocumentId(docId, page);
              setActiveTab("sheet");
            }}
          />
        )}

        {/* TAB 4: Design Code & Visual Custom Rule Builder */}
        {activeTab === "rules" && activeRevId && (
          <CustomRuleEditor
            revisionId={activeRevId}
            designCode={report.design_code}
            initialYaml={project.custom_rules_yaml}
            onProfileUpdated={() => loadWorkspace(activeRevId, false)}
          />
        )}
      </div>

      {/* Modal for either "Add Files to Compare" (current revision) or "Upload Revised Pack" (new revision) */}
      {uploadModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }}
        >
          <div className="datum-elevated w-full max-w-2xl overflow-hidden rounded-2xl">
            <div
              className="flex items-center justify-between px-5 py-3.5"
              style={{
                backgroundColor: "var(--bg-inset)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div>
                <h2 className="text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
                  {uploadModalMode === "append"
                    ? `Add More Files to ${report.revision_label} (${project.name})`
                    : `Upload Revised Package for ${project.name}`}
                </h2>
                <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                  {uploadModalMode === "append"
                    ? "Drop GA drawings, calculations, or schedules to cross-check them against the files already in this revision."
                    : "Datum will compare the new revision against your current revision and highlight what was fixed."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadModalMode(null)}
                className="rounded-lg p-1.5"
                style={{ color: "var(--ink-muted)" }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <PackageDropzone
                compact
                hideProjectName
                hideCodePicker={uploadModalMode === "append"}
                defaultProjectName={project.name}
                defaultRevisionLabel={`Rev ${String.fromCharCode(65 + project.revisions.length)}`}
                defaultDesignCode={report.design_code}
                submitLabel={
                  uploadModalMode === "append"
                    ? "Add Files & Cross-Check Revision"
                    : "Upload & Compare New Revision"
                }
                busy={uploadingFiles}
                onSubmit={handleModalUpload}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
