from __future__ import annotations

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


def run_bs8110_rules(graph: BuildingGraph) -> list[AuditIssue]:
    """Deterministic BS 8110-1:1997 structural compliance checks."""
    issues: list[AuditIssue] = []

    for member in graph.members.values():
        props = resolve_effective_props(member, graph.general_material_defaults)
        g = props.geometry
        r = props.reinforcement
        m = props.material
        src = props.primary_source

        def _ev(label: str, field: str, val: float | str, unit: str = "") -> list[EvidenceItem]:
            return [EvidenceItem(label=label, field_name=field, value=val, unit=unit, source=src)] if src else []

        fyk = m.fyk_mpa or 460.0
        cover = g.cover_mm if g.cover_mm is not None else 25.0

        if member.member_type == MemberType.BEAM and g.width_mm and g.depth_mm:
            b, h = g.width_mm, g.depth_mm
            ac = b * h
            d = max(50.0, round(h - cover - 8.0 - 8.0, 1))
            rho_min = 0.0013 if fyk >= 460.0 else 0.0024
            as_min = round(rho_min * ac, 2)
            as_bot = r.as_provided_bottom_mm2

            if as_bot is not None and as_bot < as_min:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "BS8110-BEAM-RHO-MIN", "as_bottom"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="BS8110-BEAM-RHO-MIN",
                        title=f"{member.member_id}: Bottom steel ({as_bot} mm²) < BS 8110 As,min ({as_min} mm²)",
                        explanation=f"Provided tension steel is below BS 8110-1 Table 3.25 minimum ({rho_min*100:.2f}% Ac).",
                        evidence=_ev("Bottom Steel", "reinforcement.as_provided_bottom_mm2", as_bot, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="BS8110-BEAM-RHO-MIN",
                            code=DesignCode.BS8110,
                            clause="BS 8110-1:1997 Table 3.25",
                            formula="As,min = 0.0013 * b * h (fy >= 460) else 0.0024 * b * h",
                            inputs={"b": b, "h": h, "fy": fyk},
                            actual_value=as_bot,
                            threshold_value=as_min,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )

            if g.span_mm:
                ld_actual = round(g.span_mm / d, 2)
                ld_limit = {"cantilever": 7.0, "continuous": 26.0}.get(m.support_condition, 20.0)
                if ld_actual > ld_limit:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "BS8110-BEAM-LD", "span_to_depth"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.WARNING,
                            rule_id="BS8110-BEAM-LD",
                            title=f"{member.member_id}: L/d ({ld_actual}) > BS 8110 basic ratio ({ld_limit})",
                            explanation=f"Span/effective-depth ratio exceeds BS 8110-1 Table 3.9 basic ratio ({ld_limit}).",
                            evidence=_ev("Span", "geometry.span_mm", g.span_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="BS8110-BEAM-LD",
                                code=DesignCode.BS8110,
                                clause="BS 8110-1:1997 Table 3.9",
                                formula="L / d <= basic ratio",
                                inputs={"L": g.span_mm, "d": d, "support": m.support_condition},
                                actual_value=ld_actual,
                                threshold_value=ld_limit,
                                unit="ratio",
                                passed=False,
                            ),
                        )
                    )

            if r.links and r.links.spacing_mm and r.links.spacing_mm > round(0.75 * d, 1):
                s_max = round(0.75 * d, 1)
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "BS8110-BEAM-LINK-SPACING", "links.spacing_mm"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="BS8110-BEAM-LINK-SPACING",
                        title=f"{member.member_id}: Link spacing ({r.links.spacing_mm} mm) > 0.75d ({s_max} mm)",
                        explanation=f"Shear link spacing exceeds BS 8110-1 Cl. 3.4.5.5 limit of 0.75d = {s_max} mm.",
                        evidence=_ev("Link Spacing", "reinforcement.links.spacing_mm", r.links.spacing_mm, "mm"),
                        calculation_trace=CalculationTrace(
                            rule_id="BS8110-BEAM-LINK-SPACING",
                            code=DesignCode.BS8110,
                            clause="BS 8110-1:1997 Cl. 3.4.5.5",
                            formula="s_v <= 0.75 * d",
                            inputs={"d": d, "s_v": r.links.spacing_mm},
                            actual_value=r.links.spacing_mm,
                            threshold_value=s_max,
                            unit="mm",
                            passed=False,
                        ),
                    )
                )

        if member.member_type == MemberType.COLUMN and g.gross_area_mm2:
            ac = g.gross_area_mm2
            as_vert = r.as_provided_vertical_mm2
            as_min_col = round(0.004 * ac, 2)
            as_max_col = round(0.06 * ac, 2)
            if as_vert is not None and as_vert < as_min_col:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "BS8110-COL-RHO-MIN", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="BS8110-COL-RHO-MIN",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) < BS 8110 0.4% Ac ({as_min_col} mm²)",
                        explanation=f"Column vertical steel is below BS 8110-1 Cl. 3.12.5.3 minimum (0.4% Ac).",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="BS8110-COL-RHO-MIN",
                            code=DesignCode.BS8110,
                            clause="BS 8110-1:1997 Cl. 3.12.5.3",
                            formula="As,min = 0.004 * Ac",
                            inputs={"Ac": ac},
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
                        fingerprint=make_fingerprint(member.member_id, "BS8110-COL-RHO-MAX", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="BS8110-COL-RHO-MAX",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) > BS 8110 6% Ac ({as_max_col} mm²)",
                        explanation=f"Column vertical steel exceeds BS 8110-1 Cl. 3.12.6.2 limit (6% Ac).",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="BS8110-COL-RHO-MAX",
                            code=DesignCode.BS8110,
                            clause="BS 8110-1:1997 Cl. 3.12.6.2",
                            formula="As,max = 0.06 * Ac",
                            inputs={"Ac": ac},
                            actual_value=as_vert,
                            threshold_value=as_max_col,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )
            if r.links and r.links.spacing_mm:
                min_bar_dia = min((bg.diameter_mm for bg in r.vertical_bars), default=16.0)
                s_max_col = round(12.0 * min_bar_dia, 1)
                if r.links.spacing_mm > s_max_col:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "BS8110-COL-LINK-SPACING", "links.spacing_mm"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="BS8110-COL-LINK-SPACING",
                            title=f"{member.member_id}: Column link spacing ({r.links.spacing_mm} mm) > 12*phi ({s_max_col} mm)",
                            explanation=f"BS 8110-1 Cl. 3.12.7.1 limits column link spacing to 12 * smallest compression bar ({s_max_col} mm).",
                            evidence=_ev("Link Spacing", "reinforcement.links.spacing_mm", r.links.spacing_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="BS8110-COL-LINK-SPACING",
                                code=DesignCode.BS8110,
                                clause="BS 8110-1:1997 Cl. 3.12.7.1",
                                formula="s_link <= 12 * phi_min",
                                inputs={"phi_min": min_bar_dia, "s_link": r.links.spacing_mm},
                                actual_value=r.links.spacing_mm,
                                threshold_value=s_max_col,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

    return issues
