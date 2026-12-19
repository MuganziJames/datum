from __future__ import annotations

import json
import secrets
import uuid
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from datum_api.db import AuditJobRow, DocumentRow, ProjectRow, RevisionRow, get_db
from datum_api.services import execute_revision_audit, save_upload_bytes, seed_demo_project
from datum_engine.schemas import DesignCode, DocumentRole

router = APIRouter(prefix="/api", tags=["projects"])


class CreateProjectRequest(BaseModel):
    name: str
    design_code: DesignCode = DesignCode.EC2
    custom_rules_yaml: str = ""


def _extract_revision_counts(report_json: str | None) -> dict[str, int] | None:
    if not report_json:
        return None
    try:
        parsed = json.loads(report_json)
        return parsed.get("counts")
    except Exception:
        return None


def _serialize_project(p: ProjectRow) -> dict[str, object]:
    return {
        "id": p.id,
        "name": p.name,
        "design_code": p.design_code,
        "share_token": p.share_token,
        "custom_rules_yaml": p.custom_rules_yaml,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "revisions": [
            {
                "id": r.id,
                "label": r.label,
                "design_code": r.design_code,
                "has_report": r.report_json is not None,
                "counts": _extract_revision_counts(r.report_json),
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "documents": [
                    {
                        "id": d.id,
                        "filename": d.filename,
                        "file_ext": d.file_ext,
                        "doc_role": d.doc_role,
                        "page_count": d.page_count,
                    }
                    for d in r.documents
                ],
            }
            for r in p.revisions
        ],
    }


