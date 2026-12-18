from __future__ import annotations

import re

import networkx as nx

from datum_engine.graph.resolver import resolve_members
from datum_engine.parsers.base import ParsedDocumentResult
from datum_engine.schemas import (
    BuildingGraph,
    CanonicalMember,
    DesignCode,
    LoadPathEdge,
    MaterialSpec,
    MemberAssertion,
    MemberType,
)


def _storey_rank(storey: str) -> tuple[int, int, str]:
    s = storey.strip().upper()
    if s.startswith("B") and s[1:].isdigit():
        return (0, -int(s[1:]), s)
    if s in ("FDN", "FOUNDATION", "BASE"):
        return (1, 0, s)
    if s in ("GF", "GFL", "GROUND", "L0"):
        return (2, 0, s)
    m = re.fullmatch(r"L(\d+)", s)
    if m:
        return (3, int(m.group(1)), s)
    if s in ("ROOF", "RF"):
        return (4, 0, s)
    return (5, 0, s)


def order_storeys(storeys: set[str]) -> list[str]:
    """Return storeys ordered strictly bottom-to-top."""
    return sorted(storeys, key=_storey_rank)


def _merge_defaults(parsed_docs: list[ParsedDocumentResult]) -> MaterialSpec:
    merged = MaterialSpec()
    for doc in parsed_docs:
        d = doc.general_defaults
        if merged.concrete_grade is None and d.concrete_grade is not None:
            merged.concrete_grade = d.concrete_grade
        if merged.fck_mpa is None and d.fck_mpa is not None:
            merged.fck_mpa = d.fck_mpa
        if merged.fcu_mpa is None and d.fcu_mpa is not None:
            merged.fcu_mpa = d.fcu_mpa
        if merged.fyk_mpa is None and d.fyk_mpa is not None:
            merged.fyk_mpa = d.fyk_mpa
        if merged.exposure_class is None and d.exposure_class is not None:
            merged.exposure_class = d.exposure_class
    return merged


def _infer_load_path_edges(
    members: dict[str, CanonicalMember],
    storeys_ordered: list[str],
) -> list[LoadPathEdge]:
    edges: list[LoadPathEdge] = []
    storey_idx = {s: i for i, s in enumerate(storeys_ordered)}

    # Index columns by (grid_ref, storey) and footings by grid_ref
    columns_by_grid: dict[str, list[CanonicalMember]] = {}
    footings_by_grid: dict[str, CanonicalMember] = {}
    beams_by_storey: dict[str, list[CanonicalMember]] = {}

    for m in members.values():
        if m.member_type == MemberType.COLUMN and m.grid_ref:
            columns_by_grid.setdefault(m.grid_ref, []).append(m)
        elif m.member_type in (MemberType.FOOTING, MemberType.PILE_CAP) and m.grid_ref:
            footings_by_grid[m.grid_ref] = m
        elif m.member_type == MemberType.BEAM and m.storey:
            beams_by_storey.setdefault(m.storey, []).append(m)

    # Connect stacked columns at the same grid from upper storey down to lower storey
    for grid, cols in columns_by_grid.items():
        cols_sorted = sorted(
            cols,
            key=lambda c: storey_idx.get(c.storey or "", 999),
            reverse=True,  # Top-to-bottom
        )
        for upper, lower in zip(cols_sorted, cols_sorted[1:]):
            if upper.member_id == lower.member_id:
                continue
            has_crank = any(
                "crank" in n.lower() or "transfer" in n.lower()
                for a in (*upper.assertions, *lower.assertions)
                for n in a.notes
            )
            edges.append(
                LoadPathEdge(
                    from_member_id=upper.member_id,
                    to_member_id=lower.member_id,
                    relation="continues_down_to",
                    storey_from=upper.storey,
                    storey_to=lower.storey,
                    has_crank_detail=has_crank,
                )
            )
        # Lowest column to footing at same grid
        if cols_sorted and grid in footings_by_grid:
            lowest = cols_sorted[-1]
            ftg = footings_by_grid[grid]
            edges.append(
                LoadPathEdge(
                    from_member_id=lowest.member_id,
                    to_member_id=ftg.member_id,
                    relation="supported_by",
                    storey_from=lowest.storey,
                    storey_to=ftg.storey or "FDN",
                )
            )

    # Connect slabs to beams on the same storey
    for m in members.values():
        if m.member_type == MemberType.SLAB and m.storey and m.storey in beams_by_storey:
            for beam in beams_by_storey[m.storey][:3]:
                edges.append(
                    LoadPathEdge(
                        from_member_id=m.member_id,
                        to_member_id=beam.member_id,
                        relation="supported_by",
                        storey_from=m.storey,
                        storey_to=beam.storey,
                    )
                )

    return edges


def build_building_graph(
    *,
    project_id: str,
    revision_id: str,
    revision_label: str,
    design_code: DesignCode,
    parsed_docs: list[ParsedDocumentResult],
    alias_overrides: dict[str, str] | None = None,
) -> tuple[BuildingGraph, nx.DiGraph]:
    """Assemble the canonical BuildingGraph and companion NetworkX DiGraph."""
    all_assertions: list[MemberAssertion] = []
    docs_meta = []
    for pdoc in parsed_docs:
        docs_meta.append(pdoc.meta)
        all_assertions.extend(pdoc.assertions)

    members = resolve_members(all_assertions, alias_overrides=alias_overrides)
    storey_set = {m.storey for m in members.values() if m.storey}
    storeys_ordered = order_storeys(storey_set)
    load_path_edges = _infer_load_path_edges(members, storeys_ordered)
    defaults = _merge_defaults(parsed_docs)

    graph = BuildingGraph(
        project_id=project_id,
        revision_id=revision_id,
        revision_label=revision_label,
        design_code=design_code,
        storeys_ordered=storeys_ordered,
        documents=docs_meta,
        members=members,
        load_path_edges=load_path_edges,
        general_material_defaults=defaults,
    )

    nx_graph = nx.DiGraph()
    for s in storeys_ordered:
        nx_graph.add_node(f"storey:{s}", kind="storey", label=s)
    for mid, member in members.items():
        nx_graph.add_node(
            mid,
            kind="member",
            member_type=member.member_type.value,
            storey=member.storey,
            grid_ref=member.grid_ref,
        )
        if member.storey:
            nx_graph.add_edge(f"storey:{member.storey}", mid, relation="contains")
    for edge in load_path_edges:
        nx_graph.add_edge(
            edge.from_member_id,
            edge.to_member_id,
            relation=edge.relation,
            has_crank_detail=edge.has_crank_detail,
        )

    return graph, nx_graph
