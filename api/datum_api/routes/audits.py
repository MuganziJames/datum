from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from datum_api.db import AuditJobRow, ProjectRow, RevisionRow, get_db
from datum_api.services import execute_revision_audit
from datum_engine.graph import merge_members
from datum_engine.rules import run_full_audit
from datum_engine.schemas import BuildingGraph, DesignCode

router = APIRouter(prefix="/api", tags=["audits"])


class TriggerAuditRequest(BaseModel):
    design_code: DesignCode | None = None


class MergeMemberRequest(BaseModel):
    source_member_id: str
    target_member_id: str


class OverrideMemberRequest(BaseModel):
    overrides: dict[str, object]


@router.post("/revisions/{revision_id}/audit")
async def trigger_audit(
    revision_id: str,
    background_tasks: BackgroundTasks,
    payload: TriggerAuditRequest | None = None,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    rev = await db.get(RevisionRow, revision_id)
    if not rev:
        raise HTTPException(status_code=404, detail="Revision not found")
    if payload and payload.design_code:
        rev.design_code = payload.design_code.value

    job_id = str(uuid.uuid4())
    job = AuditJobRow(id=job_id, revision_id=revision_id, status="queued", progress=5, message="Queued")
    db.add(job)
    await db.commit()

    background_tasks.add_task(execute_revision_audit, revision_id, job_id)
    return {"job_id": job_id, "status": "queued"}


@router.get("/audits/{job_id}")
async def get_audit_job(
    job_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    job = await db.get(AuditJobRow, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit job not found")
    return {
        "job_id": job.id,
        "revision_id": job.revision_id,
        "status": job.status,
        "progress": job.progress,
        "message": job.message,
    }


@router.get("/revisions/{revision_id}/report")
async def get_revision_report(
    revision_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    rev = await db.get(RevisionRow, revision_id)
    if not rev:
        raise HTTPException(status_code=404, detail="Revision not found")
    if not rev.report_json or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audit report not yet generated for this revision")
    return {
        "report": json.loads(rev.report_json),
        "graph": json.loads(rev.graph_json),
    }


@router.post("/revisions/{revision_id}/members/merge")
async def merge_revision_members(
    revision_id: str,
    payload: MergeMemberRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Manually merge alias member nodes in the Building Graph and re-run verification."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audited revision not found")
    proj = await db.get(ProjectRow, rev.project_id)

    graph = BuildingGraph.model_validate_json(rev.graph_json)
    graph.members = merge_members(graph.members, payload.source_member_id, payload.target_member_id)

    overrides = json.loads(rev.alias_overrides_json or "{}")
    overrides[payload.source_member_id] = payload.target_member_id
    rev.alias_overrides_json = json.dumps(overrides)

    report = run_full_audit(
        graph,
        project_name=proj.name if proj else "Project",
        share_token=proj.share_token if proj else None,
        custom_rules_yaml=proj.custom_rules_yaml if proj else None,
    )
    rev.graph_json = graph.model_dump_json()
    rev.report_json = report.model_dump_json()
    await db.commit()
    return {"report": json.loads(rev.report_json), "graph": json.loads(rev.graph_json)}


@router.post("/revisions/{revision_id}/members/{member_id}/override")
async def override_member_fields(
    revision_id: str,
    member_id: str,
    payload: OverrideMemberRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Apply manual field corrections to a CanonicalMember and re-evaluate rules."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audited revision not found")
    proj = await db.get(ProjectRow, rev.project_id)

    graph = BuildingGraph.model_validate_json(rev.graph_json)
    if member_id not in graph.members:
        raise HTTPException(status_code=404, detail=f"Member {member_id} not found")

    graph.members[member_id].manual_overrides.update(payload.overrides)
    report = run_full_audit(
        graph,
        project_name=proj.name if proj else "Project",
        share_token=proj.share_token if proj else None,
        custom_rules_yaml=proj.custom_rules_yaml if proj else None,
    )
    rev.graph_json = graph.model_dump_json()
    rev.report_json = report.model_dump_json()
    await db.commit()
    return {"report": json.loads(rev.report_json), "graph": json.loads(rev.graph_json)}
