# Datum — Structural CI/CD Linter

**Datum** is an open-access automated verification platform that parses structural drawings, calculation packs, schedules, and BIM models into a unified **Building Graph**, catches cross-document contradictions, and audits structural members against **Eurocode 2 (EN 1992-1-1)**, **BS 8110**, **ACI 318**, and custom YAML/JSON studio rules.

Every feature is 100% free and accessible to everyone — no paywalls, no gated tiers, no mandatory AI APIs, and no account required to run audits or inspect shared review links.

## Architecture

- **`engine/datum_engine/`** — Pure Python verification core (zero web dependencies):
  - Multi-format parsers: Vector PDF (`PyMuPDF` + `pdfplumber`), CAD DXF (`ezdxf`), Excel/CSV schedules (`openpyxl`), BIM IFC (`IfcOpenShell`), and optional raster OCR fallback (`RapidOCR`).
  - Deterministic structural extractors: member ID normalization (`B12`, `B-12`, `BM 12`), rebar notation (`4T16`, `2Y20+1Y16`, `T10-200 c/c`, `#5 @ 8"`), section geometry, material grades, and general spec notes.
  - Canonical Building Graph (`NetworkX`) with alias resolution and vertical load-path topology.
  - Cross-document diff engine, vertical continuity checks, and deterministic design-code rule packs (EC2, BS 8110, ACI 318, sanity guards, custom YAML rules).
  - Exporters: cropped-snapshot PDF Audit Reports, CSV, JSON, and SARIF 2.1.0.
- **`api/datum_api/`** — Thin FastAPI HTTP layer with SQLAlchemy async persistence (zero-config SQLite locally, PostgreSQL in production), in-process background audit runner, TTL file cleanup, and shareable review tokens.
- **`cli/datum_cli/`** — Standalone offline CLI (`datum check`, `datum diff`, `datum export`, `datum rules`) with deterministic CI exit codes.
- **`web/`** — React + TypeScript + Vite + Tailwind + PDF.js + Konva interactive 2D sheet viewer, split-screen evidence comparator, member inspector, clause & math drawer, and live custom YAML rule editor.
- **`samples/`** — Bundled open-access demo packs (`ec2_midrise_revA`, `ec2_midrise_revB`, `custom_rules_example.yaml`) with seeded structural contradictions for 1-click audits.

## Quick Local Setup (Zero Docker)

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[api,dev]"        # Core engine + FastAPI + pytest
cp .env.example .env

# Run the backend API
uvicorn datum_api.main:app --reload --port 8000

# Run the frontend (in another terminal)
cd web && npm install && npm run dev
```

## Offline CLI Usage

```bash
# Audit a folder of drawings, calcs, and schedules
datum check ./samples/ec2_midrise_revA --code ec2 --fail-on critical

# Compare Revision A vs Revision B
datum diff ./samples/ec2_midrise_revA ./samples/ec2_midrise_revB --code ec2

# Export SARIF, JSON, CSV, or PDF audit report
datum export ./samples/ec2_midrise_revA --code ec2 --format sarif --output audit.sarif
```

## Running Tests

```bash
pytest
```

## License

MIT
