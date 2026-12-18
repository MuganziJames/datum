from __future__ import annotations

from datum_engine.schemas import AuditReport, RevisionDiffSummary


def diff_revisions(base_report: AuditReport, target_report: AuditReport) -> RevisionDiffSummary:
    """Compare two AuditReports by deterministic fingerprint to classify resolved/new/persistent issues."""
    base_fps = {i.fingerprint for i in base_report.issues}
    target_fps = {i.fingerprint for i in target_report.issues}

    return RevisionDiffSummary(
        base_revision_id=base_report.revision_id,
        target_revision_id=target_report.revision_id,
        resolved_fingerprints=sorted(base_fps - target_fps),
        new_regression_fingerprints=sorted(target_fps - base_fps),
        persistent_fingerprints=sorted(base_fps & target_fps),
    )
