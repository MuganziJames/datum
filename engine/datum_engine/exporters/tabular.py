from __future__ import annotations

import csv
import io

from datum_engine.schemas import AuditReport


def export_json(report: AuditReport) -> str:
    """Serialize AuditReport to pretty-printed JSON."""
    return report.model_dump_json(indent=2)


def export_csv(report: AuditReport) -> str:
    """Export AuditReport issues to a flat engineer-friendly CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "severity",
            "category",
            "rule_id",
            "member_id",
            "storey",
            "title",
            "explanation",
            "clause",
            "actual_value",
            "threshold_value",
            "unit",
            "evidence_sources",
            "status",
            "rationale",
            "fingerprint",
        ]
    )
    for issue in report.issues:
        trace = issue.calculation_trace
        sources = "; ".join(
            f"{e.source.filename} (p.{e.source.page}"
            + (f", {e.source.sheet_ref}" if e.source.sheet_ref else "")
            + f"): {e.value}{(' ' + e.unit) if e.unit else ''}"
            for e in issue.evidence
        )
        writer.writerow(
            [
                issue.severity.value,
                issue.category.value,
                issue.rule_id,
                issue.member_id or "",
                issue.storey or "",
                issue.title,
                issue.explanation,
                trace.clause if trace else "",
                trace.actual_value if trace else "",
                trace.threshold_value if trace else "",
                trace.unit if trace else "",
                sources,
                issue.decision.status.value,
                issue.decision.rationale or "",
                issue.fingerprint,
            ]
        )
    return buf.getvalue()
