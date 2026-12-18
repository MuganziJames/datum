from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from datum_api.db import RevisionRow, get_db
from datum_engine.rules import summarize_issues
from datum_engine.schemas import AuditReport, BuildingGraph, ReviewDecision, ReviewStatus

router = APIRouter(prefix="/api", tags=["issues"])


class UpdateDecisionRequest(BaseModel):
    status: ReviewStatus
    reviewer_name: str | None = None
    rationale: str | None = None


@router.get("/revisions/{revision_id}/issues")
async def list_issues(
    revision_id: str,
    severity: str | None = None,
    category: str | None = None,
    status: str | None = None,
    member_id: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, object]]:
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.report_json:
        raise HTTPException(status_code=404, detail="Audit report not found")

    report = AuditReport.model_validate_json(rev.report_json)
    filtered = []
    for issue in report.issues:
        if severity and issue.severity.value != severity:
            continue
        if category and issue.category.value != category:
            continue
        if status and issue.decision.status.value != status:
            continue
        if member_id and issue.member_id != member_id:
            continue
        filtered.append(issue.model_dump(mode="json"))
    return filtered


@router.patch("/revisions/{revision_id}/issues/{issue_id}/decision")
async def update_issue_decision(
    revision_id: str,
    issue_id: str,
    payload: UpdateDecisionRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Triage an audit issue (Open, Fixed, False Positive, or Waived with required rationale)."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev or not rev.report_json or not rev.graph_json:
        raise HTTPException(status_code=404, detail="Audit report not found")

    try:
        decision = ReviewDecision(
            status=payload.status,
            reviewer_name=payload.reviewer_name,
            rationale=payload.rationale,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    report = AuditReport.model_validate_json(rev.report_json)
    graph = BuildingGraph.model_validate_json(rev.graph_json)

    found = False
    for issue in report.issues:
        if issue.issue_id == issue_id:
            issue.decision = decision
            found = True
            break

    if not found:
        raise HTTPException(status_code=404, detail="Issue not found")

    report.counts = summarize_issues(graph, report.issues)
    rev.report_json = report.model_dump_json()
    await db.commit()
    return json.loads(rev.report_json)
