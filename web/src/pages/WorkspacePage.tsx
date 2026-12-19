import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  Columns,
  Download,
  FileCode2,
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
import { useWorkspaceStore, type DiffFilter } from "../store/workspaceStore";
import { DatumLogo, EngineModeBadge, ThemeToggleButton } from "../components/DatumMark";
import { SheetCanvas } from "../components/viewer/SheetCanvas";
import { SplitEvidenceView } from "../components/viewer/SplitEvidenceView";
import { MemberTable } from "../components/inspector/MemberTable";
import { ClauseDrawer } from "../components/inspector/ClauseDrawer";
import { CustomRuleEditor } from "../components/rules/CustomRuleEditor";
import { PackageDropzone } from "../components/upload/PackageDropzone";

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
  const [showNewRevModal, setShowNewRevModal] = useState(false);
  const [uploadingRev, setUploadingRev] = useState(false);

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
    loadWorkspace(searchParams.get("rev"), true);
  }, [projectId, shareToken]);

  const handleRevisionSwitch = async (revId: string) => {
    setActiveRevId(revId);
    setSearchParams({ rev: revId });
    setDiffFilter("all");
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

  const handleUploadNewRevision = async (
    _name: string,
    label: string,
    code: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => {
    if (!project) return;
    setUploadingRev(true);
    try {
      const rev = await datumApi.uploadRevision(project.id, label, code, files, roles);
      for (let i = 0; i < 40; i++) {
        const job = await datumApi.getJob(rev.job_id);
        if (job.status === "completed") break;
        if (job.status === "failed") throw new Error(job.message);
        await new Promise((r) => setTimeout(r, 350));
      }
      setShowNewRevModal(false);
      setSearchParams({ rev: rev.revision_id });
      await loadWorkspace(rev.revision_id, true);
    } finally {
      setUploadingRev(false);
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
      if (statusFilter !== "all" && i.decision.status !== statusFilter) return false;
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

  if (loadError) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <div className="datum-surface max-w-md space-y-3 rounded-xl p-6">
          <h2 className="text-base font-semibold" style={{ color: "var(--ink-primary)" }}>
            Unable to open structural workspace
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
              Retry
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
        className="flex min-h-screen items-center justify-center font-mono text-sm"
        style={{ backgroundColor: "var(--bg-canvas)", color: "var(--ink-muted)" }}
      >
        Building Canonical Structural Graph &amp; Audit Report...
      </div>
    );
  }

  const activeDoc =
    graph.documents.find((d) => d.document_id === activeDocumentId) ?? graph.documents[0];

  // Count pinned issues per document for sheet tab badges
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

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--bg-canvas)" }}>
      {/* Top Workbench Toolbar */}
      <header
        className="sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 94%, transparent)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link to="/" className="transition hover:opacity-85">
              <DatumLogo compact />
            </Link>
            <span style={{ color: "var(--border-strong)" }}>/</span>
            <h1
              className="text-sm font-semibold tracking-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              {project.name}
            </h1>

            <select
              aria-label="Select revision"
              value={activeRevId ?? ""}
              onChange={(e) => handleRevisionSwitch(e.target.value)}
              className="datum-input rounded-lg px-2.5 py-1 font-mono text-xs font-semibold"
              style={{ color: "var(--accent)" }}
            >
              {project.revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} ({r.design_code.toUpperCase()})
                </option>
              ))}
            </select>

            {!isShareView && (
              <button
                type="button"
                onClick={() => setShowNewRevModal(true)}
                className="datum-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                New Revision
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <EngineModeBadge />
            <ThemeToggleButton />

            <button
              type="button"
              onClick={handleCopyShare}
              className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
            >
              {copiedShare ? (
                <Check className="h-3.5 w-3.5" style={{ color: "var(--pass)" }} />
              ) : (
                <Share2 className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              )}
              {copiedShare ? "Link Copied" : "Share"}
            </button>

            {activeRevId && (
              <div
                className="flex items-center overflow-hidden rounded-lg"
                style={{ border: "1px solid var(--border-strong)" }}
              >
                {(["pdf", "csv", "json", "sarif"] as const).map((fmt, idx) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => datumApi.downloadExport(activeRevId, fmt)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-mono text-[11px] uppercase transition hover:bg-black/5 dark:hover:bg-white/5"
                    style={{
                      backgroundColor: "var(--bg-surface)",
                      color: "var(--ink-secondary)",
                      borderLeft: idx > 0 ? "1px solid var(--border-subtle)" : "none",
                    }}
                    title={`Download ${fmt.toUpperCase()} audit report`}
                  >
                    <Download className="h-3 w-3" />
                    {fmt}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Workspace Mode Tabs + KPI Ledger */}
        <div
          className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs"
          style={{
            backgroundColor: "var(--bg-inset)",
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center gap-1">
            {[
              { id: "sheet" as const, label: "2D Sheet Viewer", icon: Layers },
              { id: "split" as const, label: "Split Evidence", icon: Columns },
              {
                id: "members" as const,
                label: `Members (${report.counts.total_members})`,
                icon: Table2,
              },
              { id: "rules" as const, label: "Code & Custom Rules", icon: FileCode2 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition"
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

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="datum-sev-critical rounded-md px-2 py-0.5 font-semibold">
              CRIT {report.counts.critical}
            </span>
            <span className="datum-sev-warning rounded-md px-2 py-0.5 font-semibold">
              WARN {report.counts.warning}
            </span>
            <span className="datum-sev-info rounded-md px-2 py-0.5 font-semibold">
              INFO {report.counts.info}
            </span>
            <span
              className="rounded-md px-2 py-0.5"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                color: "var(--ink-secondary)",
              }}
            >
              Triaged {report.counts.resolved_or_waived}/{report.issues.length}
            </span>
            {report.revision_diff && (
              <span className="datum-sev-pass inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 font-semibold">
                <GitCompare className="h-3 w-3" />
                Resolved {report.revision_diff.resolved_fingerprints.length} · New{" "}
                {report.revision_diff.new_regression_fingerprints.length} · Open{" "}
                {report.revision_diff.persistent_fingerprints.length}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Workbench Grid */}
      <div className="mx-auto grid max-w-[1640px] grid-cols-1 gap-4 p-4 xl:grid-cols-12">
        {/* Left/Center Viewport */}
        <div className="space-y-3 xl:col-span-8">
          {activeTab === "sheet" && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {graph.documents.map((doc) => {
                  const isActive = activeDoc?.document_id === doc.document_id;
                  const pinCount = docPinCounts.get(doc.document_id) ?? 0;
                  const isSheet = doc.file_ext === ".xlsx" || doc.file_ext === ".csv";
                  return (
                    <button
                      key={doc.document_id}
                      type="button"
                      onClick={() => setActiveDocumentId(doc.document_id, 1)}
                      className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-xs transition"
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

              {activeDoc && (
                <SheetCanvas
                  documentId={activeDoc.document_id}
                  filename={activeDoc.filename}
                  graph={graph}
                  issues={filteredIssues}
                  selectedIssue={selectedIssue}
                  onSelectIssue={(iss) => setSelectedIssue(iss, false)}
                  page={activePage}
                  onPageChange={setActivePage}
                  height={620}
                />
              )}
            </>
          )}

          {activeTab === "split" && (
            <SplitEvidenceView
              graph={graph}
              issues={filteredIssues}
              selectedIssue={selectedIssue}
              onSelectIssue={(iss) => setSelectedIssue(iss, false)}
            />
          )}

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

          {activeTab === "rules" && activeRevId && (
            <CustomRuleEditor
              revisionId={activeRevId}
              designCode={report.design_code}
              initialYaml={project.custom_rules_yaml}
              onProfileUpdated={() => loadWorkspace(activeRevId, false)}
            />
          )}
        </div>

        {/* Right Triage Queue + Formula & Clause Inspector */}
        <aside className="space-y-4 xl:col-span-4">
          <div className="datum-surface overflow-hidden rounded-xl">
            <div
              className="space-y-2.5 p-3.5"
              style={{
                backgroundColor: "var(--bg-inset)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className="flex items-center gap-1.5 text-xs font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  <AlertTriangle className="h-3.5 w-3.5" style={{ color: "var(--warning)" }} />
                  <span className="tabular-nums">Audit Findings ({filteredIssues.length})</span>
                </div>
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as ReviewStatus | "all")}
                  className="datum-input rounded-md px-2 py-0.5 text-[11px]"
                >
                  <option value="all">All Statuses</option>
                  <option value="open">Open</option>
                  <option value="fixed">Fixed</option>
                  <option value="waived">Waived</option>
                  <option value="false_positive">False Positive</option>
                </select>
              </div>

              {/* Search + Severity Filter Row */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5"
                  style={{ color: "var(--ink-muted)" }}
                />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter findings by member, rule, or clause..."
                  className="datum-input w-full rounded-lg py-1.5 pl-8 pr-2.5 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <div className="flex gap-1">
                  {(["all", "critical", "warning", "info"] as const).map((sev) => {
                    const active = severityFilter === sev;
                    return (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setSeverityFilter(sev)}
                        className="rounded-md px-2 py-0.5 font-mono capitalize transition"
                        style={{
                          backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)",
                          color: active ? "var(--accent)" : "var(--ink-muted)",
                          border: `1px solid ${active ? "var(--accent-border)" : "var(--border-subtle)"}`,
                        }}
                      >
                        {sev}
                      </button>
                    );
                  })}
                </div>

                {report.revision_diff && (
                  <div
                    className="flex items-center gap-1 pl-1.5"
                    style={{ borderLeft: "1px solid var(--border-subtle)" }}
                  >
                    {(
                      [
                        { id: "all", label: "All Rev" },
                        { id: "regression", label: "New" },
                        { id: "persistent", label: "Open" },
                      ] as Array<{ id: DiffFilter; label: string }>
                    ).map((d) => {
                      const active = diffFilter === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setDiffFilter(d.id)}
                          className="rounded-md px-2 py-0.5 font-mono transition"
                          style={{
                            backgroundColor: active ? "var(--critical-soft)" : "var(--bg-surface)",
                            color: active ? "var(--critical)" : "var(--ink-muted)",
                            border: `1px solid ${active ? "var(--critical-border)" : "var(--border-subtle)"}`,
                          }}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Scrollable Findings List */}
            <div className="max-h-[300px] space-y-1.5 overflow-y-auto p-2.5">
              {filteredIssues.length === 0 ? (
                <div
                  className="py-8 text-center text-xs"
                  style={{ color: "var(--ink-muted)" }}
                >
                  No findings match the active filters.
                </div>
              ) : (
                filteredIssues.map((issue) => {
                  const active = selectedIssue?.issue_id === issue.issue_id;
                  const isRegression = regressionSet.has(issue.fingerprint);
                  return (
                    <button
                      key={issue.issue_id}
                      type="button"
                      onClick={() => setSelectedIssue(issue, true)}
                      className="w-full rounded-lg p-2.5 text-left transition"
                      style={{
                        backgroundColor: active ? "var(--accent-soft)" : "var(--bg-inset)",
                        border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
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
                          {isRegression && (
                            <span className="datum-sev-critical rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase">
                              NEW
                            </span>
                          )}
                        </div>
                        <span
                          className="font-mono text-[10px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {issue.member_id ?? "PROJECT"} · {issue.decision.status}
                        </span>
                      </div>
                      <div
                        className="mt-1.5 text-xs font-medium leading-snug"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {issue.title}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <ClauseDrawer
            issue={selectedIssue}
            onUpdateDecision={handleDecision}
            onOpenSplitView={() => setActiveTab("split")}
            onJumpToEvidence={(docId, page) => {
              setActiveDocumentId(docId, page);
              setActiveTab("sheet");
            }}
          />
        </aside>
      </div>

      {/* Upload New Revision Modal */}
      {showNewRevModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }}
        >
          <div className="datum-elevated w-full max-w-2xl overflow-hidden rounded-xl">
            <div
              className="flex items-center justify-between px-5 py-3.5"
              style={{
                backgroundColor: "var(--bg-inset)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div>
                <h2 className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                  Upload Next Revision for {project.name}
                </h2>
                <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                  Datum will automatically diff findings against the previous revision.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewRevModal(false)}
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
                defaultProjectName={project.name}
                defaultRevisionLabel={`Rev ${String.fromCharCode(65 + project.revisions.length)}`}
                defaultDesignCode={report.design_code}
                submitLabel="Upload & Diff Revision"
                busy={uploadingRev}
                onSubmit={handleUploadNewRevision}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
