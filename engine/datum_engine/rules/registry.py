from __future__ import annotations

from datum_engine.checks import run_cross_document_diff, run_load_path_checks
from datum_engine.rules.aci318 import run_aci318_rules
from datum_engine.rules.bs8110 import run_bs8110_rules
from datum_engine.rules.custom_yaml import run_custom_yaml_rules, validate_custom_rules_yaml
from datum_engine.rules.ec2 import run_ec2_rules
from datum_engine.rules.sanity import run_sanity_guards
from datum_engine.schemas import (
    AuditIssue,
    AuditReport,
    AuditSummaryCounts,
    BuildingGraph,
    DesignCode,
    IssueSeverity,
    ReviewStatus,
)

CODE_RUNNERS = {
    DesignCode.EC2: run_ec2_rules,
    DesignCode.BS8110: run_bs8110_rules,
    DesignCode.ACI318: run_aci318_rules,
}

_SEV_ORDER = {
    IssueSeverity.CRITICAL: 0,
    IssueSeverity.WARNING: 1,
    IssueSeverity.INFO: 2,
}


def run_code_rules(
    graph: BuildingGraph,
    custom_rules_yaml: str | None = None,
) -> list[AuditIssue]:
    """Run sanity guards, selected design code rules, and optional custom YAML rules."""
    issues: list[AuditIssue] = []
    issues.extend(run_sanity_guards(graph))
    runner = CODE_RUNNERS.get(graph.design_code)
    if runner:
        issues.extend(runner(graph))
    if custom_rules_yaml and custom_rules_yaml.strip():
        issues.extend(run_custom_yaml_rules(graph, custom_rules_yaml))
    return issues


def summarize_issues(graph: BuildingGraph, issues: list[AuditIssue]) -> AuditSummaryCounts:
    return AuditSummaryCounts(
        total_members=len(graph.members),
        total_documents=len(graph.documents),
        critical=sum(1 for i in issues if i.severity == IssueSeverity.CRITICAL),
        warning=sum(1 for i in issues if i.severity == IssueSeverity.WARNING),
        info=sum(1 for i in issues if i.severity == IssueSeverity.INFO),
        open_count=sum(1 for i in issues if i.decision.status == ReviewStatus.OPEN),
        resolved_or_waived=sum(1 for i in issues if i.decision.status != ReviewStatus.OPEN),
    )


def run_full_audit(
    graph: BuildingGraph,
    *,
    project_name: str,
    share_token: str | None = None,
    custom_rules_yaml: str | None = None,
) -> AuditReport:
    """Execute the full verification pipeline: cross-doc diff + load-path + design-code rules."""
    issues: list[AuditIssue] = []
    issues.extend(run_cross_document_diff(graph))
    issues.extend(run_load_path_checks(graph))
    issues.extend(run_code_rules(graph, custom_rules_yaml=custom_rules_yaml))

    # Deduplicate by fingerprint and sort by severity then member_id
    deduped: dict[str, AuditIssue] = {}
    for issue in issues:
        deduped.setdefault(issue.fingerprint, issue)
    ordered = sorted(
        deduped.values(),
        key=lambda i: (_SEV_ORDER.get(i.severity, 9), i.member_id or "", i.rule_id),
    )

    return AuditReport(
        project_id=graph.project_id,
        project_name=project_name,
        revision_id=graph.revision_id,
        revision_label=graph.revision_label,
        design_code=graph.design_code,
        share_token=share_token,
        counts=summarize_issues(graph, ordered),
        issues=ordered,
    )


__all__ = [
    "CODE_RUNNERS",
    "run_code_rules",
    "run_full_audit",
    "summarize_issues",
    "validate_custom_rules_yaml",
]
