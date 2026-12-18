import React, { useState } from "react";
import { GitMerge, Search } from "lucide-react";
import type { BuildingGraph } from "../../api/client";

interface Props {
  graph: BuildingGraph;
  onMergeMembers: (sourceId: string, targetId: string) => Promise<void>;
  onJumpToDocument: (docId: string) => void;
}

export const MemberTable: React.FC<Props> = ({
  graph,
  onMergeMembers,
  onJumpToDocument,
}) => {
  const [query, setQuery] = useState("");
  const [mergeSrc, setMergeSrc] = useState("");
  const [mergeTgt, setMergeTgt] = useState("");
  const [busy, setBusy] = useState(false);

  const members = Object.values(graph.members).filter((m) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      m.member_id.toLowerCase().includes(q) ||
      m.member_type.toLowerCase().includes(q) ||
      m.aliases.some((a) => a.toLowerCase().includes(q)) ||
      (m.storey ?? "").toLowerCase().includes(q)
    );
  });

  const handleMerge = async () => {
    if (!mergeSrc || !mergeTgt || mergeSrc === mergeTgt) return;
    setBusy(true);
    try {
      await onMergeMembers(mergeSrc, mergeTgt);
      setMergeSrc("");
      setMergeTgt("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter members (B12, C4, L2, beam...)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={mergeSrc}
            onChange={(e) => setMergeSrc(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
          >
            <option value="">Merge alias...</option>
            {Object.keys(graph.members).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">→</span>
          <select
            value={mergeTgt}
            onChange={(e) => setMergeTgt(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
          >
            <option value="">Into canonical...</option>
            {Object.keys(graph.members).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <button
            onClick={handleMerge}
            disabled={!mergeSrc || !mergeTgt || mergeSrc === mergeTgt || busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
          >
            <GitMerge className="h-3.5 w-3.5" />
            Merge
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/80 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Canonical ID</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Storey / Grid</th>
              <th className="px-4 py-3">Aliases</th>
              <th className="px-4 py-3">Sources</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {members.map((m) => (
              <tr key={m.member_id} className="hover:bg-slate-800/40">
                <td className="px-4 py-3 font-mono font-semibold text-sky-300">
                  {m.member_id}
                </td>
                <td className="px-4 py-3 capitalize text-slate-300">{m.member_type}</td>
                <td className="px-4 py-3 font-mono text-slate-400">
                  {m.storey ?? "—"} {m.grid_ref ? `@ ${m.grid_ref}` : ""}
                </td>
                <td className="px-4 py-3 font-mono text-slate-400">
                  {m.aliases.length ? m.aliases.join(", ") : "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {m.assertions.map((a) => (
                      <button
                        key={a.assertion_id}
                        onClick={() => onJumpToDocument(a.source.document_id)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300 hover:border-sky-500 hover:text-sky-300"
                      >
                        {a.source.filename}
                        {a.source.extraction_mode === "ocr"
                          ? ` (OCR ${Math.round(a.source.confidence * 100)}%)`
                          : ""}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
