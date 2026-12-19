from __future__ import annotations

import csv
import re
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
    RebarGroup,
    ReinforcementSpec,
    SectionGeometry,
    SourcePointer,
)

# BS 8666 / ISO 3766 closed link / stirrup shape codes
_LINK_SHAPE_CODES = {"51", "52", "61", "63", "67", "77"}


def _norm_header(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip().lower().replace("_", " ").replace("-", " "))


def _as_float(val: object) -> float | None:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        return float(val)
    cleaned = (
        str(val)
        .strip()
        .lower()
        .replace("mm2", "")
        .replace("mm²", "")
        .replace("mm", "")
        .replace(",", "")
        .strip()
    )
    try:
        return float(cleaned)
    except ValueError:
        return None


def _as_int(val: object) -> int | None:
    f = _as_float(val)
    if f is None:
        return None
    return int(round(f))


def _map_columns(headers: list[str]) -> dict[str, int]:
    """Map spreadsheet headers supporting both member schedules and BS 8666 row-per-bar-mark BBS."""
    col_idx: dict[str, int] = {}

    # Pass 1: Identify explicit structural member columns first so "Bar_Mark" never shadows "Member_ID"
    for i, h in enumerate(headers):
        if any(bad in h for bad in ("bar mark", "barmark", "shape", "cut length", "total bar")):
            continue
        if any(k in h for k in ("member", "element", "beam", "column", "slab", "footing")):
            col_idx.setdefault("member", i)

    # Pass 2: Fallback member identifier column (excluding bar/row/item numbers)
    if "member" not in col_idx:
        for i, h in enumerate(headers):
            if any(
                bad in h
                for bad in ("bar", "shape", "row", "item", "line", "page", "sheet", "qty", "no")
            ):
                continue
            if h in ("id", "mark", "ref", "tag", "label") or any(
                k in h for k in ("member", "mark", "ref", "tag")
            ):
                col_idx.setdefault("member", i)

    for i, h in enumerate(headers):
        if i == col_idx.get("member"):
            continue
        if "bar mark" in h or h == "barmark":
            col_idx.setdefault("bar_mark", i)
        elif "type" in h and "bar" not in h:
            col_idx.setdefault("type", i)
        elif any(k in h for k in ("storey", "story", "level", "floor")):
            col_idx.setdefault("storey", i)
        elif "grid" in h:
            col_idx.setdefault("grid", i)
        elif any(k in h for k in ("location", "position", "zone", "layer", "face")) or h == "pos":
            col_idx.setdefault("location", i)
        elif any(k in h for k in ("callout", "rebar", "reinforcement", "bar desc")) or h == "bars":
            col_idx.setdefault("callout", i)
        elif any(k in h for k in ("dia", "bar size", "phi")) or h in ("size mm", "d mm"):
            col_idx.setdefault("dia", i)
        elif any(
            k in h
            for k in ("total bar", "no of bar", "num bar", "number of bar", "bar count", "qty")
        ) or h in ("no", "nos", "count"):
            col_idx.setdefault("bar_count", i)
        elif any(k in h for k in ("spacing", "pitch", "c/c", "crs")):
            col_idx.setdefault("spacing", i)
        elif any(k in h for k in ("cut length", "bar length")) or h == "length":
            col_idx.setdefault("cut_length", i)
        elif "shape" in h:
            col_idx.setdefault("shape_code", i)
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
        elif ("bot" in h or "btm" in h) and (
            "bar" in h or "rebar" in h or "steel" in h or h in ("bot", "bottom")
        ):
            col_idx.setdefault("bottom", i)
        elif any(k in h for k in ("vert", "main", "long")):
            col_idx.setdefault("vertical", i)
        elif any(k in h for k in ("link", "stirrup", "tie", "shear")):
            col_idx.setdefault("links", i)
        elif "as req" in h or "as,req" in h or ("req" in h and "as" in h):
            if "top" in h:
                col_idx.setdefault("as_req_top", i)
            elif "bot" in h:
                col_idx.setdefault("as_req_bot", i)
            else:
                col_idx.setdefault("as_req_total", i)
        elif any(k in h for k in ("concrete", "fck", "fcu")):
            col_idx.setdefault("concrete", i)
        elif h == "grade" or "material" in h:
            col_idx.setdefault("grade", i)
        elif any(k in h for k in ("steel", "fyk", "fy")):
            col_idx.setdefault("steel", i)
        elif "exposure" in h:
            col_idx.setdefault("exposure", i)
        elif "note" in h or "remark" in h:
            col_idx.setdefault("notes", i)

    return col_idx


def _grade_prefix_from_text(grade_str: str) -> str:
    upper = grade_str.upper()
    if upper.startswith("R") or "250" in upper:
        return "R"
    if upper.startswith("Y"):
        return "Y"
    if upper.startswith("H"):
        return "H"
    return "T"


