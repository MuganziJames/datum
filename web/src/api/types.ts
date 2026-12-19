export type DesignCode = "ec2" | "bs8110" | "aci318" | "custom";

export type DocumentRole =
  | "ga_drawing"
  | "detail_sheet"
  | "calc_pack"
  | "schedule_bbs"
  | "boq"
  | "bim_ifc"
  | "general_notes";

export type IssueSeverity = "critical" | "warning" | "info";
export type ReviewStatus = "open" | "fixed" | "false_positive" | "waived";
export type ApiConnectionMode = "live" | "local";

export interface BoundingBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SourcePointer {
  document_id: string;
  filename: string;
  doc_role: DocumentRole;
  page: number;
  bbox: BoundingBox | null;
  sheet_ref: string | null;
  raw_snippet: string;
  extraction_mode: string;
  confidence: number;
}

export interface EvidenceItem {
  label: string;
  field_name: string;
  value: number | string;
  unit: string;
  source: SourcePointer;
}

export interface CalculationTrace {
  rule_id: string;
  code: DesignCode;
  clause: string;
  formula: string;
  inputs: Record<string, number | string>;
  actual_value: number | string;
  threshold_value: number | string;
  unit: string;
  passed: boolean;
}

export interface ReviewDecision {
  status: ReviewStatus;
  reviewer_name: string | null;
  rationale: string | null;
  updated_at: string;
}

export interface AuditIssue {
  issue_id: string;
  fingerprint: string;
  member_id: string | null;
  storey: string | null;
  category: string;
  severity: IssueSeverity;
  rule_id: string;
  title: string;
  explanation: string;
  evidence: EvidenceItem[];
  calculation_trace: CalculationTrace | null;
  decision: ReviewDecision;
}

export interface AuditReport {
  project_id: string;
  project_name: string;
  revision_id: string;
  revision_label: string;
  design_code: DesignCode;
  share_token: string | null;
  counts: {
    total_members: number;
    total_documents: number;
    critical: number;
    warning: number;
    info: number;
    open_count: number;
    resolved_or_waived: number;
  };
  issues: AuditIssue[];
  revision_diff: {
    base_revision_id: string;
    target_revision_id: string;
    resolved_fingerprints: string[];
    new_regression_fingerprints: string[];
    persistent_fingerprints: string[];
  } | null;
  generated_at: string;
}

export interface RebarGroup {
  raw_text: string;
  grade_prefix: string;
  diameter_mm: number;
  bar_count: number | null;
  spacing_mm: number | null;
  legs: number;
  area_mm2?: number;
}

export interface CanonicalMember {
  member_id: string;
  aliases: string[];
  member_type: string;
  storey: string | null;
  grid_ref: string | null;
  assertions: Array<{
    assertion_id: string;
    raw_member_label: string;
    inferred_type?: string;
    storey?: string | null;
    grid_ref?: string | null;
    geometry: Record<string, number | null>;
    reinforcement: {
      top_bars?: RebarGroup[];
      bottom_bars?: RebarGroup[];
      vertical_bars?: RebarGroup[];
      links?: RebarGroup | null;
      as_required_top_mm2?: number | null;
      as_required_bottom_mm2?: number | null;
      as_required_total_mm2?: number | null;
      as_provided_top_mm2?: number | null;
      as_provided_bottom_mm2?: number | null;
      as_provided_vertical_mm2?: number | null;
      [key: string]: unknown;
    };
    material: {
      concrete_grade?: string | null;
      fck_mpa?: number | null;
      fcu_mpa?: number | null;
      fyk_mpa?: number | null;
      exposure_class?: string | null;
      support_condition?: string;
      [key: string]: unknown;
    };
    source: SourcePointer;
  }>;
  manual_overrides: Record<string, unknown>;
}

export interface BuildingGraph {
  project_id: string;
  revision_id: string;
  revision_label: string;
  design_code: DesignCode;
  storeys_ordered: string[];
  documents: Array<{
    document_id: string;
    filename: string;
    file_ext: string;
    doc_role: DocumentRole;
    page_count: number;
  }>;
  members: Record<string, CanonicalMember>;
}

export interface ProjectSummary {
  id: string;
  name: string;
  design_code: DesignCode;
  share_token: string;
  custom_rules_yaml: string;
  revisions: Array<{
    id: string;
    label: string;
    design_code: DesignCode;
    has_report: boolean;
    counts?: AuditReport["counts"] | null;
    documents: Array<{
      id: string;
      filename: string;
      file_ext: string;
      doc_role: DocumentRole;
      page_count: number;
    }>;
  }>;
}

export interface DocumentTextSpan {
  text: string;
  bbox: [number, number, number, number];
  extraction_mode: string;
  confidence: number;
}

export interface DocumentSpansResponse {
  document_id: string;
  filename: string;
  page_count: number;
  page_spans: Record<string, DocumentTextSpan[]>;
}
