from __future__ import annotations

from pathlib import Path

from datum_engine.extractors import extract_storey
from datum_engine.parsers.base import build_assertions_from_snippet
from datum_engine.schemas import (
    BoundingBox,
    DocumentRole,
    ExtractionMode,
    MemberAssertion,
)


def ocr_pdf_page(
    file_path: Path,
    *,
    page_index: int,
    document_id: str,
    doc_role: DocumentRole,
    dpi: int = 200,
) -> tuple[list[MemberAssertion], list[dict[str, object]], str]:
    """Run RapidOCR on a raster-only PDF page, returning assertions with confidence scores."""
    try:
        import fitz  # PyMuPDF
        from rapidocr_onnxruntime import RapidOCR
    except ImportError:
        return [], [], ""

    doc = fitz.open(str(file_path))
    try:
        page = doc[page_index]
        scale = dpi / 72.0
        pix = page.get_pixmap(dpi=dpi)
        img_bytes = pix.tobytes("png")
    finally:
        doc.close()

    engine = RapidOCR()
    ocr_result, _ = engine(img_bytes)
    if not ocr_result:
        return [], [], ""

    assertions: list[MemberAssertion] = []
    spans: list[dict[str, object]] = []
    full_lines: list[str] = []
    page_storey: str | None = None

    for item in ocr_result:
        poly, text, score = item[0], str(item[1]).strip(), float(item[2])
        if not text:
            continue
        full_lines.append(text)
        if page_storey is None:
            page_storey = extract_storey(text)

        xs = [float(pt[0]) / scale for pt in poly]
        ys = [float(pt[1]) / scale for pt in poly]
        bbox = BoundingBox(
            x0=max(0.0, round(min(xs), 2)),
            y0=max(0.0, round(min(ys), 2)),
            x1=max(0.0, round(max(xs), 2)),
            y1=max(0.0, round(max(ys), 2)),
        )
        conf = max(0.0, min(1.0, round(score, 3)))
        spans.append(
            {
                "text": text,
                "bbox": [bbox.x0, bbox.y0, bbox.x1, bbox.y1],
                "extraction_mode": ExtractionMode.OCR.value,
                "confidence": conf,
            }
        )
        assertions.extend(
            build_assertions_from_snippet(
                text,
                document_id=document_id,
                filename=file_path.name,
                doc_role=doc_role,
                page=page_index + 1,
                extraction_mode=ExtractionMode.OCR,
                bbox=bbox,
                confidence=conf,
                default_storey=page_storey,
            )
        )

    return assertions, spans, "\n".join(full_lines)
