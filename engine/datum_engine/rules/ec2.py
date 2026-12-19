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

# EN 1992-1-1 Table 4.4N indicative nominal cover (c_min,dur + 10mm delta_c,dev) for S4
_EC2_MIN_COVER_MM: dict[str, float] = {
    "X0": 20.0,
    "XC1": 25.0,
    "XC2": 35.0,
    "XC3": 35.0,
    "XC4": 40.0,
    "XD1": 45.0,
    "XS1": 45.0,
    "XD2": 50.0,
    "XS2": 50.0,
    "XD3": 55.0,
    "XS3": 55.0,
}


def _fctm_ec2(fck: float) -> float:
    return round(0.30 * (fck ** (2.0 / 3.0)), 2)


def run_ec2_rules(graph: BuildingGraph) -> list[AuditIssue]:
    """Deterministic Eurocode 2 (EN 1992-1-1) structural compliance checks."""
    issues: list[AuditIssue] = []

    for member in graph.members.values():
        props = resolve_effective_props(member, graph.general_material_defaults)
        g = props.geometry
        r = props.reinforcement
        m = props.material
        src = props.primary_source

        def _ev(label: str, field: str, val: float | str, unit: str = "") -> list[EvidenceItem]:
            if not src:
                return []
            return [EvidenceItem(label=label, field_name=field, value=val, unit=unit, source=src)]

        fck = m.fck_mpa or 30.0
        fyk = m.fyk_mpa or 500.0
        fctm = _fctm_ec2(fck)
        cover = g.cover_mm if g.cover_mm is not None else 30.0

        # Exposure class vs nominal cover check (all member types)
        if m.exposure_class and g.cover_mm is not None:
            min_cov = _EC2_MIN_COVER_MM.get(m.exposure_class.upper())
            if min_cov and g.cover_mm < min_cov:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-COVER-EXPOSURE", "cover_mm"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-COVER-EXPOSURE",
                        title=f"{member.member_id}: Cover ({g.cover_mm} mm) < {min_cov} mm required for {m.exposure_class}",
                        explanation=(
                            f"Nominal cover {g.cover_mm} mm is insufficient for exposure class "
                            f"{m.exposure_class} (minimum {min_cov} mm per EN 1992-1-1 Table 4.4N)."
                        ),
                        evidence=_ev("Nominal Cover", "geometry.cover_mm", g.cover_mm, "mm"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-COVER-EXPOSURE",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §4.4.1 & Table 4.4N",
                            formula="c_nom >= c_min,dur + delta_c,dev",
                            inputs={"c_nom": g.cover_mm, "exposure": m.exposure_class},
                            actual_value=g.cover_mm,
                            threshold_value=min_cov,
                            unit="mm",
                            passed=False,
                        ),
                    )
                )

        # ---------------- BEAMS ----------------
        if member.member_type == MemberType.BEAM and g.width_mm and g.depth_mm:
            b = g.width_mm
            h = g.depth_mm
            link_dia = r.links.diameter_mm if r.links else 8.0
            bar_dia = max((bg.diameter_mm for bg in r.bottom_bars), default=16.0)
            d = max(50.0, round(h - cover - link_dia - bar_dia / 2.0, 1))
            ac = b * h

            # 1. Minimum tension reinforcement
            as_min = round(max(0.26 * (fctm / fyk) * b * d, 0.0013 * b * d), 2)
            as_bot = r.as_provided_bottom_mm2
            if as_bot is not None and as_bot < as_min:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-BEAM-RHO-MIN", "as_bottom"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-BEAM-RHO-MIN",
                        title=f"{member.member_id}: Bottom steel ({as_bot} mm²) < EC2 As,min ({as_min} mm²)",
                        explanation=(
                            f"Provided bottom reinforcement ({as_bot} mm²) is below the EN 1992-1-1 "
                            f"minimum tension steel requirement of {as_min} mm²."
                        ),
                        evidence=_ev("Provided Bottom Steel", "reinforcement.as_provided_bottom_mm2", as_bot, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-BEAM-RHO-MIN",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §9.2.1.1(1)",
                            formula="As,min = max(0.26 * (fctm/fyk) * bt * d, 0.0013 * bt * d)",
                            inputs={"bt": b, "d": d, "fctm": fctm, "fyk": fyk},
                            actual_value=as_bot,
                            threshold_value=as_min,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )

            # 2. Maximum longitudinal reinforcement (4% Ac)
            as_total = (as_bot or 0.0) + (r.as_provided_top_mm2 or 0.0)
            as_max = round(0.04 * ac, 2)
            if as_total > as_max:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-BEAM-RHO-MAX", "as_total"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-BEAM-RHO-MAX",
                        title=f"{member.member_id}: Total steel ({round(as_total, 1)} mm²) > EC2 4% Ac ({as_max} mm²)",
                        explanation=(
                            f"Total beam longitudinal reinforcement exceeds the EN 1992-1-1 4% gross "
                            f"section limit ({as_max} mm²)."
                        ),
                        evidence=_ev("Total Beam Steel", "reinforcement.as_total", round(as_total, 1), "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-BEAM-RHO-MAX",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §9.2.1.1(3)",
                            formula="As,max = 0.04 * Ac",
                            inputs={"Ac": ac, "b": b, "h": h},
                            actual_value=round(as_total, 1),
                            threshold_value=as_max,
                            unit="mm²",
                            passed=False,
                        ),
                    )
                )

            # 3. Span-to-effective-depth (L/d) deflection screening
            if g.span_mm:
                ld_actual = round(g.span_mm / d, 2)
                ld_limit = {"cantilever": 7.0, "continuous": 26.0}.get(m.support_condition, 20.0)
                if ld_actual > ld_limit:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-BEAM-LD", "span_to_depth"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.WARNING,
                            rule_id="EC2-BEAM-LD",
                            title=f"{member.member_id}: Span/depth ratio L/d ({ld_actual}) > {ld_limit}",
                            explanation=(
                                f"Beam span-to-effective-depth ratio L/d = {ld_actual} exceeds the "
                                f"indicative EN 1992-1-1 §7.4.2 screening limit of {ld_limit} "
                                f"({m.support_condition}). Verify detailed deflection."
                            ),
                            evidence=_ev("Beam Span", "geometry.span_mm", g.span_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-BEAM-LD",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §7.4.2 Table 7.4N",
                                formula="L / d <= (L/d)_limit",
                                inputs={"L": g.span_mm, "d": d, "support": m.support_condition},
                                actual_value=ld_actual,
                                threshold_value=ld_limit,
                                unit="ratio",
                                passed=False,
                            ),
                        )
                    )

            # 4. Shear link maximum spacing s_max = 0.75 * d
            if r.links and r.links.spacing_mm:
                s_max = round(0.75 * d, 1)
                if r.links.spacing_mm > s_max:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-BEAM-LINK-SPACING", "links.spacing_mm"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="EC2-BEAM-LINK-SPACING",
                            title=f"{member.member_id}: Shear link spacing ({r.links.spacing_mm} mm) > 0.75d ({s_max} mm)",
                            explanation=(
                                f"Transverse shear link spacing {r.links.spacing_mm} mm exceeds the "
                                f"EN 1992-1-1 §9.2.2(6) maximum longitudinal spacing of 0.75d = {s_max} mm."
                            ),
                            evidence=_ev("Shear Link Spacing", "reinforcement.links.spacing_mm", r.links.spacing_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-BEAM-LINK-SPACING",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §9.2.2(6)",
                                formula="s_l,max = 0.75 * d",
                                inputs={"d": d, "s_provided": r.links.spacing_mm},
                                actual_value=r.links.spacing_mm,
                                threshold_value=s_max,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

            # 5. Bar congestion / clear spacing check
            total_bot_bars = sum(bg.bar_count or 0 for bg in r.bottom_bars)
            if total_bot_bars >= 2:
                sum_dias = sum((bg.bar_count or 0) * bg.diameter_mm for bg in r.bottom_bars)
                clear_space = round((b - 2 * cover - 2 * link_dia - sum_dias) / (total_bot_bars - 1), 1)
                min_clear = max(bar_dia, 25.0)
                if clear_space < min_clear:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-BEAM-CONGESTION", "bar_clear_spacing"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.WARNING,
                            rule_id="EC2-BEAM-CONGESTION",
                            title=f"{member.member_id}: Bottom bar congestion (clear spacing {clear_space} mm < {min_clear} mm)",
                            explanation=(
                                f"Fitting {total_bot_bars} bottom bars in a single layer inside a {b} mm "
                                f"wide beam leaves {clear_space} mm clear spacing (< {min_clear} mm minimum). "
                                f"Consider two layers or wider section."
                            ),
                            evidence=_ev("Bottom Bars", "reinforcement.bottom_bars", f"{total_bot_bars} bars in b={b}mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-BEAM-CONGESTION",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §8.2(2)",
                                formula="s_clear = (b - 2c - 2*phi_link - sum(phi)) / (n - 1) >= max(phi, 25mm)",
                                inputs={"b": b, "cover": cover, "n_bars": total_bot_bars},
                                actual_value=clear_space,
                                threshold_value=min_clear,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

        # ---------------- COLUMNS ----------------
        if member.member_type == MemberType.COLUMN:
            bar_count = sum(bg.bar_count or 0 for bg in r.vertical_bars)
            min_bars = 6 if g.diameter_mm else 4
            if r.vertical_bars and bar_count < min_bars:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-COL-MIN-BARS", "bar_count"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-COL-MIN-BARS",
                        title=f"{member.member_id}: Only {bar_count} vertical bars (min {min_bars} required)",
                        explanation=f"Column requires at least {min_bars} longitudinal bars per EN 1992-1-1 §9.5.2(1).",
                        evidence=_ev("Vertical Bar Count", "reinforcement.vertical_bars", bar_count, "bars"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-COL-MIN-BARS",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §9.5.2(1)",
                            formula=f"n_bars >= {min_bars}",
                            inputs={"n_bars": bar_count},
                            actual_value=bar_count,
                            threshold_value=min_bars,
                            unit="bars",
                            passed=False,
                        ),
                    )
                )

            if r.vertical_bars:
                min_col_dia = min(bg.diameter_mm for bg in r.vertical_bars)
                if min_col_dia < 12.0:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-COL-MIN-DIA", "bar_diameter"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="EC2-COL-MIN-DIA",
                            title=f"{member.member_id}: Column main bar diameter ({min_col_dia} mm) < 12 mm minimum",
                            explanation="Column longitudinal bars must be at least 12 mm diameter per EN 1992-1-1 §9.5.2(1).",
                            evidence=_ev("Column Bar Diameter", "reinforcement.vertical_bars", min_col_dia, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-COL-MIN-DIA",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §9.5.2(1)",
                                formula="phi_min >= 12 mm",
                                inputs={"phi_provided": min_col_dia},
                                actual_value=min_col_dia,
                                threshold_value=12.0,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

        if member.member_type == MemberType.COLUMN and g.gross_area_mm2:
            ac = g.gross_area_mm2
            as_vert = r.as_provided_vertical_mm2
            as_min_col = round(0.002 * ac, 2)
            as_max_col = round(0.04 * ac, 2)

            if as_vert is not None and as_vert < as_min_col:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-COL-RHO-MIN", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-COL-RHO-MIN",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) < EC2 As,min ({as_min_col} mm²)",
                        explanation=f"Column vertical steel {as_vert} mm² is below 0.2% Ac ({as_min_col} mm²).",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-COL-RHO-MIN",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §9.5.2(2)",
                            formula="As,min = 0.002 * Ac",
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
                        fingerprint=make_fingerprint(member.member_id, "EC2-COL-RHO-MAX", "as_vertical"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="EC2-COL-RHO-MAX",
                        title=f"{member.member_id}: Column steel ({as_vert} mm²) > EC2 4% Ac ({as_max_col} mm²)",
                        explanation=f"Column vertical steel exceeds 4% Ac ({as_max_col} mm²) outside lap zones.",
                        evidence=_ev("Vertical Steel", "reinforcement.as_provided_vertical_mm2", as_vert, "mm²"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-COL-RHO-MAX",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §9.5.2(3)",
                            formula="As,max = 0.04 * Ac",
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
                min_dim = min(x for x in (g.width_mm, g.depth_mm, g.diameter_mm) if x is not None)
                s_col_max = round(min(20.0 * min_bar_dia, min_dim, 400.0), 1)
                if r.links.spacing_mm > s_col_max:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-COL-LINK-SPACING", "links.spacing_mm"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="EC2-COL-LINK-SPACING",
                            title=f"{member.member_id}: Column link spacing ({r.links.spacing_mm} mm) > {s_col_max} mm",
                            explanation=(
                                f"Transverse tie spacing {r.links.spacing_mm} mm exceeds "
                                f"min(20*phi_min, b_min, 400mm) = {s_col_max} mm."
                            ),
                            evidence=_ev("Column Link Spacing", "reinforcement.links.spacing_mm", r.links.spacing_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-COL-LINK-SPACING",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §9.5.3(3)",
                                formula="s_cl,tmax = min(20 * phi_min, min(b, h), 400 mm)",
                                inputs={"phi_min": min_bar_dia, "min_dim": min_dim},
                                actual_value=r.links.spacing_mm,
                                threshold_value=s_col_max,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

            if g.height_mm:
                min_dim = min(x for x in (g.width_mm, g.depth_mm, g.diameter_mm) if x is not None)
                slender_ratio = round(g.height_mm / min_dim, 2)
                if slender_ratio > 12.0:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-COL-SLENDERNESS", "slenderness"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.WARNING,
                            rule_id="EC2-COL-SLENDERNESS",
                            title=f"{member.member_id}: Slender column warning (H/b = {slender_ratio} > 12)",
                            explanation=(
                                f"Column height-to-least-dimension ratio ({slender_ratio}) exceeds 12; "
                                f"verify second-order P-Delta effects per EN 1992-1-1 §5.8."
                            ),
                            evidence=_ev("Column Height", "geometry.height_mm", g.height_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-COL-SLENDERNESS",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §5.8.3.1",
                                formula="H / b_min <= 12 (short column screening)",
                                inputs={"H": g.height_mm, "b_min": min_dim},
                                actual_value=slender_ratio,
                                threshold_value=12.0,
                                unit="ratio",
                                passed=False,
                            ),
                        )
                    )

        # ---------------- SLABS ----------------
        if member.member_type == MemberType.SLAB and g.thickness_mm:
            h_s = g.thickness_mm
            d_s = max(40.0, round(h_s - cover - 6.0, 1))
            s_max_slab = round(min(3.0 * h_s, 400.0), 1)
            for bg in (*r.bottom_bars, *r.top_bars):
                if bg.spacing_mm and bg.spacing_mm > s_max_slab:
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(member.member_id, "EC2-SLAB-MAX-SPACING", "bar_spacing"),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.WARNING,
                            rule_id="EC2-SLAB-MAX-SPACING",
                            title=f"{member.member_id}: Slab bar spacing ({bg.spacing_mm} mm) > {s_max_slab} mm",
                            explanation=f"Slab bar spacing exceeds min(3h, 400mm) = {s_max_slab} mm per EN 1992-1-1 §9.3.1.1(3).",
                            evidence=_ev("Slab Bar Spacing", "reinforcement.spacing_mm", bg.spacing_mm, "mm"),
                            calculation_trace=CalculationTrace(
                                rule_id="EC2-SLAB-MAX-SPACING",
                                code=DesignCode.EC2,
                                clause="EN 1992-1-1 §9.3.1.1(3)",
                                formula="s_max,slabs = min(3 * h, 400 mm)",
                                inputs={"h": h_s, "s_provided": bg.spacing_mm},
                                actual_value=bg.spacing_mm,
                                threshold_value=s_max_slab,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )
                    break

            if g.span_mm and h_s < 200.0 and g.span_mm > 5000.0:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(member.member_id, "EC2-SLAB-PUNCHING-RISK", "punching"),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.WARNING,
                        rule_id="EC2-SLAB-PUNCHING-RISK",
                        title=f"{member.member_id}: Punching shear & deflection risk (h={h_s} mm, L={g.span_mm} mm)",
                        explanation=(
                            f"Slab thickness {h_s} mm over a {g.span_mm} mm span (L/d = {round(g.span_mm/d_s, 1)}) "
                            f"carries elevated punching shear and deflection risk at column supports."
                        ),
                        evidence=_ev("Slab Thickness", "geometry.thickness_mm", h_s, "mm"),
                        calculation_trace=CalculationTrace(
                            rule_id="EC2-SLAB-PUNCHING-RISK",
                            code=DesignCode.EC2,
                            clause="EN 1992-1-1 §6.4 & §7.4.2",
                            formula="h >= 200 mm recommended when L > 5000 mm",
                            inputs={"h": h_s, "L": g.span_mm, "L/d": round(g.span_mm / d_s, 1)},
                            actual_value=h_s,
                            threshold_value=200.0,
                            unit="mm",
                            passed=False,
                        ),
                    )
                )

    return issues
