import React, { useState } from "react";
import { CheckCircle2, Play, Plus, Save } from "lucide-react";
import { datumApi, type AuditIssue, type DesignCode } from "../../api/client";

const DEFAULT_YAML = `rules:
  - id: STUDIO-MIN-BEAM-WIDTH
    member_types: [beam]
    field: width_mm
    op: gte
    value: 200
    unit: mm
    severity: warning
    clause: "Studio Detailing Standard §2.1"
    message: "Beam width must be at least 200 mm for vibrator access"
`;

const CODE_CARDS: Array<{
  id: DesignCode;
  title: string;
  ref: string;
  highlights: string[];
}> = [
  {
    id: "ec2",
    title: "Eurocode 2",
    ref: "EN 1992-1-1",
    highlights: [
      "Beam ρmin/ρmax (§9.2.1.1) & L/d (§7.4.2)",
      "Shear link spacing ≤ 0.75d (§9.2.2)",
      "Exposure cover (Table 4.4N) & punching risk",
    ],
  },
  {
    id: "bs8110",
    title: "BS 8110-1",
    ref: "BS 8110-1:1997",
    highlights: [
      "Beam min steel ratio (Table 3.25)",
      "Basic span/effective-depth (Table 3.9)",
      "Column steel 0.4%–6% & links 12φ (Cl. 3.12)",
    ],
  },
  {
    id: "aci318",
    title: "ACI 318",
    ref: "ACI 318-19",
    highlights: [
      "Flexural min reinforcement (§9.6.1.2)",
      "Stirrup spacing min(d/2, 600mm)",
      "Column longitudinal steel 1%–8% Ag (§10.6)",
    ],
  },
];

const SNIPPETS: Array<{ label: string; snippet: string }> = [
  {
    label: "+ Min Cover 35mm",
    snippet: `\n  - id: STUDIO-MIN-COVER\n    member_types: [beam, column]\n    field: cover_mm\n    op: gte\n    value: 35\n    unit: mm\n    severity: critical\n    clause: "Durability Policy §3.1"\n    message: "Nominal cover must be at least 35 mm"\n`,
  },
  {
    label: "+ Max Beam Link 250mm",
    snippet: `\n  - id: STUDIO-MAX-LINKS\n    member_types: [beam]\n    field: link_spacing_mm\n    op: lte\n    value: 250\n    unit: mm\n    severity: warning\n    clause: "Seismic Detailing §5.2"\n    message: "Beam shear link spacing must not exceed 250 mm"\n`,
  },
];

interface Props {
  revisionId: string;
  designCode: DesignCode;
  initialYaml: string;
  onProfileUpdated: () => Promise<void>;
}

export const CustomRuleEditor: React.FC<Props> = ({
  revisionId,
  designCode,
  initialYaml,
  onProfileUpdated,
}) => {
  const [yamlText, setYamlText] = useState(initialYaml || DEFAULT_YAML);
  const [selectedCode, setSelectedCode] = useState<DesignCode>(designCode);
  const [testResults, setTestResults] = useState<AuditIssue[] | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleTest = async () => {
    setError(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await datumApi.testCustomRules(revisionId, yamlText);
      setTestResults(res.issues);
      setStatusMsg(`Valid YAML — matched ${res.matches} violation(s) on the active Building Graph.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid YAML rules");
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    setError(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      await datumApi.switchProfile(revisionId, selectedCode, yamlText);
      setStatusMsg(
        `Switched profile to ${selectedCode.toUpperCase()} + custom rules and re-audited revision.`
      );
      await onProfileUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update rules");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Design Code Selector Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {CODE_CARDS.map((card) => {
          const active = selectedCode === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setSelectedCode(card.id)}
              className="datum-surface rounded-xl p-4 text-left transition"
              style={{
                borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                boxShadow: active ? "0 0 0 2px var(--accent-soft)" : undefined,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-sm font-semibold"
                  style={{ color: active ? "var(--accent)" : "var(--ink-primary)" }}
                >
                  {card.title}
                </span>
                <span
                  className="font-mono text-[10px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {card.ref}
                </span>
              </div>
              <ul className="mt-2.5 space-y-1 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                {card.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-1.5">
                    <CheckCircle2
                      className="mt-0.5 h-3 w-3 shrink-0"
                      style={{ color: active ? "var(--accent)" : "var(--ink-muted)" }}
                    />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>

      {/* Custom Studio / Municipal YAML Rule Builder */}
      <div className="datum-surface space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
              Custom Studio &amp; Municipal YAML Rule Pack
            </h3>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Author deterministic checks (gte, lte, gt, lt, eq, neq) and test them live against
              every CanonicalMember.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleTest}
              className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs disabled:opacity-45"
            >
              <Play className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              Test Live
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleApply}
              className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              Apply &amp; Re-Audit
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
            Insert Rule:
          </span>
          {SNIPPETS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setYamlText((prev) => `${prev.trimEnd()}\n${s.snippet}`)}
              className="datum-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px]"
            >
              <Plus className="h-3 w-3" />
              {s.label.replace(/^\+\s*/, "")}
            </button>
          ))}
        </div>

        <textarea
          rows={13}
          value={yamlText}
          onChange={(e) => setYamlText(e.target.value)}
          spellCheck={false}
          className="w-full rounded-lg p-3.5 font-mono text-xs leading-relaxed focus:outline-none"
          style={{
            backgroundColor: "var(--bg-code)",
            color: "#c8f0df",
            border: "1px solid var(--border-strong)",
          }}
        />

        {error && (
          <div className="datum-sev-critical rounded-lg px-3 py-2 text-xs font-medium">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="datum-sev-pass rounded-lg px-3 py-2 text-xs font-medium">
            {statusMsg}
          </div>
        )}

        {testResults && (
          <div className="datum-inset space-y-2 rounded-lg p-3.5">
            <div
              className="font-mono text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--ink-muted)" }}
            >
              Live Rule Evaluation ({testResults.length} matched)
            </div>
            {testResults.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--pass)" }}>
                All members pass the current custom rule pack.
              </p>
            ) : (
              testResults.map((r) => (
                <div
                  key={r.issue_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-xs"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="min-w-0">
                    <span
                      className="mr-2 font-mono text-[11px] font-semibold"
                      style={{ color: "var(--accent)" }}
                    >
                      [{r.rule_id}]
                    </span>
                    <span style={{ color: "var(--ink-primary)" }}>{r.title}</span>
                  </div>
                  {r.calculation_trace && (
                    <span
                      className="font-mono text-[11px] tabular-nums"
                      style={{ color: "var(--critical)" }}
                    >
                      {r.calculation_trace.actual_value} {r.calculation_trace.unit} vs{" "}
                      {r.calculation_trace.threshold_value} {r.calculation_trace.unit}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
