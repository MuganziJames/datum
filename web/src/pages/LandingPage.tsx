import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Check,
  Copy,
  FolderOpen,
  PlayCircle,
  Terminal,
} from "lucide-react";
import {
  datumApi,
  type DesignCode,
  type DocumentRole,
  type ProjectSummary,
} from "../api/client";
import { DatumLogo, EngineModeBadge, ThemeToggleButton } from "../components/DatumMark";
import { PackageDropzone } from "../components/upload/PackageDropzone";

const DEMO_FINDING_PREVIEWS = [
  {
    sev: "critical" as const,
    member: "B12",
    rule: "DIFF-GEOM-WIDTH",
    title: "Beam width conflict across GA & Calc Pack",
    detail: "GA Plan: 250 mm  vs  Calc Pack: 300 mm",
  },
  {
    sev: "critical" as const,
    member: "C4",
    rule: "EC2-COVER-EXPOSURE",
    title: "Nominal cover below XC3 durability limit",
    detail: "Extracted: 20 mm  <  EN 1992 Table 4.4N: 35 mm",
  },
  {
    sev: "critical" as const,
    member: "B14",
    rule: "SANITY-BEAM-WIDTH",
    title: "Rev B regression: 10× width typo flagged",
    detail: "GA-L2-RevB.pdf reads 2500×450 mm (limit 1500 mm)",
  },
  {
    sev: "warning" as const,
    member: "C1→C4",
    rule: "LOADPATH-COL-SHRINK",
    title: "Lower-storey column smaller than column above",
    detail: "L1 C1 (300×300) < L2 C4 (350×350) without crank note",
  },
];

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  useEffect(() => {
    let active = true;
    datumApi
      .listProjects()
      .then((list) => {
        if (active) setProjects(list.slice(0, 6));
      })
      .catch(() => {
        // Ignore initial project list error
      });
    return () => {
      active = false;
    };
  }, []);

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

  const handleCopyCli = () => {
    navigator.clipboard?.writeText(
      "datum check ./drawings ./calcs --code ec2 --fail-on critical"
    );
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 1800);
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--bg-canvas)" }}>
      {/* Precision Masthead */}
      <header
        className="sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 92%, transparent)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5 sm:px-8">
          <DatumLogo />
          <div className="flex items-center gap-2.5">
            <span
              className="hidden md:inline font-mono text-[11px] tracking-wide"
              style={{ color: "var(--ink-muted)" }}
            >
              EN 1992 · BS 8110 · ACI 318
            </span>
            <EngineModeBadge />
            <ThemeToggleButton />
            <button
              id="header-demo-btn"
              type="button"
              onClick={handleDemo}
              disabled={busy}
              className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <PlayCircle className="h-3.5 w-3.5" />
              <span>{busy ? "Loading..." : "1-Click Demo Audit"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
        {/* Editorial Hero + Live Structural Inspection Sheet */}
        <section className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-7">
            <p
              className="font-mono text-xs font-semibold uppercase tracking-[0.14em]"
              style={{ color: "var(--accent)" }}
            >
              Deterministic Structural Verification
            </p>
            <h1
              className="mt-3 text-3xl font-bold leading-[1.12] tracking-[-0.03em] sm:text-[42px]"
              style={{ color: "var(--ink-primary)" }}
            >
              Structural CI/CD linter for drawings, calcs, schedules &amp; BIM.
            </h1>
            <p
              className="mt-4 max-w-xl text-[15px] leading-relaxed"
              style={{ color: "var(--ink-secondary)" }}
            >
              Datum parses GA plans, Prokon/ETABS calculation packs, bar bending schedules, DXF
              layers, and IFC models into one canonical{" "}
              <strong style={{ color: "var(--ink-primary)" }}>Building Graph</strong>. Catch
              cross-document contradictions and verify Eurocode 2, BS 8110, and ACI 318
              deterministically — free for every engineer, with zero paywalls or login walls.
            </p>

            {/* Architectural Spec Ledger */}
            <div
              className="mt-8 grid grid-cols-1 gap-5 pt-6 sm:grid-cols-3"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              <div>
                <div
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ink-primary)" }}
                >
                  01 · Cross-Doc Diff
                </div>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Flags geometry, rebar area, cover, grade, orphan member, and vertical load-path
                  conflicts.
                </p>
              </div>
              <div>
                <div
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ink-primary)" }}
                >
                  02 · Clause Traces
                </div>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Every rule failure surfaces inputs, evaluated math, pass/fail limits, and code
                  clause citations.
                </p>
              </div>
              <div>
                <div
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ink-primary)" }}
                >
                  03 · Offline CI Gate
                </div>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Identical Python engine in terminal and GitHub Actions with PDF, CSV, JSON, and
                  SARIF exports.
                </p>
              </div>
            </div>

            {/* CLI Command Strip */}
            <div
              className="mt-7 flex items-center justify-between gap-3 rounded-lg px-4 py-3 font-mono text-xs"
              style={{
                backgroundColor: "var(--bg-code)",
                color: "#d8e1ee",
              }}
            >
              <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto">
                <Terminal className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <code className="whitespace-nowrap">
                  datum check ./drawings ./calcs --code ec2 --fail-on critical
                </code>
              </div>
              <button
                type="button"
                onClick={handleCopyCli}
                className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                {copiedCli ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedCli ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>

          {/* Right Column: Live Demo Pack Inspection Sheet */}
          <div className="lg:col-span-5">
            <div className="datum-elevated overflow-hidden rounded-xl">
              <div
                className="flex items-center justify-between px-5 py-3.5"
                style={{
                  backgroundColor: "var(--bg-inset)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <div>
                  <div
                    className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--accent)" }}
                  >
                    Bundled Demo Pack
                  </div>
                  <div
                    className="text-sm font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    Mid-Rise RC Frame (Rev A → Rev B)
                  </div>
                </div>
                <span className="datum-sev-pass rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold">
                  EN 1992-1-1
                </span>
              </div>

              <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                {DEMO_FINDING_PREVIEWS.map((item) => (
                  <button
                    key={item.rule}
                    type="button"
                    onClick={handleDemo}
                    disabled={busy}
                    className="flex w-full items-start gap-3 px-5 py-3 text-left transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <span
                      className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        item.sev === "critical" ? "datum-sev-critical" : "datum-sev-warning"
                      }`}
                    >
                      {item.member}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-xs font-semibold"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {item.title}
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] tabular-nums"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {item.detail}
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              <div
                className="p-5"
                style={{
                  backgroundColor: "var(--bg-inset)",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                <button
                  id="launch-demo-btn"
                  type="button"
                  onClick={handleDemo}
                  disabled={busy}
                  className="datum-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm disabled:opacity-50"
                >
                  <PlayCircle className="h-4 w-4" />
                  <span>
                    {busy ? "Preparing Demo Workspace..." : "Launch Demo Audit (Rev A + Rev B)"}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <p
                  className="mt-2.5 text-center font-mono text-[11px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  Includes GA PDFs, Prokon Calcs, BBS Excel &amp; Revision Diff
                </p>
              </div>
            </div>
          </div>
        </section>

        {error && (
          <div className="datum-sev-critical mt-8 rounded-lg px-4 py-3 text-xs font-medium">
            {error}
          </div>
        )}

        {/* Package Upload Form */}
        <section className="mt-10">
          <PackageDropzone onSubmit={handleUpload} busy={busy} />
        </section>

        {/* Saved / Recent Projects */}
        {projects.length > 0 && (
          <section className="mt-10">
            <div className="mb-3 flex items-center justify-between">
              <h2
                className="font-mono text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                Recent Audited Projects
              </h2>
              <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                {projects.length} available
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => {
                const latest = p.revisions[p.revisions.length - 1];
                return (
                  <Link
                    key={p.id}
                    to={latest ? `/projects/${p.id}?rev=${latest.id}` : `/projects/${p.id}`}
                    className="datum-surface group flex items-center justify-between gap-3 rounded-xl px-4 py-3.5 transition hover:border-[var(--accent)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: "var(--bg-inset)",
                          border: "1px solid var(--border-subtle)",
                          color: "var(--accent)",
                        }}
                      >
                        <FolderOpen className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div
                          className="truncate text-sm font-semibold"
                          style={{ color: "var(--ink-primary)" }}
                        >
                          {p.name}
                        </div>
                        <div
                          className="font-mono text-[11px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {p.design_code.toUpperCase()} · {p.revisions.length}{" "}
                          {p.revisions.length === 1 ? "revision" : "revisions"}
                        </div>
                      </div>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                      style={{ color: "var(--ink-muted)" }}
                    />
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
