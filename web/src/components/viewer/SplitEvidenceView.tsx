import React, { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import type { AuditIssue, BuildingGraph } from "../../api/client";
import { SheetCanvas } from "./SheetCanvas";

interface Props {
  graph: BuildingGraph;
  issues: AuditIssue[];
  selectedIssue: AuditIssue | null;
  onSelectIssue: (issue: AuditIssue) => void;
}

export const SplitEvidenceView: React.FC<Props> = ({
  graph,
  issues,
  selectedIssue,
  onSelectIssue,
}) => {
  const leftEv = selectedIssue?.evidence[0];
  const rightEv =
    selectedIssue?.evidence.find(
      (e) =>
        e.source.document_id !== leftEv?.source.document_id &&
        String(e.value) !== String(leftEv?.value)
    ) ??
    selectedIssue?.evidence.find((e) => e.source.document_id !== leftEv?.source.document_id) ??
    selectedIssue?.evidence[1];

  const [leftDocId, setLeftDocId] = useState<string>(
    leftEv?.source.document_id ?? graph.documents[0]?.document_id ?? ""
  );
  const [rightDocId, setRightDocId] = useState<string>(
    rightEv?.source.document_id ??
      graph.documents[1]?.document_id ??
      graph.documents[0]?.document_id ??
      ""
  );

  // Auto-sync split panes whenever a new issue with multi-doc evidence is selected
  useEffect(() => {
    if (leftEv?.source.document_id) setLeftDocId(leftEv.source.document_id);
    if (rightEv?.source.document_id) {
      setRightDocId(rightEv.source.document_id);
    } else if (graph.documents.length > 1) {
      const other = graph.documents.find((d) => d.document_id !== leftEv?.source.document_id);
      if (other) setRightDocId(other.document_id);
    }
  }, [selectedIssue?.issue_id]);

  const leftDoc =
    graph.documents.find((d) => d.document_id === leftDocId) ?? graph.documents[0];
  const rightDoc =
    graph.documents.find((d) => d.document_id === rightDocId) ??
    graph.documents[1] ??
    graph.documents[0];

  if (!leftDoc) {
    return (
      <div
        className="datum-surface rounded-xl p-10 text-center text-sm"
        style={{ color: "var(--ink-muted)" }}
      >
        Upload at least two documents to compare conflicting callouts side by side.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Side-by-Side Comparison Header */}
      <div className="datum-surface flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4" style={{ color: "var(--accent)" }} />
          <span className="text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
            Split-Screen Evidence Comparator
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={leftDoc.document_id}
            onChange={(e) => setLeftDocId(e.target.value)}
            className="datum-input rounded-md px-2.5 py-1 font-mono text-[11px]"
          >
            {graph.documents.map((d) => (
              <option key={d.document_id} value={d.document_id}>
                Left: {d.filename}
              </option>
            ))}
          </select>
          <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
            vs
          </span>
          {rightDoc && (
            <select
              value={rightDoc.document_id}
              onChange={(e) => setRightDocId(e.target.value)}
              className="datum-input rounded-md px-2.5 py-1 font-mono text-[11px]"
            >
              {graph.documents.map((d) => (
                <option key={d.document_id} value={d.document_id}>
                  Right: {d.filename}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Live Conflict Delta Strip when an issue has 2+ evidence sources */}
      {selectedIssue && leftEv && rightEv && (
        <div
          className="grid grid-cols-1 gap-2 rounded-xl px-4 py-2.5 sm:grid-cols-2"
          style={{
            backgroundColor: "var(--critical-soft)",
            border: "1px solid var(--critical-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              {leftEv.label} ({leftEv.source.filename})
            </span>
            <span className="font-mono font-bold tabular-nums" style={{ color: "var(--critical)" }}>
              {leftEv.value} {leftEv.unit}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
              {rightEv.label} ({rightEv.source.filename})
            </span>
            <span className="font-mono font-bold tabular-nums" style={{ color: "var(--accent)" }}>
              {rightEv.value} {rightEv.unit}
            </span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <SheetCanvas
          documentId={leftDoc.document_id}
          filename={leftDoc.filename}
          graph={graph}
          issues={issues}
          selectedIssue={selectedIssue}
          onSelectIssue={onSelectIssue}
          page={leftEv?.source.page ?? 1}
          height={510}
        />
        {rightDoc && (
          <SheetCanvas
            documentId={rightDoc.document_id}
            filename={rightDoc.filename}
            graph={graph}
            issues={issues}
            selectedIssue={selectedIssue}
            onSelectIssue={onSelectIssue}
            page={rightEv?.source.page ?? 1}
            height={510}
          />
        )}
      </div>
    </div>
  );
};
