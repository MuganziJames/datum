from __future__ import annotations

import csv
import uuid
from pathlib import Path

import openpyxl

from datum_engine.extractors import (
    extract_grid_ref,
    extract_storey,
    infer_member_type,
    normalize_member_id,
    parse_geometry,
    parse_material_spec,
    parse_rebar_string,
)
from datum_engine.parsers.base import ParsedDocumentResult, compute_sha256
from datum_engine.schemas import (
    DocumentMeta,
    DocumentRole,
    ExtractionMode,
    MaterialSpec,
    MemberAssertion,
    MemberType,
    ReinforcementSpec,
    SectionGeometry,
    SourcePointer,
)


def _norm_header(value: object) -> str:
    return str(value or "").strip().lower().replace("_", " ").replace("-", " ")


def _as_float(val: object) -> float | None:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        return float(val)
    cleaned = str(val).strip().lower().replace("mm2", "").replace("mm²", "").replace("mm", "").strip()
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_rows(
    rows: list[list[object]],
    *,
    sheet_name: str,
    document_id: str,
    filename: str,
    doc_role: DocumentRole,
) -> list[MemberAssertion]:
    if len(rows) < 2:
        return []

    headers = [_norm_header(c) for c in rows[0]]
    col_idx: dict[str, int] = {}
    for i, h in enumerate(headers):
        if any(k in h for k in ("member", "mark", "ref", "id", "tag", "element")):
            col_idx.setdefault("member", i)
        elif "type" in h:
            col_idx.setdefault("type", i)
        elif any(k in h for k in ("storey", "story", "level", "floor")):
            col_idx.setdefault("storey", i)
        elif "grid" in h:
            col_idx.setdefault("grid", i)
        elif any(k in h for k in ("size", "section", "dim")):
            col_idx.setdefault("size", i)
        elif any(k in h for k in ("width", "bw")):
            col_idx.setdefault("width", i)
        elif any(k in h for k in ("depth", "height h")):
            col_idx.setdefault("depth", i)
        elif "thick" in h or h == "thk":
            col_idx.setdefault("thickness", i)
        elif "span" in h:
            col_idx.setdefault("span", i)
        elif "height" in h:
            col_idx.setdefault("height", i)
        elif "cover" in h:
            col_idx.setdefault("cover", i)
        elif "top" in h and ("bar" in h or "rebar" in h or "steel" in h or h == "top"):
            col_idx.setdefault("top", i)
        elif ("bot" in h or "btm" in h) and ("bar" in h or "rebar" in h or "steel" in h or h in ("bot", "bottom")):
            col_idx.setdefault("bottom", i)
        elif any(k in h for k in ("vert", "main", "long")):
            col_idx.setdefault("vertical", i)
        elif any(k in h for k in ("link", "stirrup", "tie", "shear")):
            col_idx.setdefault("links", i)
        elif "as req" in h or "as,req" in h or "req" in h and "as" in h:
            if "top" in h:
                col_idx.setdefault("as_req_top", i)
            elif "bot" in h:
                col_idx.setdefault("as_req_bot", i)
            else:
                col_idx.setdefault("as_req_total", i)
        elif any(k in h for k in ("concrete", "grade", "fck", "fcu")):
            col_idx.setdefault("concrete", i)
        elif any(k in h for k in ("steel", "fyk", "fy")):
            col_idx.setdefault("steel", i)
        elif "exposure" in h:
            col_idx.setdefault("exposure", i)
        elif "note" in h or "remark" in h:
            col_idx.setdefault("notes", i)

    if "member" not in col_idx:
        return []

    assertions: list[MemberAssertion] = []
    for row_num, row in enumerate(rows[1:], start=2):
        if col_idx["member"] >= len(row):
            continue
        raw_member = str(row[col_idx["member"]] or "").strip()
        if not raw_member:
            continue

        def _cell(key: str) -> object:
            idx = col_idx.get(key)
            if idx is None or idx >= len(row):
                return None
            return row[idx]

        type_str = str(_cell("type") or "")
        mtype = infer_member_type(type_str or raw_member)
        if mtype == MemberType.UNKNOWN:
            mtype = infer_member_type(normalize_member_id(raw_member))

        storey_raw = str(_cell("storey") or "")
        storey = extract_storey(storey_raw) or (storey_raw.upper() if storey_raw else None)
        grid_raw = str(_cell("grid") or "")
        grid_ref = extract_grid_ref(grid_raw) or (grid_raw.upper() if grid_raw else None)

        geom = SectionGeometry()
        size_raw = str(_cell("size") or "")
        if size_raw:
            geom = parse_geometry(size_raw, member_type=mtype)

        w = _as_float(_cell("width"))
        d = _as_float(_cell("depth"))
        thk = _as_float(_cell("thickness"))
        span = _as_float(_cell("span"))
        height = _as_float(_cell("height"))
        cover = _as_float(_cell("cover"))
        if w is not None:
            geom.width_mm = w
        if d is not None:
            geom.depth_mm = d
        if thk is not None:
            geom.thickness_mm = thk
        if span is not None:
            geom.span_mm = span * 1000.0 if span <= 30.0 else span
        if height is not None:
            geom.height_mm = height * 1000.0 if height <= 20.0 else height
        if cover is not None:
            geom.cover_mm = cover

        rebar = ReinforcementSpec()
        top_str = str(_cell("top") or "").strip()
        bot_str = str(_cell("bottom") or "").strip()
        vert_str = str(_cell("vertical") or "").strip()
        link_str = str(_cell("links") or "").strip()
        if top_str:
            rebar.top_bars = parse_rebar_string(top_str)
        if bot_str:
            rebar.bottom_bars = parse_rebar_string(bot_str)
        if vert_str:
            rebar.vertical_bars = parse_rebar_string(vert_str)
        if link_str:
            parsed_links = [g for g in parse_rebar_string(link_str) if g.spacing_mm is not None]
            if parsed_links:
                rebar.links = parsed_links[0]

        rebar.as_required_top_mm2 = _as_float(_cell("as_req_top"))
        rebar.as_required_bottom_mm2 = _as_float(_cell("as_req_bot"))
        rebar.as_required_total_mm2 = _as_float(_cell("as_req_total"))

        mat_text = " ".join(
            str(x) for x in (_cell("concrete"), _cell("steel"), _cell("exposure")) if x
        )
        material = parse_material_spec(mat_text) if mat_text else MaterialSpec()

        note_text = str(_cell("notes") or "").strip()
        notes = [note_text] if note_text else []

        snippet = " | ".join(f"{headers[i]}={row[i]}" for i in range(min(len(headers), len(row))) if row[i] not in (None, ""))
        assertions.append(
            MemberAssertion(
                assertion_id=str(uuid.uuid4()),
                raw_member_label=raw_member,
                inferred_type=mtype,
                storey=storey,
                grid_ref=grid_ref,
                geometry=geom,
                reinforcement=rebar,
                material=material,
                notes=notes,
                source=SourcePointer(
                    document_id=document_id,
                    filename=filename,
                    doc_role=doc_role,
                    page=1,
                    bbox=None,
                    sheet_ref=f"{sheet_name}!A{row_num}",
                    raw_snippet=snippet[:400],
                    extraction_mode=ExtractionMode.SPREADSHEET,
                    confidence=1.0,
                ),
            )
        )
    return assertions


