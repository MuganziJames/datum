from __future__ import annotations

from pathlib import Path

import ezdxf

from datum_engine.extractors import extract_general_notes, extract_storey
from datum_engine.parsers.base import (
    ParsedDocumentResult,
    build_assertions_from_snippet,
    compute_sha256,
)
from datum_engine.schemas import (
    BoundingBox,
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
    MemberAssertion,
)


class DxfParser:
    """Extracts member callouts, dimensions, and block attributes from CAD .dxf files."""

    def parse(
        self,
        file_path: Path,
        document_id: str,
        doc_role: DocumentRole,
    ) -> ParsedDocumentResult:
        sha = compute_sha256(file_path)
        doc = ezdxf.readfile(str(file_path))
        msp = doc.modelspace()

        assertions: list[MemberAssertion] = []
        spans: list[dict[str, object]] = []
        all_texts: list[str] = []

        def _make_bbox(x: float, y: float, w: float = 40.0, h: float = 12.0) -> BoundingBox:
            x0 = max(0.0, round(x, 2))
            y0 = max(0.0, round(y, 2))
            return BoundingBox(x0=x0, y0=y0, x1=round(x0 + w, 2), y1=round(y0 + h, 2))

        for entity in msp:
            etype = entity.dxftype()
            layer = getattr(entity.dxf, "layer", "0")
            text = ""
            bbox: BoundingBox | None = None

            if etype == "TEXT":
                text = str(entity.dxf.text or "").strip()
                pt = entity.dxf.insert
                bbox = _make_bbox(float(pt.x), float(pt.y))
            elif etype == "MTEXT":
                text = str(entity.plain_text() or "").strip()
                pt = entity.dxf.insert
                bbox = _make_bbox(float(pt.x), float(pt.y))
            elif etype == "DIMENSION":
                text = str(getattr(entity.dxf, "text", "") or "").strip()
                if not text and hasattr(entity, "get_measurement"):
                    try:
                        meas = entity.get_measurement()
                        if meas:
                            text = f"{round(float(meas), 1)} mm"
                    except Exception:
                        pass
            elif etype == "INSERT":
                attribs = [
                    f"{a.dxf.tag}: {a.dxf.text}"
                    for a in getattr(entity, "attribs", [])
                    if str(a.dxf.text or "").strip()
                ]
                if attribs:
                    text = " | ".join(attribs)
                    pt = entity.dxf.insert
                    bbox = _make_bbox(float(pt.x), float(pt.y))

            if not text:
                continue

            all_texts.append(text)
            if bbox:
                spans.append(
                    {
                        "text": text,
                        "layer": layer,
                        "bbox": [bbox.x0, bbox.y0, bbox.x1, bbox.y1],
                        "extraction_mode": ExtractionMode.DXF.value,
                        "confidence": 1.0,
                    }
                )
            assertions.extend(
                build_assertions_from_snippet(
                    text,
                    document_id=document_id,
                    filename=file_path.name,
                    doc_role=doc_role,
                    page=1,
                    extraction_mode=ExtractionMode.DXF,
                    bbox=bbox,
                    sheet_ref=f"Layer:{layer}",
                    confidence=1.0,
                    default_storey=extract_storey(layer),
                )
            )

        defaults, notes = extract_general_notes("\n".join(all_texts))
        meta = DocumentMeta(
            document_id=document_id,
            filename=file_path.name,
            file_ext=".dxf",
            sha256=sha,
            doc_role=doc_role,
            page_count=1,
        )
        return ParsedDocumentResult(
            meta=meta,
            assertions=assertions,
            general_defaults=defaults,
            general_notes=notes,
            page_spans={1: spans},
        )
