import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Compass, PlayCircle, ShieldCheck, Terminal } from "lucide-react";
import { datumApi, type DesignCode, type DocumentRole } from "../api/client";
import { PackageDropzone } from "../components/upload/PackageDropzone";

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDemo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await datumApi.createDemoProject();
      navigate(`/projects/${res.project_id}?rev=${res.latest_revision_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to launch demo audit");
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (
    projectName: string,
    revisionLabel: string,
    designCode: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ) => {
    setBusy(true);
    setError(null);
    try {
      const proj = await datumApi.createProject(projectName, designCode);
      const rev = await datumApi.uploadRevision(proj.id, revisionLabel, designCode, files, roles);
      // Poll until background audit finishes
      for (let i = 0; i < 40; i++) {
        const job = await datumApi.getJob(rev.job_id);
        if (job.status === "completed") break;
        if (job.status === "failed") throw new Error(job.message);
        await new Promise((r) => setTimeout(r, 400));
      }
      navigate(`/projects/${proj.id}?rev=${rev.revision_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 ring-1 ring-sky-500/40">
              <Compass className="h-5 w-5 text-sky-400" />
            </div>
            <div>
              <span className="font-mono text-base font-bold tracking-tight text-white">
                DATUM
              </span>
              <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                100% FREE & OPEN ACCESS
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="hidden sm:inline font-mono">EC2 · BS 8110 · ACI 318</span>
            <button
              onClick={handleDemo}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              <PlayCircle className="h-4 w-4" />
              1-Click Demo Audit
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="mb-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Structural CI/CD Linter for Drawings, Calcs, Schedules & BIM
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-slate-400">
              Datum parses GA plans, calculation packs, bar bending schedules, DXF drawings, and
              IFC models into a single canonical <strong className="text-slate-200">Building Graph</strong>.
              Catch cross-document contradictions and verify Eurocode 2, BS 8110, and ACI 318
              deterministically — zero paywalls, zero login walls, zero LLM token burn.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Cross-Document Diffing
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
                Exact Formula & Clause Traces
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1.5">
                <Terminal className="h-3.5 w-3.5 text-amber-400" />
                Offline CLI & SARIF CI Gates
              </span>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
              <div className="font-mono text-xs font-semibold text-sky-400">
                Try the bundled Mid-Rise Demo Pack
              </div>
              <p className="mt-1.5 text-xs text-slate-400">
                Loads Rev A (8 seeded geometry, rebar, cover & load-path bugs) and Rev B (5 fixed,
                1 new regression) with zero setup.
              </p>
              <button
                onClick={handleDemo}
                disabled={busy}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <PlayCircle className="h-4 w-4" />
                {busy ? "Preparing Demo Workspace..." : "Launch Demo Audit (Rev A + Rev B)"}
              </button>
              <div className="mt-4 rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-400">
                <div className="text-slate-500"># Or run completely offline in CI:</div>
                <div className="mt-1 text-emerald-300">
                  datum check ./drawings ./calcs --code ec2 --fail-on critical
                </div>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <PackageDropzone onSubmit={handleUpload} busy={busy} />
      </main>
    </div>
  );
};