class ExcelParser:
    """Parses .xlsx and .csv bar bending schedules (BBS), member schedules, and BOQs."""

    def parse(
        self,
        file_path: Path,
        document_id: str,
        doc_role: DocumentRole,
    ) -> ParsedDocumentResult:
        sha = compute_sha256(file_path)
        ext = file_path.suffix.lower()
        assertions: list[MemberAssertion] = []

        if ext == ".csv":
            with file_path.open("r", encoding="utf-8-sig", newline="") as f:
                rows = [list(r) for r in csv.reader(f)]
            assertions.extend(
                _parse_rows(
                    rows,
                    sheet_name="CSV",
                    document_id=document_id,
                    filename=file_path.name,
                    doc_role=doc_role,
                )
            )
            page_count = 1
        else:
            wb = openpyxl.load_workbook(str(file_path), data_only=True)
            try:
                page_count = max(1, len(wb.sheetnames))
                for sname in wb.sheetnames:
                    ws = wb[sname]
                    rows = [list(r) for r in ws.iter_rows(values_only=True)]
                    assertions.extend(
                        _parse_rows(
                            rows,
                            sheet_name=sname,
                            document_id=document_id,
                            filename=file_path.name,
                            doc_role=doc_role,
                        )
                    )
            finally:
                wb.close()

        meta = DocumentMeta(
            document_id=document_id,
            filename=file_path.name,
            file_ext=ext or ".xlsx",
            sha256=sha,
            doc_role=doc_role,
            page_count=page_count,
        )
        return ParsedDocumentResult(meta=meta, assertions=assertions)
