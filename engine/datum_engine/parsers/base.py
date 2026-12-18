from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from datum_engine.extractors import (
    extract_grid_ref,
    extract_member_ids,
    extract_storey,
    parse_geometry,
    parse_material_spec,
    parse_reinforcement_spec,
)
from datum_engine.schemas import (
    BoundingBox,
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
    MaterialSpec,
    MemberAssertion,
    MemberType,
    SourcePointer,
)


@dataclass
class ParsedDocumentResult:
    meta: DocumentMeta
    assertions: list[MemberAssertion] = field(default_factory=list)
    general_defaults: MaterialSpec = field(default_factory=MaterialSpec)
    general_notes: list[str] = field(default_factory=list)
    page_spans: dict[int, list[dict[str, object]]] = field(default_factory=dict)


class DocumentParser(Protocol):
    def parse(
        self,
        file_path: Path,
        document_id: str,
        doc_role: DocumentRole,
    ) -> ParsedDocumentResult: ...


def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with file_path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_assertions_from_snippet(
    text: str,
    *,
    document_id: str,
    filename: str,
    doc_role: DocumentRole,
    page: int,
    extraction_mode: ExtractionMode,
    bbox: BoundingBox | None = None,
    sheet_ref: str | None = None,
    confidence: float = 1.0,
    default_storey: str | None = None,
) -> list[MemberAssertion]:
    """Extract one or more MemberAssertions from a positioned text snippet."""
    found = extract_member_ids(text)
    if not found:
        return []

    storey = extract_storey(text) or default_storey
    grid_ref = extract_grid_ref(text)
    material = parse_material_spec(text)
    notes: list[str] = []
    if "crank" in text.lower():
        notes.append("crank detail noted")
    if "transfer" in text.lower():
        notes.append("transfer member noted")

    assertions: list[MemberAssertion] = []
    seen_canonical: set[str] = set()
    for raw_label, canonical_id, mtype in found:
        if canonical_id in seen_canonical:
            continue
        seen_canonical.add(canonical_id)
        geometry = parse_geometry(text, member_type=mtype)
        rebar = parse_reinforcement_spec(text, member_type=mtype)
        # Skip pure label mentions that carry no engineering data unless on GA/BOQ/Schedule
        has_payload = any(
            [
                geometry.width_mm is not None,
                geometry.depth_mm is not None,
                geometry.thickness_mm is not None,
                geometry.span_mm is not None,
                geometry.height_mm is not None,
                geometry.diameter_mm is not None,
                geometry.cover_mm is not None,
                bool(rebar.top_bars),
                bool(rebar.bottom_bars),
                bool(rebar.vertical_bars),
                rebar.links is not None,
                rebar.as_required_bottom_mm2 is not None,
                rebar.as_required_top_mm2 is not None,
                rebar.as_required_total_mm2 is not None,
                material.concrete_grade is not None,
                material.fck_mpa is not None,
                material.fyk_mpa is not None,
                material.exposure_class is not None,
                bool(notes),
            ]
        )
        if not has_payload and doc_role not in (
            DocumentRole.GA_DRAWING,
            DocumentRole.BOQ,
            DocumentRole.SCHEDULE_BBS,
        ):
            continue

        assertions.append(
            MemberAssertion(
                assertion_id=str(uuid.uuid4()),
                raw_member_label=raw_label,
                inferred_type=mtype if mtype != MemberType.UNKNOWN else MemberType.UNKNOWN,
                storey=storey,
                grid_ref=grid_ref,
                geometry=geometry,
                reinforcement=rebar,
                material=material,
                notes=notes,
                source=SourcePointer(
                    document_id=document_id,
                    filename=filename,
                    doc_role=doc_role,
                    page=page,
                    bbox=bbox,
                    sheet_ref=sheet_ref,
                    raw_snippet=text[:400],
                    extraction_mode=extraction_mode,
                    confidence=confidence,
                ),
            )
        )
    return assertions
