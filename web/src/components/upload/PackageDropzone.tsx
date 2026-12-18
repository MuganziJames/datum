import React, { useState } from "react";
import { FileUp, Layers, Trash2, UploadCloud } from "lucide-react";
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

function guessRole(filename: string): DocumentRole {
  const n = filename.toLowerCase();
  if (n.endsWith(".ifc")) return "bim_ifc";
  if (n.endsWith(".xlsx") || n.endsWith(".csv")) return n.includes("boq") ? "boq" : "schedule_bbs";
  if (n.includes("calc") || n.includes("prokon") || n.includes("etabs")) return "calc_pack";
  if (n.includes("detail") || n.includes("sec")) return "detail_sheet";
  if (n.includes("note") || n.includes("spec")) return "general_notes";
  return "ga_drawing";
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
}

export const PackageDropzone: React.FC<Props> = ({ onSubmit, busy }) => {
  const [projectName, setProjectName] = useState("Structural Package Audit");
  const [revisionLabel, setRevisionLabel] = useState("Rev A");
  const [designCode, setDesignCode] = useState<DesignCode>("ec2");
  const [staged, setStaged] = useState<StagedFile[]>([]);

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
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl"
    >
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Project Name
          </label>
          <input
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Revision Label
          </label>
          <input
            value={revisionLabel}
            onChange={(e) => setRevisionLabel(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Design Code
          </label>
          <select
            value={designCode}
            onChange={(e) => setDesignCode(e.target.value as DesignCode)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            <option value="ec2">Eurocode 2 (EN 1992-1-1)</option>
            <option value="bs8110">BS 8110-1:1997</option>
            <option value="aci318">ACI 318-19</option>
          </select>
        </div>
      </div>

      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addFiles(e.dataTransfer.files);
        }}
        className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 px-6 py-8 transition hover:border-sky-500/70"
      >
        <UploadCloud className="mb-2 h-8 w-8 text-sky-400" />
        <span className="text-sm font-medium text-slate-200">
          Drop structural PDFs, CAD (.dxf), BIM (.ifc), or Excel/CSV schedules
        </span>
        <span className="mt-1 text-xs text-slate-500">
          100% free & open access — zero account required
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
          {staged.map((item, idx) => (
            <div
              key={`${item.file.name}-${idx}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2"
            >
              <div className="flex items-center gap-2 truncate">
                <FileUp className="h-4 w-4 shrink-0 text-sky-400" />
                <span className="truncate font-mono text-xs text-slate-200">
                  {item.file.name}
                </span>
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
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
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
                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-5 flex justify-end">
        <button
          type="submit"
          disabled={!staged.length || busy}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Layers className="h-4 w-4" />
          {busy ? "Running Audit..." : "Run Structural Audit"}
        </button>
      </div>
    </form>
  );
};
