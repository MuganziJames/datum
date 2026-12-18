from __future__ import annotations

import re

from datum_engine.schemas import MemberType, SectionGeometry

# e.g. "250x500", "250 x 500 mm", "300×600"
_SECTION_RE = re.compile(
    r"(?<![A-Za-z0-9.])(?P<w>\d+(?:\.\d+)?)\s*[x×X]\s*(?P<h>\d+(?:\.\d+)?)\s*(?P<unit>mm|cm|m|in|\")?",
)

_WIDTH_RE = re.compile(r"\b(?:width|b_?w|b)\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|in)?", re.I)
_DEPTH_RE = re.compile(r"\b(?:depth|h)\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|in)?", re.I)
_THK_RE = re.compile(
    r"\b(?:thk|thick(?:ness)?|slab\s*h|t)\s*[:=]?\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|in)\b",
    re.I,
)
_SPAN_RE = re.compile(
    r"\b(?:span|L_?eff|L)\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|ft|in)?",
    re.I,
)
_HEIGHT_RE = re.compile(
    r"\b(?:height|H_?col|clear\s*height|storey\s*height)\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|ft)?",
    re.I,
)
_DIA_RE = re.compile(
    r"(?:\bdia(?:meter)?\s*[:=]?\s*|[ØΦ]\s*)(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|m|in)?",
    re.I,
)
_COVER_RE = re.compile(
    r"\b(?:cover|c_?nom|nom(?:inal)?\s*cover)\s*[:=]?\s*(?P<v>\d+(?:\.\d+)?)\s*(?P<u>mm|cm|in)?",
    re.I,
)


def _to_mm(value: float, unit: str | None, default_meters_threshold: float | None = None) -> float:
    u = (unit or "").strip().lower()
    if u == "m":
        return round(value * 1000.0, 2)
    if u == "cm":
        return round(value * 10.0, 2)
    if u in ("in", '"'):
        return round(value * 25.4, 2)
    if u == "ft":
        return round(value * 304.8, 2)
    if u == "" and default_meters_threshold is not None and value <= default_meters_threshold:
        return round(value * 1000.0, 2)
    return round(value, 2)


def parse_geometry(text: str, member_type: MemberType = MemberType.UNKNOWN) -> SectionGeometry:
    """Extract normalized section geometry (in mm) from a drawing/calc/schedule snippet."""
    width_mm: float | None = None
    depth_mm: float | None = None
    thickness_mm: float | None = None
    span_mm: float | None = None
    height_mm: float | None = None
    diameter_mm: float | None = None
    cover_mm: float | None = None

    sec_m = _SECTION_RE.search(text)
    if sec_m:
        w_val = _to_mm(float(sec_m.group("w")), sec_m.group("unit"))
        h_val = _to_mm(float(sec_m.group("h")), sec_m.group("unit"))
        # Ignore tiny rebar spacing or scale ratios like 1x2 or 1:50
        if w_val >= 50.0 and h_val >= 50.0:
            width_mm = w_val
            depth_mm = h_val

    if width_mm is None:
        m = _WIDTH_RE.search(text)
        if m:
            width_mm = _to_mm(float(m.group("v")), m.group("u"))

    if depth_mm is None:
        m = _DEPTH_RE.search(text)
        if m:
            val = _to_mm(float(m.group("v")), m.group("u"))
            if member_type in (MemberType.SLAB, MemberType.WALL):
                thickness_mm = val
            else:
                depth_mm = val

    thk_m = _THK_RE.search(text)
    if thk_m:
        thickness_mm = _to_mm(float(thk_m.group("v")), thk_m.group("u"))

    span_m = _SPAN_RE.search(text)
    if span_m:
        span_mm = _to_mm(float(span_m.group("v")), span_m.group("u"), default_meters_threshold=30.0)

    height_m = _HEIGHT_RE.search(text)
    if height_m:
        height_mm = _to_mm(
            float(height_m.group("v")), height_m.group("u"), default_meters_threshold=20.0
        )

    dia_m = _DIA_RE.search(text)
    if dia_m:
        val = _to_mm(float(dia_m.group("v")), dia_m.group("u"))
        if val >= 150.0:  # Distinguish circular column/pile diameter from rebar diameter
            diameter_mm = val

    cov_m = _COVER_RE.search(text)
    if cov_m:
        cover_mm = _to_mm(float(cov_m.group("v")), cov_m.group("u"))

    return SectionGeometry(
        width_mm=width_mm,
        depth_mm=depth_mm,
        thickness_mm=thickness_mm,
        span_mm=span_mm,
        height_mm=height_mm,
        diameter_mm=diameter_mm,
        cover_mm=cover_mm,
    )
