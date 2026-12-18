import React, { useState } from "react";
import { Calculator, CheckCircle2, FileText, ShieldAlert } from "lucide-react";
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
}

export const ClauseDrawer: React.FC<Props> = ({
  issue,
  onUpdateDecision,
  onOpenSplitView,
}) => {
  const [status, setStatus] = useState<ReviewStatus>(issue?.decision.status ?? "open");
  const [rationale, setRationale] = useState(issue?.decision.rationale ?? "");
  const [reviewer, setReviewer] = useState(issue?.decision.reviewer_name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    setStatus(issue?.decision.status ?? "open");
    setRationale(issue?.decision.rationale ?? "");
    setReviewer(issue?.decision.reviewer_name ?? "");
    setError(null);
  }, [issue?.issue_id]);

  if (!issue) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-xs text-slate-500">
        Click any issue or drawing pin to inspect formula traces, code clauses, and evidence.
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/80 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-wider text-sky-400">
            {issue.rule_id}
          </span>
          <h3 className="mt-0.5 text-sm font-semibold text-slate-100">{issue.title}</h3>
        </div>
        {issue.evidence.length >= 2 && (
          <button
            onClick={onOpenSplitView}
            className="shrink-0 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20"
          >
            Split View
          </button>
        )}
      </div>

      <p className="text-xs leading-relaxed text-slate-300">{issue.explanation}</p>

      {issue.calculation_trace && (
        <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <Calculator className="h-3.5 w-3.5" />
            <span>{issue.calculation_trace.clause}</span>
          </div>
          <div className="rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-sky-300">
            {issue.calculation_trace.formula}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded bg-slate-900/70 p-2">
              <div className="text-[10px] uppercase text-slate-500">Actual</div>
              <div className="font-mono font-semibold text-rose-400">
                {issue.calculation_trace.actual_value} {issue.calculation_trace.unit}
              </div>
            </div>
            <div className="rounded bg-slate-900/70 p-2">
              <div className="text-[10px] uppercase text-slate-500">Code Limit</div>
              <div className="font-mono font-semibold text-emerald-400">
                {issue.calculation_trace.threshold_value} {issue.calculation_trace.unit}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <FileText className="h-3.5 w-3.5" />
          <span>Source Evidence ({issue.evidence.length})</span>
        </div>
        {issue.evidence.map((ev, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-200">{ev.label}</span>
              <span className="font-mono font-semibold text-sky-300">
                {ev.value} {ev.unit}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
              <span>
                {ev.source.filename} · p.{ev.source.page}
                {ev.source.sheet_ref ? ` · ${ev.source.sheet_ref}` : ""}
              </span>
              <span
                className={
                  ev.source.extraction_mode === "ocr" ? "text-amber-400" : "text-emerald-400"
                }
              >
                {ev.source.extraction_mode.toUpperCase()} ({Math.round(ev.source.confidence * 100)}%)
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>Engineer Triage Decision</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as ReviewStatus)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="open">Open</option>
            <option value="fixed">Fixed</option>
            <option value="false_positive">False Positive</option>
            <option value="waived">Waived</option>
          </select>
          <input
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            placeholder="Engineer initials / name"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />
        </div>
        <textarea
          rows={2}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="Engineer rationale (required when waiving or marking false positive)"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        {error && <p className="text-xs text-rose-400">{error}</p>}
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save Review Decision"}
        </button>
      </div>
    </div>
  );
};
