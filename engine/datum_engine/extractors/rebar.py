from __future__ import annotations

import re

from datum_engine.schemas import MemberType, RebarGroup, ReinforcementSpec

# ASTM A615 / ACI 318 imperial bar numbers to nominal diameters (mm).
IMPERIAL_BAR_DIAMETERS_MM: dict[int, float] = {
    3: 9.525,
    4: 12.7,
    5: 15.875,
    6: 19.05,
    7: 22.225,
    8: 25.4,
    9: 28.65,
    10: 32.26,
    11: 35.81,
    14: 43.0,
    18: 57.33,
}

# Spaced metric bars: e.g., "T10-200 c/c", "R8@150", "2L-T10-200", "H12 @ 175"
_METRIC_SPACED_RE = re.compile(
    r"(?:(?P<legs>\d+)\s*L[\-\s]*)?"
    r"(?P<prefix>[TYHRØΦ])(?P<dia>\d{1,2})\s*(?:[-@]|at)\s*(?P<spacing>\d{2,4})"
    r"(?:\s*(?:mm)?\s*(?:c/c|crs|o\.?c\.?)?)?"
    r"(?:\s*\((?P<legs_paren>\d+)\s*legs?\))?",
    re.IGNORECASE,
)

# Spaced imperial bars: e.g., "#5 @ 8\"", "#4@6in", "#3 @ 150mm"
_IMPERIAL_SPACED_RE = re.compile(
    r"#(?P<bar_no>\d{1,2})\s*(?:@|at|-)\s*(?P<spacing>\d+(?:\.\d+)?)\s*(?P<unit>\"|in|mm)?",
    re.IGNORECASE,
)

# Count-based metric bars: e.g., "4T16", "2Y20", "3-H12", "6Ø16"
_METRIC_COUNT_RE = re.compile(
    r"(?<![A-Za-z0-9#])(?P<count>\d{1,2})\s*-?\s*(?P<prefix>[TYHRØΦ])(?P<dia>\d{1,2})(?![0-9\-@])",
    re.IGNORECASE,
)

# Count-based imperial bars: e.g., "4#5", "3-#8"
_IMPERIAL_COUNT_RE = re.compile(
    r"(?<![A-Za-z0-9])(?P<count>\d{1,2})\s*-?\s*#(?P<bar_no>\d{1,2})(?![0-9@])",
    re.IGNORECASE,
)

# As,req patterns: "As,req = 580 mm2", "As_req(bot): 620", "As req top = 340 mm²"
_AS_REQ_RE = re.compile(
    r"A[_\s,.]?s[_\s,.]?req(?:uired)?(?:\s*[\(\[]?\s*(?P<loc>top|bot(?:tom)?|total|main|vert(?:ical)?)\s*[\)\]]?)?"
    r"\s*[:=]\s*(?P<val>\d+(?:\.\d+)?)\s*(?:mm2|mm²|mm\^2)?",
    re.IGNORECASE,
)

_LAP_RE = re.compile(r"\blap(?:\s+length)?\s*[:=]?\s*(?P<val>\d+(?:\.\d+)?)\s*(?P<unit>mm|m)?", re.I)
_ANCHOR_RE = re.compile(
    r"\banch(?:orage)?(?:\s+length)?\s*[:=]?\s*(?P<val>\d+(?:\.\d+)?)\s*(?P<unit>mm|m)?", re.I
)


def parse_rebar_string(text: str) -> list[RebarGroup]:
    """Parse one or more rebar callouts (e.g. '2Y20+1Y16', 'T10-200 c/c', '#5 @ 8\"')."""
    groups: list[RebarGroup] = []
    consumed: list[tuple[int, int]] = []

    def _overlaps(start: int, end: int) -> bool:
        return any(not (end <= s or start >= e) for s, e in consumed)

    # 1. Spaced metric bars first (so 'T10-200' isn't partially matched by count regex)
    for m in _METRIC_SPACED_RE.finditer(text):
        if _overlaps(m.start(), m.end()):
            continue
        dia = float(m.group("dia"))
        spacing = float(m.group("spacing"))
        if not (6.0 <= dia <= 50.0 and 25.0 <= spacing <= 1000.0):
            continue
        legs_raw = m.group("legs") or m.group("legs_paren")
        legs = int(legs_raw) if legs_raw else 2
        groups.append(
            RebarGroup(
                raw_text=m.group(0).strip(),
                grade_prefix=m.group("prefix").upper(),
                diameter_mm=dia,
                spacing_mm=spacing,
                legs=legs,
            )
        )
        consumed.append((m.start(), m.end()))

    # 2. Spaced imperial bars
    for m in _IMPERIAL_SPACED_RE.finditer(text):
        if _overlaps(m.start(), m.end()):
            continue
        bar_no = int(m.group("bar_no"))
        dia = IMPERIAL_BAR_DIAMETERS_MM.get(bar_no)
        if dia is None:
            continue
        spacing_val = float(m.group("spacing"))
        unit = (m.group("unit") or '"').lower()
        spacing_mm = spacing_val if unit == "mm" else round(spacing_val * 25.4, 2)
        if not (25.0 <= spacing_mm <= 1000.0):
            continue
        groups.append(
            RebarGroup(
                raw_text=m.group(0).strip(),
                grade_prefix="#",
                diameter_mm=dia,
                spacing_mm=spacing_mm,
            )
        )
        consumed.append((m.start(), m.end()))

    # 3. Count-based metric bars
    for m in _METRIC_COUNT_RE.finditer(text):
        if _overlaps(m.start(), m.end()):
            continue
        count = int(m.group("count"))
        dia = float(m.group("dia"))
        if not (1 <= count <= 64 and 6.0 <= dia <= 50.0):
            continue
        groups.append(
            RebarGroup(
                raw_text=m.group(0).strip(),
                grade_prefix=m.group("prefix").upper(),
                diameter_mm=dia,
                bar_count=count,
            )
        )
        consumed.append((m.start(), m.end()))

    # 4. Count-based imperial bars
    for m in _IMPERIAL_COUNT_RE.finditer(text):
        if _overlaps(m.start(), m.end()):
            continue
        count = int(m.group("count"))
        bar_no = int(m.group("bar_no"))
        dia = IMPERIAL_BAR_DIAMETERS_MM.get(bar_no)
        if dia is None or not (1 <= count <= 64):
            continue
        groups.append(
            RebarGroup(
                raw_text=m.group(0).strip(),
                grade_prefix="#",
                diameter_mm=dia,
                bar_count=count,
            )
        )
        consumed.append((m.start(), m.end()))

    return groups


