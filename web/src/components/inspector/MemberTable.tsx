import React, { useState } from "react";
import { Check, GitMerge, Pencil, Search, X } from "lucide-react";
import type { AuditIssue, BuildingGraph, CanonicalMember } from "../../api/client";

interface Props {
  graph: BuildingGraph;
  issues: AuditIssue[];
  onMergeMembers: (sourceId: string, targetId: string) => Promise<void>;
  onOverrideMember: (memberId: string, overrides: Record<string, unknown>) => Promise<void>;
  onJumpToDocument: (docId: string, page?: number) => void;
}

function summarizeMember(m: CanonicalMember) {
  const ov = m.manual_overrides ?? {};
  const firstGeom = m.assertions.find((a) => a.geometry.width_mm || a.geometry.thickness_mm)?.geometry;
  const width = (ov.width_mm as number | undefined) ?? firstGeom?.width_mm ?? null;
  const depth = (ov.depth_mm as number | undefined) ?? firstGeom?.depth_mm ?? null;
  const thk = (ov.thickness_mm as number | undefined) ?? firstGeom?.thickness_mm ?? null;
  const cover =
    (ov.cover_mm as number | undefined) ??
    m.assertions.find((a) => a.geometry.cover_mm != null)?.geometry.cover_mm ??
    null;

  const firstMat = m.assertions.find((a) => a.material.concrete_grade || a.material.fck_mpa)?.material;
  const grade =
    firstMat?.concrete_grade ??
    (ov.fck_mpa ? `fck=${ov.fck_mpa}` : firstMat?.fck_mpa ? `fck=${firstMat.fck_mpa}` : "—");

  const firstRebar = m.assertions.find(
    (a) =>
      (a.reinforcement.bottom_bars?.length ?? 0) > 0 ||
      (a.reinforcement.vertical_bars?.length ?? 0) > 0
  )?.reinforcement;
  const rebarText = [
    ...(firstRebar?.bottom_bars ?? []).map((b) => b.raw_text),
    ...(firstRebar?.vertical_bars ?? []).map((b) => b.raw_text),
  ].join("+");
  const asProv =
    firstRebar?.as_provided_bottom_mm2 ?? firstRebar?.as_provided_vertical_mm2 ?? null;

  return {
    width,
    depth,
    thk,
    cover,
    grade,
    sectionText: width && depth ? `${width}×${depth}` : thk ? `t=${thk}` : "—",
    rebarText: rebarText || "—",
    asProv,
  };
}

