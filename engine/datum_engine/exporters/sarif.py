from __future__ import annotations

import json

from datum_engine.schemas import AuditReport, IssueSeverity

_SARIF_LEVEL = {
    IssueSeverity.CRITICAL: "error",
    IssueSeverity.WARNING: "warning",
    IssueSeverity.INFO: "note",
}


def export_sarif(report: AuditReport) -> str:
    """Export AuditReport as SARIF 2.1.0 for GitHub Code Scanning and CI gates."""
    rules_map: dict[str, dict[str, object]] = {}
    results: list[dict[str, object]] = []

    for issue in report.issues:
        if issue.rule_id not in rules_map:
            rules_map[issue.rule_id] = {
                "id": issue.rule_id,
                "name": issue.rule_id,
                "shortDescription": {"text": issue.title},
                "defaultConfiguration": {"level": _SARIF_LEVEL.get(issue.severity, "warning")},
                "properties": {
                    "category": issue.category.value,
                    "clause": issue.calculation_trace.clause if issue.calculation_trace else "",
                },
            }

        locations = []
        for ev in issue.evidence:
            loc: dict[str, object] = {
                "physicalLocation": {
                    "artifactLocation": {"uri": ev.source.filename},
                    "region": {"startLine": ev.source.page},
                },
                "message": {"text": f"{ev.label}: {ev.value} {ev.unit}".strip()},
            }
            locations.append(loc)

        results.append(
            {
                "ruleId": issue.rule_id,
                "level": _SARIF_LEVEL.get(issue.severity, "warning"),
                "message": {"text": f"{issue.title} — {issue.explanation}"},
                "fingerprints": {"datumFingerprint/v1": issue.fingerprint},
                "locations": locations,
                "properties": {
                    "member_id": issue.member_id,
                    "storey": issue.storey,
                    "status": issue.decision.status.value,
                },
            }
        )

    sarif_doc = {
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": "Datum Structural CI/CD Linter",
                        "version": "0.1.0",
                        "informationUri": "https://github.com/MuganziJames/datum",
                        "rules": list(rules_map.values()),
                    }
                },
                "results": results,
            }
        ],
    }
    return json.dumps(sarif_doc, indent=2)
