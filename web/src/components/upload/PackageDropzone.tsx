import React, { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  Info,
  PlayCircle,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { datumApi, type DesignCode, type DocumentRole } from "../../api/client";

export interface StagedFile {
  file: File;
  role: DocumentRole;
}

export const ROLE_OPTIONS: Array<{ value: DocumentRole; label: string }> = [
  { value: "ga_drawing", label: "GA Drawing / Plan" },
  { value: "calc_pack", label: "Calculation Sheet" },
  { value: "schedule_bbs", label: "Rebar Schedule (BBS)" },
  { value: "detail_sheet", label: "Detail Drawing" },
  { value: "boq", label: "Bill of Quantities (BOQ)" },
  { value: "bim_ifc", label: "BIM Model (.ifc)" },
  { value: "general_notes", label: "General Notes" },
];

const CODE_OPTIONS: Array<{ value: DesignCode; code: string; desc: string }> = [
  { value: "ec2", code: "Eurocode 2", desc: "EN 1992-1-1" },
  { value: "bs8110", code: "BS 8110", desc: "British Standard" },
  { value: "aci318", code: "ACI 318", desc: "US Concrete Code" },
];

export function guessRole(filename: string): DocumentRole {
  const n = filename.toLowerCase();
  if (n.endsWith(".ifc")) return "bim_ifc";
  if (n.endsWith(".xlsx") || n.endsWith(".xlsm") || n.endsWith(".csv")) {
    return n.includes("boq") ? "boq" : "schedule_bbs";
  }
  if (n.includes("bbs") || n.includes("sched")) return "schedule_bbs";
  if (n.includes("calc") || n.includes("prokon") || n.includes("etabs") || n.includes("orion")) {
    return "calc_pack";
  }
  if (n.includes("detail") || n.includes("sec")) return "detail_sheet";
  if (n.includes("note") || n.includes("spec")) return "general_notes";
  return "ga_drawing";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function deriveProjectNameFromFiles(files: StagedFile[]): string {
  if (!files.length) return "Structural Check";
  const first = files[0].file.name.replace(/\.[^.]+$/, "");
  const cleaned = first
    .replace(/[-_]+(rev\s*[a-z0-9]+|ga|calcs?|bbs|schedule)$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return cleaned ? `${cleaned} Check` : "Structural Check";
}

interface Props {
  onSubmit: (
    projectName: string,
    revisionLabel: string,
    designCode: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => Promise<void>;
  onTryDemo?: () => void;
  busy?: boolean;
  compact?: boolean;
  defaultProjectName?: string;
  defaultRevisionLabel?: string;
  defaultDesignCode?: DesignCode;
  hideProjectName?: boolean;
  hideCodePicker?: boolean;
  submitLabel?: string;
}

export const PackageDropzone: React.FC<Props> = ({
  onSubmit,
  onTryDemo,
  busy,
  compact,
  defaultProjectName = "",
  defaultRevisionLabel = "Rev A",
  defaultDesignCode = "ec2",
  hideProjectName = false,
  hideCodePicker = false,
  submitLabel,
}) => {
  const [projectName, setProjectName] = useState(defaultProjectName);
  const [customNameEdited, setCustomNameEdited] = useState(Boolean(defaultProjectName));
  const [revisionLabel, setRevisionLabel] = useState(defaultRevisionLabel);
  const [designCode, setDesignCode] = useState<DesignCode>(defaultDesignCode);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [showOptions, setShowOptions] = useState(false);

  const addFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const next = Array.from(fileList).map((f) => ({
      file: f,
      role: guessRole(f.name),
    }));
    setStaged((prev) => {
      const merged = [...prev, ...next];
      if (!customNameEdited && !hideProjectName) {
        setProjectName(deriveProjectNameFromFiles(merged));
      }
      return merged;
    });
  };

  const handleLoadSampleFiles = () => {
    const samples = datumApi.getSampleFilesForUploader();
    if (!samples.length) return;
    setStaged(samples);
    if (!customNameEdited && !hideProjectName) {
      setProjectName("Mid-Rise Level 2 Framing Check");
    }
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staged.length) return;
    const finalName = projectName.trim() || deriveProjectNameFromFiles(staged);
    await onSubmit(
      finalName,
      revisionLabel.trim() || "Rev A",
      designCode,
      staged.map((s) => s.file),
      staged.map((s) => s.role)
    );
  };

  const computedBtnLabel =
    submitLabel ??
    (staged.length === 0
      ? "Select Files Above to Run Check"
      : staged.length === 1
        ? "Check 1 File Now"
        : `Cross-Check ${staged.length} Files Now`);

  return (
    <form
      onSubmit={handleRun}
      className={`datum-elevated rounded-2xl ${compact ? "p-4" : "p-5 sm:p-6"}`}
    >
      {!compact && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              className="text-base font-bold tracking-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              Start a Structural Check
            </h2>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Drop 1 file for code &amp; schedule checks, or 2+ files to catch mismatches across documents.
            </p>
          </div>
          <button
            id="load-sample-files-btn"
            type="button"
            onClick={handleLoadSampleFiles}
            disabled={busy}
            className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
            title="Load 3 sample files (GA PDF + Calc PDF + BBS Excel) into the checker"
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
            Load 3 Sample Files
          </button>
        </div>
      )}

      {/* Step 1: Big Friendly Dropzone */}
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
        className="flex cursor-pointer flex-col items-center justify-center rounded-xl px-5 py-7 text-center transition"
        style={{
          backgroundColor: dragging ? "var(--accent-soft)" : "var(--bg-inset)",
          border: `2px dashed ${dragging ? "var(--accent)" : "var(--border-strong)"}`,
        }}
      >
        <div
          className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-xl"
          style={{
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "var(--accent)",
          }}
        >
          <UploadCloud className="h-5 w-5" />
        </div>
        <span className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
          {staged.length > 0
            ? "Drop more files here or click to add another document"
            : "Drop Drawings, Calculations, or Rebar Schedules here"}
        </span>
        <span className="mt-1 text-xs" style={{ color: "var(--ink-muted)" }}>
          PDF drawings &amp; calcs · Excel (.xlsx) &amp; CSV bar schedules · AutoCAD (.dxf) · BIM (.ifc)
        </span>
        <input
          id="datum-file-input"
          type="file"
          multiple
          accept=".pdf,.dxf,.ifc,.xlsx,.xlsm,.csv,.txt"
          onChange={(e) => addFiles(e.target.files)}
          className="hidden"
        />
      </label>

      {/* Staged Files + Contextual Guidance */}
      {staged.length > 0 && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold" style={{ color: "var(--ink-primary)" }}>
              Files Ready to Check ({staged.length})
            </span>
            <button
              type="button"
              onClick={() => setStaged([])}
              className="text-xs hover:underline"
              style={{ color: "var(--ink-muted)" }}
            >
              Clear all
            </button>
          </div>

          <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
            {staged.map((item, idx) => {
              const isSheet =
                item.file.name.toLowerCase().endsWith(".xlsx") ||
                item.file.name.toLowerCase().endsWith(".csv");
              return (
                <div
                  key={`${item.file.name}-${idx}`}
                  className="datum-inset flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2"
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
                        className="truncate text-xs font-medium"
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

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={`Document role for ${item.file.name}`}
                      value={item.role}
                      onChange={(e) => {
                        const role = e.target.value as DocumentRole;
                        setStaged((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, role } : s))
                        );
                      }}
                      className="datum-input rounded-md px-2 py-1 text-xs"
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
                      className="rounded-md p-1 transition hover:opacity-80"
                      style={{ color: "var(--ink-muted)" }}
                      title="Remove file"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {staged.length === 1 ? (
            <div className="datum-sev-info flex items-start gap-2 rounded-lg px-3 py-2 text-xs">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Single-file mode:</strong> Datum will check design code &amp; schedule rules.
                Drop a 2nd file (like a GA Drawing or Calc Sheet) to also catch mismatches across files.
              </span>
            </div>
          ) : (
            <div className="datum-sev-pass flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Cross-document check ready:</strong> Dimensions, bar sizes, steel areas, and
                grades will be compared across all {staged.length} files.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Step 2: Design Code Picker */}
      {!hideCodePicker && (
        <div className="mt-4">
          <span
            className="mb-1.5 block text-xs font-semibold"
            style={{ color: "var(--ink-secondary)" }}
          >
            Design Code to Verify Against
          </span>
          <div
            className="grid grid-cols-3 gap-1.5 rounded-xl p-1"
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
                  className="rounded-lg px-2.5 py-2 text-left transition"
                  style={{
                    backgroundColor: active ? "var(--bg-surface)" : "transparent",
                    border: active
                      ? "1px solid var(--accent-border)"
                      : "1px solid transparent",
                    boxShadow: active ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                  }}
                >
                  <div
                    className="text-xs font-bold leading-tight"
                    style={{ color: active ? "var(--accent)" : "var(--ink-primary)" }}
                  >
                    {opt.code}
                  </div>
                  <div className="mt-0.5 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional Collapsible Project Name / Revision Settings */}
      {(!hideProjectName || compact) && (
        <div className="mt-3">
          {!compact && (
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium"
              style={{ color: "var(--ink-muted)" }}
            >
              {showOptions ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>Optional: Set custom project name or revision label</span>
            </button>
          )}

          {(showOptions || compact) && (
            <div className={`mt-2.5 grid grid-cols-1 gap-3 ${hideProjectName ? "" : "sm:grid-cols-3"}`}>
              {!hideProjectName && (
                <div className="sm:col-span-2">
                  <label
                    htmlFor="datum-project-name"
                    className="mb-1 block text-[11px] font-medium"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Project Name
                  </label>
                  <input
                    id="datum-project-name"
                    value={projectName}
                    placeholder="Auto-named from your uploaded files"
                    onChange={(e) => {
                      setProjectName(e.target.value);
                      setCustomNameEdited(true);
                    }}
                    className="datum-input w-full rounded-lg px-3 py-1.5 text-xs"
                  />
                </div>
              )}
              {!hideCodePicker && (
                <div>
                  <label
                    htmlFor="datum-rev-label"
                    className="mb-1 block text-[11px] font-medium"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Revision Label
                  </label>
                  <input
                    id="datum-rev-label"
                    value={revisionLabel}
                    onChange={(e) => setRevisionLabel(e.target.value)}
                    className="datum-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Primary CTA + Instant Sample Fallback */}
      <div className="mt-5 space-y-2.5">
        <button
          id="datum-run-upload-btn"
          type="submit"
          disabled={!staged.length || busy}
          className="datum-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm disabled:cursor-not-allowed disabled:opacity-45"
        >
          <span>{busy ? "Reading Files & Checking Structural Rules..." : computedBtnLabel}</span>
          {staged.length > 0 && !busy && <ArrowRight className="h-4 w-4" />}
        </button>

        {!compact && onTryDemo && staged.length === 0 && (
          <button
            id="dropzone-demo-btn"
            type="button"
            onClick={onTryDemo}
            disabled={busy}
            className="datum-btn-secondary inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
          >
            <PlayCircle className="h-4 w-4" style={{ color: "var(--accent)" }} />
            <span>No files handy? Open Interactive Sample Project (Rev A → Rev B)</span>
          </button>
        )}
      </div>
    </form>
  );
};
