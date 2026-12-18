from __future__ import annotations

import uuid
from pathlib import Path

from datum_engine.extractors import extract_storey, parse_material_spec, parse_reinforcement_spec
from datum_engine.parsers.base import ParsedDocumentResult, compute_sha256
from datum_engine.schemas import (
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
    MaterialSpec,
    MemberAssertion,
    MemberType,
    SectionGeometry,
    SourcePointer,
)

_IFC_TYPE_MAP: dict[str, MemberType] = {
    "IfcBeam": MemberType.BEAM,
    "IfcColumn": MemberType.COLUMN,
    "IfcSlab": MemberType.SLAB,
    "IfcWall": MemberType.WALL,
    "IfcWallStandardCase": MemberType.WALL,
    "IfcFooting": MemberType.FOOTING,
    "IfcStair": MemberType.STAIRCASE,
}


class IfcParser:
    """Parses .ifc BIM structural elements using IfcOpenShell (optional dependency)."""

    def parse(
        self,
        file_path: Path,
        document_id: str,
        doc_role: DocumentRole,
    ) -> ParsedDocumentResult:
        sha = compute_sha256(file_path)
        meta = DocumentMeta(
            document_id=document_id,
            filename=file_path.name,
            file_ext=".ifc",
            sha256=sha,
            doc_role=doc_role,
            page_count=1,
        )

        try:
            import ifcopenshell
            import ifcopenshell.util.element as ifc_elem
        except ImportError:
            return ParsedDocumentResult(
                meta=meta,
                general_notes=["IfcOpenShell not installed; install with `pip install 'datum-structural[bim]'`."],
            )

        model = ifcopenshell.open(str(file_path))
        assertions: list[MemberAssertion] = []

        for ifc_class, mtype in _IFC_TYPE_MAP.items():
            for elem in model.by_type(ifc_class):
                label = str(getattr(elem, "Tag", None) or getattr(elem, "Name", None) or elem.GlobalId)
                storey_obj = ifc_elem.get_container(elem)
                storey_name = getattr(storey_obj, "Name", None) if storey_obj else None
                storey = extract_storey(str(storey_name)) if storey_name else None

                psets = ifc_elem.get_psets(elem) or {}
                flat_props: dict[str, object] = {}
                for pset_vals in psets.values():
                    if isinstance(pset_vals, dict):
                        flat_props.update(pset_vals)

                def _num(*keys: str) -> float | None:
                    for k in keys:
                        v = flat_props.get(k)
                        if isinstance(v, (int, float)) and v > 0:
                            # IFC lengths may be in meters (< 10) or millimeters
                            return round(float(v) * 1000.0, 2) if float(v) < 10.0 else round(float(v), 2)
                    return None

                geom = SectionGeometry(
                    width_mm=_num("Width", "CrossSectionWidth", "b"),
                    depth_mm=_num("Depth", "Height", "CrossSectionDepth", "h"),
                    thickness_mm=_num("Thickness", "NominalThickness") if mtype in (MemberType.SLAB, MemberType.WALL) else None,
                    span_mm=_num("Span", "Length", "NominalLength"),
                    cover_mm=_num("NominalCover", "Cover"),
                )

                mat_parts = [str(v) for k, v in flat_props.items() if "concrete" in k.lower() or "grade" in k.lower() or "exposure" in k.lower()]
                mat_obj = ifc_elem.get_material(elem)
                if mat_obj and getattr(mat_obj, "Name", None):
                    mat_parts.append(str(mat_obj.Name))
                material = parse_material_spec(" ".join(mat_parts)) if mat_parts else MaterialSpec()

                rebar_parts = [f"{k}: {v}" for k, v in flat_props.items() if any(rk in k.lower() for rk in ("rebar", "reinforce", "bar", "link", "stirrup"))]
                rebar = parse_reinforcement_spec(" ; ".join(rebar_parts), member_type=mtype)

                assertions.append(
                    MemberAssertion(
                        assertion_id=str(uuid.uuid4()),
                        raw_member_label=label,
                        inferred_type=mtype,
                        storey=storey,
                        geometry=geom,
                        reinforcement=rebar,
                        material=material,
                        source=SourcePointer(
                            document_id=document_id,
                            filename=file_path.name,
                            doc_role=doc_role,
                            page=1,
                            sheet_ref=f"IFC:{elem.GlobalId}",
                            raw_snippet=f"{ifc_class} {label} ({storey or 'N/A'})",
                            extraction_mode=ExtractionMode.IFC,
                            confidence=1.0,
                        ),
                    )
                )

        return ParsedDocumentResult(meta=meta, assertions=assertions)