def _extract_labeled_segment(text: str, keywords: tuple[str, ...]) -> str | None:
    pattern = (
        r"(?:" + "|".join(keywords) + r")\s*[:=]?\s*"
        r"([^;\n,|]+)"
    )
    m = re.search(pattern, text, re.IGNORECASE)
    return m.group(1).strip() if m else None


def parse_reinforcement_spec(
    text: str, member_type: MemberType = MemberType.UNKNOWN
) -> ReinforcementSpec:
    """Parse structured top/bottom/vertical bars, links, and As,req from a text block."""
    spec = ReinforcementSpec()

    top_seg = _extract_labeled_segment(text, (r"\btop\b", r"\bt/b\b", r"\bupper\b"))
    bot_seg = _extract_labeled_segment(text, (r"\bbot(?:tom)?\b", r"\bbtm\b", r"\blower\b"))
    vert_seg = _extract_labeled_segment(text, (r"\bvert(?:ical)?\b", r"\bmain\b", r"\blong(?:itudinal)?\b"))
    link_seg = _extract_labeled_segment(text, (r"\blinks?\b", r"\bstirrups?\b", r"\bties?\b", r"\bshear\b"))

    if top_seg:
        spec.top_bars = [g for g in parse_rebar_string(top_seg) if g.bar_count is not None or member_type == MemberType.SLAB]
    if bot_seg:
        spec.bottom_bars = [g for g in parse_rebar_string(bot_seg) if g.bar_count is not None or member_type == MemberType.SLAB]
    if vert_seg:
        spec.vertical_bars = parse_rebar_string(vert_seg)
    if link_seg:
        parsed_links = [g for g in parse_rebar_string(link_seg) if g.spacing_mm is not None]
        if parsed_links:
            spec.links = parsed_links[0]

    # Fallback when callouts appear without explicit top/bot/links labels
    if not (spec.top_bars or spec.bottom_bars or spec.vertical_bars or spec.links):
        all_groups = parse_rebar_string(text)
        spaced = [g for g in all_groups if g.spacing_mm is not None]
        counted = [g for g in all_groups if g.bar_count is not None]
        if member_type == MemberType.COLUMN:
            spec.vertical_bars = counted
            if spaced:
                spec.links = spaced[0]
        elif member_type == MemberType.SLAB:
            if spaced:
                spec.bottom_bars = [spaced[0]]
                if len(spaced) > 1:
                    spec.top_bars = [spaced[1]]
        else:
            if counted:
                spec.bottom_bars = counted
            if spaced:
                spec.links = spaced[0]

    # Parse As,required values
    for m in _AS_REQ_RE.finditer(text):
        loc = (m.group("loc") or "").lower()
        val = float(m.group("val"))
        if loc == "top":
            spec.as_required_top_mm2 = val
        elif loc.startswith("bot"):
            spec.as_required_bottom_mm2 = val
        else:
            spec.as_required_total_mm2 = val

    lap_m = _LAP_RE.search(text)
    if lap_m:
        val = float(lap_m.group("val"))
        unit = (lap_m.group("unit") or "mm").lower()
        spec.lap_length_mm = round(val * 1000.0, 2) if unit == "m" else val

    anc_m = _ANCHOR_RE.search(text)
    if anc_m:
        val = float(anc_m.group("val"))
        unit = (anc_m.group("unit") or "mm").lower()
        spec.anchorage_length_mm = round(val * 1000.0, 2) if unit == "m" else val

    return spec
