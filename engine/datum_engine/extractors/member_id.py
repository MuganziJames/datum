from __future__ import annotations

import re

from datum_engine.schemas import MemberType

# Ordered from longest prefix to shortest so "PC" matches before "P" and "BM" before "B".
_PREFIX_MAP: list[tuple[str, str, MemberType]] = [
    (r"PILE\s*CAP|PC", "PC", MemberType.PILE_CAP),
    (r"STAIRCASE|STAIR|ST", "ST", MemberType.STAIRCASE),
    (r"FOOTING|FTG|PAD|BASE|F", "F", MemberType.FOOTING),
    (r"COLUMN|COL|C", "C", MemberType.COLUMN),
    (r"BEAM|BM|GB|TB|RB|FB|B", "B", MemberType.BEAM),
    (r"SLAB|SL|S", "S", MemberType.SLAB),
    (r"SHEAR\s*WALL|WALL|SW|RW|W", "W", MemberType.WALL),
]

# Pattern to normalize a standalone member label like "BM-12", "Beam 12A", "C-04", "SL 1".
_NORMALIZE_RE = re.compile(
    r"^\s*(?P<prefix>PILE\s*CAP|STAIRCASE|STAIR|FOOTING|SHEAR\s*WALL|COLUMN|BEAM|SLAB|WALL|"
    r"FTG|PAD|BASE|COL|PC|ST|BM|GB|TB|RB|FB|SL|SW|RW|[BCSWF])"
    r"[\s\-_.]*(?P<num>\d+[A-Za-z]?)\s*$",
    re.IGNORECASE,
)

# Inline finder for scanning text spans in drawings, calcs, and schedules.
_INLINE_MEMBER_RE = re.compile(
    r"(?<![A-Za-z0-9/])(?P<full>"
    r"(?:PILE\s*CAP|STAIRCASE|STAIR|FOOTING|SHEAR\s*WALL|COLUMN|BEAM|SLAB|WALL|"
    r"FTG|PAD|BASE|COL|PC|ST|BM|GB|TB|RB|FB|SL|SW|RW)"
    r"[\s\-_.]*\d+[A-Za-z]?"
    r"|"
    r"[BCSWF][\-_]?\d+[A-Za-z]?"
    r")(?![A-Za-z0-9/])",
    re.IGNORECASE,
)

# Concrete grades like C30, C25, C40 must NOT be mistaken for columns C30/C25/C40.
_CONCRETE_GRADE_RE = re.compile(r"^C(?:12|16|20|25|28|30|32|35|40|45|50|55|60|70|80|90)$", re.I)

_STOREY_RE = re.compile(
    r"\b(?P<storey>"
    r"(?:LEVEL|LVL|FLOOR|FLR|STOREY|STORY)\s*[A-Za-z0-9]+|"
    r"(?:GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|ROOF|BASEMENT|FOUNDATION)\s*(?:FLOOR|LEVEL|SLAB)?|"
    r"L\d+|GF|GFL|1F|2F|3F|4F|5F|RF|ROOF|FDN|B\d+"
    r")\b",
    re.IGNORECASE,
)

_GRID_RE = re.compile(
    r"\b(?:GRID|GL)\s*(?P<ref>[A-Z0-9]+(?:\s*[/\-]\s*[A-Z0-9]+(?:\s*[-–]\s*[A-Z0-9]+)?)?)",
    re.IGNORECASE,
)


def _canonical_prefix(raw_prefix: str) -> tuple[str, MemberType]:
    cleaned = re.sub(r"\s+", " ", raw_prefix.strip().upper())
    for pattern, canonical, mtype in _PREFIX_MAP:
        if re.fullmatch(pattern, cleaned, re.IGNORECASE):
            # Preserve transfer/ground beam distinctions as B for canonical linking
            return canonical, mtype
    return cleaned, MemberType.UNKNOWN


