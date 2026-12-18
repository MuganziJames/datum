from __future__ import annotations

from dataclasses import dataclass

from datum_engine.schemas import (
    CanonicalMember,
    DocumentRole,
    MaterialSpec,
    ReinforcementSpec,
    SectionGeometry,
    SourcePointer,
)

# Priority order when consolidating values from multiple documents for code checks
_ROLE_PRIORITY = {
    DocumentRole.DETAIL_SHEET: 0,
    DocumentRole.GA_DRAWING: 1,
    DocumentRole.SCHEDULE_BBS: 2,
    DocumentRole.CALC_PACK: 3,
    DocumentRole.BIM_IFC: 4,
    DocumentRole.BOQ: 5,
    DocumentRole.GENERAL_NOTES: 6,
}


@dataclass
class EffectiveMemberProps:
    geometry: SectionGeometry
    reinforcement: ReinforcementSpec
    material: MaterialSpec
    primary_source: SourcePointer | None


def resolve_effective_props(
    member: CanonicalMember,
    defaults: MaterialSpec,
) -> EffectiveMemberProps:
    """Consolidate a CanonicalMember's assertions into effective properties for code rules."""
    ordered = sorted(
        member.assertions,
        key=lambda a: _ROLE_PRIORITY.get(a.source.doc_role, 99),
    )

    def _first(getter):
        for a in ordered:
            v = getter(a)
            if v is not None and v != [] and v != "unknown":
                return v
        return None

    ov = member.manual_overrides or {}

    geom = SectionGeometry(
        width_mm=ov.get("width_mm", _first(lambda a: a.geometry.width_mm)),
        depth_mm=ov.get("depth_mm", _first(lambda a: a.geometry.depth_mm)),
        thickness_mm=ov.get("thickness_mm", _first(lambda a: a.geometry.thickness_mm)),
        span_mm=ov.get("span_mm", _first(lambda a: a.geometry.span_mm)),
        height_mm=ov.get("height_mm", _first(lambda a: a.geometry.height_mm)),
        diameter_mm=ov.get("diameter_mm", _first(lambda a: a.geometry.diameter_mm)),
        cover_mm=ov.get("cover_mm", _first(lambda a: a.geometry.cover_mm)),
    )

    rebar = ReinforcementSpec(
        top_bars=_first(lambda a: a.reinforcement.top_bars) or [],
        bottom_bars=_first(lambda a: a.reinforcement.bottom_bars) or [],
        vertical_bars=_first(lambda a: a.reinforcement.vertical_bars) or [],
        links=_first(lambda a: a.reinforcement.links),
        as_required_top_mm2=_first(lambda a: a.reinforcement.as_required_top_mm2),
        as_required_bottom_mm2=_first(lambda a: a.reinforcement.as_required_bottom_mm2),
        as_required_total_mm2=_first(lambda a: a.reinforcement.as_required_total_mm2),
        lap_length_mm=_first(lambda a: a.reinforcement.lap_length_mm),
        anchorage_length_mm=_first(lambda a: a.reinforcement.anchorage_length_mm),
    )

    mat = MaterialSpec(
        concrete_grade=_first(lambda a: a.material.concrete_grade) or defaults.concrete_grade,
        fck_mpa=_first(lambda a: a.material.fck_mpa) or defaults.fck_mpa or 30.0,
        fcu_mpa=_first(lambda a: a.material.fcu_mpa) or defaults.fcu_mpa or 37.0,
        fyk_mpa=_first(lambda a: a.material.fyk_mpa) or defaults.fyk_mpa or 500.0,
        exposure_class=_first(lambda a: a.material.exposure_class) or defaults.exposure_class,
        support_condition=_first(lambda a: a.material.support_condition) or "simply_supported",
    )

    primary_src = ordered[0].source if ordered else None
    return EffectiveMemberProps(
        geometry=geom,
        reinforcement=rebar,
        material=mat,
        primary_source=primary_src,
    )
