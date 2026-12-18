from __future__ import annotations

import uuid
from pathlib import Path
from typing import Optional

import typer
from rich.console import Console
from rich.table import Table

from datum_engine.checks import diff_revisions
from datum_engine.exporters import export_csv, export_json, export_pdf_report, export_sarif
from datum_engine.graph import build_building_graph
from datum_engine.parsers import parse_document
from datum_engine.rules import run_full_audit, validate_custom_rules_yaml
from datum_engine.schemas import AuditReport, DesignCode, DocumentRole, IssueSeverity

app = typer.Typer(
    name="datum",
    help="Datum — Open-access Structural CI/CD Linter (offline CLI & CI runner).",
    no_args_is_help=True,
)
console = Console()

_SUPPORTED_EXTS = {".pdf", ".dxf", ".ifc", ".xlsx", ".xlsm", ".csv", ".txt"}


def _infer_role(path: Path) -> DocumentRole:
    name = path.name.lower()
    ext = path.suffix.lower()
    if ext == ".ifc":
        return DocumentRole.BIM_IFC
    if ext in (".xlsx", ".xlsm", ".csv"):
        if "boq" in name:
            return DocumentRole.BOQ
        return DocumentRole.SCHEDULE_BBS
    if any(k in name for k in ("calc", "prokon", "etabs", "orion", "design")):
        return DocumentRole.CALC_PACK
    if any(k in name for k in ("detail", "det", "sec")):
        return DocumentRole.DETAIL_SHEET
    if any(k in name for k in ("note", "spec")):
        return DocumentRole.GENERAL_NOTES
    return DocumentRole.GA_DRAWING


def _collect_files(paths: list[Path]) -> list[Path]:
    found: list[Path] = []
    for p in paths:
        if p.is_file() and p.suffix.lower() in _SUPPORTED_EXTS:
            found.append(p)
        elif p.is_dir():
            for child in sorted(p.rglob("*")):
                if child.is_file() and child.suffix.lower() in _SUPPORTED_EXTS:
                    found.append(child)
    return found


def _audit_paths(
    paths: list[Path],
    code: DesignCode,
    revision_label: str = "Rev A",
    custom_rules: Path | None = None,
) -> tuple[AuditReport, dict[str, Path]]:
    files = _collect_files(paths)
    if not files:
        console.print("[red]No supported structural files (.pdf, .dxf, .ifc, .xlsx, .csv) found.[/red]")
        raise typer.Exit(code=2)

    parsed_docs = []
    doc_paths: dict[str, Path] = {}
    for f in files:
        doc_id = str(uuid.uuid4())
        role = _infer_role(f)
        parsed_docs.append(parse_document(f, document_id=doc_id, doc_role=role))
        doc_paths[doc_id] = f

    custom_yaml = custom_rules.read_text(encoding="utf-8") if custom_rules and custom_rules.exists() else None
    graph, _ = build_building_graph(
        project_id="cli-local",
        revision_id=str(uuid.uuid4()),
        revision_label=revision_label,
        design_code=code,
        parsed_docs=parsed_docs,
    )
    report = run_full_audit(
        graph,
        project_name=paths[0].name,
        custom_rules_yaml=custom_yaml,
    )
    return report, doc_paths


def _print_report(report: AuditReport) -> None:
    table = Table(title=f"Datum Audit — {report.project_name} ({report.design_code.value.upper()})")
    table.add_column("Sev", style="bold", width=10)
    table.add_column("Member", width=8)
    table.add_column("Rule ID", width=24)
    table.add_column("Finding")

    sev_style = {
        IssueSeverity.CRITICAL: "red",
        IssueSeverity.WARNING: "yellow",
        IssueSeverity.INFO: "cyan",
    }
    for issue in report.issues:
        st = sev_style.get(issue.severity, "white")
        table.add_row(
            f"[{st}]{issue.severity.value.upper()}[/{st}]",
            issue.member_id or "-",
            issue.rule_id,
            issue.title,
        )

    console.print(table)
    c = report.counts
    console.print(
        f"Members: [bold]{c.total_members}[/bold] | Docs: [bold]{c.total_documents}[/bold] | "
        f"[red]Critical: {c.critical}[/red] | [yellow]Warning: {c.warning}[/yellow] | [cyan]Info: {c.info}[/cyan]"
    )


