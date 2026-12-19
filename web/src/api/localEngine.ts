import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import demoBundleRaw from "../data/demoBundle.json";
import type {
  AuditIssue,
  AuditReport,
  BuildingGraph,
  CanonicalMember,
  DesignCode,
  DocumentRole,
  DocumentSpansResponse,
  DocumentTextSpan,
  EvidenceItem,
  IssueSeverity,
  ProjectSummary,
  RebarGroup,
  ReviewStatus,
  SourcePointer,
} from "./types";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface DemoRevisionPack {
  graph: BuildingGraph;
  reportsByCode: Record<string, AuditReport>;
}

interface DemoDocumentAsset {
  document_id: string;
  filename: string;
  file_ext: string;
  doc_role: DocumentRole;
  page_count: number;
  page_spans: Record<string, DocumentTextSpan[]>;
  pdf_base64?: string;
  file_base64?: string;
}

interface DemoBundleShape {
  project: ProjectSummary;
  revisions: Record<string, DemoRevisionPack>;
  documents: Record<string, DemoDocumentAsset>;
}

const DEMO_BUNDLE = demoBundleRaw as unknown as DemoBundleShape;

interface StoredRevision {
  graph: BuildingGraph;
  report: AuditReport;
  baseReportsByCode?: Record<string, AuditReport>;
}

const projectsStore = new Map<string, ProjectSummary>();
const revisionsStore = new Map<string, StoredRevision>();
const documentAssetsStore = new Map<string, DemoDocumentAsset>();
const uploadedBinaryStore = new Map<string, Uint8Array>();

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function recomputeCounts(graph: BuildingGraph, issues: AuditIssue[]): AuditReport["counts"] {
  let critical = 0;
  let warning = 0;
  let info = 0;
  let open_count = 0;
  let resolved_or_waived = 0;
  for (const iss of issues) {
    if (iss.severity === "critical") critical++;
    else if (iss.severity === "warning") warning++;
    else info++;
    if (iss.decision.status === "open") open_count++;
    else resolved_or_waived++;
  }
  return {
    total_members: Object.keys(graph.members).length,
    total_documents: graph.documents.length,
    critical,
    warning,
    info,
    open_count,
    resolved_or_waived,
  };
}

function ensureDemoSeeded(): void {
  const projId = DEMO_BUNDLE.project.id;
  if (projectsStore.has(projId)) return;

  projectsStore.set(projId, deepClone(DEMO_BUNDLE.project));
  for (const [revId, pack] of Object.entries(DEMO_BUNDLE.revisions)) {
    const graph = deepClone(pack.graph);
    const reportsByCode = deepClone(pack.reportsByCode);
    const activeReport = deepClone(reportsByCode.ec2 ?? Object.values(reportsByCode)[0]);
    revisionsStore.set(revId, {
      graph,
      report: activeReport,
      baseReportsByCode: reportsByCode,
    });
  }
  for (const [docId, asset] of Object.entries(DEMO_BUNDLE.documents)) {
    documentAssetsStore.set(docId, deepClone(asset));
  }
}

interface ParsedCustomRule {
  id: string;
  member_types: string[];
  field: string;
  op: "gte" | "lte" | "gt" | "lt" | "eq" | "neq";
  value: number;
  unit: string;
  severity: IssueSeverity;
  clause: string;
  message: string;
}

const VALID_OPS = new Set(["gte", "lte", "gt", "lt", "eq", "neq"]);
const VALID_SEVS = new Set(["critical", "warning", "info"]);