def _merge_material(target: MaterialSpec, incoming: MaterialSpec) -> MaterialSpec:
    return MaterialSpec(
        concrete_grade=target.concrete_grade or incoming.concrete_grade,
        fck_mpa=target.fck_mpa or incoming.fck_mpa,
        fcu_mpa=target.fcu_mpa or incoming.fcu_mpa,
        fyk_mpa=target.fyk_mpa or incoming.fyk_mpa,
        exposure_class=target.exposure_class or incoming.exposure_class,
        support_condition=(
            target.support_condition
            if target.support_condition != "unknown"
            else incoming.support_condition
        ),
    )


def _merge_geometry(target: SectionGeometry, incoming: SectionGeometry) -> SectionGeometry:
    return SectionGeometry(
        width_mm=target.width_mm if target.width_mm is not None else incoming.width_mm,
        depth_mm=target.depth_mm if target.depth_mm is not None else incoming.depth_mm,
        thickness_mm=target.thickness_mm if target.thickness_mm is not None else incoming.thickness_mm,
        span_mm=target.span_mm if target.span_mm is not None else incoming.span_mm,
        height_mm=target.height_mm if target.height_mm is not None else incoming.height_mm,
        diameter_mm=target.diameter_mm if target.diameter_mm is not None else incoming.diameter_mm,
        cover_mm=target.cover_mm if target.cover_mm is not None else incoming.cover_mm,
    )


def _format_row_ref(sheet_name: str, row_nums: list[int]) -> str:
    if len(row_nums) == 1:
        return f"{sheet_name}!A{row_nums[0]}"
    if row_nums == list(range(row_nums[0], row_nums[-1] + 1)):
        return f"{sheet_name}!A{row_nums[0]}:A{row_nums[-1]}"
    joined = ",".join(str(r) for r in row_nums[:4])
    suffix = "..." if len(row_nums) > 4 else ""
    return f"{sheet_name}!Rows {joined}{suffix}"


