import React, { useState } from "react";
import {
  Calculator,
  CheckCircle2,
  Columns,
  ExternalLink,
  FileText,
  ShieldAlert,
} from "lucide-react";
import type { AuditIssue, ReviewStatus } from "../../api/client";

interface Props {
  issue: AuditIssue | null;
  onUpdateDecision: (
    issueId: string,
    status: ReviewStatus,
    rationale: string,
    reviewer: string
  ) => Promise<void>;
  onOpenSplitView: () => void;
  onJumpToEvidence?: (documentId: string, page: number) => void;
}

export const ClauseDrawer: React.FC<Props> = ({
  issue,
  onUpdateDecision,
  onOpenSplitView,
  onJumpToEvidence,
}) => {
  const [status, setStatus] = useState<ReviewStatus>(issue?.decision.status ?? "open");
  const [rationale, setRationale] = useState(issue?.decision.rationale ?? "");
  const [reviewer, setReviewer] = useState(issue?.decision.reviewer_name ?? "");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    setStatus(issue?.decision.status ?? "open");
    setRationale(issue?.decision.rationale ?? "");
    setReviewer(issue?.decision.reviewer_name ?? "");
    setError(null);
    setSavedNotice(false);
  }, [issue?.issue_id]);

  if (!issue) {
    return (
      <div
        className="datum-surface rounded-xl p-6 text-center text-xs"
        style={{ color: "var(--ink-muted)" }}
      >
        Select any finding or sheet redline pin to inspect formulas, code clauses, and evidence.
      </div>
    );
  }

  const handleSave = async () => {
    if ((status === "waived" || status === "false_positive") && !rationale.trim()) {
      setError("Waiving or dismissing an issue requires an engineer rationale.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onUpdateDecision(issue.issue_id, status, rationale, reviewer);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision");
    } finally {
      setSaving(false);
    }
  };

  const traceInputs = issue.calculation_trace
    ? Object.entries(issue.calculation_trace.inputs)
    : [];

  return (
    <div className="datum-surface space-y-4 rounded-xl p-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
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
              className="font-mono text-[11px] font-semibold"
              style={{ color: "var(--accent)" }}
            >
              {issue.rule_id}
            </span>
            {issue.member_id && (
              <span
                className="font-mono text-[11px]"
                style={{ color: "var(--ink-muted)" }}
              >
                · {issue.member_id}
                {issue.storey ? ` (${issue.storey})` : ""}
              </span>
            )}
          </div>
          <h3
            className="mt-1.5 text-sm font-semibold leading-snug"
            style={{ color: "var(--ink-primary)" }}
          >
            {issue.title}
          </h3>
        </div>

        {issue.evidence.length >= 2 && (
          <button
            type="button"
            onClick={onOpenSplitView}
            className="datum-btn-secondary inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px]"
          >
            <Columns className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
            Split View
          </button>
        )}
      </div>

      <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
        {issue.explanation}
      </p>

      {/* Formula & Clause Trace Card */}
      {issue.calculation_trace && (
        <div className="datum-inset space-y-2.5 rounded-lg p-3">
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex items-center gap-1.5 text-xs font-semibold"
              style={{ color: "var(--accent)" }}
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>{issue.calculation_trace.clause}</span>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                issue.calculation_trace.passed ? "datum-sev-pass" : "datum-sev-critical"
              }`}
            >
              {issue.calculation_trace.passed ? "PASS" : "FAIL"}
            </span>
          </div>

          <div
            className="overflow-x-auto rounded-md px-2.5 py-2 font-mono text-[11px]"
            style={{
              backgroundColor: "var(--bg-code)",
              color: "#d8e4f5",
            }}
          >
            {issue.calculation_trace.formula}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div
              className="rounded-md p-2"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="font-mono text-[10px] uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                Actual
              </div>
              <div
                className="mt-0.5 font-mono text-sm font-bold tabular-nums"
                style={{ color: "var(--critical)" }}
              >
                {issue.calculation_trace.actual_value} {issue.calculation_trace.unit}
              </div>
            </div>
            <div
              className="rounded-md p-2"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="font-mono text-[10px] uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                Code Limit
              </div>
              <div
                className="mt-0.5 font-mono text-sm font-bold tabular-nums"
                style={{ color: "var(--pass)" }}
              >
                {issue.calculation_trace.threshold_value} {issue.calculation_trace.unit}
              </div>
            </div>
          </div>

          {traceInputs.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {traceInputs.map(([k, v]) => (
                <span
                  key={k}
                  className="rounded px-2 py-0.5 font-mono text-[10px] tabular-nums"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  {k} = <strong style={{ color: "var(--ink-primary)" }}>{String(v)}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Source Evidence Cards */}
      <div className="space-y-2">
        <div
          className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ink-muted)" }}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Source Evidence ({issue.evidence.length})</span>
        </div>
        {issue.evidence.map((ev, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onJumpToEvidence?.(ev.source.document_id, ev.source.page)}
            className="datum-inset group block w-full rounded-lg px-3 py-2 text-left text-xs transition hover:border-[var(--accent)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium" style={{ color: "var(--ink-primary)" }}>
                {ev.label}
              </span>
              <span
                className="shrink-0 font-mono font-semibold tabular-nums"
                style={{ color: "var(--accent)" }}
              >
                {ev.value} {ev.unit}
              </span>
            </div>
            <div
              className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px]"
              style={{ color: "var(--ink-muted)" }}
            >
              <span className="inline-flex items-center gap-1 truncate">
                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60 group-hover:opacity-100" />
                {ev.source.filename} · p.{ev.source.page}
                {ev.source.sheet_ref ? ` · ${ev.source.sheet_ref}` : ""}
              </span>
              <span
                className="shrink-0 font-semibold"
                style={{
                  color: ev.source.extraction_mode === "ocr" ? "var(--warning)" : "var(--pass)",
                }}
              >
                {ev.source.extraction_mode.toUpperCase()} {Math.round(ev.source.confidence * 100)}%
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Engineer Sign-Off / Triage Decision */}
      <div
        className="space-y-2.5 pt-3"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <div
          className="flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ink-muted)" }}
        >
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Engineer Triage Decision
          </span>
          {savedNotice && (
            <span style={{ color: "var(--pass)" }}>Saved</span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as ReviewStatus)}
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="open">Open</option>
            <option value="fixed">Fixed</option>
            <option value="false_positive">False Positive</option>
            <option value="waived">Waived</option>
          </select>
          <input
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            placeholder="Engineer initials"
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs"
          />
        </div>
        <textarea
          rows={2}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="Engineer rationale (required when waiving or marking false positive)"
          className="datum-input w-full rounded-lg px-2.5 py-1.5 text-xs"
        />
        {error && (
          <p className="text-xs font-medium" style={{ color: "var(--critical)" }}>
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="datum-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs disabled:opacity-40"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save Review Decision"}
        </button>
      </div>
    </div>
  );
};
