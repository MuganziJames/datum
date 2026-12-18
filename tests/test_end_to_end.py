from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient
from typer.testing import CliRunner

from datum_api.main import app
from datum_cli.main import app as cli_app
from datum_engine.checks import diff_revisions
from datum_engine.exporters import export_csv, export_json, export_pdf_report, export_sarif
from datum_engine.graph import build_building_graph
from datum_engine.parsers import parse_document
from datum_engine.rules import run_full_audit
from datum_engine.schemas import DesignCode, DocumentRole

REPO_ROOT = Path(__file__).resolve().parents[1]
REV_A = REPO_ROOT / "samples" / "ec2_midrise_revA"
REV_B = REPO_ROOT / "samples" / "ec2_midrise_revB"


def _audit_dir(folder: Path, label: str):
    parsed = []
    doc_paths = {}
    for idx, f in enumerate(sorted(folder.iterdir())):
        if not f.is_file():
            continue
        role = (
            DocumentRole.GA_DRAWING
            if "GA-" in f.name
            else DocumentRole.CALC_PACK
            if "Calc" in f.name
            else DocumentRole.SCHEDULE_BBS
        )
        did = f"doc-{idx}"
        parsed.append(parse_document(f, document_id=did, doc_role=role))
        doc_paths[did] = f
    graph, _ = build_building_graph(
        project_id="demo",
        revision_id=label,
        revision_label=label,
        design_code=DesignCode.EC2,
        parsed_docs=parsed,
    )
    return run_full_audit(graph, project_name="Mid-Rise Demo"), doc_paths


def test_sample_packs_rev_a_rev_b_and_exports():
    rep_a, paths_a = _audit_dir(REV_A, "Rev A")
    rep_b, _ = _audit_dir(REV_B, "Rev B")

    assert rep_a.counts.total_members >= 6
    assert rep_a.counts.critical >= 4

    rev_diff = diff_revisions(rep_a, rep_b)
    assert len(rev_diff.resolved_fingerprints) >= 4
    assert len(rev_diff.new_regression_fingerprints) >= 1

    # Verify all 4 export formats
    assert json.loads(export_json(rep_a))["project_name"] == "Mid-Rise Demo"
    assert "severity,category,rule_id" in export_csv(rep_a)
    sarif = json.loads(export_sarif(rep_a))
    assert sarif["version"] == "2.1.0"
    assert len(sarif["runs"][0]["results"]) == len(rep_a.issues)
    pdf_bytes = export_pdf_report(rep_a, doc_paths=paths_a)
    assert pdf_bytes.startswith(b"%PDF")


def test_offline_cli_check_and_diff():
    runner = CliRunner()
    res = runner.invoke(cli_app, ["check", str(REV_A), "--code", "ec2", "--fail-on", "critical"])
    assert res.exit_code == 1  # Seeded critical issues fail CI gate
    assert "B12" in res.stdout

    res_diff = runner.invoke(cli_app, ["diff", str(REV_A), str(REV_B), "--code", "ec2"])
    assert res_diff.exit_code == 1  # New regression in Rev B
    assert "Resolved:" in res_diff.stdout


def test_fastapi_demo_share_triage_and_export():
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200

        demo = client.post("/api/projects/demo")
        assert demo.status_code == 200
        body = demo.json()
        rev_id = body["latest_revision_id"]
        share_token = body["share_token"]

        # Share link works without any auth
        shared = client.get(f"/api/share/{share_token}")
        assert shared.status_code == 200

        # Report + graph endpoint
        rep_resp = client.get(f"/api/revisions/{rev_id}/report")
        assert rep_resp.status_code == 200
        report = rep_resp.json()["report"]
        assert len(report["issues"]) > 0
        first_issue_id = report["issues"][0]["issue_id"]

        # Waive without rationale must fail 422
        bad = client.patch(
            f"/api/revisions/{rev_id}/issues/{first_issue_id}/decision",
            json={"status": "waived"},
        )
        assert bad.status_code == 422

        # Waive with engineer rationale succeeds
        ok = client.patch(
            f"/api/revisions/{rev_id}/issues/{first_issue_id}/decision",
            json={"status": "waived", "rationale": "Verified in detailed FE model", "reviewer_name": "JM"},
        )
        assert ok.status_code == 200
        assert ok.json()["counts"]["resolved_or_waived"] == 1

        # SARIF & PDF downloads
        assert client.get(f"/api/revisions/{rev_id}/export/sarif").status_code == 200
        pdf_res = client.get(f"/api/revisions/{rev_id}/export/pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF")