export const MemberTable: React.FC<Props> = ({
  graph,
  issues,
  onMergeMembers,
  onOverrideMember,
  onJumpToDocument,
}) => {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [mergeSrc, setMergeSrc] = useState("");
  const [mergeTgt, setMergeTgt] = useState("");
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [ovWidth, setOvWidth] = useState("");
  const [ovDepth, setOvDepth] = useState("");
  const [ovCover, setOvCover] = useState("");

  const allMembers = Object.values(graph.members).sort((a, b) =>
    a.member_id.localeCompare(b.member_id, undefined, { numeric: true, sensitivity: "base" })
  );
  const memberTypes = Array.from(new Set(allMembers.map((m) => m.member_type))).sort();

  const members = allMembers.filter((m) => {
    if (typeFilter !== "all" && m.member_type !== typeFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      m.member_id.toLowerCase().includes(q) ||
      m.member_type.toLowerCase().includes(q) ||
      m.aliases.some((a) => a.toLowerCase().includes(q)) ||
      (m.storey ?? "").toLowerCase().includes(q) ||
      (m.grid_ref ?? "").toLowerCase().includes(q)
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

  const startEdit = (m: CanonicalMember) => {
    const s = summarizeMember(m);
    setEditingId(m.member_id);
    setOvWidth(s.width != null ? String(s.width) : "");
    setOvDepth(s.depth != null ? String(s.depth) : "");
    setOvCover(s.cover != null ? String(s.cover) : "");
  };

  const saveEdit = async (memberId: string) => {
    const overrides: Record<string, unknown> = {};
    if (ovWidth.trim() && !Number.isNaN(Number(ovWidth))) overrides.width_mm = Number(ovWidth);
    if (ovDepth.trim() && !Number.isNaN(Number(ovDepth))) overrides.depth_mm = Number(ovDepth);
    if (ovCover.trim() && !Number.isNaN(Number(ovCover))) overrides.cover_mm = Number(ovCover);
    setBusy(true);
    try {
      await onOverrideMember(memberId, overrides);
      setEditingId(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Filter & Alias Merge Toolbar */}
      <div className="datum-surface flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
        <div className="flex min-w-[240px] flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5"
              style={{ color: "var(--ink-muted)" }}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID, alias, storey, grid (B12, C4, L2)..."
              className="datum-input w-full rounded-lg py-2 pl-8 pr-3 text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {["all", ...memberTypes].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className="rounded-md px-2.5 py-1.5 font-mono text-[11px] capitalize transition"
                style={{
                  backgroundColor: typeFilter === t ? "var(--accent-soft)" : "var(--bg-inset)",
                  color: typeFilter === t ? "var(--accent)" : "var(--ink-muted)",
                  border: `1px solid ${typeFilter === t ? "var(--accent-border)" : "var(--border-subtle)"}`,
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={mergeSrc}
            onChange={(e) => setMergeSrc(e.target.value)}
            className="datum-input rounded-lg px-2.5 py-1.5 font-mono text-xs"
          >
            <option value="">Merge alias...</option>
            {Object.keys(graph.members).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <span className="font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
            →
          </span>
          <select
            value={mergeTgt}
            onChange={(e) => setMergeTgt(e.target.value)}
            className="datum-input rounded-lg px-2.5 py-1.5 font-mono text-xs"
          >
            <option value="">Into canonical...</option>
            {Object.keys(graph.members).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleMerge}
            disabled={!mergeSrc || !mergeTgt || mergeSrc === mergeTgt || busy}
            className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs disabled:opacity-40"
          >
            <GitMerge className="h-3.5 w-3.5" />
            Merge
          </button>
        </div>
      </div>

      {/* Canonical Member Schedule Table */}
      <div className="datum-surface overflow-x-auto rounded-xl">
        <table className="w-full text-left text-xs">
          <thead
            style={{
              backgroundColor: "var(--bg-inset)",
              borderBottom: "1px solid var(--border-subtle)",
              color: "var(--ink-muted)",
            }}
          >
            <tr className="font-mono text-[10px] uppercase tracking-wider">
              <th className="px-4 py-3">Member</th>
              <th className="px-4 py-3">Storey / Grid</th>
              <th className="px-4 py-3">Section (mm)</th>
              <th className="px-4 py-3">Main Steel</th>
              <th className="px-4 py-3">Material / Cover</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Source Sheets</th>
              <th className="px-4 py-3 text-right">Override</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
            {members.map((m) => {
              const s = summarizeMember(m);
              const memberIssues = issues.filter((i) => i.member_id === m.member_id);
              const critCount = memberIssues.filter((i) => i.severity === "critical").length;
              const isEditing = editingId === m.member_id;

              return (
                <tr
                  key={m.member_id}
                  className="transition hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className="font-mono font-bold"
                        style={{ color: "var(--accent)" }}
                      >
                        {m.member_id}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] capitalize"
                        style={{
                          backgroundColor: "var(--bg-inset)",
                          border: "1px solid var(--border-subtle)",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        {m.member_type}
                      </span>
                    </div>
                    {m.aliases.length > 0 && (
                      <div
                        className="mt-0.5 font-mono text-[10px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        Aliases: {m.aliases.join(", ")}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono" style={{ color: "var(--ink-secondary)" }}>
                    {m.storey ?? "—"} {m.grid_ref ? `@ ${m.grid_ref}` : ""}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums" style={{ color: "var(--ink-primary)" }}>
                    {isEditing ? (
                      <div className="flex items-center gap-1">
                        <input
                          value={ovWidth}
                          onChange={(e) => setOvWidth(e.target.value)}
                          placeholder="b"
                          className="datum-input w-14 rounded px-1.5 py-1 text-xs"
                        />
                        <span>×</span>
                        <input
                          value={ovDepth}
                          onChange={(e) => setOvDepth(e.target.value)}
                          placeholder="h"
                          className="datum-input w-14 rounded px-1.5 py-1 text-xs"
                        />
                      </div>
                    ) : (
                      s.sectionText
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <div>{s.rebarText}</div>
                    {s.asProv != null && (
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        As={s.asProv} mm²
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    {isEditing ? (
                      <input
                        value={ovCover}
                        onChange={(e) => setOvCover(e.target.value)}
                        placeholder="Cover mm"
                        className="datum-input w-20 rounded px-1.5 py-1 text-xs"
                      />
                    ) : (
                      <>
                        {s.grade}
                        {s.cover != null ? ` · c=${s.cover}mm` : ""}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {critCount > 0 ? (
                      <span className="datum-sev-critical rounded px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums">
                        {critCount} CRIT · {memberIssues.length} total
                      </span>
                    ) : memberIssues.length > 0 ? (
                      <span className="datum-sev-warning rounded px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums">
                        {memberIssues.length} WARN
                      </span>
                    ) : (
                      <span className="datum-sev-pass rounded px-2 py-0.5 font-mono text-[10px] font-semibold">
                        PASS
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {m.assertions.map((a) => (
                        <button
                          key={a.assertion_id}
                          type="button"
                          onClick={() => onJumpToDocument(a.source.document_id, a.source.page)}
                          className="datum-btn-secondary rounded px-2 py-0.5 font-mono text-[10px]"
                        >
                          {a.source.filename}
                          {a.source.extraction_mode === "ocr"
                            ? ` (OCR ${Math.round(a.source.confidence * 100)}%)`
                            : ""}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {isEditing ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => saveEdit(m.member_id)}
                          className="datum-btn-primary rounded p-1.5"
                          title="Save field override"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="datum-btn-secondary rounded p-1.5"
                          title="Cancel"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startEdit(m)}
                        className="datum-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                        title="Override extracted fields"
                      >
                        <Pencil className="h-3 w-3" />
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
