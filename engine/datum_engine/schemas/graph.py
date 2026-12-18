from __future__ import annotations

from datetime import datetime, timezone

from pydantic import Field

from .base import (
    DesignCode,
    DocumentRole,
    MaterialSpec,
    MemberType,
    ReinforcementSpec,
    SectionGeometry,
    SourcePointer,
    StrictModel,
)


class DocumentMeta(StrictModel):
    document_id: str
    filename: str
    file_ext: str                            # ".pdf", ".dxf", ".ifc", ".xlsx"
    sha256: str
    doc_role: DocumentRole
    page_count: int = Field(default=1, ge=1)
    uploaded_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class MemberAssertion(StrictModel):
    """A single claim about a structural member extracted from one location in one file."""

    assertion_id: str
    raw_member_label: str                    # As written on sheet, e.g. "BM-12"
    inferred_type: MemberType = MemberType.UNKNOWN
    storey: str | None = None                # e.g. "L2", "Ground", "Roof"
    grid_ref: str | None = None              # e.g. "A/3", "B/1-4"
    geometry: SectionGeometry = Field(default_factory=SectionGeometry)
    reinforcement: ReinforcementSpec = Field(default_factory=ReinforcementSpec)
    material: MaterialSpec = Field(default_factory=MaterialSpec)
    notes: list[str] = Field(default_factory=list)
    source: SourcePointer


class CanonicalMember(StrictModel):
    """Resolved structural entity aggregating all assertions across all project files."""

    member_id: str                           # Normalized canonical key, e.g. "B12"
    aliases: list[str] = Field(default_factory=list)
    member_type: MemberType = MemberType.UNKNOWN
    storey: str | None = None
    grid_ref: str | None = None
    assertions: list[MemberAssertion] = Field(default_factory=list)
    manual_overrides: dict[str, object] = Field(default_factory=dict)

    @property
    def source_roles(self) -> set[DocumentRole]:
        return {a.source.doc_role for a in self.assertions}


class LoadPathEdge(StrictModel):
    """Directed load-transfer link: from_member transfers load into to_member."""

    from_member_id: str
    to_member_id: str
    relation: str                            # "supported_by" | "continues_down_to" | "transfers_to"
    storey_from: str | None = None
    storey_to: str | None = None
    has_crank_detail: bool = False


class BuildingGraph(StrictModel):
    """Unified normalized representation of a single project revision."""

    project_id: str
    revision_id: str
    revision_label: str = "Rev A"
    design_code: DesignCode = DesignCode.EC2
    storeys_ordered: list[str] = Field(default_factory=list)   # Bottom-to-top e.g. ["FDN", "GF", "L1"]
    documents: list[DocumentMeta] = Field(default_factory=list)
    members: dict[str, CanonicalMember] = Field(default_factory=dict)
    load_path_edges: list[LoadPathEdge] = Field(default_factory=list)
    general_material_defaults: MaterialSpec = Field(default_factory=MaterialSpec)
    built_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
