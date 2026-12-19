from __future__ import annotations

import math

from datum_engine.extractors import (
    extract_member_ids,
    normalize_member_id,
    parse_geometry,
    parse_material_spec,
    parse_rebar_string,
    parse_reinforcement_spec,
)
from datum_engine.schemas import MemberType


def test_metric_count_and_composite_rebar():
    groups = parse_rebar_string("2Y20+1Y16")
    assert len(groups) == 2
    assert groups[0].bar_count == 2
    assert groups[0].diameter_mm == 20.0
    assert groups[1].bar_count == 1
    assert groups[1].diameter_mm == 16.0
    expected = round(2 * math.pi * 20**2 / 4, 2) + round(math.pi * 16**2 / 4, 2)
    assert abs((groups[0].area_mm2 + groups[1].area_mm2) - expected) < 0.05


def test_metric_spaced_links_and_imperial_rebar():
    links = parse_rebar_string("T10-200 c/c")
    assert len(links) == 1
    assert links[0].diameter_mm == 10.0
    assert links[0].spacing_mm == 200.0

    imp = parse_rebar_string('#5 @ 8"')
    assert len(imp) == 1
    assert imp[0].grade_prefix == "#"
    assert abs(imp[0].diameter_mm - 15.875) < 0.01
    assert abs((imp[0].spacing_mm or 0) - 203.2) < 0.1


def test_reinforcement_spec_top_bottom_links_and_as_req():
    text = "B12: Top: 2T16 | Bot: 3T16 | Links: T10-200 c/c | As,req(bot) = 680 mm2"
    spec = parse_reinforcement_spec(text, MemberType.BEAM)
    assert spec.as_provided_top_mm2 == round(2 * math.pi * 16**2 / 4, 2)
    assert spec.as_provided_bottom_mm2 == round(3 * math.pi * 16**2 / 4, 2)
    assert spec.links is not None and spec.links.spacing_mm == 200.0
    assert spec.as_required_bottom_mm2 == 680.0


def test_member_id_normalization_and_concrete_grade_exclusion():
    assert normalize_member_id("B-12") == "B12"
    assert normalize_member_id("BM 012") == "B12"
    assert normalize_member_id("Beam 12") == "B12"
    assert normalize_member_id("COL-04") == "C4"

    found = extract_member_ids("B12 (L2): 250x500 mm | Concrete C30/37 | fyk=500 MPa")
    canonical_ids = [cid for _, cid, _ in found]
    assert "B12" in canonical_ids
    assert "C30" not in canonical_ids


def test_geometry_and_material_parsing():
    g = parse_geometry("250x500 mm | Span: 6.0m | Cover: 35mm", MemberType.BEAM)
    assert g.width_mm == 250.0
    assert g.depth_mm == 500.0
    assert g.span_mm == 6000.0
    assert g.cover_mm == 35.0

    m = parse_material_spec("Concrete C30/37, fyk=500 MPa, Exposure XC3, continuous")
    assert m.concrete_grade == "C30/37"
    assert m.fck_mpa == 30.0
    assert m.fyk_mpa == 500.0
    assert m.exposure_class == "XC3"
    assert m.support_condition == "continuous"


def test_bs8666_row_per_bar_mark_bbs_csv(tmp_path):
    from datum_engine.graph import build_building_graph
    from datum_engine.parsers import parse_document
    from datum_engine.rules import run_full_audit
    from datum_engine.schemas import DesignCode, DocumentRole

    csv_file = tmp_path / "bbs_sample.csv"
    csv_file.write_text(
        "Bar_Mark,Member_ID,Location,Rebar_Callout,Grade,Dia_mm,Total_Bars,Cut_Length_mm,Shape_Code\n"
        "01,B01,Bottom,4T16,B500B,16,4,6600,00\n"
        "02,B01,Top,2T16,B500B,16,2,6600,00\n"
        "03,B01,Links,T10-200,B500B,10,31,1380,51\n"
        "04,B04,Bottom,2T10,B500B,10,2,6450,00\n"
        "05,B07,Bottom,3T16,B500B,16,3,5750,00\n"
        "06,B07,Links,T8-350,B500B,8,16,1260,51\n"
        "07,C04,Vertical,4T16,B500B,16,4,3950,00\n",
        encoding="utf-8",
    )
    parsed = parse_document(csv_file, document_id="d-bbs", doc_role=DocumentRole.SCHEDULE_BBS)
    graph, _ = build_building_graph(
        project_id="p1",
        revision_id="r1",
        revision_label="Rev A",
        design_code=DesignCode.EC2,
        parsed_docs=[parsed],
    )
    assert list(graph.members.keys()) == ["B1", "B4", "B7", "C4"]
    b1 = graph.members["B1"].assertions[0]
    assert len(b1.reinforcement.bottom_bars) == 1
    assert len(b1.reinforcement.top_bars) == 1
    assert b1.reinforcement.links is not None and b1.reinforcement.links.spacing_mm == 200.0
    assert b1.material.fyk_mpa == 500.0

    report = run_full_audit(graph, project_name="BBS Audit")
    rule_ids = {i.rule_id for i in report.issues}
    assert "SCHEDULE-BEAM-MIN-BAR-DIA" in rule_ids
    assert "SCHEDULE-BEAM-LINK-SPACING" in rule_ids
    assert "BBS-MISSING-LINKS" in rule_ids
