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


def run_sanity_guards(graph: BuildingGraph) -> list[AuditIssue]:
    """Catch 10x decimal typos and physically impossible dimensions before or alongside code rules."""
    issues: list[AuditIssue] = []

    for member in graph.members.values():
        props = resolve_effective_props(member, graph.general_material_defaults)
        g = props.geometry
        src = props.primary_source
        ev_list = (
            [EvidenceItem(label=f"{member.member_id} Geometry", field_name="geometry", value=str(g.model_dump(exclude_none=True)), source=src)]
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
        if member.member_type == MemberType.SLAB and g.thickness_mm and (g.thickness_mm < 80.0 or g.thickness_mm > 600.0):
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

    return issues
