from __future__ import annotations

import hashlib
import uuid

from datum_engine.schemas import (
    AuditIssue,
    BuildingGraph,
    CanonicalMember,
    DocumentRole,
    EvidenceItem,
    IssueCategory,
    IssueSeverity,
    MemberAssertion,
)


def make_fingerprint(member_id: str | None, rule_id: str, field_key: str) -> str:
    """Deterministic issue fingerprint for stable revision-to-revision tracking."""
    raw = f"{member_id or 'PROJECT'}::{rule_id}::{field_key}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def _role_label(role: DocumentRole) -> str:
    return {
        DocumentRole.GA_DRAWING: "GA Plan",
        DocumentRole.DETAIL_SHEET: "Detail Sheet",
        DocumentRole.CALC_PACK: "Calc Pack",
        DocumentRole.SCHEDULE_BBS: "BBS / Schedule",
        DocumentRole.BOQ: "BOQ",
        DocumentRole.BIM_IFC: "IFC BIM Model",
        DocumentRole.GENERAL_NOTES: "General Notes",
    }.get(role, role.value)


def _check_numeric_consistency(
    member: CanonicalMember,
    *,
    field_name: str,
    label: str,
    unit: str,
    rule_id: str,
    severity: IssueSeverity,
    extractor,
    tolerance: float = 0.5,
) -> list[AuditIssue]:
    claims: list[tuple[float, MemberAssertion]] = []
    for assertion in member.assertions:
        val = extractor(assertion)
        if val is not None:
            claims.append((float(val), assertion))

    if len(claims) < 2:
        return []

    values = [v for v, _ in claims]
    if max(values) - min(values) <= tolerance:
        return []

    # Deduplicate by document + value so evidence stays crisp
    seen_docs: set[tuple[str, float]] = set()
    evidence: list[EvidenceItem] = []
    for val, assertion in claims:
        key = (assertion.source.filename, round(val, 2))
        if key in seen_docs:
            continue
        seen_docs.add(key)
        evidence.append(
            EvidenceItem(
                label=f"{_role_label(assertion.source.doc_role)} {label}",
                field_name=field_name,
                value=round(val, 2),
                unit=unit,
                source=assertion.source,
            )
        )

    if len(evidence) < 2 or len({e.source.document_id for e in evidence}) < 2:
        return []

    # Sort evidence so contrasting extreme values appear first for immediate side-by-side clarity
    evidence.sort(key=lambda e: float(e.value))
    if len(evidence) > 2:
        evidence = [evidence[0], evidence[-1], *evidence[1:-1]]

    summary_vals = ", ".join(f"{e.value} {unit} ({e.source.filename})" for e in evidence[:3])
    return [
        AuditIssue(
            issue_id=str(uuid.uuid4()),
            fingerprint=make_fingerprint(member.member_id, rule_id, field_name),
            member_id=member.member_id,
            storey=member.storey,
            category=IssueCategory.CROSS_DOC_DIFF,
            severity=severity,
            rule_id=rule_id,
            title=f"{member.member_id}: Conflicting {label.lower()} across documents",
            explanation=(
                f"Member {member.member_id} has inconsistent {label.lower()} values across "
                f"project documents: {summary_vals}."
            ),
            evidence=evidence,
        )
    ]


def _check_string_consistency(
    member: CanonicalMember,
    *,
    field_name: str,
    label: str,
    rule_id: str,
    severity: IssueSeverity,
    extractor,
) -> list[AuditIssue]:
    claims: list[tuple[str, MemberAssertion]] = []
    for assertion in member.assertions:
        val = extractor(assertion)
        if val:
            claims.append((str(val).strip().upper(), assertion))

    unique_vals = {v for v, _ in claims}
    if len(unique_vals) < 2:
        return []

    seen: set[tuple[str, str]] = set()
    evidence: list[EvidenceItem] = []
    for val, assertion in claims:
        key = (assertion.source.filename, val)
        if key in seen:
            continue
        seen.add(key)
        evidence.append(
            EvidenceItem(
                label=f"{_role_label(assertion.source.doc_role)} {label}",
                field_name=field_name,
                value=val,
                source=assertion.source,
            )
        )

    if len(evidence) < 2:
        return []

    summary_vals = ", ".join(f"{e.value} ({e.source.filename})" for e in evidence[:3])
    return [
        AuditIssue(
            issue_id=str(uuid.uuid4()),
            fingerprint=make_fingerprint(member.member_id, rule_id, field_name),
            member_id=member.member_id,
            storey=member.storey,
            category=IssueCategory.CROSS_DOC_DIFF,
            severity=severity,
            rule_id=rule_id,
            title=f"{member.member_id}: Conflicting {label.lower()} across documents",
            explanation=(
                f"Member {member.member_id} specifies conflicting {label.lower()} values: {summary_vals}."
            ),
            evidence=evidence,
        )
    ]


