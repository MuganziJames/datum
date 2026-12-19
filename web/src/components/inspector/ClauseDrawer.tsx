import React, { useState } from "react";
import {
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns,
  ExternalLink,
  Lightbulb,
} from "lucide-react";
import type { AuditIssue, ReviewStatus } from "../../api/client";

export function formatCategoryLabel(category: string): string {
  switch (category) {
    case "cross_doc_diff":
      return "File Mismatch";
    case "code_violation":
      return "Design Code Rule";
    case "load_path":
      return "Load-Path Check";
    case "orphan_member":
      return "Missing Member";
    case "sanity_guard":
      return "Schedule / Typo Check";
    case "custom_rule":
      return "Custom Office Rule";
    default:
      return "Structural Check";
  }
}

export function getRecommendedFix(issue: AuditIssue): string {
  const r = issue.rule_id.toUpperCase();
  if (r.includes("DIFF-GEOM")) {
    return "Confirm the intended section dimensions and update the mismatched drawing, calculation sheet, or schedule so all documents show the same size.";
  }
  if (r.includes("DIFF-REBAR-AS") || r.includes("RHO-MIN")) {
    return "Increase bar count or bar diameter so provided steel area (As,prov) meets the required minimum steel area, or verify section dimensions.";
  }
  if (r.includes("RHO-MAX") || r.includes("CONGESTION")) {
    return "Use fewer larger-diameter bars, arrange bars in two layers, or increase the concrete section size to avoid steel congestion.";
  }
  if (r.includes("DIFF-REBAR")) {
    return "Align the bar count and diameter between the drawing, calculation pack, and Bar Bending Schedule before ordering steel.";
  }
  if (r.includes("DIFF-MAT")) {
    return "Confirm the required concrete/steel grade with the design engineer and make general notes, drawings, and calcs consistent.";
  }
  if (r.includes("BBS-MISSING-LINKS")) {
    return "Add transverse shear links or column ties (e.g. Shape Code 51) for this member in the Bar Bending Schedule before steel fabrication.";
  }
  if (r.includes("MIN-BAR-DIA") || r.includes("MIN-BARS")) {
    return "Upgrade longitudinal reinforcement to meet minimum bar count and minimum bar diameter (≥ T12) detailing requirements.";
  }
  if (r.includes("LINK-SPACING") || r.includes("MAX-SPACING")) {
    return "Reduce bar or stirrup center-to-center spacing (e.g. to 150–200 mm c/c) so spacing stays within the code maximum.";
  }
  if (r.includes("COVER")) {
    return "Increase nominal concrete cover on the drawings and rebar schedule to satisfy durability exposure requirements.";
  }
  if (r.includes("WIDTH-TYPO") || r.includes("SANITY")) {
    return "Verify the extracted dimension for a decimal or trailing-zero typo (e.g. 2500 mm typed instead of 250 mm) and correct the sheet.";
  }
  if (r.includes("LOADPATH")) {
    return "Ensure supporting lower-storey columns are at least as large as columns above, or detail an explicit crank / transfer beam.";
  }
  if (r.includes("ORPHAN")) {
    return "Add the missing member callout onto the GA framing drawing, or remove obsolete member entries from calculations/schedules.";
  }
  if (r.includes("PUNCHING") || r.includes("LD")) {
    return "Verify long-term deflection and punching shear perimeter stress, or increase slab/beam depth.";
  }
  return "Verify the highlighted values on the referenced documents and update the detailing or calculation to resolve the discrepancy.";
}

