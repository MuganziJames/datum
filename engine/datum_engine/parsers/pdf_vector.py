from __future__ import annotations

from pathlib import Path

import fitz  # PyMuPDF
import pdfplumber

from datum_engine.extractors import extract_general_notes, extract_storey
from datum_engine.parsers.base import (
    ParsedDocumentResult,
    build_assertions_from_snippet,
    compute_sha256,
)
from datum_engine.parsers.pdf_ocr import ocr_pdf_page
from datum_engine.schemas import (
    BoundingBox,
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
    MemberAssertion,
)


class PdfVectorParser:
    """Extracts positioned text lines, tables, and bounding boxes from vector PDFs with OCR fallback."""

    def parse(
        self,
        file_path: Path,
        document_id: str,
        doc_role: DocumentRole,
    ) -> ParsedDocumentResult:
        sha = compute_sha256(file_path)
        doc = fitz.open(str(file_path))
        page_count = max(1, len(doc))
        assertions: list[MemberAssertion] = []
        page_spans: dict[int, list[dict[str, object]]] = {}
        all_text_parts: list[str] = []

        try:
            for page_idx in range(len(doc)):
                page = doc[page_idx]
                page_num = page_idx + 1
                page_dict = page.get_text("dict")
                lines_extracted: list[tuple[str, BoundingBox]] = []

                for block in page_dict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        spans_text = "".join(
                            str(s.get("text", "")) for s in line.get("spans", [])
                        ).strip()
                        if not spans_text:
                            continue
                        x0, y0, x1, y1 = line.get("bbox", (0.0, 0.0, 0.0, 0.0))
                        bbox = BoundingBox(
                            x0=max(0.0, round(float(x0), 2)),
                            y0=max(0.0, round(float(y0), 2)),
                            x1=max(float(x0), round(float(x1), 2)),
                            y1=max(float(y0), round(float(y1), 2)),
                        )
                        lines_extracted.append((spans_text, bbox))

                # Automatic raster-page detection -> RapidOCR fallback
                if not lines_extracted:
                    ocr_assertions, ocr_spans, ocr_text = ocr_pdf_page(
                        file_path,
                        page_index=page_idx,
                        document_id=document_id,
                        doc_role=doc_role,
                    )
                    assertions.extend(ocr_assertions)
                    page_spans[page_num] = ocr_spans
                    if ocr_text:
                        all_text_parts.append(ocr_text)
                    continue

                page_text = "\n".join(t for t, _ in lines_extracted)
                all_text_parts.append(page_text)
                page_storey = extract_storey(page_text)

                span_records: list[dict[str, object]] = []
                for line_text, bbox in lines_extracted:
                    span_records.append(
                        {
                            "text": line_text,
                            "bbox": [bbox.x0, bbox.y0, bbox.x1, bbox.y1],
                            "extraction_mode": ExtractionMode.VECTOR_PDF.value,
                            "confidence": 1.0,
                        }
                    )
                    assertions.extend(
                        build_assertions_from_snippet(
                            line_text,
                            document_id=document_id,
                            filename=file_path.name,
                            doc_role=doc_role,
                            page=page_num,
                            extraction_mode=ExtractionMode.VECTOR_PDF,
                            bbox=bbox,
                            confidence=1.0,
                            default_storey=page_storey,
                        )
                    )
                page_spans[page_num] = span_records
        finally:
            doc.close()

        # Also extract structured tables via pdfplumber for calc packs and schedules
        if doc_role in (DocumentRole.CALC_PACK, DocumentRole.SCHEDULE_BBS, DocumentRole.BOQ):
            try:
                from datum_engine.extractors import extract_member_ids

                with pdfplumber.open(str(file_path)) as pdf:
                    for page_idx, p in enumerate(pdf.pages):
                        page_num = page_idx + 1
                        tables = p.extract_tables() or []
                        for table in tables:
                            if not table or len(table) < 2:
                                continue
                            headers = [str(c or "").strip() for c in table[0]]
                            # Ignore decorative drawing grid boxes whose first row is already a member callout or long prose
                            if (
                                len([h for h in headers if h]) < 2
                                or any(len(h) > 36 for h in headers)
                                or bool(extract_member_ids(" ".join(headers)))
                            ):
                                continue
                            for row in table[1:]:
                                cells = [str(c or "").strip() for c in row]
                                row_text = " | ".join(
                                    f"{h}: {v}" if h else v
                                    for h, v in zip(headers, cells)
                                    if v
                                )
                                if not row_text:
                                    continue
                                table_assertions = build_assertions_from_snippet(
                                    row_text,
                                    document_id=document_id,
                                    filename=file_path.name,
                                    doc_role=doc_role,
                                    page=page_num,
                                    extraction_mode=ExtractionMode.VECTOR_PDF,
                                    sheet_ref=f"Table p.{page_num}",
                                    confidence=1.0,
                                )
                                assertions.extend(table_assertions)
            except Exception:
                pass

        full_text = "\n".join(all_text_parts)
        defaults, notes = extract_general_notes(full_text)

        meta = DocumentMeta(
            document_id=document_id,
            filename=file_path.name,
            file_ext=file_path.suffix.lower() or ".pdf",
            sha256=sha,
            doc_role=doc_role,
            page_count=page_count,
        )
        return ParsedDocumentResult(
            meta=meta,
            assertions=assertions,
            general_defaults=defaults,
            general_notes=notes,
            page_spans=page_spans,
        )