def _check_as_provided_vs_required(member: CanonicalMember) -> list[AuditIssue]:
    issues: list[AuditIssue] = []

    checks = [
        (
            "bottom",
            "DIFF-REBAR-AS-BOT",
            lambda a: a.reinforcement.as_provided_bottom_mm2,
            lambda a: a.reinforcement.as_required_bottom_mm2 or a.reinforcement.as_required_total_mm2,
        ),
        (
            "top",
            "DIFF-REBAR-AS-TOP",
            lambda a: a.reinforcement.as_provided_top_mm2,
            lambda a: a.reinforcement.as_required_top_mm2,
        ),
        (
            "vertical",
            "DIFF-REBAR-AS-VERT",
            lambda a: a.reinforcement.as_provided_vertical_mm2,
            lambda a: a.reinforcement.as_required_total_mm2,
        ),
    ]

    for zone, rule_id, prov_fn, req_fn in checks:
        req_claims = [(req_fn(a), a) for a in member.assertions if req_fn(a) is not None]
        prov_claims = [(prov_fn(a), a) for a in member.assertions if prov_fn(a) is not None]
        if not req_claims or not prov_claims:
            continue

        max_req, req_assertion = max(req_claims, key=lambda x: x[0])
        min_prov, prov_assertion = min(prov_claims, key=lambda x: x[0])
        if min_prov + 0.5 < max_req:
            deficit = round(max_req - min_prov, 1)
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, rule_id, f"as_{zone}"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.CROSS_DOC_DIFF,
                    severity=IssueSeverity.CRITICAL,
                    rule_id=rule_id,
                    title=f"{member.member_id}: Provided {zone} steel ({min_prov} mm²) < Required ({max_req} mm²)",
                    explanation=(
                        f"Provided {zone} reinforcement area ({min_prov} mm² in "
                        f"{prov_assertion.source.filename}) is {deficit} mm² below the required "
                        f"area ({max_req} mm² in {req_assertion.source.filename})."
                    ),
                    evidence=[
                        EvidenceItem(
                            label=f"Required {zone.title()} Steel (As,req)",
                            field_name=f"reinforcement.as_required_{zone}_mm2",
                            value=round(max_req, 2),
                            unit="mm²",
                            source=req_assertion.source,
                        ),
                        EvidenceItem(
                            label=f"Provided {zone.title()} Steel (As,prov)",
                            field_name=f"reinforcement.as_provided_{zone}_mm2",
                            value=round(min_prov, 2),
                            unit="mm²",
                            source=prov_assertion.source,
                        ),
                    ],
                )
            )
    return issues


def _check_orphans(graph: BuildingGraph) -> list[AuditIssue]:
    issues: list[AuditIssue] = []
    present_roles = {d.doc_role for d in graph.documents}
    has_drawings = bool(present_roles & {DocumentRole.GA_DRAWING, DocumentRole.DETAIL_SHEET})
    has_calcs = DocumentRole.CALC_PACK in present_roles

    for member in graph.members.values():
        roles = member.source_roles
        on_drawing = bool(roles & {DocumentRole.GA_DRAWING, DocumentRole.DETAIL_SHEET})
        in_calc_or_sched = bool(
            roles & {DocumentRole.CALC_PACK, DocumentRole.SCHEDULE_BBS, DocumentRole.BOQ}
        )

        # Calculated/scheduled member never shown on GA/Detail drawings
        if has_drawings and in_calc_or_sched and not on_drawing:
            first_src = member.assertions[0].source
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "ORPHAN-MISSING-ON-DRAWING", "presence"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.ORPHAN_MEMBER,
                    severity=IssueSeverity.WARNING,
                    rule_id="ORPHAN-MISSING-ON-DRAWING",
                    title=f"{member.member_id}: Scheduled/calculated but missing from GA drawings",
                    explanation=(
                        f"Member {member.member_id} appears in {first_src.filename} "
                        f"({_role_label(first_src.doc_role)}) but has no matching callout on any "
                        f"uploaded GA or detail drawing."
                    ),
                    evidence=[
                        EvidenceItem(
                            label=f"Present in {_role_label(first_src.doc_role)}",
                            field_name="member_id",
                            value=member.member_id,
                            source=first_src,
                        )
                    ],
                )
            )

        # Drawn member missing from Calc Pack
        if has_calcs and on_drawing and DocumentRole.CALC_PACK not in roles:
            drawing_assertion = next(
                a for a in member.assertions
                if a.source.doc_role in {DocumentRole.GA_DRAWING, DocumentRole.DETAIL_SHEET}
            )
            issues.append(
                AuditIssue(
                    issue_id=str(uuid.uuid4()),
                    fingerprint=make_fingerprint(member.member_id, "ORPHAN-MISSING-IN-CALC", "presence"),
                    member_id=member.member_id,
                    storey=member.storey,
                    category=IssueCategory.ORPHAN_MEMBER,
                    severity=IssueSeverity.INFO,
                    rule_id="ORPHAN-MISSING-IN-CALC",
                    title=f"{member.member_id}: Drawn on GA plan but missing from calculation pack",
                    explanation=(
                        f"Member {member.member_id} is shown on {drawing_assertion.source.filename} "
                        f"but no corresponding calculation was found in the uploaded calc pack."
                    ),
                    evidence=[
                        EvidenceItem(
                            label=f"Present on {_role_label(drawing_assertion.source.doc_role)}",
                            field_name="member_id",
                            value=member.member_id,
                            source=drawing_assertion.source,
                        )
                    ],
                )
            )

    return issues