@app.command()
def check(
    paths: list[Path] = typer.Argument(..., help="Files or directories of drawings, calcs, schedules, or BIM models."),
    code: DesignCode = typer.Option(DesignCode.EC2, "--code", "-c", help="Design code: ec2, bs8110, or aci318."),
    custom_rules: Optional[Path] = typer.Option(None, "--rules", "-r", help="Optional custom YAML rule file."),
    fail_on: str = typer.Option("critical", "--fail-on", help="Exit non-zero on: critical, warning, info, or none."),
) -> None:
    """Run offline structural cross-document & design-code verification."""
    report, _ = _audit_paths(paths, code=code, custom_rules=custom_rules)
    _print_report(report)

    fail_clean = fail_on.lower().strip()
    should_fail = (
        (fail_clean == "critical" and report.counts.critical > 0)
        or (fail_clean == "warning" and (report.counts.critical + report.counts.warning) > 0)
        or (fail_clean == "info" and len(report.issues) > 0)
    )
    if should_fail:
        raise typer.Exit(code=1)


@app.command()
def diff(
    rev_a: Path = typer.Argument(..., help="Baseline Revision A directory or file."),
    rev_b: Path = typer.Argument(..., help="Target Revision B directory or file."),
    code: DesignCode = typer.Option(DesignCode.EC2, "--code", "-c", help="Design code: ec2, bs8110, or aci318."),
) -> None:
    """Compare Revision A vs Revision B to list Resolved, New Regressions, and Persistent issues."""
    rep_a, _ = _audit_paths([rev_a], code=code, revision_label="Rev A")
    rep_b, _ = _audit_paths([rev_b], code=code, revision_label="Rev B")
    summary = diff_revisions(rep_a, rep_b)

    console.print(f"[green]Resolved:[/green] {len(summary.resolved_fingerprints)}")
    console.print(f"[red]New Regressions:[/red] {len(summary.new_regression_fingerprints)}")
    console.print(f"[yellow]Still Open (Persistent):[/yellow] {len(summary.persistent_fingerprints)}")

    if summary.new_regression_fingerprints:
        new_set = set(summary.new_regression_fingerprints)
        console.print("\n[bold red]New Regressions in Rev B:[/bold red]")
        for issue in rep_b.issues:
            if issue.fingerprint in new_set:
                console.print(f"  • [{issue.severity.value.upper()}] {issue.rule_id}: {issue.title}")
        raise typer.Exit(code=1)


@app.command()
def export(
    paths: list[Path] = typer.Argument(..., help="Files or directories to audit."),
    fmt: str = typer.Option("json", "--format", "-f", help="Output format: json, csv, sarif, or pdf."),
    output: Path = typer.Option(..., "--output", "-o", help="Destination output file path."),
    code: DesignCode = typer.Option(DesignCode.EC2, "--code", "-c", help="Design code."),
    custom_rules: Optional[Path] = typer.Option(None, "--rules", "-r", help="Optional custom YAML rules."),
) -> None:
    """Export audit findings to JSON, CSV, SARIF 2.1.0, or cropped-snapshot PDF report."""
    report, doc_paths = _audit_paths(paths, code=code, custom_rules=custom_rules)
    fmt_clean = fmt.lower().strip()
    if fmt_clean == "json":
        output.write_text(export_json(report), encoding="utf-8")
    elif fmt_clean == "csv":
        output.write_text(export_csv(report), encoding="utf-8")
    elif fmt_clean == "sarif":
        output.write_text(export_sarif(report), encoding="utf-8")
    elif fmt_clean == "pdf":
        output.write_bytes(export_pdf_report(report, doc_paths=doc_paths))
    else:
        console.print(f"[red]Unsupported format: {fmt}[/red]")
        raise typer.Exit(code=2)
    console.print(f"[green]Exported {fmt_clean.upper()} audit report to {output}[/green]")


@app.command()
def rules(
    validate: Optional[Path] = typer.Option(None, "--validate", help="Validate a custom YAML rule file."),
) -> None:
    """List built-in design codes or validate a custom YAML rule pack."""
    if validate:
        parsed = validate_custom_rules_yaml(validate.read_text(encoding="utf-8"))
        console.print(f"[green]Valid custom rule pack ({len(parsed)} rules).[/green]")
        return
    console.print("Available deterministic design-code profiles:")
    console.print("  • [bold]ec2[/bold]    — Eurocode 2 (EN 1992-1-1)")
    console.print("  • [bold]bs8110[/bold] — BS 8110-1:1997")
    console.print("  • [bold]aci318[/bold] — ACI 318-19")


if __name__ == "__main__":
    app()
