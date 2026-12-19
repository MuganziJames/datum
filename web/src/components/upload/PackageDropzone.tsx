import React, { useState } from "react";
import { FileSpreadsheet, FileText, Layers, Trash2, UploadCloud } from "lucide-react";
import type { DesignCode, DocumentRole } from "../../api/client";

interface StagedFile {
  file: File;
  role: DocumentRole;
}

const ROLE_OPTIONS: Array<{ value: DocumentRole; label: string }> = [
  { value: "ga_drawing", label: "GA Drawing" },
  { value: "detail_sheet", label: "Detail Sheet" },
  { value: "calc_pack", label: "Calc Pack" },
  { value: "schedule_bbs", label: "Schedule / BBS" },
  { value: "boq", label: "BOQ" },
  { value: "bim_ifc", label: "IFC Model" },
  { value: "general_notes", label: "General Notes" },
];

const CODE_OPTIONS: Array<{ value: DesignCode; code: string; desc: string }> = [
  { value: "ec2", code: "Eurocode 2", desc: "EN 1992-1-1" },
  { value: "bs8110", code: "BS 8110", desc: "BS 8110-1:1997" },
  { value: "aci318", code: "ACI 318", desc: "ACI 318-19" },
];

function guessRole(filename: string): DocumentRole {
  const n = filename.toLowerCase();
  if (n.endsWith(".ifc")) return "bim_ifc";
  if (n.endsWith(".xlsx") || n.endsWith(".csv")) return n.includes("boq") ? "boq" : "schedule_bbs";
  if (n.includes("calc") || n.includes("prokon") || n.includes("etabs")) return "calc_pack";
  if (n.includes("detail") || n.includes("sec")) return "detail_sheet";
  if (n.includes("note") || n.includes("spec")) return "general_notes";
  return "ga_drawing";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface Props {
  onSubmit: (
    projectName: string,
    revisionLabel: string,
    designCode: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => Promise<void>;
  busy?: boolean;
  compact?: boolean;
  defaultProjectName?: string;
  defaultRevisionLabel?: string;
  defaultDesignCode?: DesignCode;
  hideProjectName?: boolean;
  submitLabel?: string;
}

export const PackageDropzone: React.FC<Props> = ({
  onSubmit,
  busy,
  compact,
  defaultProjectName = "Structural Package Audit",
  defaultRevisionLabel = "Rev A",
  defaultDesignCode = "ec2",
  hideProjectName = false,
  submitLabel = "Run Structural Audit",
}) => {
  const [projectName, setProjectName] = useState(defaultProjectName);
  const [revisionLabel, setRevisionLabel] = useState(defaultRevisionLabel);
  const [designCode, setDesignCode] = useState<DesignCode>(defaultDesignCode);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [dragging, setDragging] = useState(false);

  const addFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const next = Array.from(fileList).map((f) => ({
      file: f,
      role: guessRole(f.name),
    }));
    setStaged((prev) => [...prev, ...next]);
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staged.length) return;
    await onSubmit(
      projectName,
      revisionLabel,
      designCode,
      staged.map((s) => s.file),
      staged.map((s) => s.role)
    );
  };

  return (
    <form
      onSubmit={handleRun}
      className={`datum-surface rounded-xl ${compact ? "p-4" : "p-6 sm:p-7"}`}
    >
      {!compact && (
        <div
          className="mb-5 flex flex-wrap items-baseline justify-between gap-2 pb-4"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div>
            <h2
              className="text-base font-semibold tracking-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              Audit Your Own Structural Package
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: "var(--ink-muted)" }}>
              Upload multi-discipline sheets, calculation packs, CAD/BIM models, and bar bending
              schedules.
            </p>
          </div>
          <span
            className="font-mono text-[11px] uppercase tracking-wider"
            style={{ color: "var(--ink-muted)" }}
          >
            PDF · DXF · IFC · XLSX · CSV
          </span>
        </div>
      )}

      <div className={`mb-5 grid grid-cols-1 gap-4 ${hideProjectName ? "sm:grid-cols-2" : "lg:grid-cols-12"}`}>
        {!hideProjectName && (
          <div className="lg:col-span-4">
            <label
              htmlFor="datum-project-name"
              className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--ink-muted)" }}
            >
              Project Name
            </label>
            <input
              id="datum-project-name"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="datum-input w-full rounded-lg px-3 py-2 text-sm"
            />
          </div>
        )}

        <div className={hideProjectName ? "" : "lg:col-span-2"}>
          <label
            htmlFor="datum-rev-label"
            className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--ink-muted)" }}
          >
            Revision
          </label>
          <input
            id="datum-rev-label"
            value={revisionLabel}
            onChange={(e) => setRevisionLabel(e.target.value)}
            className="datum-input w-full rounded-lg px-3 py-2 font-mono text-sm"
          />
        </div>

        <div className={hideProjectName ? "" : "lg:col-span-6"}>
          <span
            className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--ink-muted)" }}
          >
            Design Code Profile
          </span>
          <div
            className="grid grid-cols-3 gap-1.5 rounded-lg p-1"
            style={{
              backgroundColor: "var(--bg-inset)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {CODE_OPTIONS.map((opt) => {
              const active = designCode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDesignCode(opt.value)}
                  className="rounded-md px-2.5 py-1.5 text-left transition"
                  style={{
                    backgroundColor: active ? "var(--bg-surface)" : "transparent",
                    border: active
                      ? "1px solid var(--accent-border)"
                      : "1px solid transparent",
                    boxShadow: active ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                  }}
                >
                  <div
                    className="text-xs font-semibold leading-tight"
                    style={{ color: active ? "var(--accent)" : "var(--ink-primary)" }}
                  >
                    {opt.code}
                  </div>
                  <div
                    className="font-mono text-[10px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        className="flex cursor-pointer flex-col items-center justify-center rounded-xl px-6 py-8 text-center transition"
        style={{
          backgroundColor: dragging ? "var(--accent-soft)" : "var(--bg-inset)",
          border: `1.5px dashed ${dragging ? "var(--accent)" : "var(--border-strong)"}`,
        }}
      >
        <div
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg"
          style={{
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "var(--accent)",
          }}
        >
          <UploadCloud className="h-5 w-5" />
        </div>
        <span className="text-sm font-medium" style={{ color: "var(--ink-primary)" }}>
          Drop structural PDFs, CAD (.dxf), BIM (.ifc), or Excel/CSV schedules
        </span>
        <span className="mt-1 text-xs" style={{ color: "var(--ink-muted)" }}>
          Or click to browse files — document roles are auto-classified and editable below
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,.dxf,.ifc,.xlsx,.xlsm,.csv,.txt"
          onChange={(e) => addFiles(e.target.files)}
          className="hidden"
        />
      </label>

      {staged.length > 0 && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono font-semibold" style={{ color: "var(--ink-secondary)" }}>
              Staged Package ({staged.length} {staged.length === 1 ? "file" : "files"})
            </span>
            <button
              type="button"
              onClick={() => setStaged([])}
              className="font-mono text-[11px] hover:underline"
              style={{ color: "var(--ink-muted)" }}
            >
              Clear all
            </button>
          </div>
          {staged.map((item, idx) => {
            const isSheet =
              item.file.name.toLowerCase().endsWith(".xlsx") ||
              item.file.name.toLowerCase().endsWith(".csv");
            return (
              <div
                key={`${item.file.name}-${idx}`}
                className="datum-inset flex flex-wrap items-center justify-between gap-3 rounded-lg px-3.5 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {isSheet ? (
                    <FileSpreadsheet
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--pass)" }}
                    />
                  ) : (
                    <FileText
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--accent)" }}
                    />
                  )}
                  <div className="min-w-0">
                    <div
                      className="truncate font-mono text-xs font-medium"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {item.file.name}
                    </div>
                    <div
                      className="font-mono text-[10px] tabular-nums"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {formatBytes(item.file.size)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={item.role}
                    onChange={(e) => {
                      const role = e.target.value as DocumentRole;
                      setStaged((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, role } : s))
                      );
                    }}
                    className="datum-input rounded-md px-2.5 py-1 text-xs"
                  >
                    {ROLE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setStaged((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-md p-1.5 transition hover:opacity-80"
                    style={{ color: "var(--ink-muted)" }}
                    title="Remove file"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Deterministic verification · Zero external API keys required
        </span>
        <button
          id="datum-run-upload-btn"
          type="submit"
          disabled={!staged.length || busy}
          className="datum-btn-primary inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Layers className="h-4 w-4" />
          {busy ? "Parsing & Auditing Package..." : submitLabel}
        </button>
      </div>
    </form>
  );
};
