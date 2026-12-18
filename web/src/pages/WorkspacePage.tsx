import React, { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Columns,
  Compass,
  Download,
  FileCode2,
  GitCompare,
  Layers,
  Share2,
  Table2,
} from "lucide-react";
import {
  datumApi,
  type AuditIssue,
  type AuditReport,
  type BuildingGraph,
  type ProjectSummary,
  type ReviewStatus,
} from "../api/client";
import { useWorkspaceStore } from "../store/workspaceStore";
import { SheetCanvas } from "../components/viewer/SheetCanvas";
import { SplitEvidenceView } from "../components/viewer/SplitEvidenceView";
import { MemberTable } from "../components/inspector/MemberTable";
import { ClauseDrawer } from "../components/inspector/ClauseDrawer";
import { CustomRuleEditor } from "../components/rules/CustomRuleEditor";

const SEV_BADGE: Record<string, string> = {
  critical: "bg-rose-500/15 text-rose-300 border-rose-500/40",
  warning: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  info: "bg-sky-500/15 text-sky-300 border-sky-500/40",
};

export const WorkspacePage: React.FC<{ isShareView?: boolean }> = ({ isShareView }) => {
  const { projectId, shareToken } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [activeRevId, setActiveRevId] = useState<string | null>(searchParams.get("rev"));
  const [report, setReport] = useState<AuditReport | null>(null);
  const [graph, setGraph] = useState<BuildingGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedShare, setCopiedShare] = useState(false);

  const {
    activeTab,
    activeDocumentId,
    selectedIssue,
    severityFilter,
    setActiveTab,
    setActiveDocumentId,
    setSelectedIssue,
    setSeverityFilter,
  } = useWorkspaceStore();

  const loadWorkspace = async (targetRevId?: string | null) => {
    setLoading(true);
    try {
      const proj =
        isShareView && shareToken
          ? await datumApi.getSharedProject(shareToken)
          : await datumApi.getProject(projectId!);
      setProject(proj);

      const revId =
        targetRevId ??
        activeRevId ??
        proj.revisions[proj.revisions.length - 1]?.id ??
        null;
      setActiveRevId(revId);

      if (revId) {
        const data = await datumApi.getReport(revId);
        setReport(data.report);
        setGraph(data.graph);
        if (!activeDocumentId && data.graph.documents.length > 0) {
          setActiveDocumentId(data.graph.documents[0].document_id);
        }
        if (data.report.issues.length > 0 && !selectedIssue) {
          setSelectedIssue(data.report.issues[0]);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace(searchParams.get("rev"));
  }, [projectId, shareToken]);

  const handleRevisionSwitch = async (revId: string) => {
    setActiveRevId(revId);
    setSearchParams({ rev: revId });
    setSelectedIssue(null);
    const data = await datumApi.getReport(revId);
    setReport(data.report);
    setGraph(data.graph);
    if (data.graph.documents.length > 0) {
      setActiveDocumentId(data.graph.documents[0].document_id);
    }
    if (data.report.issues.length > 0) {
      setSelectedIssue(data.report.issues[0]);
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
    setSelectedIssue(refreshed);
  };

  const handleMerge = async (sourceId: string, targetId: string) => {
    if (!activeRevId) return;
    const data = await datumApi.mergeMembers(activeRevId, sourceId, targetId);
    setReport(data.report);
    setGraph(data.graph);
  };

  const handleCopyShare = () => {
    if (!project) return;
    const url = `${window.location.origin}/share/${project.share_token}`;
    navigator.clipboard?.writeText(url);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2000);
  };

  if (loading || !project || !report || !graph) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 font-mono text-sm text-slate-400">
        Loading Datum Building Graph & Audit Report...
      </div>
    );
  }

  const filteredIssues: AuditIssue[] = report.issues.filter((i) =>
    severityFilter === "all" ? true : i.severity === severityFilter
  );

  const activeDoc =
    graph.documents.find((d) => d.document_id === activeDocumentId) ?? graph.documents[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Toolbar */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2 text-sky-400 hover:text-sky-300">
              <Compass className="h-5 w-5" />
              <span className="font-mono text-sm font-bold">DATUM</span>
            </Link>
            <span className="text-slate-700">/</span>
            <h1 className="text-sm font-semibold text-white">{project.name}</h1>

            <select
              value={activeRevId ?? ""}
              onChange={(e) => handleRevisionSwitch(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-sky-300"
            >
              {project.revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} ({r.design_code.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleCopyShare}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500"
            >
              <Share2 className="h-3.5 w-3.5 text-sky-400" />
              {copiedShare ? "Share Link Copied!" : "Share Review Link"}
            </button>

            {activeRevId && (
              <div className="flex items-center gap-1">
                {(["pdf", "csv", "json", "sarif"] as const).map((fmt) => (
                  <a
                    key={fmt}
                    href={datumApi.exportUrl(activeRevId, fmt)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] uppercase text-slate-300 hover:border-sky-500 hover:text-sky-300"
                  >
                    <Download className="h-3 w-3" />
                    {fmt}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Summary KPI Strip + Revision Diff Banner */}
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 border-t border-slate-900 px-4 py-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab("sheet")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                activeTab === "sheet"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              2D Sheet Viewer
            </button>
            <button
              onClick={() => setActiveTab("split")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                activeTab === "split"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Columns className="h-3.5 w-3.5" />
              Split Evidence
            </button>
            <button
              onClick={() => setActiveTab("members")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                activeTab === "members"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Members ({report.counts.total_members})
            </button>
            <button
              onClick={() => setActiveTab("rules")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                activeTab === "rules"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Code & Custom Rules
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
            <span className="text-rose-400">CRITICAL: {report.counts.critical}</span>
            <span className="text-amber-400">WARNING: {report.counts.warning}</span>
            <span className="text-sky-400">INFO: {report.counts.info}</span>
            {report.revision_diff && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                <GitCompare className="h-3 w-3" />
                Resolved: {report.revision_diff.resolved_fingerprints.length} · New:{" "}
                {report.revision_diff.new_regression_fingerprints.length} · Open:{" "}
                {report.revision_diff.persistent_fingerprints.length}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <div className="mx-auto grid max-w-[1600px] grid-cols-1 gap-4 p-4 xl:grid-cols-12">
        {/* Left/Center Main Canvas */}
        <div className="space-y-3 xl:col-span-8">
          {activeTab === "sheet" && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {graph.documents.map((doc) => (
                  <button
                    key={doc.document_id}
                    onClick={() => setActiveDocumentId(doc.document_id)}
                    className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition ${
                      activeDoc?.document_id === doc.document_id
                        ? "border-sky-500 bg-sky-500/15 text-sky-200"
                        : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {doc.filename}
                  </button>
                ))}
              </div>
              {activeDoc && (
                <SheetCanvas
                  documentId={activeDoc.document_id}
                  filename={activeDoc.filename}
                  issues={filteredIssues}
                  selectedIssue={selectedIssue}
                  onSelectIssue={setSelectedIssue}
                />
              )}
            </>
          )}

          {activeTab === "split" && (
            <SplitEvidenceView
              graph={graph}
              issues={filteredIssues}
              selectedIssue={selectedIssue}
              onSelectIssue={setSelectedIssue}
            />
          )}

          {activeTab === "members" && (
            <MemberTable
              graph={graph}
              onMergeMembers={handleMerge}
              onJumpToDocument={(docId) => {
                setActiveDocumentId(docId);
                setActiveTab("sheet");
              }}
            />
          )}

          {activeTab === "rules" && activeRevId && (
            <CustomRuleEditor
              revisionId={activeRevId}
              designCode={report.design_code}
              initialYaml={project.custom_rules_yaml}
              onProfileUpdated={() => loadWorkspace(activeRevId)}
            />
          )}
        </div>

        {/* Right Issue Queue + Clause & Formula Inspector */}
        <div className="space-y-4 xl:col-span-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <span>Audit Findings ({filteredIssues.length})</span>
              </div>
              <div className="flex gap-1 text-[11px]">
                {(["all", "critical", "warning", "info"] as const).map((sev) => (
                  <button
                    key={sev}
                    onClick={() => setSeverityFilter(sev)}
                    className={`rounded px-2 py-0.5 capitalize ${
                      severityFilter === sev
                        ? "bg-sky-500/20 text-sky-300"
                        : "text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[300px] space-y-1.5 overflow-y-auto pr-1">
              {filteredIssues.map((issue) => {
                const active = selectedIssue?.issue_id === issue.issue_id;
                return (
                  <button
                    key={issue.issue_id}
                    onClick={() => setSelectedIssue(issue)}
                    className={`w-full rounded-lg border p-2.5 text-left transition ${
                      active
                        ? "border-sky-500 bg-sky-500/10"
                        : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          SEV_BADGE[issue.severity]
                        }`}
                      >
                        {issue.severity}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {issue.member_id ?? "PROJECT"} · {issue.decision.status}
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs font-medium text-slate-200">
                      {issue.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <ClauseDrawer
            issue={selectedIssue}
            onUpdateDecision={handleDecision}
            onOpenSplitView={() => setActiveTab("split")}
          />
        </div>
      </div>
    </div>
  );
};
