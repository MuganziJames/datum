from __future__ import annotations

from datum_engine.graph import build_building_graph
from datum_engine.parsers.base import ParsedDocumentResult, build_assertions_from_snippet
from datum_engine.rules import run_code_rules
from datum_engine.schemas import DesignCode, DocumentMeta, DocumentRole, ExtractionMode


def _graph_from_lines(lines: list[str], code: DesignCode = DesignCode.EC2):
    assertions = []
    for line in lines:
        assertions.extend(
            build_assertions_from_snippet(
                line,
                document_id="doc1",
                filename="GA.pdf",
                doc_role=DocumentRole.GA_DRAWING,
                page=1,
                extraction_mode=ExtractionMode.VECTOR_PDF,
            )
        )
    pdoc = ParsedDocumentResult(
        meta=DocumentMeta(
            document_id="doc1",
            filename="GA.pdf",
            file_ext=".pdf",
            sha256="000",
            doc_role=DocumentRole.GA_DRAWING,
        ),
        assertions=assertions,
    )
    graph, _ = build_building_graph(
        project_id="p1",
        revision_id="r1",
        revision_label="Rev A",
        design_code=code,
        parsed_docs=[pdoc],
    )
    return graph


def test_ec2_rules_and_sanity_guards():
    graph = _graph_from_lines(
        [
            "B1 (L2): 250x500 mm | Bot: 1T10 | Links: T8-450 c/c | Span: 11.0m | Cover: 20mm | Exposure: XC3 | C30/37",
            "B2 (L2): 2500x500 mm | Bot: 3T16 | C30/37",
            "C1 (L1): 300x300 mm | Main: 2T16 | Links: T8-350 c/c | Height: 4.5m | C30/37",
            "S1 (L2): thk=150mm | Bot: T10-480 c/c | Span: 6.0m | C30/37",
        ],
        code=DesignCode.EC2,
    )
    issues = run_code_rules(graph)
    ids = {i.rule_id for i in issues}
    assert "EC2-BEAM-RHO-MIN" in ids
    assert "EC2-BEAM-LINK-SPACING" in ids
    assert "EC2-BEAM-LD" in ids
    assert "EC2-COVER-EXPOSURE" in ids
    assert "SANITY-BEAM-WIDTH-TYPO" in ids
    assert "EC2-COL-MIN-BARS" in ids
    assert "EC2-COL-SLENDERNESS" in ids
    assert "EC2-SLAB-MAX-SPACING" in ids
    assert "EC2-SLAB-PUNCHING-RISK" in ids


def test_bs8110_aci318_and_custom_yaml():
    lines = ["B1 (L2): 180x500 mm | Bot: 1T10 | Links: T8-400 c/c | C30/37"]
    bs_ids = {i.rule_id for i in run_code_rules(_graph_from_lines(lines, DesignCode.BS8110))}
    assert "BS8110-BEAM-RHO-MIN" in bs_ids
    assert "BS8110-BEAM-LINK-SPACING" in bs_ids

    aci_ids = {i.rule_id for i in run_code_rules(_graph_from_lines(lines, DesignCode.ACI318))}
    assert "ACI318-BEAM-RHO-MIN" in aci_ids
    assert "ACI318-BEAM-LINK-SPACING" in aci_ids

    custom_yaml = """
rules:
  - id: STUDIO-MIN-WIDTH
    member_types: [beam]
    field: width_mm
    op: gte
    value: 200
    severity: warning
    message: "Min beam width 200mm"
"""
    custom_issues = run_code_rules(_graph_from_lines(lines, DesignCode.EC2), custom_rules_yaml=custom_yaml)
    assert any(i.rule_id == "STUDIO-MIN-WIDTH" for i in custom_issues)
