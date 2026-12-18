from __future__ import annotations

import uuid

from datum_engine.checks.diff_engine import make_fingerprint
from datum_engine.schemas import (
    AuditIssue,
    BuildingGraph,
    CanonicalMember,
    EvidenceItem,
    IssueCategory,
    IssueSeverity,
    MemberType,
)


def _column_dims(member: CanonicalMember) -> tuple[float | None, float | None]:
    w = next((a.geometry.width_mm for a in member.assertions if a.geometry.width_mm), None)
    d = next((a.geometry.depth_mm for a in member.assertions if a.geometry.depth_mm), None)
    return w, d


def run_load_path_checks(graph: BuildingGraph) -> list[AuditIssue]:
    """Traverse storey-to-storey topology to catch column step-downs and floating columns."""
    issues: list[AuditIssue] = []

    # 1. Column dimension changes across storeys without crank/transfer detail notes
    for edge in graph.load_path_edges:
        if edge.relation != "continues_down_to":
            continue
        upper = graph.members.get(edge.from_member_id)
        lower = graph.members.get(edge.to_member_id)
        if not upper or not lower:
            continue

        uw, ud = _column_dims(upper)
        lw, ld = _column_dims(lower)
        if uw and ud and lw and ld:
            # Lower column smaller than upper column -> critical structural step-down!
            if lw < uw - 1.0 or ld < ud - 1.0:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(
                            lower.member_id, "LOADPATH-COL-SHRINK-DOWN", f"{upper.member_id}->{lower.member_id}"
                        ),
                        member_id=lower.member_id,
                        storey=lower.storey,
                        category=IssueCategory.LOAD_PATH,
                        severity=IssueSeverity.CRITICAL,
                        rule_id="LOADPATH-COL-SHRINK-DOWN",
                        title=f"{lower.member_id}: Lower-storey column ({int(lw)}x{int(ld)}) smaller than upper ({int(uw)}x{int(ud)})",
                        explanation=(
                            f"Column {lower.member_id} ({lower.storey}) has a smaller cross-section "
                            f"({int(lw)}x{int(ld)} mm) than the column {upper.member_id} ({upper.storey}, "
                            f"{int(uw)}x{int(ud)} mm) directly above it."
                        ),
                        evidence=[
                            EvidenceItem(
                                label=f"Upper Column {upper.member_id} ({upper.storey})",
                                field_name="geometry.section",
                                value=f"{int(uw)}x{int(ud)}",
                                unit="mm",
                                source=upper.assertions[0].source,
                            ),
                            EvidenceItem(
                                label=f"Lower Column {lower.member_id} ({lower.storey})",
                                field_name="geometry.section",
                                value=f"{int(lw)}x{int(ld)}",
                                unit="mm",
                                source=lower.assertions[0].source,
                            ),
                        ],
                    )
                )
            elif (abs(lw - uw) > 50.0 or abs(ld - ud) > 50.0) and not edge.has_crank_detail:
                issues.append(
                    AuditIssue(
                        issue_id=str(uuid.uuid4()),
                        fingerprint=make_fingerprint(
                            upper.member_id, "LOADPATH-COL-CRANK-MISSING", f"{upper.member_id}->{lower.member_id}"
                        ),
                        member_id=upper.member_id,
                        storey=upper.storey,
                        category=IssueCategory.LOAD_PATH,
                        severity=IssueSeverity.WARNING,
                        rule_id="LOADPATH-COL-CRANK-MISSING",
                        title=f"{upper.member_id}->{lower.member_id}: Column step-in without crank detail note",
                        explanation=(
                            f"Column dimension changes between {upper.member_id} ({int(uw)}x{int(ud)} mm) "
                            f"and {lower.member_id} ({int(lw)}x{int(ld)} mm) without an explicit bar crank "
                            f"or splice transition note."
                        ),
                        evidence=[
                            EvidenceItem(
                                label=f"Upper Column {upper.member_id}",
                                field_name="geometry.section",
                                value=f"{int(uw)}x{int(ud)}",
                                unit="mm",
                                source=upper.assertions[0].source,
                            ),
                            EvidenceItem(
                                label=f"Lower Column {lower.member_id}",
                                field_name="geometry.section",
                                value=f"{int(lw)}x{int(ld)}",
                                unit="mm",
                                source=lower.assertions[0].source,
                            ),
                        ],
                    )
                )

    # 2. Floating upper-storey columns with no supporting lower column or transfer beam
    if len(graph.storeys_ordered) >= 2:
        lowest_storey = graph.storeys_ordered[0]
        supported_cols = {
            e.from_member_id for e in graph.load_path_edges if e.relation in ("continues_down_to", "supported_by", "transfers_to")
        }
        has_transfer_beam_by_storey = {
            m.storey
            for m in graph.members.values()
            if m.member_type == MemberType.BEAM
            and any("transfer" in n.lower() for a in m.assertions for n in a.notes)
        }
        for m in graph.members.values():
            if m.member_type != MemberType.COLUMN or not m.storey or not m.grid_ref:
                continue
            if m.storey == lowest_storey or m.member_id in supported_cols:
                continue
            if m.storey in has_transfer_beam_by_storey:
                continue
            if not m.assertions:
                continue
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(m.member_id, "LOADPATH-FLOATING-COLUMN", m.grid_ref),
                    member_id=m.member_id,
                    storey=m.storey,
                    category=IssueCategory.LOAD_PATH,
                    severity=IssueSeverity.CRITICAL,
                    rule_id="LOADPATH-FLOATING-COLUMN",
                    title=f"{m.member_id} ({m.storey} @ Grid {m.grid_ref}): Floating column with no lower support",
                    explanation=(
                        f"Upper-storey column {m.member_id} at Grid {m.grid_ref} ({m.storey}) has no "
                        f"continuing column below and no transfer beam noted on {m.storey}."
                    ),
                    evidence=[
                        EvidenceItem(
                            label=f"Column {m.member_id}",
                            field_name="grid_ref",
                            value=f"{m.storey} @ {m.grid_ref}",
                            source=m.assertions[0].source,
                        )
                    ],
                )
            )

    return issues
