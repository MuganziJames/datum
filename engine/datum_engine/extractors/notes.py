from __future__ import annotations

import json
import re
import urllib.request
from typing import Literal

from datum_engine.schemas import MaterialSpec

# Eurocode concrete class e.g. C30/37, C25/30
_EC2_CONC_RE = re.compile(r"\bC(?P<fck>\d{2})/(?P<fcu>\d{2})\b", re.IGNORECASE)
# BS 8110 cube grade e.g. C30, C35, Grade 30
_BS_CONC_RE = re.compile(
    r"\b(?:C(?P<c>\d{2})(?!/\d)|Grade\s*(?P<g>\d{2})\s*(?:concrete)?)\b", re.IGNORECASE
)
# ACI psi concrete e.g. "4000 psi", "f'c = 5000 psi"
_PSI_CONC_RE = re.compile(r"\b(?P<psi>[3-9]\d{3}|1[0-2]\d{3})\s*psi\b", re.IGNORECASE)

_FCK_RE = re.compile(r"\bf_?ck\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?:MPa|N/mm2)?", re.IGNORECASE)
_FCU_RE = re.compile(r"\bf_?cu\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?:MPa|N/mm2)?", re.IGNORECASE)
_FYK_RE = re.compile(
    r"\b(?:f_?yk|f_?y)\s*[:=]\s*(?P<v>\d+(?:\.\d+)?)\s*(?:MPa|N/mm2)?", re.IGNORECASE
)
_STEEL_GRADE_RE = re.compile(r"\bB(?P<v>400|460|500|550)[ABC]?\b", re.IGNORECASE)
_ASTM_GRADE_RE = re.compile(r"\bGrade\s*(?P<g>40|60|75|80)\b", re.IGNORECASE)
_EXPOSURE_RE = re.compile(r"\b(X[0CDSFA][1-4]?)\b")


def parse_material_spec(text: str) -> MaterialSpec:
    """Deterministically extract concrete grade, fck/fcu, fyk, exposure class, and support type."""
    concrete_grade: str | None = None
    fck_mpa: float | None = None
    fcu_mpa: float | None = None
    fyk_mpa: float | None = None
    exposure_class: str | None = None
    support_condition: Literal["simply_supported", "continuous", "cantilever", "unknown"] = "unknown"

    ec2_m = _EC2_CONC_RE.search(text)
    if ec2_m:
        fck_mpa = float(ec2_m.group("fck"))
        fcu_mpa = float(ec2_m.group("fcu"))
        concrete_grade = f"C{int(fck_mpa)}/{int(fcu_mpa)}"
    else:
        psi_m = _PSI_CONC_RE.search(text)
        if psi_m:
            psi = int(psi_m.group("psi"))
            fck_mpa = round(psi * 0.00689476, 1)
            fcu_mpa = round(fck_mpa * 1.25, 1)
            concrete_grade = f"{psi} psi"
        else:
            bs_m = _BS_CONC_RE.search(text)
            if bs_m:
                val = int(bs_m.group("c") or bs_m.group("g"))
                if 15 <= val <= 90:
                    fcu_mpa = float(val)
                    fck_mpa = round(val * 0.8, 1)
                    concrete_grade = f"C{val}"

    fck_m = _FCK_RE.search(text)
    if fck_m:
        fck_mpa = float(fck_m.group("v"))
    fcu_m = _FCU_RE.search(text)
    if fcu_m:
        fcu_mpa = float(fcu_m.group("v"))

    fyk_m = _FYK_RE.search(text)
    if fyk_m:
        fyk_mpa = float(fyk_m.group("v"))
    else:
        b_m = _STEEL_GRADE_RE.search(text)
        if b_m:
            fyk_mpa = float(b_m.group("v"))
        else:
            astm_m = _ASTM_GRADE_RE.search(text)
            if astm_m:
                grade_ksi = float(astm_m.group("g"))
                fyk_mpa = round(grade_ksi * 6.89476, 1)

    exp_m = _EXPOSURE_RE.search(text)
    if exp_m:
        exposure_class = exp_m.group(1).upper()

    lower = text.lower()
    if "cantilever" in lower:
        support_condition = "cantilever"
    elif "continuous" in lower or "cont." in lower:
        support_condition = "continuous"
    elif "simply supported" in lower or "simple span" in lower or "s.s." in lower:
        support_condition = "simply_supported"

    return MaterialSpec(
        concrete_grade=concrete_grade,
        fck_mpa=fck_mpa,
        fcu_mpa=fcu_mpa,
        fyk_mpa=fyk_mpa,
        exposure_class=exposure_class,
        support_condition=support_condition,
    )


def extract_general_notes(
    text: str,
    llm_mode: str = "off",
    ollama_url: str | None = None,
    ollama_model: str | None = None,
) -> tuple[MaterialSpec, list[str]]:
    """Extract project-wide defaults and spec notes deterministically, with optional local Ollama."""
    spec = parse_material_spec(text)
    notes: list[str] = []

    for line in text.splitlines():
        cleaned = line.strip()
        if not cleaned:
            continue
        if any(
            kw in cleaned.lower()
            for kw in (
                "concrete",
                "cover",
                "exposure",
                "reinforcement",
                "crank",
                "transfer",
                "lap",
                "anchorage",
                "grade",
                "fyk",
                "fck",
            )
        ):
            notes.append(cleaned)

    if llm_mode == "ollama" and ollama_url and ollama_model and text.strip():
        try:
            payload = json.dumps(
                {
                    "model": ollama_model,
                    "prompt": (
                        "Summarize structural general notes (concrete grade, steel grade, "
                        "nominal cover, exposure class, special detailing) in 3 concise bullet points:\n"
                        + text[:3000]
                    ),
                    "stream": False,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                f"{ollama_url.rstrip('/')}/api/generate",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                summary = data.get("response", "").strip()
                if summary:
                    notes.append(f"[Ollama Summary] {summary}")
        except Exception:
            # Always gracefully degrade to deterministic notes with zero failure
            pass

    return spec, notes
