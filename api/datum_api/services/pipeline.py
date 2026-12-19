from __future__ import annotations

import json
import secrets
import uuid
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from datum_api.db.models import AuditJobRow, DocumentRow, ProjectRow, RevisionRow
from datum_api.db.session import async_session_factory
from datum_api.services.storage import save_upload_bytes
from datum_engine.checks import diff_revisions
from datum_engine.graph import build_building_graph
from datum_engine.parsers import parse_document
from datum_engine.rules import run_full_audit, summarize_issues
from datum_engine.schemas import AuditReport, BuildingGraph, DesignCode, DocumentRole, ReviewStatus

_REPO_ROOT = Path(__file__).resolve().parents[3]


async def execute_revision_audit(revision_id: str, job_id: str | None = None) -> AuditReport:
    """Parse all documents for a revision, build the BuildingGraph, run checks, and persist results."""
    async with async_session_factory() as session:
        job: AuditJobRow | None = None
        if job_id:
            job = await session.get(AuditJobRow, job_id)
            if job:
                job.status = "parsing"
                job.progress = 15
                job.message = "Parsing uploaded structural documents..."
                await session.commit()

        stmt = (
            select(RevisionRow)
            .where(RevisionRow.id == revision_id)
            .options(selectinload(RevisionRow.documents), selectinload(RevisionRow.project))
        )
        rev = (await session.execute(stmt)).scalar_one()
        project = rev.project

        try:
            parsed_docs = []
            total_docs = max(1, len(rev.documents))
            for idx, doc_row in enumerate(rev.documents):
                parsed = parse_document(
                    Path(doc_row.storage_path),
                    document_id=doc_row.id,
                    doc_role=DocumentRole(doc_row.doc_role),
                )
                doc_row.page_count = parsed.meta.page_count
                doc_row.spans_json = json.dumps(parsed.page_spans)
                parsed_docs.append(parsed)
                if job:
                    job.progress = 15 + int(((idx + 1) / total_docs) * 45)
                    job.message = f"Parsed {doc_row.filename}"
                    await session.commit()

            if job:
                job.status = "auditing"
                job.progress = 70
                job.message = "Building canonical Building Graph and evaluating rules..."
                await session.commit()

            alias_overrides = json.loads(rev.alias_overrides_json or "{}")
            graph, _ = build_building_graph(
                project_id=project.id,
                revision_id=rev.id,
                revision_label=rev.label,
                design_code=DesignCode(rev.design_code),
                parsed_docs=parsed_docs,
                alias_overrides=alias_overrides,
            )

            report = run_full_audit(
                graph,
                project_name=project.name,
                share_token=project.share_token,
                custom_rules_yaml=project.custom_rules_yaml,
            )

            # If an earlier audited revision exists for this project, attach RevisionDiffSummary
            prev_report = await _find_previous_audited_report(session, project.id, rev.id)
            if prev_report is not None:
                report.revision_diff = diff_revisions(prev_report, report)

            rev.graph_json = graph.model_dump_json()
            rev.report_json = report.model_dump_json()
            if job:
                job.status = "completed"
                job.progress = 100
                job.message = f"Audit complete: {report.counts.critical} critical, {report.counts.warning} warning."
            await session.commit()
            return report
        except Exception as exc:
            if job:
                job.status = "failed"
                job.message = str(exc)[:280]
                await session.commit()
            raise


async def _find_previous_audited_report(
    session: AsyncSession,
    project_id: str,
    current_revision_id: str,
) -> AuditReport | None:
    stmt = (
        select(RevisionRow)
        .where(RevisionRow.project_id == project_id)
        .order_by(RevisionRow.created_at.asc(), RevisionRow.id.asc())
    )
    revs = list((await session.execute(stmt)).scalars().all())
    prev_audited: RevisionRow | None = None
    for row in revs:
        if row.id == current_revision_id:
            break
        if row.report_json:
            prev_audited = row
    if prev_audited and prev_audited.report_json:
        return AuditReport.model_validate_json(prev_audited.report_json)
    return None


