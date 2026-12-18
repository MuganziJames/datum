from __future__ import annotations

import operator
import uuid
from typing import Any

import yaml

from datum_engine.checks.diff_engine import make_fingerprint
from datum_engine.rules.common import resolve_effective_props
from datum_engine.schemas import (
    AuditIssue,
    BuildingGraph,
    CalculationTrace,
    DesignCode,
    EvidenceItem,
    IssueCategory,
    IssueSeverity,
)

_OPS = {
    "lt": operator.lt,
    "lte": operator.le,
    "gt": operator.gt,
    "gte": operator.ge,
    "eq": operator.eq,
    "neq": operator.ne,
}

_OP_SYM = {"lt": "<", "lte": "<=", "gt": ">", "gte": ">=", "eq": "==", "neq": "!="}


def validate_custom_rules_yaml(yaml_text: str) -> list[dict[str, Any]]:
    """Parse and validate a custom YAML/JSON rule pack without executing arbitrary code."""
    data = yaml.safe_load(yaml_text)
    if data is None:
        return []
    rules = data.get("rules", data) if isinstance(data, dict) else data
    if not isinstance(rules, list):
        raise ValueError("Custom rule pack must be a list of rules or contain a top-level 'rules' list.")

    validated: list[dict[str, Any]] = []
    for idx, r in enumerate(rules):
        if not isinstance(r, dict):
            raise ValueError(f"Rule #{idx + 1} must be a mapping.")
        for req in ("id", "field", "op", "value"):
            if req not in r:
                raise ValueError(f"Rule #{idx + 1} is missing required key '{req}'.")
        if r["op"] not in _OPS:
            raise ValueError(f"Rule '{r['id']}' uses unsupported op '{r['op']}'. Allowed: {list(_OPS)}")
        validated.append(r)
    return validated


def _extract_field_value(member, defaults, field_name: str) -> float | str | None:
    props = resolve_effective_props(member, defaults)
    mapping: dict[str, float | str | None] = {
        "width_mm": props.geometry.width_mm,
        "depth_mm": props.geometry.depth_mm,
        "thickness_mm": props.geometry.thickness_mm,
        "span_mm": props.geometry.span_mm,
        "height_mm": props.geometry.height_mm,
        "cover_mm": props.geometry.cover_mm,
        "fck_mpa": props.material.fck_mpa,
        "fcu_mpa": props.material.fcu_mpa,
        "fyk_mpa": props.material.fyk_mpa,
        "concrete_grade": props.material.concrete_grade,
        "exposure_class": props.material.exposure_class,
        "as_provided_bottom_mm2": props.reinforcement.as_provided_bottom_mm2,
        "as_provided_top_mm2": props.reinforcement.as_provided_top_mm2,
        "as_provided_vertical_mm2": props.reinforcement.as_provided_vertical_mm2,
        "link_spacing_mm": props.reinforcement.links.spacing_mm if props.reinforcement.links else None,
    }
    return mapping.get(field_name)


def run_custom_yaml_rules(graph: BuildingGraph, yaml_text: str) -> list[AuditIssue]:
    """Evaluate safe declarative custom municipal/studio YAML rules against the BuildingGraph."""
    rules = validate_custom_rules_yaml(yaml_text)
    issues: list[AuditIssue] = []

    for rule in rules:
        rule_id = str(rule["id"])
        target_types = rule.get("member_types") or ["all"]
        field_name = str(rule["field"])
        op_name = str(rule["op"])
        threshold = rule["value"]
        severity = IssueSeverity(str(rule.get("severity", "warning")).lower())
        clause = str(rule.get("clause", "Custom Studio Rule"))
        message = str(rule.get("message", f"Member failed custom rule {rule_id}"))
        unit = str(rule.get("unit", ""))
        cmp_fn = _OPS[op_name]

        for member in graph.members.values():
            if "all" not in target_types and member.member_type.value not in target_types:
                continue
            actual = _extract_field_value(member, graph.general_material_defaults, field_name)
            if actual is None:
                continue
            try:
                passed = bool(cmp_fn(actual, threshold))
            except TypeError:
                continue

            if not passed:
                props = resolve_effective_props(member, graph.general_material_defaults)
                ev = (
                    [
                        EvidenceItem(
                            label=f"Custom Rule Field ({field_name})",
                            field_name=field_name,
                            value=actual,
                            unit=unit,
                            source=props.primary_source,
                        )
                    ]
                    if props.primary_source
                    else []
                )
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, rule_id, field_name),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CUSTOM_RULE,
                        severity=severity,
                        rule_id=rule_id,
                        title=f"{member.member_id}: {message}",
                        explanation=(
                            f"Custom rule '{rule_id}' requires {field_name} {_OP_SYM[op_name]} "
                            f"{threshold}{(' ' + unit) if unit else ''}, but found {actual}{(' ' + unit) if unit else ''}."
                        ),
                        evidence=ev,
                        calculation_trace=CalculationTrace(
                            rule_id=rule_id,
                            code=DesignCode.CUSTOM,
                            clause=clause,
                            formula=f"{field_name} {_OP_SYM[op_name]} {threshold}",
                            inputs={field_name: actual},
                            actual_value=actual,
                            threshold_value=threshold,
                            unit=unit,
                            passed=False,
                        ),
                    )
                )

    return issues
