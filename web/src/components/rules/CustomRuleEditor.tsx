import React, { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Play, Plus, Save } from "lucide-react";
import { datumApi, type AuditIssue, type DesignCode, type IssueSeverity } from "../../api/client";

const DEFAULT_YAML = `rules:
  - id: STUDIO-MIN-BEAM-WIDTH
    member_types: [beam]
    field: width_mm
    op: gte
    value: 200
    unit: mm
    severity: warning
    clause: "Office Detailing Standard §2.1"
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
      "Beam min/max steel (§9.2.1.1) & L/d deflection (§7.4.2)",
      "Shear link spacing ≤ 0.75d (§9.2.2)",
      "Exposure cover (Table 4.4N) & slab punching risk",
    ],
  },
  {
    id: "bs8110",
    title: "BS 8110",
    ref: "BS 8110-1:1997",
    highlights: [
      "Beam minimum tension steel (Table 3.25)",
      "Basic span / effective depth ratios (Table 3.9)",
      "Column steel 0.4%–6% & link pitch 12φ (Cl. 3.12)",
    ],
  },
  {
    id: "aci318",
    title: "ACI 318",
    ref: "ACI 318-19",
    highlights: [
      "Beam minimum flexural steel (§9.6.1.2)",
      "Stirrup spacing ≤ min(d/2, 600 mm)",
      "Column longitudinal steel 1%–8% Ag (§10.6.1.1)",
    ],
  },
];

const FIELD_OPTIONS = [
  { value: "width_mm", label: "Section Width", unit: "mm" },
  { value: "depth_mm", label: "Section Depth", unit: "mm" },
  { value: "cover_mm", label: "Concrete Cover", unit: "mm" },
  { value: "fck_mpa", label: "Concrete Strength (fck)", unit: "MPa" },
  { value: "link_spacing_mm", label: "Shear Link Spacing", unit: "mm" },
  { value: "thickness_mm", label: "Slab Thickness", unit: "mm" },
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
  const [showYaml, setShowYaml] = useState(false);

  // Visual No-Code Rule Builder state
  const [ruleMember, setRuleMember] = useState("beam");
  const [ruleField, setRuleField] = useState("width_mm");
  const [ruleOp, setRuleOp] = useState<"gte" | "lte">("gte");
  const [ruleValue, setRuleValue] = useState("250");
  const [ruleSev, setRuleSev] = useState<IssueSeverity>("warning");

  const handleSelectCodeAndApply = async (code: DesignCode) => {
    setSelectedCode(code);
    setError(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      await datumApi.switchProfile(revisionId, code, yamlText);
      setStatusMsg(`Re-checked all members against ${code.toUpperCase()} + your custom rules.`);
      await onProfileUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch design code");
    } finally {
      setBusy(false);
    }
  };

  const handleAddVisualRule = async () => {
    const num = Number(ruleValue);
    if (Number.isNaN(num) || num <= 0) {
      setError("Please enter a valid positive number for the rule threshold.");
      return;
    }
    const fieldMeta = FIELD_OPTIONS.find((f) => f.value === ruleField) ?? FIELD_OPTIONS[0];
    const id = `CUSTOM-${ruleMember.toUpperCase()}-${ruleField.replace(/_mm|_mpa/g, "").toUpperCase()}-${Date.now().toString().slice(-3)}`;
    const verb = ruleOp === "gte" ? "at least" : "at most";
    const block = `\n  - id: ${id}\n    member_types: [${ruleMember}]\n    field: ${ruleField}\n    op: ${ruleOp}\n    value: ${num}\n    unit: ${fieldMeta.unit}\n    severity: ${ruleSev}\n    clause: "Custom Office Standard"\n    message: "${fieldMeta.label} must be ${verb} ${num} ${fieldMeta.unit}"\n`;

    const base = yamlText.trim().startsWith("rules:") ? yamlText.trimEnd() : `rules:\n${yamlText.trimEnd()}`;
    const updatedYaml = `${base}${block}`;
    setYamlText(updatedYaml);
    setError(null);
    setBusy(true);
    try {
      const res = await datumApi.testCustomRules(revisionId, updatedYaml);
      setTestResults(res.issues);
      setStatusMsg(
        `Added rule "${fieldMeta.label} ${verb} ${num} ${fieldMeta.unit}" — found ${res.matches} matching issue(s). Click "Save Rules to Project" to keep.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to evaluate custom rule");
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await datumApi.testCustomRules(revisionId, yamlText);
      setTestResults(res.issues);
      setStatusMsg(`Tested rules live — matched ${res.matches} member issue(s).`);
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
      setStatusMsg(`Saved ${selectedCode.toUpperCase()} + custom rules and updated the audit report.`);
      await onProfileUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save rules");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. One-Click Design Code Switcher */}
      <div className="datum-surface rounded-xl p-5">
        <div className="mb-3">
          <h3 className="text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
            1. Active Design Code Standard
          </h3>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Click any standard below to immediately re-verify every beam, column, and slab in this project.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {CODE_CARDS.map((card) => {
            const active = selectedCode === card.id;
            return (
              <button
                key={card.id}
                type="button"
                disabled={busy}
                onClick={() => handleSelectCodeAndApply(card.id)}
                className="datum-inset rounded-xl p-4 text-left transition"
                style={{
                  backgroundColor: active ? "var(--bg-surface)" : "var(--bg-inset)",
                  borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                  boxShadow: active ? "0 0 0 2px var(--accent-soft)" : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-sm font-bold"
                    style={{ color: active ? "var(--accent)" : "var(--ink-primary)" }}
                  >
                    {card.title}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      active ? "datum-sev-pass" : ""
                    }`}
                    style={!active ? { color: "var(--ink-muted)" } : undefined}
                  >
                    {active ? "ACTIVE" : card.ref}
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
      </div>

      {/* 2. No-Code Visual Office / Municipal Rule Builder */}
      <div className="datum-surface space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
              2. Add Custom Office or Municipal Rules (No Coding Required)
            </h3>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Set minimum member sizes, cover, or link spacing limits for your studio or local authority.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleTest}
              className="datum-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
            >
              <Play className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
              Test Live
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleApply}
              className="datum-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              Save Rules to Project
            </button>
          </div>
        </div>

        {/* Visual Sentence Rule Builder */}
        <div className="datum-inset flex flex-wrap items-center gap-2 rounded-xl p-3.5 text-xs">
          <span className="font-semibold" style={{ color: "var(--ink-secondary)" }}>
            Every
          </span>
          <select
            value={ruleMember}
            onChange={(e) => setRuleMember(e.target.value)}
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs font-semibold"
          >
            <option value="beam">Beam</option>
            <option value="column">Column</option>
            <option value="slab">Slab</option>
            <option value="footing">Footing</option>
          </select>

          <select
            value={ruleField}
            onChange={(e) => setRuleField(e.target.value)}
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs font-semibold"
          >
            {FIELD_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label} ({f.unit})
              </option>
            ))}
          </select>

          <span className="font-semibold" style={{ color: "var(--ink-secondary)" }}>
            must be
          </span>

          <select
            value={ruleOp}
            onChange={(e) => setRuleOp(e.target.value as "gte" | "lte")}
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs font-semibold"
          >
            <option value="gte">at least (≥)</option>
            <option value="lte">at most (≤)</option>
          </select>

          <input
            type="number"
            value={ruleValue}
            onChange={(e) => setRuleValue(e.target.value)}
            className="datum-input w-24 rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold"
          />

          <select
            value={ruleSev}
            onChange={(e) => setRuleSev(e.target.value as IssueSeverity)}
            className="datum-input rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="warning">Flag as Warning</option>
            <option value="critical">Flag as Critical</option>
          </select>

          <button
            id="visual-add-rule-btn"
            type="button"
            disabled={busy}
            onClick={handleAddVisualRule}
            className="datum-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Add &amp; Test Rule
          </button>
        </div>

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
            <div className="text-xs font-bold" style={{ color: "var(--ink-primary)" }}>
              Live Rule Check Results ({testResults.length} found)
            </div>
            {testResults.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--pass)" }}>
                All members in this revision pass your custom rule pack.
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
                  <span className="font-medium" style={{ color: "var(--ink-primary)" }}>
                    {r.title}
                  </span>
                  {r.calculation_trace && (
                    <span
                      className="font-mono text-[11px] font-semibold tabular-nums"
                      style={{ color: "var(--critical)" }}
                    >
                      Found {r.calculation_trace.actual_value} {r.calculation_trace.unit} (Limit{" "}
                      {r.calculation_trace.threshold_value} {r.calculation_trace.unit})
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Collapsible Raw YAML Editor for Advanced Users */}
        <div>
          <button
            type="button"
            onClick={() => setShowYaml((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium"
            style={{ color: "var(--ink-muted)" }}
          >
            {showYaml ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{showYaml ? "Hide advanced YAML rule file" : "Advanced: View or edit raw YAML rule file"}</span>
          </button>

          {showYaml && (
            <textarea
              rows={11}
              value={yamlText}
              onChange={(e) => setYamlText(e.target.value)}
              spellCheck={false}
              className="mt-2 w-full rounded-lg p-3.5 font-mono text-xs leading-relaxed focus:outline-none"
              style={{
                backgroundColor: "var(--bg-code)",
                color: "#c8f0df",
                border: "1px solid var(--border-strong)",
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
