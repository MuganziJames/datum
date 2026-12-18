import React, { useState } from "react";
import { Play, Save } from "lucide-react";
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

  const handleTest = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await datumApi.testCustomRules(revisionId, yamlText);
      setTestResults(res.issues);
      setStatusMsg(`Valid YAML — matched ${res.matches} member issue(s) live.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid YAML rules");
    }
  };

  const handleApply = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      await datumApi.switchProfile(revisionId, selectedCode, yamlText);
      setStatusMsg(`Applied ${selectedCode.toUpperCase()} + custom rules and re-audited revision.`);
      await onProfileUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update rules");
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            Design Code Profile & Custom YAML Rule Builder
          </h3>
          <p className="text-xs text-slate-400">
            Switch between Eurocode 2, BS 8110, and ACI 318 or test studio/municipal rules live.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedCode}
            onChange={(e) => setSelectedCode(e.target.value as DesignCode)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          >
            <option value="ec2">Eurocode 2 (EN 1992-1-1)</option>
            <option value="bs8110">BS 8110-1:1997</option>
            <option value="aci318">ACI 318-19</option>
          </select>
          <button
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
          >
            <Play className="h-3.5 w-3.5" />
            Test Live
          </button>
          <button
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            <Save className="h-3.5 w-3.5" />
            Apply & Re-Audit
          </button>
        </div>
      </div>

      <textarea
        rows={14}
        value={yamlText}
        onChange={(e) => setYamlText(e.target.value)}
        spellCheck={false}
        className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-emerald-300 focus:border-sky-500 focus:outline-none"
      />

      {error && <p className="text-xs text-rose-400">{error}</p>}
      {statusMsg && <p className="text-xs text-emerald-400">{statusMsg}</p>}

      {testResults && testResults.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3">
          <div className="text-[11px] font-semibold uppercase text-slate-400">
            Live Rule Matches
          </div>
          {testResults.map((r) => (
            <div key={r.issue_id} className="text-xs text-amber-300">
              • [{r.rule_id}] {r.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
