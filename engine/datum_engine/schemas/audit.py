from __future__ import annotations

from datetime import datetime, timezone

from pydantic import Field, model_validator

from .base import (
    DesignCode,
    IssueCategory,
    IssueSeverity,
    ReviewStatus,
    SourcePointer,
    StrictModel,
)


class CalculationTrace(StrictModel):
    """Exact math & clause breakdown shown in the Clause Inspector drawer."""

    rule_id: str                             # e.g. "EC2-BEAM-RHO-MIN"
    code: DesignCode
    clause: str                              # e.g. "EN 1992-1-1 §9.2.1.1"
    formula: str                             # e.g. "As,min = max(0.26 * (fctm/fyk) * bt * d, 0.0013 * bt * d)"
    inputs: dict[str, float | str]           # {"bt": 250, "d": 452, "fctm": 2.9, "fyk": 500}
    actual_value: float | str                # e.g. 150.8
    threshold_value: float | str             # e.g. 170.5
    unit: str = ""                           # e.g. "mm^2", "%", "mm"
    passed: bool


class EvidenceItem(StrictModel):
    """One side of a contradiction or supporting value tied to a clickable sheet pin."""

    label: str                               # e.g. "GA Plan Beam Width"
    field_name: str                          # e.g. "geometry.width_mm"
    value: float | str                       # e.g. 200
    unit: str = ""
    source: SourcePointer


class ReviewDecision(StrictModel):
    status: ReviewStatus = ReviewStatus.OPEN
    reviewer_name: str | None = None
    rationale: str | None = None
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    @model_validator(mode="after")
    def require_rationale_on_waive(self) -> ReviewDecision:
        if self.status in {ReviewStatus.WAIVED, ReviewStatus.FALSE_POSITIVE} and not self.rationale:
            raise ValueError("Waiving or dismissing an issue requires an engineer rationale.")
        return self


class AuditIssue(StrictModel):
    """A single verifiable finding with deterministic fingerprint for revision tracking."""

    issue_id: str
    fingerprint: str                         # Stable hash of (member_id, rule_id, field) across revisions
    member_id: str | None = None
    storey: str | None = None
    category: IssueCategory
    severity: IssueSeverity
    rule_id: str                             # e.g. "DIFF-GEOM-WIDTH" or "EC2-BEAM-RHO-MIN"
    title: str                               # Short scannable headline
    explanation: str                         # Clear engineering description of the conflict/violation
    evidence: list[EvidenceItem] = Field(default_factory=list)
    calculation_trace: CalculationTrace | None = None
    decision: ReviewDecision = Field(default_factory=ReviewDecision)


class RevisionDiffSummary(StrictModel):
    base_revision_id: str
    target_revision_id: str
    resolved_fingerprints: list[str] = Field(default_factory=list)
    new_regression_fingerprints: list[str] = Field(default_factory=list)
    persistent_fingerprints: list[str] = Field(default_factory=list)


class AuditSummaryCounts(StrictModel):
    total_members: int = 0
    total_documents: int = 0
    critical: int = 0
    warning: int = 0
    info: int = 0
    open_count: int = 0
    resolved_or_waived: int = 0


class AuditReport(StrictModel):
    project_id: str
    project_name: str
    revision_id: str
    revision_label: str
    design_code: DesignCode
    share_token: str | None = None
    counts: AuditSummaryCounts
    issues: list[AuditIssue] = Field(default_factory=list)
    revision_diff: RevisionDiffSummary | None = None
    generated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