async def reaudit_existing_revision(
    session: AsyncSession,
    rev: RevisionRow,
    proj: ProjectRow | None,
    graph: BuildingGraph,
) -> AuditReport:
    """Re-evaluate rules/diff on an updated BuildingGraph while preserving triage decisions and revision diff."""
    preserved = {}
    if rev.report_json:
        prior = AuditReport.model_validate_json(rev.report_json)
        for iss in prior.issues:
            if iss.decision.status != ReviewStatus.OPEN or iss.decision.rationale or iss.decision.reviewer_name:
                preserved[iss.fingerprint] = iss.decision

    report = run_full_audit(
        graph,
        project_name=proj.name if proj else "Project",
        share_token=proj.share_token if proj else None,
        custom_rules_yaml=proj.custom_rules_yaml if proj else None,
    )

    if preserved:
        for iss in report.issues:
            if iss.fingerprint in preserved:
                iss.decision = preserved[iss.fingerprint]
        report.counts = summarize_issues(graph, report.issues)

    if proj:
        prev_report = await _find_previous_audited_report(session, proj.id, rev.id)
        if prev_report is not None:
            report.revision_diff = diff_revisions(prev_report, report)

    rev.graph_json = graph.model_dump_json()
    rev.report_json = report.model_dump_json()
    return report


async def seed_demo_project(include_rev_b: bool = True) -> dict[str, object]:
    """Create a 1-click open-access demo project from bundled samples/ec2_midrise_revA (+ Rev B)."""
    samples_dir = _REPO_ROOT / "samples"
    rev_a_dir = samples_dir / "ec2_midrise_revA"
    rev_b_dir = samples_dir / "ec2_midrise_revB"
    custom_yaml_path = samples_dir / "custom_rules_example.yaml"

    project_id = str(uuid.uuid4())
    share_token = secrets.token_urlsafe(12)
    custom_yaml = custom_yaml_path.read_text(encoding="utf-8") if custom_yaml_path.exists() else ""

    async with async_session_factory() as session:
        proj = ProjectRow(
            id=project_id,
            name="Mid-Rise RC Frame Demo (EC2)",
            design_code=DesignCode.EC2.value,
            share_token=share_token,
            custom_rules_yaml=custom_yaml,
        )
        session.add(proj)

        async def _add_pack(label: str, pack_dir: Path) -> str:
            rev_id = str(uuid.uuid4())
            rev = RevisionRow(
                id=rev_id,
                project_id=project_id,
                label=label,
                design_code=DesignCode.EC2.value,
            )
            session.add(rev)
            role_hints = [
                ("GA-", DocumentRole.GA_DRAWING),
                ("Calc", DocumentRole.CALC_PACK),
                ("BBS", DocumentRole.SCHEDULE_BBS),
            ]
            for fpath in sorted(pack_dir.iterdir()):
                if not fpath.is_file():
                    continue
                role = DocumentRole.GA_DRAWING
                for prefix, r in role_hints:
                    if prefix.lower() in fpath.name.lower():
                        role = r
                        break
                doc_id = str(uuid.uuid4())
                dest, sha = save_upload_bytes(rev_id, doc_id, fpath.name, fpath.read_bytes())
                session.add(
                    DocumentRow(
                        id=doc_id,
                        revision_id=rev_id,
                        filename=fpath.name,
                        file_ext=fpath.suffix.lower(),
                        doc_role=role.value,
                        storage_path=str(dest),
                        sha256=sha,
                    )
                )
            return rev_id

        rev_a_id = await _add_pack("Rev A", rev_a_dir)
        rev_b_id = await _add_pack("Rev B", rev_b_dir) if include_rev_b and rev_b_dir.exists() else None
        await session.commit()

    await execute_revision_audit(rev_a_id)
    latest_rev_id = rev_a_id
    if rev_b_id:
        await execute_revision_audit(rev_b_id)
        latest_rev_id = rev_b_id

    return {
        "project_id": project_id,
        "share_token": share_token,
        "rev_a_id": rev_a_id,
        "rev_b_id": rev_b_id,
        "latest_revision_id": latest_rev_id,
    }
