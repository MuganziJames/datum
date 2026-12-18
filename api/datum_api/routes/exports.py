from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from datum_api.db import RevisionRow, get_db
from datum_engine.exporters import export_csv, export_json, export_pdf_report, export_sarif
from datum_engine.schemas import AuditReport

router = APIRouter(prefix="/api", tags=["exports"])


@router.get("/revisions/{revision_id}/export/{fmt}")
async def export_revision_report(
    revision_id: str,
    fmt: str,
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Download audit report in PDF (with cropped sheet snapshots), CSV, JSON, or SARIF 2.1.0."""
    stmt = (
        select(RevisionRow)
        .where(RevisionRow.id == revision_id)
        .options(selectinload(RevisionRow.documents))
    )
    rev = (await db.execute(stmt)).scalar_one_or_none()
    if not rev or not rev.report_json:
        raise HTTPException(status_code=404, detail="Audit report not found")

    report = AuditReport.model_validate_json(rev.report_json)
    fmt_clean = fmt.lower().strip()
    base_name = f"datum-audit-{rev.label.replace(' ', '_')}"

    if fmt_clean == "json":
        return Response(
            content=export_json(report),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.json"'},
        )
    if fmt_clean == "csv":
        return Response(
            content=export_csv(report),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.csv"'},
        )
    if fmt_clean == "sarif":
        return Response(
            content=export_sarif(report),
            media_type="application/sarif+json",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.sarif"'},
        )
    if fmt_clean == "pdf":
        doc_paths = {d.id: Path(d.storage_path) for d in rev.documents}
        pdf_bytes = export_pdf_report(report, doc_paths=doc_paths)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.pdf"'},
        )

    raise HTTPException(status_code=400, detail="Unsupported format. Use: pdf, csv, json, or sarif.")