@router.post("/projects")
async def create_project(
    payload: CreateProjectRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    proj = ProjectRow(
        id=str(uuid.uuid4()),
        name=payload.name.strip() or "Untitled Structural Project",
        design_code=payload.design_code.value,
        share_token=secrets.token_urlsafe(12),
        custom_rules_yaml=payload.custom_rules_yaml,
    )
    db.add(proj)
    await db.commit()
    return {
        "id": proj.id,
        "name": proj.name,
        "design_code": proj.design_code,
        "share_token": proj.share_token,
        "custom_rules_yaml": proj.custom_rules_yaml,
        "revisions": [],
    }


@router.get("/projects")
async def list_projects(db: AsyncSession = Depends(get_db)) -> list[dict[str, object]]:
    stmt = select(ProjectRow).options(
        selectinload(ProjectRow.revisions).selectinload(RevisionRow.documents)
    ).order_by(ProjectRow.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [_serialize_project(p) for p in rows]


@router.post("/projects/demo")
async def create_demo_project(include_rev_b: bool = True) -> dict[str, object]:
    """One-click open-access demo audit using bundled EC2 Rev A and Rev B structural packs."""
    return await seed_demo_project(include_rev_b=include_rev_b)


@router.get("/projects/{project_id}")
async def get_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    stmt = (
        select(ProjectRow)
        .where(ProjectRow.id == project_id)
        .options(selectinload(ProjectRow.revisions).selectinload(RevisionRow.documents))
    )
    proj = (await db.execute(stmt)).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return _serialize_project(proj)


@router.post("/projects/{project_id}/revisions")
async def upload_revision(
    project_id: str,
    background_tasks: BackgroundTasks,
    label: str = Form("Rev A"),
    design_code: str = Form("ec2"),
    doc_roles_json: str = Form("[]"),
    auto_audit: bool = Form(True),
    files: list[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    proj = await db.get(ProjectRow, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")

    try:
        roles_raw = json.loads(doc_roles_json)
    except json.JSONDecodeError:
        roles_raw = []

    rev_id = str(uuid.uuid4())
    rev = RevisionRow(
        id=rev_id,
        project_id=project_id,
        label=label,
        design_code=DesignCode(design_code).value,
    )
    db.add(rev)

    uploaded_docs = []
    for idx, uf in enumerate(files):
        fname = uf.filename or f"document_{idx + 1}.pdf"
        role_str = roles_raw[idx] if idx < len(roles_raw) else DocumentRole.GA_DRAWING.value
        try:
            role = DocumentRole(role_str)
        except ValueError:
            role = DocumentRole.GA_DRAWING

        doc_id = str(uuid.uuid4())
        content = await uf.read()
        dest, sha = save_upload_bytes(rev_id, doc_id, fname, content)
        doc_row = DocumentRow(
            id=doc_id,
            revision_id=rev_id,
            filename=fname,
            file_ext=Path(fname).suffix.lower() or ".pdf",
            doc_role=role.value,
            storage_path=str(dest),
            sha256=sha,
        )
        db.add(doc_row)
        uploaded_docs.append({"id": doc_id, "filename": fname, "doc_role": role.value})

    job_id: str | None = None
    if auto_audit:
        job_id = str(uuid.uuid4())
        db.add(AuditJobRow(id=job_id, revision_id=rev_id, status="queued", progress=5, message="Queued"))

    await db.commit()

    if auto_audit and job_id:
        background_tasks.add_task(execute_revision_audit, rev_id, job_id)

    return {
        "revision_id": rev_id,
        "label": label,
        "documents": uploaded_docs,
        "job_id": job_id,
    }


@router.post("/revisions/{revision_id}/documents")
async def append_documents_to_revision(
    revision_id: str,
    background_tasks: BackgroundTasks,
    doc_roles_json: str = Form("[]"),
    files: list[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Append additional drawings, calcs, or schedules into an existing revision and re-run cross-doc audit."""
    rev = await db.get(RevisionRow, revision_id)
    if not rev:
        raise HTTPException(status_code=404, detail="Revision not found")

    try:
        roles_raw = json.loads(doc_roles_json)
    except json.JSONDecodeError:
        roles_raw = []

    uploaded_docs = []
    for idx, uf in enumerate(files):
        fname = uf.filename or f"document_{idx + 1}.pdf"
        role_str = roles_raw[idx] if idx < len(roles_raw) else DocumentRole.GA_DRAWING.value
        try:
            role = DocumentRole(role_str)
        except ValueError:
            role = DocumentRole.GA_DRAWING

        doc_id = str(uuid.uuid4())
        content = await uf.read()
        dest, sha = save_upload_bytes(revision_id, doc_id, fname, content)
        doc_row = DocumentRow(
            id=doc_id,
            revision_id=revision_id,
            filename=fname,
            file_ext=Path(fname).suffix.lower() or ".pdf",
            doc_role=role.value,
            storage_path=str(dest),
            sha256=sha,
        )
        db.add(doc_row)
        uploaded_docs.append({"id": doc_id, "filename": fname, "doc_role": role.value})

    job_id = str(uuid.uuid4())
    db.add(
        AuditJobRow(
            id=job_id,
            revision_id=revision_id,
            status="queued",
            progress=5,
            message="Re-auditing with newly added documents...",
        )
    )
    await db.commit()
    background_tasks.add_task(execute_revision_audit, revision_id, job_id)
    return {
        "revision_id": revision_id,
        "documents": uploaded_docs,
        "job_id": job_id,
    }


@router.get("/documents/{document_id}/file")
async def get_document_file(
    document_id: str,
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    doc = await db.get(DocumentRow, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    p = Path(doc.storage_path)
    if not p.exists():
        raise HTTPException(status_code=404, detail="Document file expired or missing")
    media = "application/pdf" if doc.file_ext == ".pdf" else "application/octet-stream"
    return FileResponse(path=str(p), filename=doc.filename, media_type=media)


@router.get("/documents/{document_id}/spans")
async def get_document_spans(
    document_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    doc = await db.get(DocumentRow, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {
        "document_id": doc.id,
        "filename": doc.filename,
        "page_count": doc.page_count,
        "page_spans": json.loads(doc.spans_json or "{}"),
    }


@router.get("/share/{share_token}")
async def get_shared_project(
    share_token: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Zero-login shareable review link endpoint."""
    stmt = (
        select(ProjectRow)
        .where(ProjectRow.share_token == share_token)
        .options(selectinload(ProjectRow.revisions).selectinload(RevisionRow.documents))
    )
    proj = (await db.execute(stmt)).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Shared project link not found")
    return _serialize_project(proj)