export function parseCustomRulesYaml(yamlText: string): ParsedCustomRule[] {
  const trimmed = yamlText.trim();
  if (!trimmed) return [];

  const rules: ParsedCustomRule[] = [];
  const lines = trimmed.split(/\r?\n/);
  let current: Record<string, string> | null = null;

  const flush = () => {
    if (!current || !Object.keys(current).length) return;
    const id = current.id?.trim();
    const field = current.field?.trim();
    const op = (current.op?.trim().toLowerCase() ?? "") as ParsedCustomRule["op"];
    const val = Number(current.value);
    if (!id || !field || !VALID_OPS.has(op) || Number.isNaN(val)) {
      throw new Error(
        `Invalid custom rule "${id || "unnamed"}": requires id, field, numeric value, and op (gte|lte|gt|lt|eq|neq).`
      );
    }
    const rawTypes = (current.member_types ?? "[beam, column, slab]")
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((s) => s.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
      .filter(Boolean);
    const sevRaw = (current.severity ?? "warning").trim().toLowerCase();
    const severity: IssueSeverity = VALID_SEVS.has(sevRaw)
      ? (sevRaw as IssueSeverity)
      : "warning";

    rules.push({
      id,
      member_types: rawTypes.length ? rawTypes : ["beam", "column", "slab"],
      field,
      op,
      value: val,
      unit: (current.unit ?? "").replace(/^['"]|['"]$/g, ""),
      severity,
      clause: (current.clause ?? "Custom Rule Pack").replace(/^['"]|['"]$/g, ""),
      message: (current.message ?? `Failed custom rule ${id}`).replace(/^['"]|['"]$/g, ""),
    });
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+#.*$/, "").trimEnd();
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^rules\s*:\s*$/i.test(line.trim())) continue;

    const itemMatch = line.match(/^\s*-\s+([a-zA-Z0-9_]+)\s*:\s*(.*)$/);
    if (itemMatch) {
      flush();
      current = { [itemMatch[1]]: itemMatch[2].trim().replace(/^['"]|['"]$/g, "") };
      continue;
    }
    const kvMatch = line.match(/^\s+([a-zA-Z0-9_]+)\s*:\s*(.*)$/);
    if (kvMatch && current) {
      current[kvMatch[1]] = kvMatch[2].trim().replace(/^['"]|['"]$/g, "");
      continue;
    }
  }
  flush();

  if (!rules.length) {
    throw new Error("YAML must contain a 'rules:' list with at least one rule entry.");
  }
  return rules;
}

function extractMemberField(
  member: CanonicalMember,
  field: string
): { value: number | null; source: SourcePointer | null } {
  const ov = member.manual_overrides ?? {};
  if (field in ov && typeof ov[field] === "number") {
    return {
      value: ov[field] as number,
      source: member.assertions[0]?.source ?? null,
    };
  }
  for (const a of member.assertions) {
    if (field in a.geometry && typeof a.geometry[field] === "number") {
      return { value: a.geometry[field] as number, source: a.source };
    }
    if (field === "fck_mpa" && typeof a.material.fck_mpa === "number") {
      return { value: a.material.fck_mpa, source: a.source };
    }
    if (field === "fyk_mpa" && typeof a.material.fyk_mpa === "number") {
      return { value: a.material.fyk_mpa, source: a.source };
    }
    if (field === "link_spacing_mm" && typeof a.reinforcement.links?.spacing_mm === "number") {
      return { value: a.reinforcement.links.spacing_mm, source: a.source };
    }
    if (
      field === "as_provided_bottom_mm2" &&
      typeof a.reinforcement.as_provided_bottom_mm2 === "number"
    ) {
      return { value: a.reinforcement.as_provided_bottom_mm2, source: a.source };
    }
    if (
      field === "as_provided_top_mm2" &&
      typeof a.reinforcement.as_provided_top_mm2 === "number"
    ) {
      return { value: a.reinforcement.as_provided_top_mm2, source: a.source };
    }
  }
  return { value: null, source: null };
}

function evalCustomRules(graph: BuildingGraph, yamlText: string): AuditIssue[] {
  const parsed = parseCustomRulesYaml(yamlText);
  const issues: AuditIssue[] = [];

  for (const rule of parsed) {
    for (const member of Object.values(graph.members)) {
      if (
        rule.member_types.length > 0 &&
        !rule.member_types.includes(member.member_type.toLowerCase())
      ) {
        continue;
      }
      const { value, source } = extractMemberField(member, rule.field);
      if (value === null) continue;

      let passed = true;
      if (rule.op === "gte") passed = value >= rule.value;
      else if (rule.op === "lte") passed = value <= rule.value;
      else if (rule.op === "gt") passed = value > rule.value;
      else if (rule.op === "lt") passed = value < rule.value;
      else if (rule.op === "eq") passed = value === rule.value;
      else if (rule.op === "neq") passed = value !== rule.value;

      if (!passed) {
        const fp = stableHash(`${member.member_id}|${rule.id}|${rule.field}`);
        const opSym: Record<string, string> = {
          gte: ">=",
          lte: "<=",
          gt: ">",
          lt: "<",
          eq: "==",
          neq: "!=",
        };
        const evidence: EvidenceItem[] = source
          ? [
              {
                label: `${member.member_id} ${rule.field}`,
                field_name: rule.field,
                value,
                unit: rule.unit,
                source,
              },
            ]
          : [];
        issues.push({
          issue_id: `custom-${fp}`,
          fingerprint: fp,
          member_id: member.member_id,
          storey: member.storey,
          category: "custom_rule",
          severity: rule.severity,
          rule_id: rule.id,
          title: `${member.member_id}: ${rule.message}`,
          explanation: `${rule.clause} requires ${rule.field} ${opSym[rule.op]} ${rule.value} ${rule.unit}, but extracted value is ${value} ${rule.unit}.`,
          evidence,
          calculation_trace: {
            rule_id: rule.id,
            code: "custom",
            clause: rule.clause,
            formula: `${rule.field} ${opSym[rule.op]} ${rule.value} ${rule.unit}`,
            inputs: { member: member.member_id, [rule.field]: value },
            actual_value: value,
            threshold_value: rule.value,
            unit: rule.unit,
            passed: false,
          },
          decision: {
            status: "open",
            reviewer_name: null,
            rationale: null,
            updated_at: new Date().toISOString(),
          },
        });
      }
    }
  }
  return issues;
}

function normalizeMemberId(raw: string): { id: string; type: string } {
  const cleaned = raw.trim().toUpperCase().replace(/[\s_-]+/g, "");
  const stripZero = (n: string) => n.replace(/^0+(?=\d)/, "");
  const m = cleaned.match(/^(?:BEAM|BM|GB|TB|B)(\d+[A-Z]?)$/);
  if (m) return { id: `B${stripZero(m[1])}`, type: "beam" };
  const c = cleaned.match(/^(?:COLUMN|COL|C)(\d+[A-Z]?)$/);
  if (c) return { id: `C${stripZero(c[1])}`, type: "column" };
  const s = cleaned.match(/^(?:SLAB|SL|S)(\d+[A-Z]?)$/);
  if (s) return { id: `S${stripZero(s[1])}`, type: "slab" };
  const f = cleaned.match(/^(?:FOOTING|FTG|PAD|F)(\d+[A-Z]?)$/);
  if (f) return { id: `F${stripZero(f[1])}`, type: "footing" };
  const w = cleaned.match(/^(?:WALL|SW|W)(\d+[A-Z]?)$/);
  if (w) return { id: `W${stripZero(w[1])}`, type: "wall" };
  return { id: cleaned || "M1", type: "unknown" };
}

function parseRebarGroup(expr: string): RebarGroup | null {
  const spaceMatch = expr.match(/([TYHR])(\d{1,2})\s*[-@]\s*(\d{2,4})/i);
  if (spaceMatch) {
    const dia = Number(spaceMatch[2]);
    const sp = Number(spaceMatch[3]);
    return {
      raw_text: spaceMatch[0],
      grade_prefix: spaceMatch[1].toUpperCase(),
      diameter_mm: dia,
      bar_count: null,
      spacing_mm: sp,
      legs: 2,
      area_mm2: Math.round(((1000 / sp) * Math.PI * dia * dia) / 4 * 100) / 100,
    };
  }
  const countMatch = expr.match(/(\d+)\s*([TYHR])(\d{1,2})/i);
  if (countMatch) {
    const cnt = Number(countMatch[1]);
    const dia = Number(countMatch[3]);
    return {
      raw_text: countMatch[0],
      grade_prefix: countMatch[2].toUpperCase(),
      diameter_mm: dia,
      bar_count: cnt,
      spacing_mm: null,
      legs: 2,
      area_mm2: Math.round(((cnt * Math.PI * dia * dia) / 4) * 100) / 100,
    };
  }
  return null;
}

function parseCsvRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));
}

async function extractPdfLinesLocally(buf: Uint8Array): Promise<string[]> {
  try {
    const pdf = await pdfjsLib.getDocument({ data: buf.slice() }).promise;
    const lines: string[] = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 12); p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const rowMap = new Map<number, string[]>();
      for (const item of tc.items) {
        if ("str" in item && item.str.trim()) {
          const yKey = Math.round((item.transform?.[5] ?? 0) / 4) * 4;
          const arr = rowMap.get(yKey) ?? [];
          arr.push(item.str);
          rowMap.set(yKey, arr);
        }
      }
      const sortedYs = Array.from(rowMap.keys()).sort((a, b) => b - a);
      for (const y of sortedYs) {
        lines.push((rowMap.get(y) ?? []).join(" ").trim());
      }
    }
    return lines;
  } catch {
    return [];
  }
}

function evaluateGraphIssuesLocally(
  graph: BuildingGraph,
  designCode: DesignCode,
  customYaml: string
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const bbsDocIds = new Set(
    graph.documents.filter((d) => d.doc_role === "schedule_bbs").map((d) => d.document_id)
  );
  let bbsSchedulesLinks = false;
  for (const m of Object.values(graph.members)) {
    for (const a of m.assertions) {
      if (bbsDocIds.has(a.source.document_id) && a.reinforcement.links) {
        bbsSchedulesLinks = true;
      }
    }
  }

  for (const m of Object.values(graph.members)) {
    // 1. Cross-document width conflict
    const widths = m.assertions
      .filter((a) => typeof a.geometry.width_mm === "number")
      .map((a) => ({ v: a.geometry.width_mm as number, s: a.source }));
    const uniqueW = new Set(widths.map((x) => x.v));
    if (uniqueW.size > 1) {
      const fp = stableHash(`${m.member_id}|DIFF-GEOM-WIDTH|width_mm`);
      issues.push({
        issue_id: `iss-${fp}`,
        fingerprint: fp,
        member_id: m.member_id,
        storey: m.storey,
        category: "cross_doc_diff",
        severity: "critical",
        rule_id: "DIFF-GEOM-WIDTH",
        title: `${m.member_id}: Conflicting section width across documents`,
        explanation: `Member ${m.member_id} specifies conflicting widths: ${widths.map((w) => `${w.v} mm (${w.s.filename})`).join(", ")}.`,
        evidence: widths.map((w) => ({
          label: `${w.s.filename} Width`,
          field_name: "geometry.width_mm",
          value: w.v,
          unit: "mm",
          source: w.s,
        })),
        calculation_trace: null,
        decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
      });
    }

    // 2. Cross-document bottom rebar area conflict
    const botAreas = m.assertions
      .filter((a) => typeof a.reinforcement.as_provided_bottom_mm2 === "number")
      .map((a) => ({ v: a.reinforcement.as_provided_bottom_mm2 as number, s: a.source }));
    if (new Set(botAreas.map((x) => Math.round(x.v))).size > 1) {
      const fp = stableHash(`${m.member_id}|DIFF-REBAR-BOTTOM|as_bot`);
      issues.push({
        issue_id: `iss-${fp}`,
        fingerprint: fp,
        member_id: m.member_id,
        storey: m.storey,
        category: "cross_doc_diff",
        severity: "critical",
        rule_id: "DIFF-REBAR-BOTTOM",
        title: `${m.member_id}: Conflicting bottom reinforcement across documents`,
        explanation: `Member ${m.member_id} has mismatched bottom steel areas across files: ${botAreas.map((b) => `${b.v} mm² (${b.s.filename})`).join(", ")}.`,
        evidence: botAreas.map((b) => ({
          label: `${b.s.filename} Bottom Steel`,
          field_name: "reinforcement.as_provided_bottom_mm2",
          value: b.v,
          unit: "mm²",
          source: b.s,
        })),
        calculation_trace: null,
        decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
      });
    }

    // 3. Beam 10x width typo sanity guard
    for (const w of widths) {
      if (w.v > 1500 && m.member_type === "beam") {
        const fp = stableHash(`${m.member_id}|SANITY-BEAM-WIDTH-TYPO|width_mm`);
        issues.push({
          issue_id: `iss-${fp}`,
          fingerprint: fp,
          member_id: m.member_id,
          storey: m.storey,
          category: "sanity_guard",
          severity: "critical",
          rule_id: "SANITY-BEAM-WIDTH-TYPO",
          title: `${m.member_id}: Unusually wide beam (${w.v} mm) — possible 10x typo`,
          explanation: `Beam ${m.member_id} width ${w.v} mm exceeds 1500 mm sanity threshold.`,
          evidence: [{ label: "Beam Width", field_name: "geometry.width_mm", value: w.v, unit: "mm", source: w.s }],
          calculation_trace: {
            rule_id: "SANITY-BEAM-WIDTH-TYPO",
            code: designCode,
            clause: "Datum Sanity Guard",
            formula: "b_w <= 1500 mm",
            inputs: { b_w: w.v },
            actual_value: w.v,
            threshold_value: 1500,
            unit: "mm",
            passed: false,
          },
          decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
        });
      }
    }

    // 4. Standalone beam link spacing & bar diameter checks
    const primary = m.assertions[0];
    if (!primary) continue;
    const hasSection = widths.length > 0;
    const links = m.assertions.find((a) => a.reinforcement.links)?.reinforcement.links ?? null;
    const botBars = m.assertions.flatMap((a) => a.reinforcement.bottom_bars ?? []);
    const vertBars = m.assertions.flatMap((a) => a.reinforcement.vertical_bars ?? []);

    if (m.member_type === "beam" && links?.spacing_mm && links.spacing_mm > 300) {
      const fp = stableHash(`${m.member_id}|SCHEDULE-BEAM-LINK-SPACING|links`);
      issues.push({
        issue_id: `iss-${fp}`,
        fingerprint: fp,
        member_id: m.member_id,
        storey: m.storey,
        category: "code_violation",
        severity: "critical",
        rule_id: "SCHEDULE-BEAM-LINK-SPACING",
        title: `${m.member_id}: Shear link spacing (${links.spacing_mm} mm) exceeds 300 mm limit`,
        explanation: `Beam ${m.member_id} specifies ${links.raw_text} (${links.spacing_mm} mm spacing > 300 mm limit).`,
        evidence: [{ label: "Shear Links", field_name: "reinforcement.links.spacing_mm", value: links.spacing_mm, unit: "mm", source: primary.source }],
        calculation_trace: {
          rule_id: "SCHEDULE-BEAM-LINK-SPACING",
          code: designCode,
          clause: "EN 1992-1-1 §9.2.2(6)",
          formula: "s_l,max <= min(0.75 * d, 300 mm)",
          inputs: { s_provided: links.spacing_mm },
          actual_value: links.spacing_mm,
          threshold_value: 300,
          unit: "mm",
          passed: false,
        },
        decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
      });
    }

    if (m.member_type === "beam" && !hasSection && botBars.length > 0) {
      const maxDia = Math.max(...botBars.map((b) => b.diameter_mm));
      const asBot = Math.round(botBars.reduce((acc, b) => acc + (b.area_mm2 ?? 0), 0) * 100) / 100;
      if (maxDia < 12) {
        const fp = stableHash(`${m.member_id}|SCHEDULE-BEAM-MIN-BAR-DIA|dia`);
        const callout = botBars.map((b) => b.raw_text).join("+");
        issues.push({
          issue_id: `iss-${fp}`,
          fingerprint: fp,
          member_id: m.member_id,
          storey: m.storey,
          category: "code_violation",
          severity: "critical",
          rule_id: "SCHEDULE-BEAM-MIN-BAR-DIA",
          title: `${m.member_id}: Undersized main bottom bars (${callout} = ${asBot} mm²)`,
          explanation: `Beam ${m.member_id} uses ${maxDia} mm main bottom bars (< 12 mm standard beam minimum).`,
          evidence: [{ label: "Bottom Reinforcement", field_name: "reinforcement.bottom_bars", value: `${callout} (${asBot} mm²)`, unit: "", source: primary.source }],
          calculation_trace: {
            rule_id: "SCHEDULE-BEAM-MIN-BAR-DIA",
            code: designCode,
            clause: "Structural Beam Detailing & EN 1992-1-1 §9.2.1.1",
            formula: "phi_main,beam >= 12 mm",
            inputs: { phi_provided: maxDia, As_provided_mm2: asBot },
            actual_value: maxDia,
            threshold_value: 12,
            unit: "mm",
            passed: false,
          },
          decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
        });
      }
    }

    const onlyBbs = m.assertions.every((a) => a.source.doc_role === "schedule_bbs");
    if (
      bbsSchedulesLinks &&
      onlyBbs &&
      (m.member_type === "beam" || m.member_type === "column") &&
      !links &&
      (botBars.length > 0 || vertBars.length > 0)
    ) {
      const fp = stableHash(`${m.member_id}|BBS-MISSING-LINKS|links`);
      const kind = m.member_type === "beam" ? "shear links (stirrups)" : "transverse column ties";
      issues.push({
        issue_id: `iss-${fp}`,
        fingerprint: fp,
        member_id: m.member_id,
        storey: m.storey,
        category: "sanity_guard",
        severity: "warning",
        rule_id: "BBS-MISSING-LINKS",
        title: `${m.member_id}: No ${kind} scheduled in Bar Bending Schedule`,
        explanation: `${m.member_id} lists longitudinal bars in the BBS, but has zero ${kind} scheduled.`,
        evidence: [{ label: "BBS Scheduled Links", field_name: "reinforcement.links", value: "None scheduled", unit: "", source: primary.source }],
        calculation_trace: null,
        decision: { status: "open", reviewer_name: null, rationale: null, updated_at: new Date().toISOString() },
      });
    }
  }

  if (customYaml.trim()) {
    try {
      issues.push(...evalCustomRules(graph, customYaml));
    } catch {
      // Ignore invalid custom YAML during upload
    }
  }
  return issues;
}

async function ingestFilesIntoGraphLocally(
  graph: BuildingGraph,
  files: File[],
  roles: DocumentRole[]
): Promise<void> {
  const startIdx = graph.documents.length;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const role = roles[i] ?? "ga_drawing";
    const docId = `${graph.revision_id}-doc-${startIdx + i + 1}`;
    const ext = file.name.includes(".") ? `.${file.name.split(".").pop()!.toLowerCase()}` : ".pdf";
    const buf = new Uint8Array(await file.arrayBuffer());
    uploadedBinaryStore.set(docId, buf);

    const pageSpans: DocumentTextSpan[] = [];

    if (ext === ".csv") {
      const rows = parseCsvRows(new TextDecoder().decode(buf));
      if (rows.length >= 2) {
        const headers = rows[0].map((h) => h.toLowerCase().replace(/[_-]+/g, " "));
        let memberCol = headers.findIndex(
          (h) => !h.includes("bar mark") && (h.includes("member") || h.includes("element"))
        );
        if (memberCol < 0) {
          memberCol = headers.findIndex((h) => !h.includes("bar") && (h === "id" || h.includes("mark")));
        }
        const locCol = headers.findIndex((h) => h.includes("location") || h.includes("pos") || h.includes("zone"));
        const calloutCol = headers.findIndex((h) => h.includes("callout") || h.includes("rebar") || h === "bars");
        const widthCol = headers.findIndex((h) => h.includes("width"));
        const depthCol = headers.findIndex((h) => h.includes("depth"));
        const botCol = headers.findIndex((h) => h.includes("bot"));
        const topCol = headers.findIndex((h) => h.includes("top"));
        const vertCol = headers.findIndex((h) => h.includes("vert") || h.includes("main"));
        const linkCol = headers.findIndex((h) => h.includes("link") || h.includes("stirrup"));
        const shapeCol = headers.findIndex((h) => h.includes("shape"));

        if (memberCol >= 0) {
          const perMember = new Map<
            string,
            {
              rawLabel: string;
              type: string;
              width_mm: number | null;
              depth_mm: number | null;
              top_bars: RebarGroup[];
              bottom_bars: RebarGroup[];
              vertical_bars: RebarGroup[];
              links: RebarGroup | null;
              rows: number[];
            }
          >();

          rows.slice(1).forEach((r, rIdx) => {
            const rawMember = r[memberCol] ?? "";
            if (!rawMember) return;
            const { id, type } = normalizeMemberId(rawMember);
            const entry = perMember.get(id) ?? {
              rawLabel: rawMember,
              type,
              width_mm: null,
              depth_mm: null,
              top_bars: [],
              bottom_bars: [],
              vertical_bars: [],
              links: null,
              rows: [],
            };
            entry.rows.push(rIdx + 2);
            if (widthCol >= 0 && Number(r[widthCol])) entry.width_mm = Number(r[widthCol]);
            if (depthCol >= 0 && Number(r[depthCol])) entry.depth_mm = Number(r[depthCol]);
            if (topCol >= 0 && r[topCol]) {
              const g = parseRebarGroup(r[topCol]);
              if (g) entry.top_bars.push(g);
            }
            if (botCol >= 0 && r[botCol]) {
              const g = parseRebarGroup(r[botCol]);
              if (g) entry.bottom_bars.push(g);
            }
            if (vertCol >= 0 && r[vertCol]) {
              const g = parseRebarGroup(r[vertCol]);
              if (g) entry.vertical_bars.push(g);
            }
            if (linkCol >= 0 && r[linkCol]) {
              const g = parseRebarGroup(r[linkCol]);
              if (g?.spacing_mm) entry.links = g;
            }
            if (calloutCol >= 0 && r[calloutCol]) {
              const g = parseRebarGroup(r[calloutCol]);
              const loc = (locCol >= 0 ? r[locCol] : "").toLowerCase();
              const shape = shapeCol >= 0 ? r[shapeCol] : "";
              if (g) {
                if (loc.includes("link") || loc.includes("stirrup") || shape === "51") {
                  if (g.spacing_mm) entry.links = g;
                } else if (loc.includes("top")) {
                  entry.top_bars.push(g);
                } else if (loc.includes("vert") || type === "column") {
                  entry.vertical_bars.push(g);
                } else {
                  entry.bottom_bars.push(g);
                }
              }
            }
            perMember.set(id, entry);
            pageSpans.push({
              text: r.join(" | "),
              bbox: [36, 90 + rIdx * 18, 540, 104 + rIdx * 18],
              extraction_mode: "spreadsheet",
              confidence: 1.0,
            });
          });

          for (const [id, entry] of perMember.entries()) {
            if (!graph.members[id]) {
              graph.members[id] = {
                member_id: id,
                aliases: entry.rawLabel !== id ? [entry.rawLabel] : [],
                member_type: entry.type,
                storey: null,
                grid_ref: null,
                assertions: [],
                manual_overrides: {},
              };
            }
            const asBot = entry.bottom_bars.length
              ? Math.round(entry.bottom_bars.reduce((s, b) => s + (b.area_mm2 ?? 0), 0) * 100) / 100
              : null;
            const asTop = entry.top_bars.length
              ? Math.round(entry.top_bars.reduce((s, b) => s + (b.area_mm2 ?? 0), 0) * 100) / 100
              : null;
            const asVert = entry.vertical_bars.length
              ? Math.round(entry.vertical_bars.reduce((s, b) => s + (b.area_mm2 ?? 0), 0) * 100) / 100
              : null;

            graph.members[id].assertions.push({
              assertion_id: `${docId}-${id}`,
              raw_member_label: entry.rawLabel,
              geometry: { width_mm: entry.width_mm, depth_mm: entry.depth_mm, thickness_mm: null, cover_mm: null },
              reinforcement: {
                top_bars: entry.top_bars,
                bottom_bars: entry.bottom_bars,
                vertical_bars: entry.vertical_bars,
                links: entry.links,
                as_provided_bottom_mm2: asBot,
                as_provided_top_mm2: asTop,
                as_provided_vertical_mm2: asVert,
              },
              material: { fyk_mpa: 500 },
              source: {
                document_id: docId,
                filename: file.name,
                doc_role: role,
                page: 1,
                bbox: null,
                sheet_ref: entry.rows.length > 1 ? `CSV!A${entry.rows[0]}:A${entry.rows[entry.rows.length - 1]}` : `CSV!A${entry.rows[0]}`,
                raw_snippet: `${entry.rawLabel}`,
                extraction_mode: "spreadsheet",
                confidence: 1.0,
              },
            });
          }
        }
      }
    } else {
      const lines =
        ext === ".pdf"
          ? await extractPdfLinesLocally(buf)
          : ext === ".xlsx"
            ? []
            : new TextDecoder().decode(buf).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

      lines.slice(0, 70).forEach((line, idx) => {
        const y = 95 + idx * 18;
        pageSpans.push({
          text: line.slice(0, 120),
          bbox: [48, y, 530, y + 13],
          extraction_mode: ext === ".dxf" ? "dxf" : "vector_pdf",
          confidence: 1.0,
        });
        const tagMatch = line.match(/\b((?:BEAM|BM|B|COL|COLUMN|C|SLAB|S|FTG|F)[-\s]?\d+[A-Z]?)\b/i);
        if (!tagMatch) return;
        if (/^C(?:20|25|30|35|40|45|50)$/i.test(tagMatch[1].replace(/[-\s]/g, ""))) return;
        const { id, type } = normalizeMemberId(tagMatch[1]);
        const dimMatch = line.match(/(\d{2,4})\s*[x×]\s*(\d{2,4})/i);
        const thkMatch = line.match(/(?:thk|t|thickness)\s*[=:]\s*(\d{2,4})/i);
        const coverMatch = line.match(/cover\s*[=:]\s*(\d{1,3})/i);
        const gradeMatch = line.match(/\b(C\d{2}\/\d{2})\b/i);
        const botMatch = line.match(/(?:bot(?:tom)?|main)\s*[=:]\s*([^\s|,;]+)/i);
        const linkMatch = line.match(/links?\s*[=:]\s*([TYHR]\d{1,2}\s*[-@]\s*\d{2,4})/i);
        const storeyMatch = line.match(/\b(FDN|GF|L\d+|ROOF)\b/i);

        const width_mm = dimMatch ? Number(dimMatch[1]) : null;
        const depth_mm = dimMatch ? Number(dimMatch[2]) : null;
        const thickness_mm = thkMatch ? Number(thkMatch[1]) : null;
        const cover_mm = coverMatch ? Number(coverMatch[1]) : null;
        const concrete_grade = gradeMatch ? gradeMatch[1].toUpperCase() : null;
        const fck_mpa = concrete_grade ? Number(concrete_grade.slice(1, 3)) : null;
        const botBar = botMatch ? parseRebarGroup(botMatch[1]) : null;
        const linksBar = linkMatch ? parseRebarGroup(linkMatch[1]) : null;

        if (!graph.members[id]) {
          graph.members[id] = {
            member_id: id,
            aliases: tagMatch[1].trim() !== id ? [tagMatch[1].trim()] : [],
            member_type: type,
            storey: storeyMatch ? storeyMatch[1].toUpperCase() : null,
            grid_ref: null,
            assertions: [],
            manual_overrides: {},
          };
        }
        graph.members[id].assertions.push({
          assertion_id: `${docId}-a-${idx + 1}`,
          raw_member_label: tagMatch[1].trim(),
          geometry: { width_mm, depth_mm, thickness_mm, cover_mm },
          reinforcement: {
            bottom_bars: botBar ? [botBar] : [],
            as_provided_bottom_mm2: botBar?.area_mm2 ?? null,
            links: linksBar,
          },
          material: { concrete_grade, fck_mpa, fyk_mpa: 500 },
          source: {
            document_id: docId,
            filename: file.name,
            doc_role: role,
            page: 1,
            bbox: { x0: 48, y0: y, x1: 530, y1: y + 13 },
            sheet_ref: null,
            raw_snippet: line.slice(0, 140),
            extraction_mode: ext === ".dxf" ? "dxf" : "vector_pdf",
            confidence: 1.0,
          },
        });
      });
    }

    graph.documents.push({
      document_id: docId,
      filename: file.name,
      file_ext: ext,
      doc_role: role,
      page_count: 1,
    });
    documentAssetsStore.set(docId, {
      document_id: docId,
      filename: file.name,
      file_ext: ext,
      doc_role: role,
      page_count: 1,
      page_spans: { "1": pageSpans },
    });
  }
}

export const localEngine = {
  isLocalId(id: string): boolean {
    return id.startsWith("demo-") || id.startsWith("local-");
  },

  getSampleFilesForUploader(): Array<{ file: File; role: DocumentRole }> {
    const revADocs = DEMO_BUNDLE.project.revisions[0]?.documents ?? [];
    const results: Array<{ file: File; role: DocumentRole }> = [];
    for (const d of revADocs) {
      const asset = DEMO_BUNDLE.documents[d.id];
      const b64 = asset?.file_base64 ?? asset?.pdf_base64;
      if (!b64) continue;
      const bytes = base64ToUint8Array(b64);
      const mime =
        d.file_ext === ".pdf"
          ? "application/pdf"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      results.push({
        file: new File([bytes.slice().buffer], d.filename, { type: mime }),
        role: d.doc_role,
      });
    }
    return results;
  },

  listProjects(): ProjectSummary[] {
    ensureDemoSeeded();
    return Array.from(projectsStore.values()).map((p) => deepClone(p));
  },

  createDemoProject(): { project_id: string; latest_revision_id: string; share_token: string } {
    ensureDemoSeeded();
    const p = projectsStore.get(DEMO_BUNDLE.project.id)!;
    return {
      project_id: p.id,
      latest_revision_id: p.revisions[p.revisions.length - 1].id,
      share_token: p.share_token,
    };
  },

  getProject(id: string): ProjectSummary {
    ensureDemoSeeded();
    const p = projectsStore.get(id);
    if (!p) throw new Error(`Project "${id}" not found in workspace.`);
    return deepClone(p);
  },

  getSharedProject(token: string): ProjectSummary {
    ensureDemoSeeded();
    for (const p of projectsStore.values()) {
      if (p.share_token === token) return deepClone(p);
    }
    throw new Error("Shared review link not found.");
  },

  createProject(name: string, designCode: DesignCode): ProjectSummary {
    ensureDemoSeeded();
    const id = `local-proj-${Date.now().toString(36)}`;
    const proj: ProjectSummary = {
      id,
      name: name.trim() || "Structural Package Audit",
      design_code: designCode,
      share_token: `local-share-${Date.now().toString(36)}`,
      custom_rules_yaml: DEMO_BUNDLE.project.custom_rules_yaml,
      revisions: [],
    };
    projectsStore.set(id, proj);
    return deepClone(proj);
  },

  async uploadRevision(
    projectId: string,
    label: string,
    designCode: DesignCode,
    files: File[],
    roles: DocumentRole[]
  ): Promise<{ revision_id: string; job_id: string }> {
    ensureDemoSeeded();
    const proj = projectsStore.get(projectId);
    if (!proj) throw new Error("Project not found.");
    const revId = `local-rev-${Date.now().toString(36)}`;
    const graph: BuildingGraph = {
      project_id: proj.id,
      revision_id: revId,
      revision_label: label,
      design_code: designCode,
      storeys_ordered: ["FDN", "GF", "L1", "L2"],
      documents: [],
      members: {},
    };

    await ingestFilesIntoGraphLocally(graph, files, roles);
    const issues = evaluateGraphIssuesLocally(graph, designCode, proj.custom_rules_yaml);
    const report: AuditReport = {
      project_id: proj.id,
      project_name: proj.name,
      revision_id: revId,
      revision_label: label,
      design_code: designCode,
      share_token: proj.share_token,
      counts: recomputeCounts(graph, issues),
      issues,
      revision_diff: null,
      generated_at: new Date().toISOString(),
    };

    const prevRev = proj.revisions[proj.revisions.length - 1];
    if (prevRev) {
      const prevStored = revisionsStore.get(prevRev.id);
      if (prevStored) {
        const baseSet = new Set(prevStored.report.issues.map((i) => i.fingerprint));
        const targetSet = new Set(report.issues.map((i) => i.fingerprint));
        report.revision_diff = {
          base_revision_id: prevRev.id,
          target_revision_id: revId,
          resolved_fingerprints: Array.from(baseSet).filter((f) => !targetSet.has(f)),
          new_regression_fingerprints: Array.from(targetSet).filter((f) => !baseSet.has(f)),
          persistent_fingerprints: Array.from(targetSet).filter((f) => baseSet.has(f)),
        };
      }
    }

    revisionsStore.set(revId, { graph, report });
    proj.revisions.push({
      id: revId,
      label,
      design_code: designCode,
      has_report: true,
      counts: report.counts,
      documents: graph.documents.map((d) => ({
        id: d.document_id,
        filename: d.filename,
        file_ext: d.file_ext,
        doc_role: d.doc_role,
        page_count: d.page_count,
      })),
    });
    return { revision_id: revId, job_id: `local-job-${revId}` };
  },

  async appendDocuments(
    revisionId: string,
    files: File[],
    roles: DocumentRole[]
  ): Promise<{ revision_id: string; job_id: string }> {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const proj = projectsStore.get(stored.report.project_id);

    await ingestFilesIntoGraphLocally(stored.graph, files, roles);
    const issues = evaluateGraphIssuesLocally(
      stored.graph,
      stored.report.design_code,
      proj?.custom_rules_yaml ?? ""
    );
    stored.report.issues = issues;
    stored.report.counts = recomputeCounts(stored.graph, issues);

    if (proj) {
      const revMeta = proj.revisions.find((r) => r.id === revisionId);
      if (revMeta) {
        revMeta.counts = stored.report.counts;
        revMeta.documents = stored.graph.documents.map((d) => ({
          id: d.document_id,
          filename: d.filename,
          file_ext: d.file_ext,
          doc_role: d.doc_role,
          page_count: d.page_count,
        }));
      }
    }
    return { revision_id: revisionId, job_id: `local-job-${revisionId}` };
  },

  getJob(_jobId: string): { status: string; progress: number; message: string } {
    return { status: "completed", progress: 100, message: "Audit complete." };
  },

  getReport(revisionId: string): { report: AuditReport; graph: BuildingGraph } {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error(`Revision "${revisionId}" not found.`);
    return { report: deepClone(stored.report), graph: deepClone(stored.graph) };
  },

  updateDecision(
    revisionId: string,
    issueId: string,
    status: ReviewStatus,
    rationale: string,
    reviewerName: string
  ): AuditReport {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    if ((status === "waived" || status === "false_positive") && !rationale.trim()) {
      throw new Error("Waiving or dismissing an issue requires an engineer rationale.");
    }
    const target = stored.report.issues.find((i) => i.issue_id === issueId);
    if (!target) throw new Error("Issue not found.");
    target.decision = {
      status,
      rationale: rationale.trim() || null,
      reviewer_name: reviewerName.trim() || null,
      updated_at: new Date().toISOString(),
    };
    stored.report.counts = recomputeCounts(stored.graph, stored.report.issues);
    return deepClone(stored.report);
  },

  mergeMembers(
    revisionId: string,
    sourceId: string,
    targetId: string
  ): { report: AuditReport; graph: BuildingGraph } {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const src = stored.graph.members[sourceId];
    const tgt = stored.graph.members[targetId];
    if (!src || !tgt) throw new Error("Source or target member not found.");

    tgt.aliases = Array.from(new Set([...tgt.aliases, sourceId, ...src.aliases]));
    tgt.assertions = [...tgt.assertions, ...src.assertions];
    delete stored.graph.members[sourceId];

    for (const iss of stored.report.issues) {
      if (iss.member_id === sourceId) {
        iss.member_id = targetId;
      }
    }
    stored.report.counts = recomputeCounts(stored.graph, stored.report.issues);
    return { report: deepClone(stored.report), graph: deepClone(stored.graph) };
  },

  overrideMember(
    revisionId: string,
    memberId: string,
    overrides: Record<string, unknown>
  ): { report: AuditReport; graph: BuildingGraph } {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const member = stored.graph.members[memberId];
    if (!member) throw new Error(`Member ${memberId} not found.`);
    member.manual_overrides = { ...member.manual_overrides, ...overrides };

    const proj = projectsStore.get(stored.report.project_id);
    if (proj?.custom_rules_yaml) {
      const nonCustom = stored.report.issues.filter((i) => i.category !== "custom_rule");
      const custom = evalCustomRules(stored.graph, proj.custom_rules_yaml);
      stored.report.issues = [...nonCustom, ...custom];
      stored.report.counts = recomputeCounts(stored.graph, stored.report.issues);
    }
    return { report: deepClone(stored.report), graph: deepClone(stored.graph) };
  },

  testCustomRules(
    revisionId: string,
    yamlText: string
  ): { valid: boolean; matches: number; issues: AuditIssue[] } {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const issues = evalCustomRules(stored.graph, yamlText);
    return { valid: true, matches: issues.length, issues };
  },

  switchProfile(
    revisionId: string,
    designCode: DesignCode,
    customRulesYaml?: string
  ): AuditReport {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const proj = projectsStore.get(stored.report.project_id);

    const preserved = new Map(
      stored.report.issues
        .filter((i) => i.decision.status !== "open" || i.decision.rationale)
        .map((i) => [i.fingerprint, deepClone(i.decision)])
    );

    const yamlToUse = customRulesYaml ?? proj?.custom_rules_yaml ?? "";
    const customIssues = yamlToUse.trim() ? evalCustomRules(stored.graph, yamlToUse) : [];
    if (proj && customRulesYaml !== undefined) {
      proj.custom_rules_yaml = customRulesYaml;
    }

    const baseTemplate = stored.baseReportsByCode?.[designCode];
    const nextReport: AuditReport = baseTemplate
      ? deepClone(baseTemplate)
      : deepClone(stored.report);

    nextReport.design_code = designCode;
    stored.graph.design_code = designCode;

    const baseNonCustom = nextReport.issues.filter((i) => i.category !== "custom_rule");
    nextReport.issues = [...baseNonCustom, ...customIssues];

    for (const iss of nextReport.issues) {
      const prior = preserved.get(iss.fingerprint);
      if (prior) iss.decision = prior;
    }
    nextReport.counts = recomputeCounts(stored.graph, nextReport.issues);
    stored.report = nextReport;

    if (proj) {
      const revMeta = proj.revisions.find((r) => r.id === revisionId);
      if (revMeta) revMeta.design_code = designCode;
    }
    return deepClone(nextReport);
  },

  getDocumentPdfBytes(documentId: string): Uint8Array | null {
    ensureDemoSeeded();
    const uploaded = uploadedBinaryStore.get(documentId);
    if (uploaded) return uploaded;
    const asset = documentAssetsStore.get(documentId);
    if (asset?.pdf_base64) return base64ToUint8Array(asset.pdf_base64);
    return null;
  },

  getDocumentSpans(documentId: string): DocumentSpansResponse | null {
    ensureDemoSeeded();
    const asset = documentAssetsStore.get(documentId);
    if (!asset) return null;
    return {
      document_id: asset.document_id,
      filename: asset.filename,
      page_count: asset.page_count,
      page_spans: deepClone(asset.page_spans),
    };
  },

  generateExport(
    revisionId: string,
    fmt: "pdf" | "csv" | "json" | "sarif"
  ): { content: string; mime: string; filename: string } {
    ensureDemoSeeded();
    const stored = revisionsStore.get(revisionId);
    if (!stored) throw new Error("Revision not found.");
    const r = stored.report;
    const slug = `datum-audit-${r.revision_label.replace(/\s+/g, "_")}`;

    if (fmt === "json") {
      return {
        content: JSON.stringify(r, null, 2),
        mime: "application/json",
        filename: `${slug}.json`,
      };
    }

    if (fmt === "csv") {
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = [
        "Issue ID",
        "Severity",
        "Category",
        "Member",
        "Storey",
        "Rule ID",
        "Status",
        "Title",
        "Clause",
        "Actual",
        "Limit",
      ].join(",");
      const rows = r.issues.map((i) =>
        [
          i.issue_id,
          i.severity,
          i.category,
          i.member_id ?? "",
          i.storey ?? "",
          i.rule_id,
          i.decision.status,
          i.title,
          i.calculation_trace?.clause ?? "",
          i.calculation_trace?.actual_value ?? "",
          i.calculation_trace?.threshold_value ?? "",
        ]
          .map(esc)
          .join(",")
      );
      return {
        content: [header, ...rows].join("\n"),
        mime: "text/csv;charset=utf-8",
        filename: `${slug}.csv`,
      };
    }

    if (fmt === "sarif") {
      const sarif = {
        $schema: "https://json.schemastore.org/sarif-2.1.0.json",
        version: "2.1.0",
        runs: [
          {
            tool: {
              driver: {
                name: "Datum Structural CI/CD Linter",
                version: "0.1.0",
                informationUri: "https://github.com/MuganziJames/datum",
              },
            },
            results: r.issues.map((i) => ({
              ruleId: i.rule_id,
              level: i.severity === "critical" ? "error" : i.severity === "warning" ? "warning" : "note",
              message: { text: `${i.title} — ${i.explanation}` },
              locations: i.evidence.slice(0, 1).map((ev) => ({
                physicalLocation: {
                  artifactLocation: { uri: ev.source.filename },
                  region: { startLine: ev.source.page },
                },
              })),
            })),
          },
        ],
      };
      return {
        content: JSON.stringify(sarif, null, 2),
        mime: "application/sarif+json",
        filename: `${slug}.sarif`,
      };
    }

    const rowsHtml = r.issues
      .map(
        (i) => `<tr>
          <td><strong>${i.severity.toUpperCase()}</strong></td>
          <td><code>${i.member_id ?? "PROJECT"}</code></td>
          <td><code>${i.rule_id}</code></td>
          <td>${i.title}<br/><small style="color:#475569">${i.explanation}</small></td>
          <td>${i.calculation_trace ? `${i.calculation_trace.clause}<br/><code>${i.calculation_trace.formula}</code>` : "Cross-Document Diff"}</td>
          <td>${i.decision.status}</td>
        </tr>`
      )
      .join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${r.project_name} — ${r.revision_label} Audit Report</title>
      <style>body{font-family:system-ui,sans-serif;padding:32px;color:#0f172a}h1{margin:0 0 6px}table{width:100%;border-collapse:collapse;margin-top:20px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top}th{background:#f1f5f9}</style>
      </head><body><h1>Datum Structural Audit Report</h1>
      <p>${r.project_name} · ${r.revision_label} · Code: ${r.design_code.toUpperCase()} · Critical: ${r.counts.critical} · Warning: ${r.counts.warning} · Info: ${r.counts.info}</p>
      <table><thead><tr><th>Severity</th><th>Member</th><th>Rule</th><th>Finding</th><th>Clause & Trace</th><th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table></body></html>`;
    return {
      content: html,
      mime: "text/html;charset=utf-8",
      filename: `${slug}-report.html`,
    };
  },
};
