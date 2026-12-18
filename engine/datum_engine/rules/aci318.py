from __future__ import annotations

import math
import uuid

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
    MemberType,
)


def run_aci318_rules(graph: BuildingGraph) -> list[AuditIssue]:
    """Deterministic ACI 318-19 structural compliance checks (SI metric normalized)."""
    issues: list[AuditIssue] = []

    for member in graph.members.values():
        props = resolve_effective_props(member, graph.general_material_defaults)
        g = props.geometry
        r = props.reinforcement
        m = props.material
        src = props.primary_source

        def _ev(label: str, field: str, val: float | str, unit: str = "") -> list[EvidenceItem]:
            return [EvidenceItem(label=label, field_name=field, value=val, unit=unit, source=src)] if src else []

        fc = m.fck_mpa or 28.0
        fy = m.fyk_mpa or 420.0
        cover = g.cover_mm if g.cover_mm is not None else 40.0

        if member.member_type == MemberType.BEAM and g.width_mm and g.depth_mm:
            b, h = g.width_mm, g.depth_mm
            d = max(50.0, round(h - cover - 10.0 - 8.0, 1))
            # ACI 318-19 §9.6.1.2 (SI): max(0.25*sqrt(f'c)/fy, 1.4/fy) * bw * d
            as_min = round(max(0.25 * math.sqrt(fc) / fy, 1.4 / fy) * b * d, 2)
            as_bot = r.as_provided_bottom_mm2

            if as_bot is not None and as_bot < as_min:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "ACI318-BEAM-RHO-MIN", "as_bottom"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="ACI318-BEAM-RHO-MIN",
                        title=f"{member.member_id}: Bottom steel ({as_bot} mm²) < ACI 318 As,min ({as_min} mm²)",
                        explanation=f"Provided tension reinforcement is below ACI 318-19 §9.6.1.2 minimum ({as_min} mm²).",
                        evidence=_ev("Bottom Steel", "reinforcement.as_provided_bottom_mm2", as_bot, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="ACI318-BEAM-RHO-MIN",
                            code=DesignCode.ACI318,
                            clause="ACI 318-19 §9.6.1.2",
                            formula="As,min = max(0.25 * sqrt(f'c)/fy, 1.4/fy) * bw * d",
                            inputs={"bw": b, "d": d, "f'c": fc, "fy": fy},
                            actual_value=as_bot,
                            threshold_value=as_min,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )

            if r.links and r.links.spacing_mm:
                s_max = round(min(0.5 * d, 600.0), 1)
                if r.links.spacing_mm > s_max:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "ACI318-BEAM-LINK-SPACING", "links.spacing_mm"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="ACI318-BEAM-LINK-SPACING",
                            title=f"{member.member_id}: Stirrup spacing ({r.links.spacing_mm} mm) > min(d/2, 600) ({s_max} mm)",
                            explanation=f"Stirrup spacing exceeds ACI 318-19 Table 9.7.6.2.2 maximum ({s_max} mm).",
                            evidence=_ev("Stirrup Spacing", "reinforcement.links.spacing_mm", r.links.spacing_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="ACI318-BEAM-LINK-SPACING",
                                code=DesignCode.ACI318,
                                clause="ACI 318-19 Table 9.7.6.2.2",
                                formula="s_max = min(d / 2, 600 mm)",
                                inputs={"d": d, "s_provided": r.links.spacing_mm},
                                actual_value=r.links.spacing_mm,
                                threshold_value=s_max,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

        if member.member_type == MemberType.COLUMN and g.gross_area_mm2:
            ag = g.gross_area_mm2
            as_vert = r.as_provided_vertical_mm2
            as_min_col = round(0.01 * ag, 2)
            as_max_col = round(0.08 * ag, 2)
            if as_vert is not None and as_vert < as_min_col:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "ACI318-COL-RHO-MIN", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="ACI318-COL-RHO-MIN",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) < ACI 318 1% Ag ({as_min_col} mm²)",
                        explanation="Column longitudinal reinforcement is below ACI 318-19 §10.6.1.1 minimum (0.01 Ag).",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="ACI318-COL-RHO-MIN",
                            code=DesignCode.ACI318,
                            clause="ACI 318-19 §10.6.1.1",
                            formula="Ast,min = 0.01 * Ag",
                            inputs={"Ag": ag},
                            actual_value=as_vert,
                            threshold_value=as_min_col,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )
            if as_vert is not None and as_vert > as_max_col:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "ACI318-COL-RHO-MAX", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="ACI318-COL-RHO-MAX",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) > ACI 318 8% Ag ({as_max_col} mm²)",
                        explanation="Column longitudinal reinforcement exceeds ACI 318-19 §10.6.1.1 maximum (0.08 Ag).",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="ACI318-COL-RHO-MAX",
                            code=DesignCode.ACI318,
                            clause="ACI 318-19 §10.6.1.1",
                            formula="Ast,max = 0.08 * Ag",
                            inputs={"Ag": ag},
                            actual_value=as_vert,
                            threshold_value=as_max_col,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )

    return issues