def normalize_member_id(raw: str) -> str:
    """Normalize variations like 'B-12', 'BM 12', 'Beam 012' into canonical 'B12'."""
    text = raw.strip()
    match = _NORMALIZE_RE.match(text)
    if not match:
        return re.sub(r"[\s\-_]+", "", text).upper()
    canonical_prefix, _ = _canonical_prefix(match.group("prefix"))
    num_raw = match.group("num").upper()
    # Strip leading zeros from numeric part: "04" -> "4", "012A" -> "12A"
    num_match = re.match(r"^0*(\d+)([A-Z]?)$", num_raw)
    if num_match:
        num_clean = f"{num_match.group(1)}{num_match.group(2)}"
    else:
        num_clean = num_raw
    return f"{canonical_prefix}{num_clean}"


def infer_member_type(label_or_id: str) -> MemberType:
    """Infer structural MemberType from a member label or canonical ID."""
    text = label_or_id.strip()
    match = _NORMALIZE_RE.match(text)
    if match:
        _, mtype = _canonical_prefix(match.group("prefix"))
        return mtype
    upper = text.upper()
    if any(k in upper for k in ("PILE CAP", "PILECAP")):
        return MemberType.PILE_CAP
    if any(k in upper for k in ("FOOTING", "PAD", "BASE")):
        return MemberType.FOOTING
    if "COLUMN" in upper or "COL" in upper:
        return MemberType.COLUMN
    if "BEAM" in upper:
        return MemberType.BEAM
    if "SLAB" in upper:
        return MemberType.SLAB
    if "WALL" in upper:
        return MemberType.WALL
    if "STAIR" in upper:
        return MemberType.STAIRCASE
    return MemberType.UNKNOWN


def extract_member_ids(text: str) -> list[tuple[str, str, MemberType]]:
    """Extract all (raw_label, canonical_id, member_type) tuples from a text snippet."""
    results: list[tuple[str, str, MemberType]] = []
    seen_spans: set[tuple[int, int]] = set()
    for match in _INLINE_MEMBER_RE.finditer(text):
        raw = match.group("full").strip()
        start, end = match.span()
        # Skip concrete grade tokens like "C30/37" or "C30" preceded by grade/concrete context
        after = text[end : end + 4]
        before = text[max(0, start - 15) : start].lower()
        if _CONCRETE_GRADE_RE.match(raw.replace("-", "").replace("_", "")):
            if after.startswith("/") or any(
                kw in before for kw in ("grade", "concrete", "conc", "fck", "fcu", "class")
            ):
                continue
        # Skip exposure classes like XC1, XS2, etc. (already excluded by negative lookbehind)
        canonical = normalize_member_id(raw)
        mtype = infer_member_type(raw)
        if mtype == MemberType.UNKNOWN:
            continue
        if (start, end) not in seen_spans:
            seen_spans.add((start, end))
            results.append((raw, canonical, mtype))
    return results


def extract_storey(text: str) -> str | None:
    """Extract and normalize storey label (e.g. 'Level 2' -> 'L2', 'Ground Floor' -> 'GF')."""
    match = _STOREY_RE.search(text)
    if not match:
        return None
    raw = re.sub(r"\s+", " ", match.group("storey").strip().upper())
    if raw.startswith(("GROUND", "GF", "GFL")):
        return "GF"
    if raw.startswith(("FOUNDATION", "FDN")):
        return "FDN"
    if raw.startswith(("ROOF", "RF")):
        return "ROOF"
    if raw.startswith("FIRST") or raw == "1F":
        return "L1"
    if raw.startswith("SECOND") or raw == "2F":
        return "L2"
    if raw.startswith("THIRD") or raw == "3F":
        return "L3"
    if raw.startswith("FOURTH") or raw == "4F":
        return "L4"
    if raw.startswith("FIFTH") or raw == "5F":
        return "L5"
    lvl_match = re.match(r"^(?:LEVEL|LVL|FLOOR|FLR|STOREY|STORY)\s*(\d+)$", raw)
    if lvl_match:
        return f"L{lvl_match.group(1)}"
    if re.fullmatch(r"L\d+", raw):
        return raw
    if raw.startswith("BASEMENT"):
        b_match = re.search(r"(\d+)", raw)
        return f"B{b_match.group(1)}" if b_match else "B1"
    return raw


def extract_grid_ref(text: str) -> str | None:
    """Extract grid reference like 'Grid A/3' -> 'A/3'."""
    match = _GRID_RE.search(text)
    if not match:
        return None
    return re.sub(r"\s+", "", match.group("ref").upper())