def _parse_rows(
    rows: list[list[object]],
    *,
    sheet_name: str,
    document_id: str,
    filename: str,
    doc_role: DocumentRole,
) -> tuple[list[MemberAssertion], list[dict[str, object]]]:
    if len(rows) < 2:
        return [], []

    headers = [_norm_header(c) for c in rows[0]]
    col_idx = _map_columns(headers)
    if "member" not in col_idx:
        return [], []

    grouped_order: list[str] = []
    grouped: dict[str, dict[str, object]] = {}
    span_records: list[dict[str, object]] = []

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

        canonical_key = normalize_member_id(raw_member)

        type_str = str(_cell("type") or "")
        mtype = infer_member_type(type_str or raw_member)
        if mtype == MemberType.UNKNOWN:
            mtype = infer_member_type(canonical_key)

        storey_raw = str(_cell("storey") or "").strip()
        storey = extract_storey(storey_raw) or (storey_raw.upper() if storey_raw else None)
        grid_raw = str(_cell("grid") or "").strip()
        grid_ref = extract_grid_ref(grid_raw) or (grid_raw.upper() if grid_raw else None)

        geom = SectionGeometry()
        size_raw = str(_cell("size") or "").strip()
        if size_raw:
            geom = parse_geometry(size_raw, member_type=mtype)

        w = _as_float(_cell("width"))
        d = _as_float(_cell("depth"))
        thk = _as_float(_cell("thickness"))
        span = _as_float(_cell("span"))
        height = _as_float(_cell("height"))
        cover = _as_float(_cell("cover"))
        if w is not None and w > 0:
            geom.width_mm = w
        if d is not None and d > 0:
            geom.depth_mm = d
        if thk is not None and thk > 0:
            geom.thickness_mm = thk
        if span is not None and span > 0:
            geom.span_mm = span * 1000.0 if span <= 30.0 else span
        if height is not None and height > 0:
            geom.height_mm = height * 1000.0 if height <= 20.0 else height
        if cover is not None and cover >= 0:
            geom.cover_mm = cover

        # Wide-table rebar columns
        top_bars: list[RebarGroup] = []
        bottom_bars: list[RebarGroup] = []
        vertical_bars: list[RebarGroup] = []
        links_group: RebarGroup | None = None

        top_str = str(_cell("top") or "").strip()
        bot_str = str(_cell("bottom") or "").strip()
        vert_str = str(_cell("vertical") or "").strip()
        link_str = str(_cell("links") or "").strip()
        if top_str:
            top_bars.extend(parse_rebar_string(top_str))
        if bot_str:
            bottom_bars.extend(parse_rebar_string(bot_str))
        if vert_str:
            vertical_bars.extend(parse_rebar_string(vert_str))
        if link_str:
            parsed_links = [g for g in parse_rebar_string(link_str) if g.spacing_mm is not None]
            if parsed_links:
                links_group = parsed_links[0]

        # Row-per-bar-mark BBS columns (Location + Rebar_Callout OR Dia_mm + Total_Bars / Spacing)
        loc_str = str(_cell("location") or "").strip().lower()
        callout_str = str(_cell("callout") or "").strip()
        shape_str = str(_cell("shape_code") or "").strip().zfill(2) if _cell("shape_code") not in (None, "") else ""
        dia_val = _as_float(_cell("dia"))
        cnt_val = _as_int(_cell("bar_count"))
        spc_val = _as_float(_cell("spacing"))
        cut_len_val = _as_float(_cell("cut_length"))
        grade_raw = str(_cell("grade") or _cell("steel") or "").strip()

        row_groups: list[RebarGroup] = []
        if callout_str:
            row_groups = parse_rebar_string(callout_str)
        if not row_groups and dia_val and 6.0 <= dia_val <= 60.0:
            prefix = _grade_prefix_from_text(grade_raw)
            if spc_val and spc_val > 0:
                row_groups = [
                    RebarGroup(
                        raw_text=f"{prefix}{int(dia_val)}-{int(spc_val)}",
                        grade_prefix=prefix,
                        diameter_mm=dia_val,
                        spacing_mm=spc_val,
                    )
                ]
            elif cnt_val and cnt_val >= 1:
                row_groups = [
                    RebarGroup(
                        raw_text=f"{cnt_val}{prefix}{int(dia_val)}",
                        grade_prefix=prefix,
                        diameter_mm=dia_val,
                        bar_count=cnt_val,
                    )
                ]

        if row_groups:
            is_link_loc = (
                any(k in loc_str for k in ("link", "stirrup", "tie", "shear"))
                or shape_str in _LINK_SHAPE_CODES
            )
            if is_link_loc:
                spaced = [g for g in row_groups if g.spacing_mm is not None]
                if spaced:
                    links_group = spaced[0]
            elif any(k in loc_str for k in ("both", "t&b", "t & b", "ef", "each face")):
                top_bars.extend(row_groups)
                bottom_bars.extend(row_groups)
            elif any(k in loc_str for k in ("top", "upper")):
                top_bars.extend(row_groups)
            elif any(k in loc_str for k in ("vert", "main", "col")) or mtype == MemberType.COLUMN:
                vertical_bars.extend(row_groups)
            elif any(k in loc_str for k in ("bot", "btm", "lower")) or mtype in (
                MemberType.BEAM,
                MemberType.SLAB,
                MemberType.FOOTING,
            ):
                bottom_bars.extend(row_groups)
            else:
                spaced = [g for g in row_groups if g.spacing_mm is not None]
                counted = [g for g in row_groups if g.bar_count is not None]
                if mtype == MemberType.SLAB and spaced:
                    bottom_bars.extend(spaced)
                else:
                    if counted:
                        bottom_bars.extend(counted)
                    if spaced and links_group is None:
                        links_group = spaced[0]

        mat_text = " ".join(
            str(x)
            for x in (_cell("concrete"), _cell("grade"), _cell("steel"), _cell("exposure"))
            if x not in (None, "")
        )
        material = parse_material_spec(mat_text) if mat_text else MaterialSpec()

        note_items: list[str] = []
        note_text = str(_cell("notes") or "").strip()
        if note_text:
            note_items.append(note_text)
        if cut_len_val and cut_len_val > 0:
            mark_lbl = str(_cell("bar_mark") or row_num).strip()
            note_items.append(f"cut_length_mm={int(round(cut_len_val))} (mark {mark_lbl})")

        snippet = " | ".join(
            f"{headers[i]}={row[i]}"
            for i in range(min(len(headers), len(row)))
            if row[i] not in (None, "")
        )
        span_records.append(
            {
                "text": snippet[:180],
                "bbox": [36.0, float(80 + len(span_records) * 18), 550.0, float(94 + len(span_records) * 18)],
                "extraction_mode": ExtractionMode.SPREADSHEET.value,
                "confidence": 1.0,
            }
        )

        if canonical_key not in grouped:
            grouped_order.append(canonical_key)
            grouped[canonical_key] = {
                "raw_member_label": raw_member,
                "inferred_type": mtype,
                "storey": storey,
                "grid_ref": grid_ref,
                "geometry": geom,
                "top_bars": list(top_bars),
                "bottom_bars": list(bottom_bars),
                "vertical_bars": list(vertical_bars),
                "links": links_group,
                "as_req_top": _as_float(_cell("as_req_top")),
                "as_req_bot": _as_float(_cell("as_req_bot")),
                "as_req_total": _as_float(_cell("as_req_total")),
                "material": material,
                "notes": list(note_items),
                "row_nums": [row_num],
                "snippets": [snippet],
            }
        else:
            entry = grouped[canonical_key]
            if entry["inferred_type"] == MemberType.UNKNOWN and mtype != MemberType.UNKNOWN:
                entry["inferred_type"] = mtype
            if entry["storey"] is None and storey is not None:
                entry["storey"] = storey
            if entry["grid_ref"] is None and grid_ref is not None:
                entry["grid_ref"] = grid_ref
            entry["geometry"] = _merge_geometry(entry["geometry"], geom)  # type: ignore[arg-type]
            entry["top_bars"].extend(top_bars)  # type: ignore[attr-defined]
            entry["bottom_bars"].extend(bottom_bars)  # type: ignore[attr-defined]
            entry["vertical_bars"].extend(vertical_bars)  # type: ignore[attr-defined]
            if entry["links"] is None and links_group is not None:
                entry["links"] = links_group
            if entry["as_req_top"] is None:
                entry["as_req_top"] = _as_float(_cell("as_req_top"))
            if entry["as_req_bot"] is None:
                entry["as_req_bot"] = _as_float(_cell("as_req_bot"))
            if entry["as_req_total"] is None:
                entry["as_req_total"] = _as_float(_cell("as_req_total"))
            entry["material"] = _merge_material(entry["material"], material)  # type: ignore[arg-type]
            entry["notes"].extend(note_items)  # type: ignore[attr-defined]
            entry["row_nums"].append(row_num)  # type: ignore[attr-defined]
            entry["snippets"].append(snippet)  # type: ignore[attr-defined]

    assertions: list[MemberAssertion] = []
    for key in grouped_order:
        entry = grouped[key]
        rebar = ReinforcementSpec(
            top_bars=entry["top_bars"],  # type: ignore[arg-type]
            bottom_bars=entry["bottom_bars"],  # type: ignore[arg-type]
            vertical_bars=entry["vertical_bars"],  # type: ignore[arg-type]
            links=entry["links"],  # type: ignore[arg-type]
            as_required_top_mm2=entry["as_req_top"],  # type: ignore[arg-type]
            as_required_bottom_mm2=entry["as_req_bot"],  # type: ignore[arg-type]
            as_required_total_mm2=entry["as_req_total"],  # type: ignore[arg-type]
        )
        row_nums: list[int] = entry["row_nums"]  # type: ignore[assignment]
        combined_snippet = " ; ".join(entry["snippets"])[:400]  # type: ignore[arg-type]
        assertions.append(
            MemberAssertion(
                assertion_id=str(uuid.uuid4()),
                raw_member_label=str(entry["raw_member_label"]),
                inferred_type=entry["inferred_type"],  # type: ignore[arg-type]
                storey=entry["storey"],  # type: ignore[arg-type]
                grid_ref=entry["grid_ref"],  # type: ignore[arg-type]
                geometry=entry["geometry"],  # type: ignore[arg-type]
                reinforcement=rebar,
                material=entry["material"],  # type: ignore[arg-type]
                notes=entry["notes"],  # type: ignore[arg-type]
                source=SourcePointer(
                    document_id=document_id,
                    filename=filename,
                    doc_role=doc_role,
                    page=1,
                    bbox=None,
                    sheet_ref=_format_row_ref(sheet_name, row_nums),
                    raw_snippet=combined_snippet,
                    extraction_mode=ExtractionMode.SPREADSHEET,
                    confidence=1.0,
                ),
            )
        )
    return assertions, span_records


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
        page_spans: dict[int, list[dict[str, object]]] = {}

        if ext == ".csv":
            with file_path.open("r", encoding="utf-8-sig", newline="") as f:
                rows = [list(r) for r in csv.reader(f)]
            parsed_assertions, spans = _parse_rows(
                rows,
                sheet_name="CSV",
                document_id=document_id,
                filename=file_path.name,
                doc_role=doc_role,
            )
            assertions.extend(parsed_assertions)
            if spans:
                page_spans[1] = spans
            page_count = 1
        else:
            wb = openpyxl.load_workbook(str(file_path), data_only=True)
            try:
                page_count = max(1, len(wb.sheetnames))
                for idx, sname in enumerate(wb.sheetnames, start=1):
                    ws = wb[sname]
                    rows = [list(r) for r in ws.iter_rows(values_only=True)]
                    parsed_assertions, spans = _parse_rows(
                        rows,
                        sheet_name=sname,
                        document_id=document_id,
                        filename=file_path.name,
                        doc_role=doc_role,
                    )
                    assertions.extend(parsed_assertions)
                    if spans:
                        page_spans[idx] = spans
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
        return ParsedDocumentResult(meta=meta, assertions=assertions, page_spans=page_spans)