interface Props {
  issue: AuditIssue | null;
  issueIndex?: number;
  totalIssues?: number;
  onPrevIssue?: () => void;
  onNextIssue?: () => void;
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
  issueIndex = 0,
  totalIssues = 0,
  onPrevIssue,
  onNextIssue,
  onUpdateDecision,
  onOpenSplitView,
  onJumpToEvidence,
}) => {
  const [pendingReasonStatus, setPendingReasonStatus] = useState<ReviewStatus | null>(null);
  const [rationale, setRationale] = useState(issue?.decision.rationale ?? "");
  const [reviewer, setReviewer] = useState(issue?.decision.reviewer_name ?? "");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showFormulaDetails, setShowFormulaDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    setPendingReasonStatus(null);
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
        Select any issue on the left (or click a redline pin on the drawing) to see what is wrong
        and how to fix it.
      </div>
    );
  }

  const currentStatus = issue.decision.status;

  const triggerQuickDecision = async (nextStatus: ReviewStatus) => {
    if (nextStatus === "waived" || nextStatus === "false_positive") {
      setPendingReasonStatus(nextStatus);
      setError(null);
      return;
    }
    setPendingReasonStatus(null);
    setError(null);
    setSaving(true);
    try {
      await onUpdateDecision(issue.issue_id, nextStatus, rationale, reviewer);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveReason = async () => {
    if (!pendingReasonStatus) return;
    if (!rationale.trim()) {
      setError("Please enter a short engineering note explaining why this is waived or dismissed.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onUpdateDecision(issue.issue_id, pendingReasonStatus, rationale, reviewer);
      setPendingReasonStatus(null);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision");
    } finally {
      setSaving(false);
    }
  };

  const trace = issue.calculation_trace;
  const traceInputs = trace ? Object.entries(trace.inputs) : [];

  return (
    <div className="datum-surface overflow-hidden rounded-xl">
      {/* Top Bar: Severity + Category + Prev/Next Stepper */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-inset)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              issue.severity === "critical"
                ? "datum-sev-critical"
                : issue.severity === "warning"
                  ? "datum-sev-warning"
                  : "datum-sev-info"
            }`}
          >
            {issue.severity === "critical"
              ? "Critical Must-Fix"
              : issue.severity === "warning"
                ? "Warning"
                : "Info"}
          </span>
          <span
            className="rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              color: "var(--ink-secondary)",
            }}
          >
            {formatCategoryLabel(issue.category)}
          </span>
          {issue.member_id && (
            <span
              className="font-mono text-xs font-bold"
              style={{ color: "var(--accent)" }}
            >
              Member {issue.member_id}
              {issue.storey ? ` · ${issue.storey}` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {issue.evidence.length >= 2 && (
            <button
              type="button"
              onClick={onOpenSplitView}
              className="datum-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              <Columns className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              Compare 2 Files
            </button>
          )}

          {totalIssues > 1 && (
            <div
              className="flex items-center rounded-lg"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <button
                type="button"
                disabled={issueIndex <= 0}
                onClick={onPrevIssue}
                className="px-2 py-1 text-xs disabled:opacity-35"
                style={{ color: "var(--ink-secondary)" }}
                title="Previous issue"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span
                className="px-1.5 font-mono text-[11px] tabular-nums"
                style={{ color: "var(--ink-muted)" }}
              >
                {issueIndex + 1} / {totalIssues}
              </span>
              <button
                type="button"
                disabled={issueIndex >= totalIssues - 1}
                onClick={onNextIssue}
                className="px-2 py-1 text-xs disabled:opacity-35"
                style={{ color: "var(--ink-secondary)" }}
                title="Next issue"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Diagnosis Body */}
      <div className="space-y-3.5 p-4">
        <div>
          <h3
            className="text-base font-bold leading-snug"
            style={{ color: "var(--ink-primary)" }}
          >
            {issue.title}
          </h3>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            {issue.explanation}
          </p>
        </div>

        {/* Visual Comparison Strip: Either Multi-File Evidence Cards OR Provided vs Code Limit */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {trace ? (
            <>
              <div
                className="rounded-lg px-3 py-2"
                style={{
                  backgroundColor: "var(--critical-soft)",
                  border: "1px solid var(--critical-border)",
                }}
              >
                <div
                  className="text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  Found in Your File
                </div>
                <div
                  className="mt-0.5 font-mono text-sm font-bold tabular-nums"
                  style={{ color: "var(--critical)" }}
                >
                  {trace.actual_value} {trace.unit}
                </div>
              </div>
              <div
                className="rounded-lg px-3 py-2"
                style={{
                  backgroundColor: "var(--pass-soft)",
                  border: "1px solid var(--pass-border)",
                }}
              >
                <div
                  className="text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  Code Requirement ({trace.clause})
                </div>
                <div
                  className="mt-0.5 font-mono text-sm font-bold tabular-nums"
                  style={{ color: "var(--pass)" }}
                >
                  {trace.threshold_value} {trace.unit}
                </div>
              </div>
            </>
          ) : (
            issue.evidence.map((ev, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onJumpToEvidence?.(ev.source.document_id, ev.source.page)}
                className="datum-inset group flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition hover:border-[var(--accent)]"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold" style={{ color: "var(--ink-primary)" }}>
                    {ev.label}
                  </div>
                  <div
                    className="mt-0.5 inline-flex items-center gap-1 truncate font-mono text-[10px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                    {ev.source.filename}
                    {ev.source.sheet_ref ? ` · ${ev.source.sheet_ref}` : ` · p.${ev.source.page}`}
                  </div>
                </div>
                <span
                  className="shrink-0 font-mono text-sm font-bold tabular-nums"
                  style={{ color: idx === 0 ? "var(--critical)" : "var(--accent)" }}
                >
                  {ev.value} {ev.unit}
                </span>
              </button>
            ))
          )}
        </div>

        {/* If trace exists AND evidence exists, show clickable source jump link + expandable formula */}
        {trace && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {issue.evidence.map((ev, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onJumpToEvidence?.(ev.source.document_id, ev.source.page)}
                  className="inline-flex items-center gap-1 font-mono text-[11px] hover:underline"
                  style={{ color: "var(--accent)" }}
                >
                  <ExternalLink className="h-3 w-3" />
                  Source: {ev.source.filename}
                  {ev.source.sheet_ref ? ` (${ev.source.sheet_ref})` : ` (p.${ev.source.page})`}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowFormulaDetails((v) => !v)}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              <Calculator className="h-3 w-3" style={{ color: "var(--accent)" }} />
              <span>{showFormulaDetails ? "Hide Equation & Inputs" : "Show Equation & Inputs"}</span>
              {showFormulaDetails ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          </div>
        )}

        {trace && showFormulaDetails && (
          <div className="datum-inset space-y-2 rounded-lg p-3">
            <div
              className="overflow-x-auto rounded-md px-2.5 py-1.5 font-mono text-[11px]"
              style={{ backgroundColor: "var(--bg-code)", color: "#d8e4f5" }}
            >
              {trace.formula}
            </div>
            {traceInputs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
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

        {/* Actionable Recommended Fix Box */}
        <div
          className="flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--accent-soft)",
            border: "1px solid var(--accent-border)",
          }}
        >
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
          <div>
            <span className="font-bold" style={{ color: "var(--ink-primary)" }}>
              Recommended Fix:{" "}
            </span>
            <span style={{ color: "var(--ink-secondary)" }}>{getRecommendedFix(issue)}</span>
          </div>
        </div>

        {/* Fast 1-Click Engineer Sign-Off Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 pt-2.5"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-semibold" style={{ color: "var(--ink-muted)" }}>
              Review Status:
            </span>
            {(
              [
                { id: "open", label: "Needs Review" },
                { id: "fixed", label: "✓ Mark Fixed" },
                { id: "waived", label: "Waive..." },
                { id: "false_positive", label: "Dismiss..." },
              ] as Array<{ id: ReviewStatus; label: string }>
            ).map((btn) => {
              const active =
                (pendingReasonStatus ?? currentStatus) === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  disabled={saving}
                  onClick={() => triggerQuickDecision(btn.id)}
                  className="rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                  style={{
                    backgroundColor: active
                      ? btn.id === "fixed"
                        ? "var(--pass-soft)"
                        : "var(--accent-soft)"
                      : "var(--bg-inset)",
                    color: active
                      ? btn.id === "fixed"
                        ? "var(--pass)"
                        : "var(--accent)"
                      : "var(--ink-secondary)",
                    border: `1px solid ${
                      active
                        ? btn.id === "fixed"
                          ? "var(--pass-border)"
                          : "var(--accent-border)"
                        : "var(--border-subtle)"
                    }`,
                  }}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>

          {savedNotice && (
            <span
              className="inline-flex items-center gap-1 text-xs font-semibold"
              style={{ color: "var(--pass)" }}
            >
              <Check className="h-3.5 w-3.5" />
              Saved
            </span>
          )}
          {!pendingReasonStatus && issue.decision.rationale && (
            <span className="truncate text-[11px] italic" style={{ color: "var(--ink-muted)" }}>
              Note: &ldquo;{issue.decision.rationale}&rdquo;
              {issue.decision.reviewer_name ? ` — ${issue.decision.reviewer_name}` : ""}
            </span>
          )}
        </div>

        {/* Inline Rationale Input ONLY when Waiving or Dismissing */}
        {pendingReasonStatus && (
          <div className="datum-inset space-y-2 rounded-lg p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="Required engineering reason (e.g. Verified in detailed FE model)"
                className="datum-input rounded-lg px-3 py-1.5 text-xs sm:col-span-2"
              />
              <div className="flex gap-1.5">
                <input
                  value={reviewer}
                  onChange={(e) => setReviewer(e.target.value)}
                  placeholder="Initials"
                  className="datum-input w-20 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveReason}
                  className="datum-btn-primary inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Save
                </button>
              </div>
            </div>
            {error && (
              <p className="text-xs font-medium" style={{ color: "var(--critical)" }}>
                {error}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
