from __future__ import annotations

import math
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @model_validator(mode="before")
    @classmethod
    def _strip_computed_fields(cls, data: object) -> object:
        if isinstance(data, dict) and cls.model_computed_fields:
            return {k: v for k, v in data.items() if k not in cls.model_computed_fields}
        return data


class DesignCode(StrEnum):
    EC2 = "ec2"
    BS8110 = "bs8110"
    ACI318 = "aci318"
    CUSTOM = "custom"


class DocumentRole(StrEnum):
    GA_DRAWING = "ga_drawing"
    DETAIL_SHEET = "detail_sheet"
    CALC_PACK = "calc_pack"
    SCHEDULE_BBS = "schedule_bbs"
    BOQ = "boq"
    BIM_IFC = "bim_ifc"
    GENERAL_NOTES = "general_notes"


class ExtractionMode(StrEnum):
    VECTOR_PDF = "vector_pdf"
    DXF = "dxf"
    IFC = "ifc"
    SPREADSHEET = "spreadsheet"
    OCR = "ocr"
    MANUAL = "manual"


class MemberType(StrEnum):
    BEAM = "beam"
    COLUMN = "column"
    SLAB = "slab"
    WALL = "wall"
    FOOTING = "footing"
    PILE_CAP = "pile_cap"
    STAIRCASE = "staircase"
    UNKNOWN = "unknown"


class IssueSeverity(StrEnum):
    CRITICAL = "critical"
    WARNING = "warning"
    INFO = "info"


class IssueCategory(StrEnum):
    CROSS_DOC_DIFF = "cross_doc_diff"
    CODE_VIOLATION = "code_violation"
    LOAD_PATH = "load_path"
    ORPHAN_MEMBER = "orphan_member"
    SANITY_GUARD = "sanity_guard"
    CUSTOM_RULE = "custom_rule"


class ReviewStatus(StrEnum):
    OPEN = "open"
    FIXED = "fixed"
    FALSE_POSITIVE = "false_positive"
    WAIVED = "waived"


class BoundingBox(StrictModel):
    """Normalized page coordinates in PDF points (origin top-left) or DXF sheet space."""

    x0: float = Field(..., ge=0.0)
    y0: float = Field(..., ge=0.0)
    x1: float = Field(..., ge=0.0)
    y1: float = Field(..., ge=0.0)

    @model_validator(mode="after")
    def validate_bounds(self) -> BoundingBox:
        if self.x1 < self.x0 or self.y1 < self.y0:
            raise ValueError("BoundingBox requires x1 >= x0 and y1 >= y0.")
        return self


class SourcePointer(StrictModel):
    """Exact traceback pin connecting any claim or issue back to a document coordinate."""

    document_id: str
    filename: str
    doc_role: DocumentRole
    page: int = Field(default=1, ge=1)
    bbox: BoundingBox | None = None
    sheet_ref: str | None = None          # e.g. "S-102" or Excel cell "D14" or IFC GlobalId
    raw_snippet: str = ""
    extraction_mode: ExtractionMode
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)


class RebarGroup(StrictModel):
    """A single bar set, e.g. '4T16' (count-based) or 'T10-200 c/c' (spacing-based)."""

    raw_text: str
    grade_prefix: str = "T"               # T, Y, H, R, # (imperial)
    diameter_mm: float = Field(..., gt=0.0, le=60.0)
    bar_count: int | None = Field(default=None, ge=1)
    spacing_mm: float | None = Field(default=None, gt=0.0)
    legs: int = Field(default=2, ge=1)    # Relevant for shear links/stirrups

    @model_validator(mode="after")
    def validate_count_or_spacing(self) -> RebarGroup:
        if self.bar_count is None and self.spacing_mm is None:
            raise ValueError("RebarGroup must specify either bar_count or spacing_mm.")
        return self

    @computed_field
    @property
    def area_mm2(self) -> float:
        """Total bar area (mm^2) for discrete bars, or mm^2/m width for spaced bars."""
        single_bar = math.pi * (self.diameter_mm ** 2) / 4.0
        if self.bar_count is not None:
            return round(self.bar_count * single_bar, 2)
        assert self.spacing_mm is not None
        return round((1000.0 / self.spacing_mm) * single_bar, 2)


class ReinforcementSpec(StrictModel):
    """Structured longitudinal and shear reinforcement parsed for a structural member."""

    top_bars: list[RebarGroup] = Field(default_factory=list)
    bottom_bars: list[RebarGroup] = Field(default_factory=list)
    vertical_bars: list[RebarGroup] = Field(default_factory=list)   # Columns / walls
    links: RebarGroup | None = None
    as_required_top_mm2: float | None = Field(default=None, ge=0.0)
    as_required_bottom_mm2: float | None = Field(default=None, ge=0.0)
    as_required_total_mm2: float | None = Field(default=None, ge=0.0)
    lap_length_mm: float | None = Field(default=None, gt=0.0)
    anchorage_length_mm: float | None = Field(default=None, gt=0.0)

    @computed_field
    @property
    def as_provided_top_mm2(self) -> float | None:
        return round(sum(b.area_mm2 for b in self.top_bars), 2) if self.top_bars else None

    @computed_field
    @property
    def as_provided_bottom_mm2(self) -> float | None:
        return round(sum(b.area_mm2 for b in self.bottom_bars), 2) if self.bottom_bars else None

    @computed_field
    @property
    def as_provided_vertical_mm2(self) -> float | None:
        return round(sum(b.area_mm2 for b in self.vertical_bars), 2) if self.vertical_bars else None


class SectionGeometry(StrictModel):
    """All dimensions strictly normalized to millimeters (mm)."""

    width_mm: float | None = Field(default=None, gt=0.0)        # b (beam/col/pad width)
    depth_mm: float | None = Field(default=None, gt=0.0)        # h (beam depth / col dim / thickness)
    thickness_mm: float | None = Field(default=None, gt=0.0)    # Slab / wall thickness
    span_mm: float | None = Field(default=None, gt=0.0)         # Clear or effective span L
    height_mm: float | None = Field(default=None, gt=0.0)       # Storey / clear column height
    diameter_mm: float | None = Field(default=None, gt=0.0)     # Circular columns / piles
    cover_mm: float | None = Field(default=None, ge=0.0)        # Nominal concrete cover

    @computed_field
    @property
    def gross_area_mm2(self) -> float | None:
        if self.diameter_mm is not None:
            return round(math.pi * (self.diameter_mm ** 2) / 4.0, 2)
        if self.width_mm is not None and self.depth_mm is not None:
            return round(self.width_mm * self.depth_mm, 2)
        return None


class MaterialSpec(StrictModel):
    concrete_grade: str | None = None        # e.g. "C30/37", "C25", "4000 psi"
    fck_mpa: float | None = Field(default=None, gt=0.0)  # Cylinder strength (MPa)
    fcu_mpa: float | None = Field(default=None, gt=0.0)  # Cube strength (MPa, BS 8110)
    fyk_mpa: float | None = Field(default=None, gt=0.0)  # Steel characteristic yield (MPa)
    exposure_class: str | None = None        # e.g. "XC1", "XC3", "XS1"
    support_condition: Literal["simply_supported", "continuous", "cantilever", "unknown"] = "unknown"
