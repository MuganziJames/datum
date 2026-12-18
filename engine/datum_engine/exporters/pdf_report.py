from __future__ import annotations

import io
from pathlib import Path

import fitz
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from datum_engine.schemas import AuditReport, BoundingBox, IssueSeverity


def _crop_pdf_snapshot(pdf_path: Path, page_num: int, bbox: BoundingBox) -> io.BytesIO | None:
    """Render a cropped PNG snapshot around the issue bounding box on a PDF sheet."""
    if not pdf_path.exists() or pdf_path.suffix.lower() != ".pdf":
        return None
    try:
        doc = fitz.open(str(pdf_path))
        try:
            page = doc[max(0, min(page_num - 1, len(doc) - 1))]
            pad = 24.0
            clip = fitz.Rect(
                max(0.0, bbox.x0 - pad),
                max(0.0, bbox.y0 - pad),
                min(page.rect.width, bbox.x1 + pad),
                min(page.rect.height, bbox.y1 + pad),
            )
            pix = page.get_pixmap(clip=clip, dpi=150)
            return io.BytesIO(pix.tobytes("png"))
        finally:
            doc.close()
    except Exception:
        return None


def export_pdf_report(
    report: AuditReport,
    doc_paths: dict[str, Path] | None = None,
) -> bytes:
    """Generate an engineer-ready PDF Audit Report with clause citations and cropped sheet snapshots."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"Datum Structural Audit — {report.project_name} ({report.revision_label})",
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("DatumTitle", parent=styles["Heading1"], fontSize=16, spaceAfter=6)
    h2_style = ParagraphStyle("DatumH2", parent=styles["Heading2"], fontSize=12, spaceBefore=10, spaceAfter=4)
    body_style = ParagraphStyle("DatumBody", parent=styles["Normal"], fontSize=9, leading=13)
    mono_style = ParagraphStyle("DatumMono", parent=styles["Code"], fontSize=8, leading=11)

    story: list[object] = []
    story.append(Paragraph(f"Datum Structural Audit Report — {report.project_name}", title_style))
    story.append(
        Paragraph(
            f"<b>Revision:</b> {report.revision_label} &nbsp;|&nbsp; "
            f"<b>Design Code:</b> {report.design_code.value.upper()} &nbsp;|&nbsp; "
            f"<b>Generated:</b> {report.generated_at.strftime('%Y-%m-%d %H:%M UTC')}",
            body_style,
        )
    )
    story.append(Spacer(1, 6 * mm))

    summary_table = Table(
        [
            ["Members", "Documents", "Critical", "Warning", "Info", "Open", "Resolved/Waived"],
            [
                str(report.counts.total_members),
                str(report.counts.total_documents),
                str(report.counts.critical),
                str(report.counts.warning),
                str(report.counts.info),
                str(report.counts.open_count),
                str(report.counts.resolved_or_waived),
            ],
        ],
        colWidths=[24 * mm] * 7,
    )
    summary_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e293b")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("BACKGROUND", (2, 1), (2, 1), colors.HexColor("#fee2e2")),
                ("BACKGROUND", (3, 1), (3, 1), colors.HexColor("#fef3c7")),
            ]
        )
    )
    story.append(summary_table)
    story.append(Spacer(1, 6 * mm))

    sev_color = {
        IssueSeverity.CRITICAL: "#b91c1c",
        IssueSeverity.WARNING: "#b45309",
        IssueSeverity.INFO: "#1d4ed8",
    }

    for idx, issue in enumerate(report.issues, start=1):
        sc = sev_color.get(issue.severity, "#334155")
        story.append(
            Paragraph(
                f"<font color='{sc}'><b>[{issue.severity.value.upper()}]</b></font> "
                f"{idx}. {issue.title} <font color='#64748b'>({issue.rule_id})</font>",
                h2_style,
            )
        )
        story.append(Paragraph(issue.explanation, body_style))

        if issue.calculation_trace:
            t = issue.calculation_trace
            story.append(
                Paragraph(
                    f"<b>Clause:</b> {t.clause} &nbsp;|&nbsp; "
                    f"<b>Formula:</b> {t.formula} &nbsp;|&nbsp; "
                    f"<b>Actual:</b> {t.actual_value} {t.unit} vs <b>Limit:</b> {t.threshold_value} {t.unit}",
                    mono_style,
                )
            )

        for ev in issue.evidence[:2]:
            story.append(
                Paragraph(
                    f"• <b>{ev.label}:</b> {ev.value} {ev.unit} — "
                    f"<i>{ev.source.filename} (p.{ev.source.page}"
                    + (f", {ev.source.sheet_ref}" if ev.source.sheet_ref else "")
                    + ")</i>",
                    body_style,
                )
            )
            if doc_paths and ev.source.bbox:
                p = doc_paths.get(ev.source.document_id) or doc_paths.get(ev.source.filename)
                if p:
                    crop = _crop_pdf_snapshot(p, ev.source.page, ev.source.bbox)
                    if crop:
                        story.append(Spacer(1, 2 * mm))
                        story.append(Image(crop, width=110 * mm, height=24 * mm, kind="proportional"))

        if issue.decision.rationale:
            story.append(
                Paragraph(
                    f"<b>Review Decision ({issue.decision.status.value}):</b> {issue.decision.rationale}",
                    body_style,
                )
            )
        story.append(Spacer(1, 3 * mm))

    doc.build(story)
    return buf.getvalue()
