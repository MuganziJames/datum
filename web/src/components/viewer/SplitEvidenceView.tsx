import React from "react";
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
  const rightEv = selectedIssue?.evidence[1];

  const leftDoc =
    graph.documents.find((d) => d.document_id === leftEv?.source.document_id) ??
    graph.documents[0];
  const rightDoc =
    graph.documents.find((d) => d.document_id === rightEv?.source.document_id) ??
    graph.documents[1] ??
    graph.documents[0];

  if (!leftDoc) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
        Upload at least two documents to compare conflicting callouts side by side.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/80 px-4 py-2 text-xs text-slate-300">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-sky-400" />
          <span className="font-medium">Split-Screen Evidence Comparator</span>
        </div>
        {selectedIssue ? (
          <span className="font-mono text-amber-300">
            Comparing: {selectedIssue.title}
          </span>
        ) : (
          <span className="text-slate-500">Select a cross-document issue to pin both sides</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <SheetCanvas
          documentId={leftDoc.document_id}
          filename={leftDoc.filename}
          issues={issues}
          selectedIssue={selectedIssue}
          onSelectIssue={onSelectIssue}
          height={500}
        />
        {rightDoc && (
          <SheetCanvas
            documentId={rightDoc.document_id}
            filename={rightDoc.filename}
            issues={issues}
            selectedIssue={selectedIssue}
            onSelectIssue={onSelectIssue}
            height={500}
          />
        )}
      </div>
    </div>
  );
};