def run_cross_document_diff(graph: BuildingGraph) -> list[AuditIssue]:
    """Compare all assertions on every CanonicalMember across all uploaded documents."""
    issues: list[AuditIssue] = []

    for member in graph.members.values():
        # Geometry mismatches
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="geometry.width_mm",
                label="Section Width",
                unit="mm",
                rule_id="DIFF-GEOM-WIDTH",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.geometry.width_mm,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="geometry.depth_mm",
                label="Section Depth",
                unit="mm",
                rule_id="DIFF-GEOM-DEPTH",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.geometry.depth_mm,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="geometry.thickness_mm",
                label="Slab/Wall Thickness",
                unit="mm",
                rule_id="DIFF-GEOM-THICKNESS",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.geometry.thickness_mm,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="geometry.span_mm",
                label="Member Span",
                unit="mm",
                rule_id="DIFF-GEOM-SPAN",
                severity=IssueSeverity.WARNING,
                extractor=lambda a: a.geometry.span_mm,
                tolerance=25.0,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="geometry.cover_mm",
                label="Nominal Cover",
                unit="mm",
                rule_id="DIFF-COVER",
                severity=IssueSeverity.WARNING,
                extractor=lambda a: a.geometry.cover_mm,
            )
        )

        # Reinforcement mismatches
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="reinforcement.as_provided_bottom_mm2",
                label="Bottom Reinforcement Area",
                unit="mm²",
                rule_id="DIFF-REBAR-BOTTOM",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.reinforcement.as_provided_bottom_mm2,
                tolerance=5.0,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="reinforcement.as_provided_top_mm2",
                label="Top Reinforcement Area",
                unit="mm²",
                rule_id="DIFF-REBAR-TOP",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.reinforcement.as_provided_top_mm2,
                tolerance=5.0,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="reinforcement.as_provided_vertical_mm2",
                label="Vertical Reinforcement Area",
                unit="mm²",
                rule_id="DIFF-REBAR-VERTICAL",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.reinforcement.as_provided_vertical_mm2,
                tolerance=5.0,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="reinforcement.links.spacing_mm",
                label="Link Spacing",
                unit="mm",
                rule_id="DIFF-REBAR-LINK-SPACING",
                severity=IssueSeverity.WARNING,
                extractor=lambda a: a.reinforcement.links.spacing_mm if a.reinforcement.links else None,
            )
        )

        # Provided vs Required steel check
        issues.extend(_check_as_provided_vs_required(member))

        # Material conflicts
        issues.extend(
            _check_string_consistency(
                member,
                field_name="material.concrete_grade",
                label="Concrete Grade",
                rule_id="DIFF-MAT-CONCRETE",
                severity=IssueSeverity.CRITICAL,
                extractor=lambda a: a.material.concrete_grade,
            )
        )
        issues.extend(
            _check_numeric_consistency(
                member,
                field_name="material.fyk_mpa",
                label="Steel Yield Strength (fyk)",
                unit="MPa",
                rule_id="DIFF-MAT-STEEL",
                severity=IssueSeverity.WARNING,
                extractor=lambda a: a.material.fyk_mpa,
            )
        )

    # Orphan / ghost member checks
    issues.extend(_check_orphans(graph))
    return issues
