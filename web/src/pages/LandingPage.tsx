import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileWarning,
  FolderOpen,
  PlayCircle,
  Ruler,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import {
  datumApi,
  type DesignCode,
  type DocumentRole,
  type ProjectSummary,
} from "../api/client";
import { DatumLogo, ThemeToggleButton } from "../components/DatumMark";
import { PackageDropzone } from "../components/upload/PackageDropzone";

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
      setError(err instanceof Error ? err.message : "Failed to launch sample project");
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
        await new Promise((r) => setTimeout(r, 350));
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
      {/* Simple, Clean Header */}
      <header
        className="sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 92%, transparent)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3 sm:px-8">
          <DatumLogo />
          <div className="flex items-center gap-2.5">
            <ThemeToggleButton />
            <button
              id="header-demo-btn"
              type="button"
              onClick={handleDemo}
              disabled={busy}
              className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <PlayCircle className="h-3.5 w-3.5" />
              <span>{busy ? "Opening..." : "Try Sample Project"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
        {error && (
          <div className="datum-sev-critical mb-6 rounded-xl px-4 py-3 text-xs font-medium">
            {error}
          </div>
        )}

        {/* Above-the-Fold Split: Left = Direct Problem & Real Example | Right = Instant File Checker */}
        <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
          {/* Left: Crystal-Clear Explanation of What Datum Solves */}
          <div className="space-y-6 lg:col-span-6">
            <div>
              <h1
                className="text-3xl font-bold leading-[1.14] tracking-[-0.025em] sm:text-[38px]"
                style={{ color: "var(--ink-primary)" }}
              >
                Catch drawing, calculation, and rebar schedule mistakes before concrete is poured.
              </h1>
              <p
                className="mt-3.5 text-[15px] leading-relaxed"
                style={{ color: "var(--ink-secondary)" }}
              >
                Most costly structural errors happen when the <strong>GA drawing</strong>,{" "}
                <strong>design calculations</strong>, and <strong>bar bending schedule</strong>{" "}
                don&apos;t match. Drop your files together — Datum cross-checks every member and
                verifies <strong>Eurocode 2</strong>, <strong>BS 8110</strong>, and{" "}
                <strong>ACI 318</strong> in seconds.
              </p>
            </div>

            {/* Visual Real-World Conflict Proof Card */}
            <div className="datum-surface overflow-hidden rounded-2xl">
              <div
                className="flex items-center justify-between px-4 py-2.5"
                style={{
                  backgroundColor: "var(--bg-inset)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <span
                  className="text-xs font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  Example: How a costly Beam B12 mistake slips through manual review
                </span>
                <span className="datum-sev-critical rounded px-2 py-0.5 font-mono text-[10px] font-bold">
                  CAUGHT IN 1.2s
                </span>
              </div>

              <div className="divide-y p-3.5 text-xs" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="flex items-center justify-between gap-2 pb-2.5">
                  <div>
                    <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                      1. Structural Drawing <span className="font-mono font-normal opacity-75">(GA-L2.pdf)</span>
                    </div>
                    <div style={{ color: "var(--ink-muted)" }}>What the site team builds from</div>
                  </div>
                  <span
                    className="rounded-md px-2.5 py-1 font-mono font-semibold"
                    style={{
                      backgroundColor: "var(--bg-inset)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--ink-primary)",
                    }}
                  >
                    250×500 · 3T16
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 py-2.5">
                  <div>
                    <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                      2. Engineer&apos;s Calc Sheet <span className="font-mono font-normal opacity-75">(Calcs.pdf)</span>
                    </div>
                    <div style={{ color: "var(--critical)" }}>
                      Width mismatch (300 vs 250 mm) &amp; needs 680 mm² steel
                    </div>
                  </div>
                  <span className="datum-sev-critical rounded-md px-2.5 py-1 font-mono font-semibold">
                    300×500 · 680 mm²
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2.5">
                  <div>
                    <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                      3. Rebar Schedule <span className="font-mono font-normal opacity-75">(BBS.xlsx)</span>
                    </div>
                    <div style={{ color: "var(--critical)" }}>
                      Only 2T16 (402 mm²) ordered — 41% less steel than required!
                    </div>
                  </div>
                  <span className="datum-sev-critical rounded-md px-2.5 py-1 font-mono font-semibold">
                    2T16 (402 mm²)
                  </span>
                </div>
              </div>

              <button
                id="launch-demo-btn"
                type="button"
                onClick={handleDemo}
                disabled={busy}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  borderTop: "1px solid var(--accent-border)",
                  color: "var(--accent)",
                }}
              >
                <span>See this exact sample project pinned live on the drawings</span>
                <span className="inline-flex items-center gap-1">
                  Open Sample Audit <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            </div>

            {/* 3 Plain-English Check Pillars */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="datum-surface rounded-xl p-3.5">
                <FileWarning className="h-4 w-4" style={{ color: "var(--critical)" }} />
                <div className="mt-2 text-xs font-bold" style={{ color: "var(--ink-primary)" }}>
                  File-to-File Mismatches
                </div>
                <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Spots conflicting sizes, bar counts, concrete grades, and members missing from drawings.
                </p>
              </div>

              <div className="datum-surface rounded-xl p-3.5">
                <ShieldCheck className="h-4 w-4" style={{ color: "var(--accent)" }} />
                <div className="mt-2 text-xs font-bold" style={{ color: "var(--ink-primary)" }}>
                  Exact Code Equations
                </div>
                <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Checks min/max steel, link spacing, deflection L/d, and cover with full clause math.
                </p>
              </div>

              <div className="datum-surface rounded-xl p-3.5">
                <Ruler className="h-4 w-4" style={{ color: "var(--warning)" }} />
                <div className="mt-2 text-xs font-bold" style={{ color: "var(--ink-primary)" }}>
                  Schedule &amp; Typo Guards
                </div>
                <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  Catches unscheduled stirrups in BBS files, 2500 mm vs 250 mm typos, and load-path steps.
                </p>
              </div>
            </div>
          </div>

          {/* Right: Zero-Friction File Uploader Above the Fold */}
          <div className="lg:col-span-6">
            <PackageDropzone onSubmit={handleUpload} onTryDemo={handleDemo} busy={busy} />
          </div>
        </section>

        {/* Recent Audited Projects (with live issue counts!) */}
        {projects.length > 0 && (
          <section className="mt-12">
            <div className="mb-3 flex items-center justify-between">
              <h2
                className="text-sm font-bold tracking-tight"
                style={{ color: "var(--ink-primary)" }}
              >
                Your Recent Structural Checks
              </h2>
              <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                Click any project to continue reviewing
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => {
                const latest = p.revisions[p.revisions.length - 1];
                const counts = latest?.counts;
                return (
                  <Link
                    key={p.id}
                    to={latest ? `/projects/${p.id}?rev=${latest.id}` : `/projects/${p.id}`}
                    className="datum-surface group flex flex-col justify-between gap-3 rounded-xl p-4 transition hover:border-[var(--accent)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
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
                          <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                            {p.design_code.toUpperCase()} · {latest?.label ?? "Draft"} ·{" "}
                            {latest?.documents.length ?? 0}{" "}
                            {(latest?.documents.length ?? 0) === 1 ? "file" : "files"}
                          </div>
                        </div>
                      </div>
                      <ArrowRight
                        className="mt-1 h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                        style={{ color: "var(--ink-muted)" }}
                      />
                    </div>

                    {counts && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-semibold tabular-nums">
                        {counts.critical > 0 && (
                          <span className="datum-sev-critical inline-flex items-center gap-1 rounded px-2 py-0.5">
                            <AlertTriangle className="h-3 w-3" />
                            {counts.critical} Critical
                          </span>
                        )}
                        {counts.warning > 0 && (
                          <span className="datum-sev-warning rounded px-2 py-0.5">
                            {counts.warning} Warnings
                          </span>
                        )}
                        {counts.critical === 0 && counts.warning === 0 && (
                          <span className="datum-sev-pass inline-flex items-center gap-1 rounded px-2 py-0.5">
                            <CheckCircle2 className="h-3 w-3" />
                            All Passed
                          </span>
                        )}
                        <span
                          className="ml-auto font-mono text-[10px] font-normal"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {counts.total_members} members
                        </span>
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Unobtrusive Footer Bar for Offline CLI & CI Teams */}
        <footer
          className="mt-12 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
          style={{
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
            <Terminal className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span>
              <strong>Need offline terminal or GitHub Actions checks?</strong> Run the same engine locally:
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code
              className="rounded-md px-2.5 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--bg-inset)",
                border: "1px solid var(--border-subtle)",
                color: "var(--ink-primary)",
              }}
            >
              datum check ./drawings ./calcs --code ec2 --fail-on critical
            </code>
            <button
              type="button"
              onClick={handleCopyCli}
              className="datum-btn-secondary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px]"
            >
              {copiedCli ? (
                <Check className="h-3 w-3" style={{ color: "var(--pass)" }} />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedCli ? "Copied" : "Copy"}</span>
            </button>
          </div>
        </footer>
      </main>
    </div>
  );
};
