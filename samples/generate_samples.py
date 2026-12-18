"""Generate bundled open-access sample structural packs (Rev A and Rev B) with seeded issues."""
from __future__ import annotations

from pathlib import Path

import openpyxl
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

SAMPLES_DIR = Path(__file__).resolve().parent


def _draw_pdf(path: Path, title: str, subtitle: str, lines: list[tuple[float, float, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(path), pagesize=A4)
    w, h = A4
    # Border & title block
    c.setStrokeColorRGB(0.2, 0.25, 0.35)
    c.rect(24, 24, w - 48, h - 48)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(40, h - 54, title)
    c.setFont("Helvetica", 10)
    c.drawString(40, h - 72, subtitle)
    c.line(24, h - 84, w - 24, h - 84)

    # Structural grid lines for visual realism in the 2D sheet viewer
    c.setStrokeColorRGB(0.82, 0.86, 0.92)
    for gx in (90, 240, 390, 520):
        c.line(gx, 80, gx, h - 100)
    for gy in (160, 340, 520, 680):
        c.line(40, gy, w - 40, gy)

    c.setFillColorRGB(0.1, 0.14, 0.22)
    c.setFont("Helvetica", 9.5)
    for x, y_from_top, text in lines:
        c.drawString(x, h - y_from_top, text)

    c.save()


def _write_bbs_excel(path: Path, rows: list[list[object]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "BBS_Schedule"
    for r in rows:
        ws.append(r)
    wb.save(str(path))


def generate_rev_a() -> None:
    rev_a = SAMPLES_DIR / "ec2_midrise_revA"

    # 1. GA Plan PDF (Level 2) with seeded discrepancies
    _draw_pdf(
        rev_a / "GA-L2-RevA.pdf",
        "GENERAL ARRANGEMENT PLAN — LEVEL 2 (REV A)",
        "Project: Datum Mid-Rise Demo | Concrete: C30/37 | Steel: fyk=500 MPa | Exposure: XC3",
        [
            (48, 120, "GENERAL NOTES: All structural concrete C30/37, fyk=500 MPa, Exposure XC3."),
            # B12: width 250x500 on GA, but Calc says 300x500 (DIFF-GEOM-WIDTH) & BBS has 2T16 bot vs As,req=580 (DIFF-REBAR)
            (55, 190, "B12 (L2 Grid A/1-2): 250x500 mm | Top: 2T16 | Bot: 3T16 | Links: T10-200 c/c | Span: 6.0m | Cover: 35mm | C30/37"),
            # B14: Link spacing 400mm > 0.75d (EC2-BEAM-LINK-SPACING) & 2500mm width typo in Calc
            (55, 250, "BM-14 (L2 Grid B/1-2): 250x450 mm | Top: 2T12 | Bot: 2T12 | Links: T8-400 c/c | Span: 5.5m | Cover: 35mm | C30/37"),
            # C4 (L2): 350x350 column at Grid A/2 with cover 20mm (< 35mm for XC3 -> EC2-COVER-EXPOSURE)
            (55, 330, "C4 (L2 Grid A/2): 350x350 mm | Main: 8T16 | Links: T8-200 c/c | Height: 3.2m | Cover: 20mm | Exposure: XC3 | C30/37"),
            # C1 (L1): lower column at Grid A/2 shrunk to 300x300 < 350x350 upper C4 (LOADPATH-COL-SHRINK-DOWN)
            (55, 390, "C1 (L1 Grid A/2): 300x300 mm | Main: 8T16 | Links: T8-200 c/c | Height: 3.4m | Cover: 35mm | C30/37"),
            # S1 (L2): 160mm slab over 6.2m span -> EC2-SLAB-PUNCHING-RISK & bar spacing 450mm -> EC2-SLAB-MAX-SPACING
            (55, 470, "S1 (L2): thk=160mm | Bot: T10-450 c/c | Span: 6.2m | Cover: 35mm | C30/37"),
            # F1 (FDN): Pad footing depth 200mm < 250mm sanity guard
            (55, 540, "F1 (FDN Grid A/2): 1800x200 mm | Bot: T12-150 c/c | Cover: 50mm | C30/37"),
        ],
    )

    # 2. Calculation Pack PDF (with conflicting width on B-12, As,req > As,prov, C25/30 grade conflict, and orphan B99)
    _draw_pdf(
        rev_a / "Beam-Col-Calcs-RevA.pdf",
        "STRUCTURAL CALCULATION PACK — REV A (EN 1992-1-1)",
        "Prokon / Hand Calc Summary — Level 2 Framing",
        [
            (48, 125, "Beam B-12 (L2): 300x500 mm | As,req(bot) = 680 mm2 | Bot: 3T16 | Top: 2T16 | Links: T10-200 c/c | C30/37"),
            (48, 195, "Beam B14 (L2): 250x450 mm | As,req(bot) = 210 mm2 | Bot: 2T12 | Links: T8-400 c/c | C25/30"),
            (48, 265, "Column C-4 (L2 Grid A/2): 350x350 mm | Main: 8T16 | Links: T8-200 c/c | C30/37"),
            (48, 335, "Beam B99 (L2): 250x500 mm | Bot: 3T16 | Links: T10-200 c/c | C30/37"),
        ],
    )

    # 3. Bar Bending Schedule Excel (with conflicting bottom steel on B12: 2T16 vs 3T16)
    _write_bbs_excel(
        rev_a / "BBS-Schedule-RevA.xlsx",
        [
            ["Member", "Type", "Storey", "Grid", "Width", "Depth", "Top Bars", "Bottom Bars", "Vertical Bars", "Links", "Concrete", "Cover"],
            ["BM 12", "Beam", "L2", "A/1-2", 250, 500, "2T16", "2T16", "", "T10-200", "C30/37", 35],
            ["B14", "Beam", "L2", "B/1-2", 250, 450, "2T12", "2T12", "", "T8-400", "C30/37", 35],
            ["C4", "Column", "L2", "A/2", 350, 350, "", "", "8T16", "T8-200", "C30/37", 35],
            ["C1", "Column", "L1", "A/2", 300, 300, "", "", "8T16", "T8-200", "C30/37", 35],
        ],
    )


def generate_rev_b() -> None:
    rev_b = SAMPLES_DIR / "ec2_midrise_revB"

    # Rev B fixes B12 width, B12 rebar, C4 cover, C1 column size, B14 link spacing,
    # leaves S1 and F1 open, and introduces 1 new regression (B14 width typo 2500mm in GA).
    _draw_pdf(
        rev_b / "GA-L2-RevB.pdf",
        "GENERAL ARRANGEMENT PLAN — LEVEL 2 (REV B)",
        "Project: Datum Mid-Rise Demo | Concrete: C30/37 | Steel: fyk=500 MPa | Exposure: XC3",
        [
            (48, 120, "GENERAL NOTES: All structural concrete C30/37, fyk=500 MPa, Exposure XC3."),
            (55, 190, "B12 (L2 Grid A/1-2): 300x500 mm | Top: 2T16 | Bot: 4T16 | Links: T10-200 c/c | Span: 6.0m | Cover: 35mm | C30/37"),
            # New regression: 2500x450 typo on B14
            (55, 250, "BM-14 (L2 Grid B/1-2): 2500x450 mm | Top: 2T12 | Bot: 2T16 | Links: T8-200 c/c | Span: 5.5m | Cover: 35mm | C30/37"),
            (55, 330, "C4 (L2 Grid A/2): 350x350 mm | Main: 8T16 | Links: T8-200 c/c | Height: 3.2m | Cover: 35mm | Exposure: XC3 | C30/37"),
            (55, 390, "C1 (L1 Grid A/2): 400x400 mm | Main: 8T16 | Links: T8-200 c/c | Height: 3.4m | Cover: 35mm | C30/37 | Crank detail provided"),
            (55, 470, "S1 (L2): thk=160mm | Bot: T10-450 c/c | Span: 6.2m | Cover: 35mm | C30/37"),
            (55, 540, "F1 (FDN Grid A/2): 1800x200 mm | Bot: T12-150 c/c | Cover: 50mm | C30/37"),
        ],
    )

    _draw_pdf(
        rev_b / "Beam-Col-Calcs-RevB.pdf",
        "STRUCTURAL CALCULATION PACK — REV B (EN 1992-1-1)",
        "Prokon / Hand Calc Summary — Level 2 Framing (Revised)",
        [
            (48, 125, "Beam B-12 (L2): 300x500 mm | As,req(bot) = 680 mm2 | Bot: 4T16 | Top: 2T16 | Links: T10-200 c/c | C30/37"),
            (48, 195, "Beam B14 (L2): 250x450 mm | As,req(bot) = 210 mm2 | Bot: 2T16 | Links: T8-200 c/c | C30/37"),
            (48, 265, "Column C-4 (L2 Grid A/2): 350x350 mm | Main: 8T16 | Links: T8-200 c/c | C30/37"),
        ],
    )

    _write_bbs_excel(
        rev_b / "BBS-Schedule-RevB.xlsx",
        [
            ["Member", "Type", "Storey", "Grid", "Width", "Depth", "Top Bars", "Bottom Bars", "Vertical Bars", "Links", "Concrete", "Cover"],
            ["BM 12", "Beam", "L2", "A/1-2", 300, 500, "2T16", "4T16", "", "T10-200", "C30/37", 35],
            ["B14", "Beam", "L2", "B/1-2", 250, 450, "2T12", "2T16", "", "T8-200", "C30/37", 35],
            ["C4", "Column", "L2", "A/2", 350, 350, "", "", "8T16", "T8-200", "C30/37", 35],
            ["C1", "Column", "L1", "A/2", 400, 400, "", "", "8T16", "T8-200", "C30/37", 35],
        ],
    )


if __name__ == "__main__":
    generate_rev_a()
    generate_rev_b()
    print("Generated samples/ec2_midrise_revA and samples/ec2_midrise_revB successfully.")
