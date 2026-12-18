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
