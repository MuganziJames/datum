from __future__ import annotations

from datum_engine.checks import run_cross_document_diff, run_load_path_checks
from datum_engine.graph import build_building_graph
from datum_engine.parsers.base import ParsedDocumentResult, build_assertions_from_snippet
from datum_engine.schemas import (
    DesignCode,
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
)


def _make_doc(doc_id: str, filename: str, role: DocumentRole, lines: list[str]) -> ParsedDocumentResult:
    assertions = []
    for line in lines:
        assertions.extend(
            build_assertions_from_snippet(
                line,
                document_id=doc_id,
                filename=filename,
                doc_role=role,
                page=1,
                extraction_mode=ExtractionMode.VECTOR_PDF,
            )
        )
    return ParsedDocumentResult(
        meta=DocumentMeta(
            document_id=doc_id,
            filename=filename,
            file_ext=".pdf",
            sha256="abc123",
            doc_role=role,
        ),
        assertions=assertions,
    )


def test_cross_document_diff_catches_width_rebar_grade_and_orphan():
    ga = _make_doc(
        "d1",
        "GA-L2.pdf",
        DocumentRole.GA_DRAWING,
        [
            "B12 (L2): 250x500 mm | Bot: 2T16 | C30/37",
            "C4 (L2 Grid A/2): 350x350 mm | Main: 8T16",
            "C1 (L1 Grid A/2): 300x300 mm | Main: 8T16",
        ],
    )
    calc = _make_doc(
        "d2",
        "Calcs.pdf",
        DocumentRole.CALC_PACK,
        [
            "BM-12 (L2): 300x500 mm | As,req(bot) = 680 mm2 | Bot: 3T16 | C25/30",
            "B99 (L2): 250x500 mm | Bot: 3T16",
        ],
    )
    graph, _ = build_building_graph(
        project_id="p1",
        revision_id="r1",
        revision_label="Rev A",
        design_code=DesignCode.EC2,
        parsed_docs=[ga, calc],
    )

    diff_issues = run_cross_document_diff(graph)
    rule_ids = {i.rule_id for i in diff_issues}
    assert "DIFF-GEOM-WIDTH" in rule_ids
    assert "DIFF-REBAR-BOTTOM" in rule_ids
    assert "DIFF-REBAR-AS-BOT" in rule_ids
    assert "DIFF-MAT-CONCRETE" in rule_ids
    assert "ORPHAN-MISSING-ON-DRAWING" in rule_ids

    lp_issues = run_load_path_checks(graph)
    assert any(i.rule_id == "LOADPATH-COL-SHRINK-DOWN" for i in lp_issues)
