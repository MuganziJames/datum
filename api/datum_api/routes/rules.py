from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from datum_api.db import ProjectRow, RevisionRow, get_db
from datum_engine.rules import run_custom_yaml_rules, run_full_audit, validate_custom_rules_yaml
from datum_engine.schemas import BuildingGraph, DesignCode

router = APIRouter(prefix="/api", tags=["rules"])


class CustomRulesPayload(BaseModel):
    yaml_text: str


class UpdateCodeProfilePayload(BaseModel):
    design_code: DesignCode
    custom_rules_yaml: str | None = None


@router.get("/rules/codes")
async def list_code_profiles() -> list[dict[str, object]]:
    return [
        {
            "id": DesignCode.EC2.value,
            "name": "Eurocode 2 (EN 1992-1-1)",
            "checks": [
                "Beam min/max steel ratio (§9.2.1.1)",
                "Beam L/d deflection screening (§7.4.2)",
                "Beam shear link spacing 0.75d (§9.2.2)",
                "Beam bar congestion / clear spacing (§8.2)",
                "Column steel ratios, min bars, link limits & slenderness (§9.5, §5.8)",
                "Slab max spacing & punching shear risk (§9.3, §6.4)",
                "Exposure class vs nominal cover (Table 4.4N)",
            ],
        },
        {
            "id": DesignCode.BS8110.value,
            "name": "BS 8110-1:1997",
            "checks": [
                "Beam min steel ratio (Table 3.25)",
                "Beam L/d basic span/depth ratios (Table 3.9)",
                "Beam shear link spacing 0.75d (Cl. 3.4.5.5)",
                "Column min/max steel 0.4%–6% (Cl. 3.12.5/6)",
                "Column link spacing 12*phi (Cl. 3.12.7.1)",
            ],
        },
        {
            "id": DesignCode.ACI318.value,
            "name": "ACI 318-19",
            "checks": [
                "Beam min flexural reinforcement (§9.6.1.2)",
                "Beam stirrup max spacing min(d/2, 600mm) (Table 9.7.6.2.2)",
                "Column longitudinal steel limits 1%–8% Ag (§10.6.1.1)",
            ],
        },
    ]


@router.post("/rules/validate")
async def validate_rules(payload: CustomRulesPayload) -> dict[str, object]:
    try:
        parsed = validate_custom_rules_yaml(payload.yaml_text)
        return {"valid": True, "rule_count": len(parsed), "rules": parsed}
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/revisions/{revision_id}/rules/test")
async def test_custom_rules_on_revision(
    revision_id: str,
    payload: CustomRulesPayload,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Live-test custom YAML rules against an audited revision's BuildingGraph."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audited revision not found")
    try:
        graph = BuildingGraph.model_validate_json(rev.graph_json)
        issues = run_custom_yaml_rules(graph, payload.yaml_text)
        return {
            "valid": True,
            "matches": len(issues),
            "issues": [i.model_dump(mode="json") for i in issues],
        }
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.put("/revisions/{revision_id}/profile")
async def switch_revision_code_profile(
    revision_id: str,
    payload: UpdateCodeProfilePayload,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Switch active design code (EC2 / BS 8110 / ACI 318) and/or save custom YAML rules, then re-audit."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audited revision not found")
    proj = await db.get(ProjectRow, rev.project_id)

    if payload.custom_rules_yaml is not None:
        try:
            validate_custom_rules_yaml(payload.custom_rules_yaml)
        except Exception as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if proj:
            proj.custom_rules_yaml = payload.custom_rules_yaml

    rev.design_code = payload.design_code.value
    graph = BuildingGraph.model_validate_json(rev.graph_json)
    graph.design_code = payload.design_code

    report = run_full_audit(
        graph,
        project_name=proj.name if proj else "Project",
        share_token=proj.share_token if proj else None,
        custom_rules_yaml=proj.custom_rules_yaml if proj else None,
    )
    rev.graph_json = graph.model_dump_json()
    rev.report_json = report.model_dump_json()
    await db.commit()
    return report.model_dump(mode="json")
