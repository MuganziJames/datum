from __future__ import annotations

import re
import uuid

from datum_engine.checks.diff_engine import make_fingerprint
from datum_engine.rules.common import resolve_effective_props
from datum_engine.schemas import (
    AuditIssue,
    BuildingGraph,
    CalculationTrace,
    DesignCode,
    DocumentRole,
    EvidenceItem,
    IssueCategory,
    IssueSeverity,
    MemberType,
)

_CUT_LEN_RE = re.compile(r"cut_length_mm=(\d+)")


def run_sanity_guards(graph: BuildingGraph) -> list[AuditIssue]:
    """Catch 10x decimal typos, schedule omissions, and detailing hazards alongside code rules."""
    issues: list[AuditIssue] = []

    # Check whether any uploaded BBS schedule explicitly schedules shear links/stirrups
    bbs_doc_ids = {
        d.document_id for d in graph.documents if d.doc_role == DocumentRole.SCHEDULE_BBS
    }
    bbs_schedules_links = False
    if bbs_doc_ids:
        for m in graph.members.values():
            for a in m.assertions:
                if a.source.document_id in bbs_doc_ids and a.reinforcement.links is not None:
                    bbs_schedules_links = True
                    break
            if bbs_schedules_links:
                break

    for member in graph.members.values():
        props = resolve_effective_props(member, graph.general_material_defaults)
        g = props.geometry
        r = props.reinforcement
        src = props.primary_source
        ev_list = (
            [
                EvidenceItem(
                    label=f"{member.member_id} Geometry",
                    field_name="geometry",
                    value=str(g.model_dump(exclude_none=True)),
                    source=src,
                )
            ]
            if src
            else []
        )

        # 1. Beam width > 1500 mm (common 10x typo like 2500 mm instead of 250 mm)
        if member.member_type == MemberType.BEAM and g.width_mm and g.width_mm > 1500.0:
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "SANITY-BEAM-WIDTH-TYPO", "width_mm"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.SANITY_GUARD,
                    severity=IssueSeverity.CRITICAL,
                    rule_id="SANITY-BEAM-WIDTH-TYPO",
                    title=f"{member.member_id}: Unusually wide beam ({g.width_mm} mm) — possible 10x typo",
                    explanation=(
                        f"Beam {member.member_id} has width {g.width_mm} mm (> 1500 mm sanity threshold). "
                        f"Verify whether an extra trailing zero was entered."
                    ),
                    evidence=ev_list,
                    calculation_trace=CalculationTrace(
                        rule_id="SANITY-BEAM-WIDTH-TYPO",
                        code=graph.design_code,
                        clause="Datum Sanity Guard",
                        formula="b_w <= 1500 mm",
                        inputs={"b_w": g.width_mm},
                        actual_value=g.width_mm,
                        threshold_value=1500.0,
                        unit="mm",
                        passed=False,
                    ),
                )
            )

        # 2. Cover exceeding 40% of section depth/thickness
        eff_h = g.depth_mm or g.thickness_mm
        if g.cover_mm is not None and eff_h and g.cover_mm >= 0.4 * eff_h:
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "SANITY-COVER-VS-DEPTH", "cover_mm"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.SANITY_GUARD,
                    severity=IssueSeverity.CRITICAL,
                    rule_id="SANITY-COVER-VS-DEPTH",
                    title=f"{member.member_id}: Cover ({g.cover_mm} mm) >= 40% of section depth ({eff_h} mm)",
                    explanation=(
                        f"Nominal cover {g.cover_mm} mm is physically incompatible with section depth {eff_h} mm."
                    ),
                    evidence=ev_list,
                    calculation_trace=CalculationTrace(
                        rule_id="SANITY-COVER-VS-DEPTH",
                        code=graph.design_code,
                        clause="Datum Sanity Guard",
                        formula="c_nom < 0.4 * h",
                        inputs={"c_nom": g.cover_mm, "h": eff_h},
                        actual_value=g.cover_mm,
                        threshold_value=round(0.4 * eff_h, 1),
                        unit="mm",
                        passed=False,
                    ),
                )
            )

        # 3. Minimum pad footing depth guard (< 250 mm)
        if member.member_type == MemberType.FOOTING and g.depth_mm and g.depth_mm < 250.0:
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "SANITY-FOOTING-MIN-DEPTH", "depth_mm"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.SANITY_GUARD,
                    severity=IssueSeverity.WARNING,
                    rule_id="SANITY-FOOTING-MIN-DEPTH",
                    title=f"{member.member_id}: Pad footing depth ({g.depth_mm} mm) below 250 mm practical minimum",
                    explanation=(
                        f"Pad footing {member.member_id} depth is {g.depth_mm} mm, which is below "
                        f"the standard 250 mm minimum for punching shear and anchorage."
                    ),
                    evidence=ev_list,
                    calculation_trace=CalculationTrace(
                        rule_id="SANITY-FOOTING-MIN-DEPTH",
                        code=graph.design_code,
                        clause="Datum Sanity Guard",
                        formula="h_pad >= 250 mm",
                        inputs={"h_pad": g.depth_mm},
                        actual_value=g.depth_mm,
                        threshold_value=250.0,
                        unit="mm",
                        passed=False,
                    ),
                )
            )

        # 4. Slab thickness sanity (< 80 mm or > 600 mm)
        if (
            member.member_type == MemberType.SLAB
            and g.thickness_mm
            and (g.thickness_mm < 80.0 or g.thickness_mm > 600.0)
        ):
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "SANITY-SLAB-THICKNESS", "thickness_mm"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.SANITY_GUARD,
                    severity=IssueSeverity.WARNING,
                    rule_id="SANITY-SLAB-THICKNESS",
                    title=f"{member.member_id}: Slab thickness ({g.thickness_mm} mm) outside 80–600 mm range",
                    explanation=f"Verify slab thickness {g.thickness_mm} mm for potential unit/decimal typo.",
                    evidence=ev_list,
                    calculation_trace=CalculationTrace(
                        rule_id="SANITY-SLAB-THICKNESS",
                        code=DesignCode.CUSTOM,
                        clause="Datum Sanity Guard",
                        formula="80 mm <= h_slab <= 600 mm",
                        inputs={"h_slab": g.thickness_mm},
                        actual_value=g.thickness_mm,
                        threshold_value="80–600",
                        unit="mm",
                        passed=False,
                    ),
                )
            )

        # 5. Schedule / Rebar standalone checks (even when section width/depth are not yet uploaded)
        has_beam_section = bool(g.width_mm and g.depth_mm)
        if member.member_type == MemberType.BEAM and not has_beam_section:
            # 5a. Wide shear link spacing > 300 mm when beam depth d is not yet available
            if r.links and r.links.spacing_mm and r.links.spacing_mm > 300.0:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(
                            member.member_id, "SCHEDULE-BEAM-LINK-SPACING", "links.spacing_mm"
                        ),
                        member_id=member.member_id,
                        storey=member.storey,
                        category=IssueCategory.CODE_VIOLATION,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="SCHEDULE-BEAM-LINK-SPACING",
                        title=f"{member.member_id}: Shear link spacing ({r.links.spacing_mm} mm) exceeds 300 mm limit",
                        explanation=(
                            f"Beam {member.member_id} specifies {r.links.raw_text} ({r.links.spacing_mm} mm spacing), "
                            f"exceeding the 300 mm practical shear link limit (EN 1992-1-1 §9.2.2 requires s <= 0.75d). "
                            f"Add the GA drawing or calc sheet to verify exact effective depth d."
                        ),
                        evidence=(
                            [
                                EvidenceItem(
                                    label="Scheduled Shear Links",
                                    field_name="reinforcement.links.spacing_mm",
                                    value=r.links.spacing_mm,
                                    unit="mm",
                                    source=src,
                                )
                            ]
                            if src
                            else []
                        ),
                        calculation_trace=CalculationTrace(
                            rule_id="SCHEDULE-BEAM-LINK-SPACING",
                            code=graph.design_code,
                            clause="EN 1992-1-1 §9.2.2(6) / Detailing Limit",
                            formula="s_l,max <= min(0.75 * d, 300 mm)",
                            inputs={"s_provided": r.links.spacing_mm, "callout": r.links.raw_text},
                            actual_value=r.links.spacing_mm,
                            threshold_value=300.0,
                            unit="mm",
                            passed=False,
                        ),
                    )
                )

            # 5b. Main beam tension bars < 12 mm diameter (e.g. 2T10 in a primary beam)
            if r.bottom_bars:
                max_dia = max(bg.diameter_mm for bg in r.bottom_bars)
                as_bot = r.as_provided_bottom_mm2 or 0.0
                if max_dia < 12.0:
                    callout_txt = "+".join(bg.raw_text for bg in r.bottom_bars)
                    issues.append(
                        AuditIssue(
                            issue_id=str(uuid.uuid4()),
                            fingerprint=make_fingerprint(
                                member.member_id, "SCHEDULE-BEAM-MIN-BAR-DIA", "bottom_bars.diameter_mm"
                            ),
                            member_id=member.member_id,
                            storey=member.storey,
                            category=IssueCategory.CODE_VIOLATION,
                            severity=IssueSeverity.CRITICAL,
                            rule_id="SCHEDULE-BEAM-MIN-BAR-DIA",
                            title=f"{member.member_id}: Undersized main bottom bars ({callout_txt} = {as_bot} mm²)",
                            explanation=(
                                f"Beam {member.member_id} uses {max_dia} mm diameter main bottom steel "
                                f"({callout_txt}, As = {as_bot} mm²), below the standard T12 minimum for structural beams "
                                f"and likely below As,min. Upload GA/Calc dimensions to check exact As,min."
                            ),
                            evidence=(
                                [
                                    EvidenceItem(
                                        label="Bottom Reinforcement",
                                        field_name="reinforcement.bottom_bars",
                                        value=f"{callout_txt} ({as_bot} mm²)",
                                        source=src,
                                    )
                                ]
                                if src
                                else []
                            ),
                            calculation_trace=CalculationTrace(
                                rule_id="SCHEDULE-BEAM-MIN-BAR-DIA",
                                code=graph.design_code,
                                clause="Structural Beam Detailing & EN 1992-1-1 §9.2.1.1",
                                formula="phi_main,beam >= 12 mm",
                                inputs={"phi_provided": max_dia, "As_provided_mm2": as_bot},
                                actual_value=max_dia,
                                threshold_value=12.0,
                                unit="mm",
                                passed=False,
                            ),
                        )
                    )

        # 6. Missing shear links / ties in Bar Bending Schedule when BBS schedules links
        if (
            bbs_schedules_links
            and member.member_type in (MemberType.BEAM, MemberType.COLUMN)
            and member.source_roles == {DocumentRole.SCHEDULE_BBS}
            and r.links is None
            and (r.bottom_bars or r.top_bars or r.vertical_bars)
        ):
            kind = "shear links (stirrups)" if member.member_type == MemberType.BEAM else "transverse column ties"
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "BBS-MISSING-LINKS", "links"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.SANITY_GUARD,
                    severity=IssueSeverity.WARNING,
                    rule_id="BBS-MISSING-LINKS",
                    title=f"{member.member_id}: No {kind} scheduled in Bar Bending Schedule",
                    explanation=(
                        f"{member.member_type.value.title()} {member.member_id} lists longitudinal bars in the "
                        f"Bar Bending Schedule, but has zero {kind} scheduled. Verify stirrups/ties were not omitted "
                        f"from steel ordering."
                    ),
                    evidence=(
                        [
                            EvidenceItem(
                                label="BBS Scheduled Bars",
                                field_name="reinforcement.links",
                                value="None scheduled",
                                source=src,
                            )
                        ]
                        if src
                        else []
                    ),
                )
            )

        # 7. Bar cut length exceeding standard 12,000 mm mill stock length
        for a in member.assertions:
            for note in a.notes:
                m_cut = _CUT_LEN_RE.search(note)
                if m_cut:
                    cut_mm = float(m_cut.group(1))
                    if cut_mm > 12000.0:
                        issues.append(
                            AuditIssue(
                                issue_id=str(uuid.uuid4()),
                                fingerprint=make_fingerprint(
                                    member.member_id, "SANITY-BAR-STOCK-LENGTH", "cut_length_mm"
                                ),
                                member_id=member.member_id,
                                storey=member.storey,
                                category=IssueCategory.SANITY_GUARD,
                                severity=IssueSeverity.WARNING,
                                rule_id="SANITY-BAR-STOCK-LENGTH",
                                title=f"{member.member_id}: Bar cut length ({int(cut_mm)} mm) exceeds 12 m stock length",
                                explanation=(
                                    f"Scheduled bar cut length {int(cut_mm)} mm exceeds standard 12,000 mm mill "
                                    f"stock length and requires lap splicing."
                                ),
                                evidence=[
                                    EvidenceItem(
                                        label="Scheduled Cut Length",
                                        field_name="cut_length_mm",
                                        value=int(cut_mm),
                                        unit="mm",
                                        source=a.source,
                                    )
                                ],
                                calculation_trace=CalculationTrace(
                                    rule_id="SANITY-BAR-STOCK-LENGTH",
                                    code=graph.design_code,
                                    clause="BS 8666 / Stock Bar Limit",
                                    formula="L_cut <= 12000 mm",
                                    inputs={"L_cut": int(cut_mm)},
                                    actual_value=int(cut_mm),
                                    threshold_value=12000,
                                    unit="mm",
                                    passed=False,
                                ),
                            )
                        )
                        break

    return issues
