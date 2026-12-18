from __future__ import annotations

from pathlib import Path

from datum_engine.extractors import extract_general_notes
from datum_engine.parsers.base import (
    DocumentParser,
    ParsedDocumentResult,
    build_assertions_from_snippet,
    compute_sha256,
)
from datum_engine.parsers.dxf_parser import DxfParser
from datum_engine.parsers.excel_parser import ExcelParser
from datum_engine.parsers.ifc_parser import IfcParser
from datum_engine.parsers.pdf_vector import PdfVectorParser
from datum_engine.schemas import DocumentMeta, DocumentRole, ExtractionMode


def parse_document(
    file_path: Path,
    document_id: str,
    doc_role: DocumentRole,
) -> ParsedDocumentResult:
    """Dispatch a structural file to the appropriate format parser."""
    ext = file_path.suffix.lower()
    if ext == ".pdf":
        return PdfVectorParser().parse(file_path, document_id, doc_role)
    if ext == ".dxf":
        return DxfParser().parse(file_path, document_id, doc_role)
    if ext in (".xlsx", ".xlsm", ".csv"):
        return ExcelParser().parse(file_path, document_id, doc_role)
    if ext == ".ifc":
        return IfcParser().parse(file_path, document_id, doc_role)

    # Plain-text / markdown fallback for general notes or raw calc text
    text = file_path.read_text(encoding="utf-8", errors="ignore")
    defaults, notes = extract_general_notes(text)
    assertions = []
    for idx, line in enumerate(text.splitlines(), start=1):
        if line.strip():
            assertions.extend(
                build_assertions_from_snippet(
                    line,
                    document_id=document_id,
                    filename=file_path.name,
                    doc_role=doc_role,
                    page=1,
                    extraction_mode=ExtractionMode.MANUAL,
                    sheet_ref=f"Line {idx}",
                )
            )
    return ParsedDocumentResult(
        meta=DocumentMeta(
            document_id=document_id,
            filename=file_path.name,
            file_ext=ext or ".txt",
            sha256=compute_sha256(file_path),
            doc_role=doc_role,
            page_count=1,
        ),
        assertions=assertions,
        general_defaults=defaults,
        general_notes=notes,
    )


__all__ = [
    "DocumentParser",
    "DxfParser",
    "ExcelParser",
    "IfcParser",
    "ParsedDocumentResult",
    "PdfVectorParser",
    "parse_document",
]
