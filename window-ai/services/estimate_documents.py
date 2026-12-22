"""Customer-safe estimate view and the server-rendered PDF.

``customer_view`` is the only shape that leaves the business: it never
includes dealer cost, profit, floors, or the raw engine responses.
"""
from __future__ import annotations

import base64
import functools
import io
import math
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from services import business_settings, payment_schedule
from services.doors import faces as door_faces
from services.doors.handles import door_handle, handle_library, handle_photo_path
from services.descriptions import _fraction
from services.doors.pipeline import CAMBER_RISE_IN, door_lites
from services.windowcity.layout import exterior_colour

# A copy of frontend/public/branding/better-view-solutions.png: the API's Vercel
# bundle does not include frontend/, so the PDF printed the name instead of the logo.
LOGO_PATH = Path(__file__).resolve().parent / "assets" / "better-view-solutions.png"


def _iso(value: Any) -> str | None:
    if value is None:
        return None
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def _with_window_colours(windows: dict[str, Any], row, pricing: dict[str, Any]) -> dict[str, Any]:
    """Snapshots priced before drawings carried a colour take it from the saved line."""
    lines = windows.get("lines") or []
    if all(not line.get("drawing") or line["drawing"].get("exterior_colour") for line in lines):
        return windows
    from services.customer_estimates import apply_tier

    tier = next((t for t in row.tiers or [] if str(t.get("id")) == str(pricing.get("selected_tier") or pricing.get("quoted_tier"))), None)
    specs = {str(line.get("id")): line.get("spec") or {} for line in apply_tier(row.windows or [], tier)}
    return {**windows, "lines": [
        {**line, "drawing": {**line["drawing"], "exterior_colour": exterior_colour(specs.get(str(line.get("id"))) or {})}}
        if line.get("drawing") and not line["drawing"].get("exterior_colour") else line
        for line in lines
    ]}


def _with_door_handles(openings: list[dict[str, Any]], row) -> list[dict[str, Any]]:
    """Snapshots priced before door lines carried their handle take it from the saved door."""
    if all("handle" in opening for opening in openings):
        return openings
    pipes = {str(door.get("id")): (door.get("spec") or {}).get("pipeline") for door in row.doors or []}
    return [opening if "handle" in opening else {**opening, "handle": door_handle(pipes.get(str(opening.get("id"))))}
            for opening in openings]


# The caption the door builder gives a door-on-the-house picture (HOUSE_PHOTO_CAPTION in HousePhotoView.tsx).
# It shows on its door in the customer portal only: the PDF, the document the customer signs, keeps to the drawing.
HOUSE_PHOTO_CAPTION = "Door on the house"


def _house_photos(row) -> dict[str, str]:
    """Each door line's latest door-on-the-house picture the rep saved: line id -> photo id."""
    from sqlalchemy.orm import object_session

    from db.models import EstimatePhoto

    session = object_session(row)
    if session is None or getattr(row, "id", None) is None:
        return {}
    photos = (
        session.query(EstimatePhoto.id, EstimatePhoto.line_id)
        .filter(EstimatePhoto.estimate_id == row.id, EstimatePhoto.caption == HOUSE_PHOTO_CAPTION, EstimatePhoto.line_id.isnot(None))
        .order_by(EstimatePhoto.created_at)
        .all()
    )
    return {str(line_id): str(photo_id) for photo_id, line_id in photos}  # later ones win


def _with_house_photos(openings: list[dict[str, Any]], photos: dict[str, str]) -> list[dict[str, Any]]:
    return [{**opening, "house_photo": {"id": photos[str(opening.get("id"))]}} if str(opening.get("id")) in photos else opening
            for opening in openings]


def _copy_lines(text: Any) -> list[str]:
    """Settings text as list items: one per line, bullets and blank lines dropped."""
    return [line.strip().lstrip("*•-").strip() for line in str(text or "").splitlines() if line.strip().lstrip("*•-").strip()]


def collection_key(spec: dict[str, Any]) -> str | None:
    """The window series ('classic', 'heritage', ...) or patio door type a line belongs to."""
    from services.windowcity import layout
    from services.windowcity.catalog import CatalogError, style

    kind = spec.get("type") or "window"
    if kind in ("patio_sliding", "patio_swing"):
        return kind
    if kind == "patio_lite":
        return "patio_sliding"  # WC-550 sidelites and WC-551 transoms go with the sliding doors
    if kind in ("unit", "bay_bow") and spec.get("layout"):
        return spec.get("series") or layout.DEFAULT_SERIES
    lite = next((item for item in spec.get("lites") or [] if isinstance(item, dict)), None)
    name = spec.get("style") or (lite or {}).get("style")
    if not name:
        return None
    try:
        found = style(str(name))
    except CatalogError:
        return None
    code = found["code"]
    return next((key for key, series in layout.SERIES.items() if code in series["styles"].values()), found.get("collection"))


def _collection_title(key: str, configured: dict[str, Any]) -> str:
    from services.windowcity import layout

    if (configured.get(key) or {}).get("title"):
        return str(configured[key]["title"])
    if key == "patio_sliding":
        return "Sliding patio doors"
    if key == "patio_swing":
        return "Swing patio doors"
    return f"{layout.SERIES.get(key, {}).get('label') or key.replace('_', ' ').title()} windows"


def _colour_names(values: list[Any], default: str = "") -> str:
    names: list[str] = []
    for value in values:
        name = str(value or default).strip().replace("_", " ")
        if name and name.title() not in names:
            names.append(name.title())
    return ", ".join(names)


def _quoted_specs(row, window_lines: list[dict[str, Any]], tier: dict[str, Any] | None) -> list[tuple[dict[str, Any], int]]:
    """(spec, qty) of each priced window line, from the saved lines with the quoted option applied,
    so an option that moves the job to Heritage describes Heritage."""
    from services.customer_estimates import apply_tier

    specs = {str(line.get("id")): line.get("spec") or {} for line in apply_tier(row.windows or [], tier)}
    return [(specs[str(line.get("id"))], int(line.get("qty") or 1))
            for line in window_lines if specs.get(str(line.get("id")))]


def _white_inside(specs: list[dict[str, Any]]) -> bool:
    return all(str(spec.get("colour_int") or "white").strip().lower() == "white" for spec in specs)


def _before_discount(block: dict[str, Any]) -> Any:
    """A section's or door's amount as its lines add up: before the offer discount
    (older snapshots priced their lines after it and have no base_subtotal)."""
    return block.get("base_subtotal", block.get("subtotal"))


def _door_casing_primed(spec: dict[str, Any]) -> bool:
    """A door gets our white primed casing unless it orders Palma's finished casing trim
    (QuickBooks estimate 1499: stained door, casing still primed in white)."""
    pipe = spec.get("pipeline")
    if isinstance(pipe, dict):
        return not (pipe.get("extras") or {}).get("casing")
    return not any(str((option or {}).get("category") or "").startswith("casing_trim") for option in spec.get("options") or [])


def _for_interior(lines: list[str], specs: list[dict[str, Any]], doors: list[dict[str, Any]] = ()) -> list[str]:
    """Lines promising casing/jambs "primed in white" only apply when every window interior is white
    and no door orders Palma's own casing."""
    if _white_inside(specs) and all(_door_casing_primed(spec) for spec in doors):
        return lines
    return [line for line in lines if "primed in white" not in line.lower()]


def _palma_warranty(doors: list[dict[str, Any]]) -> str:
    """Palma's Limited Warranty Certificate (Sep 2025), only the parts these doors have.
    Classic price-book doors don't record their finish the same way: panel and frame only."""
    parts = []
    materials = {str(spec.get("material") or "") for spec in doors}
    for material, years in (("fiberglass", 25), ("steel", 20)):
        if material in materials:
            parts.append(f"{material} door panels {years} years")
    pipes = [spec["pipeline"] for spec in doors if isinstance(spec.get("pipeline"), dict)]
    finishes = {((pipe.get("colours") or {}).get(side) or {}).get("type") for pipe in pipes for side in ("exterior", "interior")}
    if "painted" in finishes:
        parts.append("factory paint 10 years")
    if "stained" in finishes:
        parts.append("factory stain 5 years")
    if any(((pipe.get("glass") or {}).get("door") or {}).get("glazed") for pipe in pipes):
        parts.append("door glass units 10 years")
    if any((pipe.get("standard") or {}).get("lock") == "multipoint" for pipe in pipes):
        parts.append("multipoint handle sets 10 years")
    parts.append("composite frame for its lifetime")
    return f"Palma limited warranty, residential use: {', '.join(parts)}. Adding a storm door voids it."


def _door_notes(settings: dict[str, Any], doors: list[dict[str, Any]]) -> list[str]:
    """The door notes from Settings, plus what depends on the doors quoted: the extra
    weeks for grooved slabs and Palma's warranty (unless Settings has its own line for it)."""
    notes = _copy_lines(settings.get("door_general_notes"))
    if not notes or not doors:
        return notes
    if any(door_faces.is_grooved(pipe.get("material"), pipe.get("model"))
           for pipe in (spec.get("pipeline") for spec in doors) if isinstance(pipe, dict)):
        delivery = next((i for i, line in enumerate(notes) if "delivery time" in line.lower()), len(notes) - 1)
        notes.insert(delivery + 1, "Grooved doors take about 2 weeks longer.")
    if not any("palma" in line.lower() and "warranty" in line.lower() for line in notes):
        notes.append(_palma_warranty(doors))
    return notes


def _general_notes(settings: dict[str, Any], has_windows: bool, doors: list[dict[str, Any]]) -> list[str]:
    """Window City notes for windows, the Palma door notes for door-only estimates;
    both together print the window notes, then the door lines not already there."""
    window_notes = _copy_lines(settings.get("general_notes"))
    door_notes = _door_notes(settings, doors)
    if doors and not has_windows:
        return door_notes
    if not doors:
        return window_notes
    seen = {line.lower() for line in window_notes}
    return window_notes + [line for line in door_notes if line.lower() not in seen]


def product_collections(items: list[tuple[dict[str, Any], int]]) -> list[dict[str, Any]]:
    """One block per collection on the estimate: a scope summary and its standing features."""
    configured = business_settings.get_group("estimate_document").get("collections") or {}
    groups: dict[str, list[tuple[dict[str, Any], int]]] = {}
    for spec, qty in items:
        key = collection_key(spec)
        if key:
            groups.setdefault(key, []).append((spec, qty))
    blocks = []
    for key, group in groups.items():
        count = sum(qty for _, qty in group)
        specs = [spec for spec, _ in group]
        title = _collection_title(key, configured)
        noun = title[:-1] if count == 1 and title.endswith("s") else title
        summary = [f"To supply and install: {count} new {noun} as per the drawings in this estimate."]
        exterior = _colour_names([spec.get("colour_ext") or spec.get("color") for spec in specs], "white")
        interior = _colour_names([spec.get("colour_int") for spec in specs], "white")
        summary += [f"Exterior colour: {exterior}", f"Interior colour: {interior}"]
        features = _for_interior(_copy_lines((configured.get(key) or {}).get("features")), specs)
        blocks.append({"key": key, "title": title, "summary": summary, "features": features})
    return blocks


def document_copy(row, pricing: dict[str, Any] | None = None) -> dict[str, Any]:
    """Standing estimate copy (GST/HST number, general notes, payment terms, product features).

    `pricing`: the saved prices, or one option's own (`_option_included`)."""
    pricing = pricing or row.pricing_snapshot or {}
    settings = business_settings.get_group("estimate_document")
    tier = next((t for t in row.tiers or [] if str(t.get("id")) == str(pricing.get("selected_tier") or pricing.get("quoted_tier"))), None)
    window_lines = ((pricing.get("sections") or {}).get("windows") or {}).get("lines") or []
    items = _quoted_specs(row, window_lines, tier)
    door_specs = [opening.get("spec") or {} for opening in row.doors or []]
    default_schedule = _company_schedule(settings)
    own_schedule = getattr(row, "payment_schedule", None) or None
    typed_terms = _copy_lines(getattr(row, "payment_terms", None))
    # The estimate's own schedule wins; then terms typed before schedules existed; then the company default.
    schedule = own_schedule or (None if typed_terms else default_schedule)
    company = business_settings.get_group("company")
    return {
        "gst_number": str(company.get("gst_number") or "").strip(),
        # The builder's preview prints these in its contact bar and footer, as the PDF does.
        "company": {key: str(company.get(key) or "") for key in ("name", "phone", "email", "address", "website")},
        "general_notes": _for_interior(
            _general_notes(settings, bool(items), door_specs), [spec for spec, _ in items], door_specs),
        "payment_terms": payment_schedule.terms_lines(schedule) if schedule else typed_terms,
        "default_payment_terms": payment_schedule.terms_lines(default_schedule),
        # What the CRM bills against on import; None when only typed terms exist.
        "payment_schedule": schedule,
        "default_payment_schedule": default_schedule,
        "collections": product_collections(items),
        # Why one option rather than another, for the builder's preview: the customer's page and the PDF say the same.
        "option_reasons": option_reasons(row, [offered for offered in pricing.get("tiers") or [] if not offered.get("error")]),
    }


def door_spec_lines(opening: dict[str, Any]) -> list[str]:
    """A door's labelled spec lines (none for doors priced before them, or classic price-book doors)."""
    return list(opening.get("details") or []) if opening.get("scope") else []


def _company_schedule(settings: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        return payment_schedule.normalize(settings.get("payment_schedule"))
    except payment_schedule.PaymentScheduleError:
        return payment_schedule.normalize(payment_schedule.DEFAULT_SCHEDULE)


def _customer_totals(totals: dict[str, Any]) -> dict[str, Any]:
    return {key: totals.get(key) for key in ("subtotal", "hst", "tax_label", "tax_lines", "total", "base_subtotal", "discount", "currency")}


def _option_included(row, pricing: dict[str, Any], tier: dict[str, Any], door_section) -> dict[str, Any] | None:
    """What an option includes, line by line, for the customer who picks it: its own windows with their prices, colours
    and ratings. None when that is what the estimate lists anyway."""
    sections = (tier.get("scope") or {}).get("sections")
    if not sections or row.status == "accepted" or sections.get("windows") == (pricing.get("sections") or {}).get("windows"):
        return None
    as_option = {**pricing, "sections": sections, "selected_tier": tier.get("id"), "quoted_tier": tier.get("id")}
    copy = document_copy(row, as_option)
    return {
        "totals": _customer_totals(tier["scope"].get("totals") or {}),
        "windows": _with_window_colours(sections.get("windows") or {"lines": [], "subtotal": 0}, row, as_option),
        # Doors offered as options are listed on their own (`door_options`), each with its option's price.
        **({} if pricing.get("door_options") else {"doors": door_section(sections)}),
        "collections": copy["collections"],
        "general_notes": copy["general_notes"],
    }


# What a better window does for the home, in the window designer's own words (windowParts.tsx GOOD_TO_KNOW and
# COAT_NOTES, lib/windowWalkthrough.ts THREE_WAYS), so the customer reads at home what they heard at the visit.
_TRIPLE = "Triple glass: warmer to sit beside, with less condensation in winter"
_EXTRA_WARM = "A second coating facing the room, so double glass gets closer to triple"
_SUN = "Turns away about a third more of the sun's heat"
_FRAMES = {
    "heritage": "Heritage frame: rounded mouldings, like a hand-made wood window",
    "heritage_maximum": "Heritage Max frame: the slimmest, so more glass and light",
}


def _window_reasons(specs: list[dict[str, Any]]) -> list[str]:
    """What is true of every window here and worth telling. Patio doors are made their own way, so they aren't counted."""
    windows = [spec for spec in specs if not str(spec.get("type") or "").startswith("patio")]
    glazing = [spec.get("glazing") or {} for spec in windows]
    if not windows:
        return []
    out = []
    series = {collection_key(spec) for spec in windows}
    if len(series) == 1 and next(iter(series)) in _FRAMES:
        out.append(_FRAMES[next(iter(series))])
    triple = all(glass.get("triple") for glass in glazing)
    if triple:
        out.append(_TRIPLE)
    elif all(glass.get("i89") for glass in glazing):
        out.append(_EXTRA_WARM)
    if all(glass.get("coating") == "loe272" for glass in glazing):
        out.append(_SUN)
    return out


def option_reasons(row, tiers: list[dict[str, Any]]) -> dict[str, list[str]]:
    """Option id -> what its windows do that another option's don't. Nothing where every option has it."""
    from services.customer_estimates import apply_tier, is_door_option

    if row.status == "accepted":
        return {}
    looks = [tier for tier in row.tiers or [] if not is_door_option(tier) and any(str(shown.get("id")) == str(tier.get("id")) for shown in tiers)]
    if len(looks) < 2:
        return {}
    found = {str(tier.get("id")): _window_reasons([line.get("spec") or {} for line in apply_tier(row.windows or [], tier)]) for tier in looks}
    shared = set.intersection(*(set(lines) for lines in found.values()))
    return {key: [line for line in lines if line not in shared] for key, lines in found.items()}


def customer_view(row) -> dict[str, Any]:
    pricing = row.pricing_snapshot or {}
    sections = pricing.get("sections") or {}
    house = _house_photos(row)

    def doors_of(source: dict[str, Any]) -> dict[str, Any]:
        section = source.get("doors") or {"openings": [], "subtotal": 0}
        return {**section, "openings": _with_house_photos(_with_door_handles(section.get("openings") or [], row), house)}

    offered = [tier for tier in pricing.get("tiers") or [] if not tier.get("error")]
    reasons = option_reasons(row, offered)
    tiers = [
        {
            **{key: tier.get(key) for key in ("id", "name", "description", "customer_note", "subtotal", "hst", "total", "financing", "deposit", "selected", "door_ids")},
            "reasons": reasons.get(str(tier.get("id"))) or [],
            "included": _option_included(row, pricing, tier, doors_of),
        }
        for tier in offered
    ]
    acceptance = row.acceptance or None
    expired = bool(row.valid_until and row.valid_until < date.today())
    door_section = doors_of(sections)
    door_options = pricing.get("door_options") if row.status != "accepted" else None
    if door_options and door_options.get("openings"):
        door_options = {**door_options, "openings": _with_house_photos(_with_door_handles(door_options["openings"], row), house)}
    return {
        "estimate_number": row.estimate_number,
        "status": row.status,
        "revision_number": row.revision_number or 1,
        # Sizes not measured on site yet: taken from a same-model home, or talked through in the window designer.
        "preliminary": bool(getattr(row, "is_preliminary", False)),
        "sizes_from_model": bool(getattr(row, "home_model_id", None)),
        "customer_name": row.customer_name or "",
        "company_name": row.company_name or "",
        "email": row.email or "",
        "phone": row.phone or "",
        "project_name": row.project_name or "",
        "project_address": row.project_address or "",
        "salesperson": row.salesperson or "",
        "estimate_date": _iso(row.estimate_date),
        "valid_until": _iso(row.valid_until),
        "expired": expired,
        "description": row.description or "",
        "notes": row.notes or "",
        "terms": row.terms or "",
        "sections": {
            "windows": _with_window_colours(sections.get("windows") or {"lines": [], "subtotal": 0}, row, pricing),
            "doors": door_section,
            "adders": sections.get("adders") or {"lines": [], "subtotal": 0},
        },
        "totals": _customer_totals(pricing.get("totals") or {}),
        "tiers": tiers,
        "selected_tier": pricing.get("selected_tier"),
        "quoted_tier": pricing.get("quoted_tier"),
        # Doors offered as options (the customer picks one); gone once one is accepted.
        "door_options": door_options,
        "financing": pricing.get("financing"),
        "deposit": pricing.get("deposit") or 0,
        "company": business_settings.get_group("company"),
        "document": document_copy(row),
        "accepted": {
            "name": acceptance.get("name"),
            "accepted_at": acceptance.get("accepted_at"),
            "tier_name": acceptance.get("tier_name"),
            "total": acceptance.get("total"),
            "deposit": acceptance.get("deposit"),
        } if acceptance else None,
    }


# ------------------------------------------------------------------ PDF
def _money(value: Any) -> str:
    return f"${float(value or 0):,.2f}"


# Exterior capstock frame fill and edge, as in frontend/components/WindowUnitDrawing.tsx.
WINDOW_FRAME_COLOURS: dict[str, tuple[str, str]] = {
    "white": ("#f8fafc", "#64748b"),
    "black": ("#1f2328", "#0b0d10"),
    "dark bronze": ("#4a3a2c", "#2a2018"),
    "charcoal": ("#3b4146", "#23272a"),
    "sandstone": ("#d4c5a3", "#8f8161"),
    "sandalwood": ("#c9b48f", "#877454"),
}


def window_frame_colours(name: Any) -> tuple[str, str]:
    """Frame (fill, edge) for an exterior colour name; Cantor names like 'Jet Black' match 'black'."""
    key = str(name or "white").strip().lower()
    if key not in WINDOW_FRAME_COLOURS:
        key = next((known for known in sorted(WINDOW_FRAME_COLOURS, key=len, reverse=True) if known in key), "white")
    return WINDOW_FRAME_COLOURS[key]


# How wide each grille bar is, in inches (the book's sizes, p.24); frontend/lib/grilleBars.ts has the same.
GRILLE_BAR_IN = {"colonial": 0.625, "georgian": 0.6875, "pencil": 0.3125, "sdl": 1.25, "sdl classic": 1.25, "sdl heritage": 0.75}
# Bar (fill, edge) for the colours a frame doesn't come in.
GRILLE_COLOURS = {"brass": ("#c9a43c", "#7d6420"), "pewter": ("#8b9096", "#565b60")}


def grille_colours(name: Any, exterior: Any) -> tuple[str, str]:
    """A bar's (fill, edge) seen from outside, where two-tone bars are the frame's exterior colour."""
    key = str(name or "white").strip().lower()
    if "two" in key:
        return window_frame_colours(exterior)
    return next((pair for known, pair in GRILLE_COLOURS.items() if known in key), None) or window_frame_colours(key)


def grille_bar_positions(squares: int, start: float, length: float, sashes: bool = False) -> list[float]:
    """Where the bars cross one side of the glass. ``sashes``: two sashes meet in the middle of this side, and an
    even count is split between them, so the meeting rail stands where the middle bar would be."""
    return [start + length * i / squares for i in range(1, squares) if not (sashes and i * 2 == squares)]


def _section_outline(sec: dict[str, Any], w: float, h: float, inset: float, scale: float) -> list[tuple[float, float]] | None:
    """An arched section's outline in a ``w`` x ``h`` point box, ``inset`` inside its frame; None for a rectangle."""
    from services.windowcity import arches

    shape = arches.of(sec)
    if shape and shape.get("legs_in"):
        shape = {**shape, "legs_in": max(float(shape["legs_in"]) * scale - inset, 0)}
    return arches.outline(shape, w, h)


def window_drawing_flowable(geometry: dict[str, Any] | None, max_width: float, max_height: float, *, dimensions: bool = False):
    """An elevation of a window line, viewed from outside (reportlab points).

    Matches frontend/components/WindowUnitDrawing.tsx: the frame is drawn in the
    exterior colour, grille bars in theirs, swing lines meet at the hinge side,
    sliders and hung sashes get an arrow on the moving sash. ``dimensions`` adds the overall width under
    it and the height up its left side, as on the door drawings.
    """
    if not geometry or not geometry.get("sections"):
        return None
    if dimensions:
        inner = window_drawing_flowable(geometry, max_width - DIM_LEFT - 2, max_height - DIM_BOTTOM - 2)
        if inner is None:
            return None
        out, span = _dimensioned(inner)
        span(DIM_LEFT, DIM_LEFT + inner.width, _inch_label(float(geometry["width"])), True)
        span(DIM_BOTTOM, DIM_BOTTOM + inner.height, _inch_label(float(geometry["height"])), False)
        return out
    from reportlab.graphics.shapes import Drawing, Line, Polygon, PolyLine, Rect
    from reportlab.lib import colors

    from services.windowcity import arches

    W, H = float(geometry["width"]), float(geometry["height"])
    if W <= 0 or H <= 0:
        return None
    scale = min(max_width / W, max_height / H)
    fill, edge = window_frame_colours(geometry.get("exterior_colour"))
    frame = colors.HexColor(edge)
    glass = colors.HexColor("#e0f2fe")
    mark = colors.HexColor("#64748b")
    d = Drawing(W * scale, H * scale)
    inset = max(min(W, H) * scale * 0.035, 1.2)
    arched = any(arches.of(sec) for sec in geometry["sections"])
    if not arched:
        d.add(Rect(0, 0, W * scale, H * scale, fillColor=colors.HexColor(fill), strokeColor=frame, strokeWidth=0.5))

    def pt(x: float, y: float) -> tuple[float, float]:
        return x * scale, (H - y) * scale  # drawings are top-down, reportlab bottom-up

    for sec in geometry["sections"]:
        x0, y0 = pt(sec["x"], sec["y"] + sec["height"])
        w, h = sec["width"] * scale, sec["height"] * scale
        x, y, iw, ih = x0 + inset, y0 + inset, max(w - 2 * inset, 0), max(h - 2 * inset, 0)
        # An arch or round (windowcity/arches.py; its points run down from the top) in place of its box.
        curve = _section_outline(sec, iw, ih, inset, scale)
        if arched:  # each section has its own frame, so nothing is drawn beside a curve
            outer = _section_outline(sec, w, h, 0, scale)
            framing = dict(fillColor=colors.HexColor(fill), strokeColor=frame, strokeWidth=0.5)
            d.add(Polygon([v for px, py in outer for v in (x0 + px, y0 + h - py)], **framing) if outer else Rect(x0, y0, w, h, **framing))
        pane = dict(fillColor=glass, strokeColor=colors.HexColor("#94a3b8"), strokeWidth=0.3)
        d.add(Polygon([v for px, py in curve for v in (x + px, y + ih - py)], **pane) if curve else Rect(x, y, iw, ih, **pane))
        op, hinge = sec.get("op"), sec.get("hinge")
        bars = sec.get("grilles")
        if bars:
            across = grille_bar_positions(bars["across"], x, iw, op in ("single_slider", "double_slider"))
            down = grille_bar_positions(bars["down"], y, ih, op in ("single_hung", "double_hung"))
            runs = [(px, y, px, y + ih) for px in across] + [(x, py, x + iw, py) for py in down]
            if curve:  # bars stop at the curve
                ups = [(px, arches.span(curve, px - x, True)) for px in across]
                levels = [(py, arches.span(curve, y + ih - py, False)) for py in down]
                runs = [(px, y + ih - cut[1], px, y + ih - cut[0]) for px, cut in ups if cut]
                runs += [(x + cut[0], py, x + cut[1], py) for py, cut in levels if cut]
            bar, bar_edge = grille_colours(bars.get("colour"), geometry.get("exterior_colour"))
            width = max(GRILLE_BAR_IN.get(bars.get("style"), 0.625) * scale, 0.8)
            # Every edge first, then every bar, so the bars run through where they cross.
            for colour, stroke in ((bar_edge, width + 0.5), (bar, width)):
                for run in runs:
                    d.add(Line(*run, strokeColor=colors.HexColor(colour), strokeWidth=stroke))
        dash = dict(strokeColor=mark, strokeWidth=0.5, strokeDashArray=[2, 1.5])
        if op == "casement":
            pts = ([x, y + ih, x + iw, y + ih / 2, x, y] if hinge == "right"
                   else [x + iw, y + ih, x, y + ih / 2, x + iw, y])
            d.add(PolyLine(pts, **dash))
        elif op == "awning":
            d.add(PolyLine([x, y, x + iw / 2, y + ih, x + iw, y], **dash))
        elif op in ("single_slider", "double_slider"):
            d.add(Line(x + iw / 2, y, x + iw / 2, y + ih, strokeColor=frame, strokeWidth=0.8))
            cy = y + ih / 2
            if op == "double_slider" or hinge != "right":
                d.add(Line(x + iw * 0.1, cy, x + iw * 0.4, cy, strokeColor=mark, strokeWidth=0.6))
            if op == "double_slider" or hinge == "right":
                d.add(Line(x + iw * 0.6, cy, x + iw * 0.9, cy, strokeColor=mark, strokeWidth=0.6))
        elif op in ("single_hung", "double_hung"):
            d.add(Line(x, y + ih / 2, x + iw, y + ih / 2, strokeColor=frame, strokeWidth=0.8))
            d.add(Line(x + iw / 2, y + ih * 0.1, x + iw / 2, y + ih * 0.4, strokeColor=mark, strokeWidth=0.6))
    return d


def door_drawing_flowable(geometry: dict[str, Any] | None, max_width: float, max_height: float, *, dimensions: bool = False):
    """An elevation of a door opening, viewed from outside (reportlab points).

    Matches frontend/components/DoorDrawing.tsx: brickmould and frame, transom,
    sidelites, slab colour and panels, glass lites with grilles/SDL bars, hinges,
    handles (a double's inactive leaf carries the dummy), astragal and sill.
    ``dimensions`` adds the slab width(s) and door height, and the sidelite width and
    transom height when the rep set them (an assumed size is never labelled).
    """
    if not geometry or not geometry.get("doors"):
        return None
    from reportlab.graphics.shapes import Circle, Drawing, Ellipse, Group, Line, PolyLine, Polygon, Rect, Wedge
    from reportlab.lib import colors

    if dimensions:
        # Room for the labels: the widths under the drawing, the heights up its left side.
        inner = door_drawing_flowable(geometry, max_width - DIM_LEFT - 2, max_height - DIM_BOTTOM - 2)
        return _with_dimensions(inner, geometry) if inner is not None else None
    doors = int(geometry["doors"])
    sidelites = int(geometry.get("sidelites") or 0)
    # Snapshots priced before the CRM sections were added kept the slab in width/height.
    slab_w = float(geometry.get("slab_width") or geometry.get("width") or 36)
    slab_h = float(geometry.get("slab_height") or geometry.get("height") or 80)
    frame, mull = 2.0, 1.5
    side_w = float(geometry.get("sidelite_width") or 14.0)
    transom_h = float(geometry.get("transom_height") or 14.0) if geometry.get("transom") else 0.0
    inner_w = doors * slab_w + sidelites * (side_w + mull)
    total_w = inner_w + frame * 2
    total_h = slab_h + transom_h + (mull if transom_h else 0) + frame + 1.5
    # The brickmould sits 1.5" outside the frame on the sides and top.
    scale = min(max_width / (total_w + 3), max_height / (total_h + 1.5))
    ink = colors.HexColor("#334155")
    soft = colors.black  # outlines at 35%: soft, as competitor renders (DoorDrawing.tsx `soft`)
    slab_hex = geometry.get("slab_colour") or "#f8fafc"
    frame_hex = geometry.get("frame_colour") or "#f8fafc"
    slab_colour = _hex_colour(slab_hex)
    frame_colour = _hex_colour(frame_hex)
    slab_stain = _stain_swatch(geometry.get("stain"))
    frame_stain = _stain_swatch(geometry.get("frame_stain"))
    lock = geometry.get("lock")
    d = Drawing((total_w + 3) * scale, (total_h + 1.5) * scale)

    def rect(x: float, y: float, w: float, h: float, fill, stroke=soft, width=0.4) -> None:
        d.add(Rect((x + 1.5) * scale, (total_h - y - h) * scale, w * scale, h * scale, fillColor=fill, strokeColor=stroke, strokeWidth=width,
                   strokeOpacity=0.35 if stroke is soft else 1))

    def bands(x: float, y: float, w: float, h: float, stops, across: bool = True, steps: int = 24, radius: float = 0.0) -> None:
        """A linear gradient across the part (left to right) or down it; ``stops`` are (offset, hex[, opacity]).

        Opaque gradients are real PDF shadings. See-through ones (light and shade over a stain photo)
        can't be (a PDF shading has one opacity), so each stretch between two stops is stacked
        overlapping layers, thinning toward its faint end: no seams between bands, which on a flush
        slab would read as grooves."""
        stops = [(stop[0], stop[1], stop[2] if len(stop) > 2 else 1.0) for stop in stops]
        x0, y0 = (x + 1.5) * scale, (total_h - y - h) * scale
        if all(opacity >= 1 for _, _, opacity in stops):
            d.add(_Shading(x0, y0, w * scale, h * scale, [(offset, colour) for offset, colour, _ in stops], across, radius * scale))
            return

        def layer(a: float, b: float, colour: str, opacity: float) -> None:
            if across:
                d.add(Rect(x0 + a * w * scale, y0, (b - a) * w * scale, h * scale, fillColor=_hex_colour(colour), fillOpacity=opacity, strokeColor=None, strokeWidth=0))
            else:  # offsets run down the part; reportlab's y runs up
                d.add(Rect(x0, y0 + (1 - b) * h * scale, w * scale, (b - a) * h * scale, fillColor=_hex_colour(colour), fillOpacity=opacity, strokeColor=None, strokeWidth=0))

        for (a, ca, oa), (b, cb, ob) in zip(stops, stops[1:]):
            low, high = min(oa, ob), max(oa, ob)
            if b - a <= 0 or high <= 0.005:
                continue
            colour = ca if oa >= ob else cb
            if low > 0.005:
                layer(a, b, colour, low)
            for k in range(steps):
                reach = (b - a) * (1 - k / steps)  # each layer a little shorter, from the strong end
                layer(a, a + reach, colour, (high - low) / steps) if oa > ob else layer(b - reach, b, colour, (high - low) / steps)

    def wood(x: float, y: float, w: float, h: float, swatch) -> None:
        """Palma's stain photo on a part, grain up the door: STAIN_TILE_IN of door across each photo, every
        other one mirrored, from the frame's left edge, each stretched over the whole drawing height
        (the screen drawing's pattern: x 0, y -1.5, total_h + 3 tall)."""
        d.add(_StainFill((x + 1.5) * scale, (total_h - y - h) * scale, w * scale, h * scale, swatch, STAIN_TILE_IN * scale,
                         1.5 * scale, -1.5 * scale, (total_h + 3) * scale))

    def finish(x: float, y: float, w: float, h: float, colour, swatch, width: float = 0.4) -> None:
        """A part in its finish: the stain photo when there is one, else the colour; a soft outline."""
        if swatch is not None:
            rect(x, y, w, h, colour, stroke=None)
            wood(x, y, w, h, swatch)
            rect(x, y, w, h, None, width=width)
        else:
            rect(x, y, w, h, colour, width=width)

    def line(x1: float, y1: float, x2: float, y2: float, stroke, width: float) -> None:
        d.add(Line((x1 + 1.5) * scale, (total_h - y1) * scale, (x2 + 1.5) * scale, (total_h - y2) * scale, strokeColor=stroke, strokeWidth=width))

    def pt(x: float, y: float) -> tuple[float, float]:
        return (x + 1.5) * scale, (total_h - y) * scale

    dark_slab = _slab_is_dark(slab_hex)

    def pane(lx: float, ly: float, lw: float, lh: float, shape: str, family: str | None, framed: bool = True, design: str | None = None) -> None:
        """One piece of glass: a moulded frame round an insert, the glass, and the family's look: clear glass
        a hint of sky and garden, textured glass fine reeds, frosted a satin fade, a decorative design
        Trimlite's own picture of it (else a lattice), blinds, grilles, vent bar (as LiteShape in DoorDrawing.tsx)."""
        picture = _glass_picture(design) if family in ("decorative", "specialty") else None
        see_through = family in SEE_THROUGH
        frosted_glass = family in ("sandblast", "obscure")
        stops = GLASS_FROSTED_STOPS if frosted_glass else GLASS_STOPS
        fill = _hex_colour("#eef1f3" if not frosted_glass else "#eceff2")
        if framed:
            fw = GLASS_FRAME_IN
            # A shade off the slab; see-through over a stain photo so the grain runs on (_tint).
            moulding, moulding_opacity = _tint(slab_hex, 26 if dark_slab else -16, slab_stain is not None)
            edge = _hex_colour("#000000")
            cx, cy = pt(lx + lw / 2, ly + lh / 2)
            if shape == "oval":
                d.add(Ellipse(cx, cy, (lw / 2 + fw) * scale, (lh / 2 + fw) * scale, fillColor=moulding, fillOpacity=moulding_opacity, strokeColor=edge, strokeOpacity=0.35, strokeWidth=0.4))
            elif shape == "camber":
                d.add(Polygon(camber_points(lx - fw, ly - fw, lw + 2 * fw, lh + 2 * fw), fillColor=moulding, fillOpacity=moulding_opacity,
                              strokeColor=edge, strokeOpacity=0.35, strokeWidth=0.4))
            elif shape == "half":
                bx, by = pt(lx + lw / 2, ly + lh + fw)
                d.add(Wedge(bx, by, (lw / 2 + fw) * scale, 0, 180, fillColor=moulding, fillOpacity=moulding_opacity, strokeColor=edge, strokeOpacity=0.35, strokeWidth=0.4))
            else:
                mx, my = pt(lx - fw, ly + lh + fw)
                d.add(Rect(mx, my, (lw + 2 * fw) * scale, (lh + 2 * fw) * scale, fillColor=moulding, fillOpacity=moulding_opacity,
                           strokeColor=edge, strokeOpacity=0.35, strokeWidth=0.4))
        x, y = pt(lx, ly + lh)
        if shape == "camber":
            # A camber top (DoorDrawing.tsx LiteShape): one glass tone, as the oval and half moon.
            d.add(Polygon(camber_points(lx, ly, lw, lh), fillColor=_hex_colour("#e3edf3" if see_through else "#eceff2" if frosted_glass else "#eef1f3"),
                          strokeColor=colors.HexColor("#9aa3ab"), strokeWidth=0.3))
        elif shape == "oval":
            d.add(Ellipse(x + lw * scale / 2, y + lh * scale / 2, lw * scale / 2, lh * scale / 2, fillColor=fill, strokeColor=colors.HexColor("#9aa3ab"), strokeWidth=0.3))
        elif shape == "half":
            d.add(Wedge(x + lw * scale / 2, y, lw * scale / 2, 0, 180, fillColor=fill, strokeColor=colors.HexColor("#9aa3ab"), strokeWidth=0.3))
        else:
            if picture:
                d.add(_PictureFill(x, y, lw * scale, lh * scale, picture, slice_=lw / lh < 0.22))
            elif see_through:
                bands(lx, ly, lw, lh, [(offset, colour, 1.0) for offset, colour in GLASS_VIEW_STOPS], across=False, steps=30)
            else:
                # White in the middle, soft grey at the edges, a grey fade at the top and bottom (GlassFill in DoorDrawing.tsx).
                bands(lx, ly, lw, lh, [(offset, colour, 1.0) for offset, colour in stops], steps=30)
                if family != "blinds":
                    bands(lx, ly, lw, lh, [(offset, "#b9c0c6", opacity) for offset, opacity in GLASS_FADE_STOPS], across=False, steps=50)
            if family == "obscure":
                reed = lx + 0.4
                while reed < lx + lw - 0.01:
                    line(reed, ly, reed, ly + lh, colors.Color(0x9f / 255, 0xb0 / 255, 0xbd / 255, alpha=0.55), max(0.22 * scale, 0.2))
                    reed += REED_IN
            d.add(Rect(x, y, lw * scale, lh * scale, fillColor=None, strokeColor=colors.HexColor("#9aa3ab"), strokeWidth=0.3))
            if lw > 1 and lh > 1:
                d.add(Rect(*pt(lx + 0.25, ly + lh - 0.25), (lw - 0.5) * scale, (lh - 0.5) * scale, fillColor=None,
                           strokeColor=colors.white, strokeOpacity=0.7, strokeWidth=max(0.15 * scale, 0.3)))
        box = (lx, ly, lw, lh)
        pattern = colors.HexColor("#0369a1")
        thin = max(0.15 * scale, 0.25)
        if family in ("decorative", "specialty") and not picture and shape in ("rect", "oval"):
            for x1, y1, x2, y2 in _lattice(box, shape, GLASS_LATTICE_IN):
                d.add(Line(*pt(x1, y1), *pt(x2, y2), strokeColor=pattern, strokeOpacity=0.5, strokeWidth=thin))
            if shape == "rect" and lw > 6 and lh > 6:
                b = GLASS_BORDER_IN
                d.add(Rect(*pt(lx + b, ly + lh - b), (lw - 2 * b) * scale, (lh - 2 * b) * scale, fillColor=None, strokeColor=pattern, strokeOpacity=0.6, strokeWidth=thin))
        elif family == "blinds" and shape == "rect":
            row = ly + 1.5
            while row < ly + lh:
                line(lx, row, lx + lw, row, colors.HexColor("#f8fafc"), 0.7 * scale)
                row += 1.5
        elif family in ("grills", "sdl") and shape == "rect":
            # As LiteShape: one vertical bar, horizontal bars about every 12".
            bars = colors.HexColor("#f8fafc")
            line(lx + lw / 2, ly, lx + lw / 2, ly + lh, bars, 0.8 * scale)
            rows = max(2, _js_round(lh / 12))
            for i in range(max(1, _js_round(lh / 12) - 1)):
                row_y = ly + (i + 1) * lh / rows
                line(lx, row_y, lx + lw, row_y, bars, 0.8 * scale)
        elif family == "vented" and shape == "rect":
            line(lx, ly + lh / 2, lx + lw, ly + lh / 2, colors.HexColor("#334155"), 0.9 * scale)

    def camber_points(lx: float, ly: float, lw: float, lh: float) -> list[float]:
        """A camber-topped lite's outline in points: straight sides, the top arching CAMBER_RISE_IN up in the middle."""
        top = [(lx + lw * i / 16, ly + CAMBER_RISE_IN * (1 - math.sin(math.pi * i / 16))) for i in range(17)]
        return [v for point in [(lx, ly + lh), *top, (lx + lw, ly + lh)] for v in pt(*point)]

    def lites(ox: float, oy: float, w: float, h: float, glass: dict[str, Any] | None, framed: bool = True,
              layout: dict[str, Any] | None = None) -> list[tuple[float, float, float, float, str]]:
        if not glass:
            return []
        # The glass layout saved with the drawing (pipeline.glass_layout); snapshots before it place glass as they did.
        found = door_lites(glass.get("size"), w, h, layout=layout or {})
        for lx, ly, lw, lh, shape in found:
            pane(ox + lx, oy + ly, lw, lh, shape, glass.get("family"), framed=framed, design=glass.get("design"))
        return found

    def grain(ox: float, oy: float, w: float, h: float, base_hex: str | None = None) -> None:
        """Wood grain on a stained slab, sidelite or transom frame (mirrors Grain in DoorDrawing.tsx);
        a part drawn with its stain photo has none."""
        if not geometry.get("grain"):
            return
        base_hex = base_hex or slab_hex
        # Faint, fine and wavy: a texture, not lines that read as grooves on a flush slab.
        stroke = _hex_colour(base_hex, GRAIN_SHADE_DARK if _slab_is_dark(base_hex) else GRAIN_SHADE_LIGHT)
        for index, gx in enumerate(_grain_lines(w)):
            points: list[float] = []
            for gy in _grain_rows(h):
                points += pt(ox + gx + GRAIN_WAVE_IN * math.sin(gy / GRAIN_WAVE_PERIOD + index * 1.7), oy + gy)
            d.add(PolyLine(points, strokeColor=stroke, strokeWidth=max(GRAIN_STROKE_IN * scale, 0.12)))

    def paint_grain(ox: float, oy: float, w: float, h: float) -> None:
        """Oak grain showing through the paint on a woodgrain fiberglass part (PaintGrain in DoorDrawing.tsx)."""
        if not geometry.get("paint_grain") or geometry.get("grain"):
            return
        stroke = _hex_colour(slab_hex, PAINT_GRAIN_SHADE_DARK if dark_slab else PAINT_GRAIN_SHADE_LIGHT)
        for streak in paint_grain_lines(w, h):
            points = [v for x, y in streak for v in pt(ox + x, oy + y)]
            d.add(PolyLine(points, strokeColor=stroke, strokeWidth=max(PAINT_GRAIN_STROKE_IN * scale, 0.1), strokeLineCap=1))

    # Brickmould, then the frame (in its stain photo when stained), lit from the left.
    d.add(Rect(0, 0, (total_w + 3) * scale, (total_h + 1.5) * scale, fillColor=_hex_colour(frame_hex, -25), strokeColor=None))
    if frame_stain is not None:
        # A stained brickmould shows its stain, a little darker than the frame (the screen lays the stain
        # over the trim colour at 75%); the trim colour alone read as a flat band round the door.
        wood(-1.5, -1.5, total_w + 3, total_h + 1.5, frame_stain)
        d.add(Rect(0, 0, (total_w + 3) * scale, (total_h + 1.5) * scale, fillColor=colors.black, fillOpacity=0.15, strokeColor=None, strokeWidth=0))
    finish(0, 0, total_w, total_h, frame_colour, frame_stain)
    bands(0, 0, total_w, total_h, SHADE_STOPS)
    door_top = frame + transom_h + (mull if transom_h else 0)
    if transom_h:
        rect(frame, frame, inner_w, transom_h, _hex_colour(frame_hex, -10), stroke=None)
        transom_glass = str(geometry.get("transom_glass") or "")
        family = "decorative" if "decorative" in transom_glass or "wrought" in transom_glass else "sandblast" if "sandblast" in transom_glass or not transom_glass else "grills" if "grill" in transom_glass or "sdl" in transom_glass else "clear"
        pane(frame + 2, frame + 2, inner_w - 4, transom_h - 4, "rect", family, framed=False)
    sidelite_glass = list(geometry.get("sidelite_glass") or [])
    parts: list[tuple[str, int]] = []
    if sidelites:
        parts.append(("sidelite", 0))
    parts += [("door", index) for index in range(doors)]
    if sidelites == 2:
        parts.append(("sidelite", 1))
    cursor = frame
    for kind, index in parts:
        if kind == "sidelite":
            right = index == 1  # the mullion sits between the door and each sidelite
            cursor += mull if right else 0
            side_glass = sidelite_glass[index] if index < len(sidelite_glass) else None
            # Direct-set glass sits in the frame itself: the thin surround is the frame's finish.
            direct = _is_direct_set((side_glass or {}).get("size"))
            finish(cursor, door_top, side_w, slab_h, frame_colour if direct else slab_colour, frame_stain if direct else slab_stain)
            if (frame_stain if direct else slab_stain) is None:
                grain(cursor, door_top, side_w, slab_h, frame_hex if direct else slab_hex)
            if not direct and slab_stain is None:
                paint_grain(cursor, door_top, side_w, slab_h)
            side_faces = geometry.get("sidelite_faces")
            side_face = side_faces[index] if isinstance(side_faces, list) and index < len(side_faces) else None
            if isinstance(side_face, dict):
                _draw_face(d, side_face.get("elements") or [], lambda x, y, ox=cursor: pt(ox + x, door_top + y), scale, side_w, slab_h, slab_hex,
                           wood=not direct and slab_stain is not None)
            drawn = lites(cursor, door_top, side_w, slab_h, side_glass, framed=not direct)
            if not drawn and side_faces is None:
                # Snapshots priced before sidelite faces: an outline for the panel.
                rect(cursor + 3, door_top + 6, side_w - 6, slab_h - 12, None, stroke=_hex_colour(slab_hex, -30), width=0.4)
            cursor += side_w + (0 if right else mull)
            continue
        finish(cursor, door_top, slab_w, slab_h, slab_colour, slab_stain)
        if slab_stain is None:
            grain(cursor, door_top, slab_w, slab_h)
            paint_grain(cursor, door_top, slab_w, slab_h)
        door_glass = geometry.get("door_glass") or {}
        face = geometry.get("face") if isinstance(geometry.get("face"), dict) else None
        # The design and glass are drawn as Palma shows them, with the handle on the right; a door hinged on the
        # right, and a double's right-hand door, are their mirror image (DoorDrawing.tsx `mirror`). The grain, light
        # and handle stay as they are.
        hinge_side = "right" if geometry.get("hinge_side") == "right" else "left"
        hinge_left = index == 0 if doors == 2 else hinge_side == "left"
        design_from = len(d.contents)
        if face is not None:
            # Glass already removed the elements it covers (pipeline.door_drawing).
            _draw_face(d, face.get("elements") or [], lambda x, y, ox=cursor: ((ox + x + 1.5) * scale, (total_h - door_top - y) * scale), scale, slab_w, slab_h, slab_hex,
                       wood=slab_stain is not None)
        for px, py, pw, ph in [] if face is not None else _door_panels(str(geometry.get("model") or ""), slab_w, slab_h, door_lites(door_glass.get("size"), slab_w, slab_h) if door_glass else []):
            for inset, amount in ((0.0, -12), (1.2, 8)):
                tone, opacity = _tint(slab_hex, amount, slab_stain is not None)
                rx, ry = pt(cursor + px + inset, door_top + py + ph - inset)
                d.add(Rect(rx, ry, (pw - 2 * inset) * scale, (ph - 2 * inset) * scale, fillColor=tone, fillOpacity=opacity, strokeColor=None, strokeWidth=0))
        lites(cursor, door_top, slab_w, slab_h, door_glass or None, layout=geometry.get("glass_layout"))
        if not hinge_left and len(d.contents) > design_from:
            design = d.contents[design_from:]
            del d.contents[design_from:]
            centre = (cursor + slab_w / 2 + 1.5) * scale
            d.add(Group(*design, transform=(-1, 0, 0, 1, centre * 2, 0)))
        bands(cursor, door_top, slab_w, slab_h, SHADE_STOPS)
        # Handing seen from outside (DoorDrawing.tsx hingeSide): a single's hinges on that side; a double keeps a
        # leaf hinged at each jamb and puts the active (keyed) one on that side.
        handle_x = cursor + slab_w - 3.2 if hinge_left else cursor + 3.2
        # No hinges: our entry doors swing in, so the outside view never shows them (DoorDrawing.tsx).
        pull_bar = float(geometry.get("pull_bar_in") or 0) if lock == "pull_bar" else 0.0
        inactive = doors == 2 and index != (1 if hinge_side == "right" else 0)
        if pull_bar:
            # To scale, as in DoorDrawing.tsx pullBarTop(): centred ~42" off the floor, 4" inside the slab.
            bar = min(pull_bar, slab_h - 8)
            centre = max(42.0, bar / 2 + 6)
            if centre + bar / 2 > slab_h - 4:
                centre = slab_h - 4 - bar / 2
            top = door_top + slab_h - (centre + bar / 2)
            # Metal bar with a soft shadow, two stand-offs and a light edge (PullBar in DoorDrawing.tsx).
            bw = PULL_BAR_IN
            sx, sy = pt(handle_x - bw / 2 - 0.5, top + 0.4 + bar)
            d.add(Rect(sx, sy, bw * scale, bar * scale, rx=bw / 2 * scale, ry=bw / 2 * scale, fillColor=colors.black, fillOpacity=0.35, strokeColor=None, strokeWidth=0))
            for stand in (top + 2.2, top + bar - 3.2):
                rect(handle_x - bw / 2 - 0.9, stand, 0.9, 1, colors.HexColor("#3a3a3a"), stroke=colors.HexColor("#cfcfcf"), width=max(0.12 * scale, 0.2))
            bx, by = pt(handle_x - bw / 2, top + bar)
            bands(handle_x - bw / 2, top, bw, bar, METAL_STOPS, radius=bw / 2)
            d.add(Rect(bx, by, bw * scale, bar * scale, rx=bw / 2 * scale, ry=bw / 2 * scale, fillColor=None, strokeColor=colors.HexColor("#d9d9d9"),
                       strokeOpacity=0.55, strokeWidth=max(0.12 * scale, 0.2)))
            line(handle_x - bw * 0.12, top + 0.8, handle_x - bw * 0.12, top + bar - 0.8, colors.Color(1, 1, 1, alpha=0.35), max(0.15 * scale, 0.25))
        elif lock in ("multipoint", "pull_bar"):
            # A handle set (HandleSet in DoorDrawing.tsx): a metal plate with a soft shadow and a light edge, so it
            # shows on a dark door, the lever toward the hinges and the key above it; a double's inactive leaf
            # carries the dummy (no key).
            pw, ph, top_above = HANDLE_PLATE
            floor = door_top + slab_h
            top = floor - top_above
            radius = pw / 3 * scale
            sx, sy = pt(handle_x - pw / 2 - 0.35, top + 0.35 + ph)
            d.add(Rect(sx, sy, pw * scale, ph * scale, rx=radius, ry=radius, fillColor=colors.black, fillOpacity=0.3, strokeColor=None, strokeWidth=0))
            bands(handle_x - pw / 2, top, pw, ph, METAL_STOPS, radius=pw / 3)
            px_, py_ = pt(handle_x - pw / 2, top + ph)
            d.add(Rect(px_, py_, pw * scale, ph * scale, rx=radius, ry=radius, fillColor=None, strokeColor=colors.HexColor("#d9d9d9"),
                       strokeOpacity=0.5, strokeWidth=max(0.12 * scale, 0.2)))
            lever_y = floor - HANDLE_FLOOR_IN - 0.5
            lx_, ly_ = pt(handle_x - 4.4 if hinge_left else handle_x - 0.2, lever_y + 1)
            d.add(Rect(lx_, ly_, 4.6 * scale, 1 * scale, rx=0.5 * scale, ry=0.5 * scale, fillColor=colors.HexColor("#111111"),
                       strokeColor=colors.HexColor("#d9d9d9"), strokeOpacity=0.5, strokeWidth=max(0.1 * scale, 0.2)))
            if not inactive:
                d.add(Circle(*pt(handle_x, top + ph * 0.25), max(0.42 * scale, 0.4), fillColor=colors.HexColor("#d9d9d9"), fillOpacity=0.8, strokeColor=None))
        else:
            # Double-bore prep: a knob, and a deadbolt above it (hardware by others), in metal with a shadow.
            floor = door_top + slab_h
            for above, radius in ((HANDLE_FLOOR_IN - 2.5, 1.2), *(() if inactive else ((HANDLE_FLOOR_IN + 3, 0.8),))):
                d.add(Circle(*pt(handle_x - 0.25, floor - above + 0.3), max(radius * scale, 0.6), fillColor=colors.black, fillOpacity=0.3, strokeColor=None))
                d.add(Circle(*pt(handle_x, floor - above), max(radius * scale, 0.6), fillColor=colors.HexColor("#8a8f94"),
                             strokeColor=colors.HexColor("#d9d9d9"), strokeOpacity=0.55, strokeWidth=max(0.12 * scale, 0.2)))
        if doors == 2 and index == 1:
            # The astragal, a strip in the door's colour over the gap where the leaves meet (DoorDrawing.tsx).
            rect(cursor - ASTRAGAL_IN / 2, door_top, ASTRAGAL_IN, slab_h, None if slab_stain else _hex_colour(slab_hex),
                 stroke=_hex_colour(slab_hex, -60), width=max(0.15 * scale, 0.25))
            bands(cursor - ASTRAGAL_IN / 2, door_top, ASTRAGAL_IN, slab_h, BAR_STOPS, steps=5)
        cursor += slab_w
    # Jambs, head and mullions shaded like rounded posts (DoorDrawing.tsx).
    bands(0, 0, frame, door_top + slab_h, BAR_STOPS, steps=5)
    bands(total_w - frame, 0, frame, door_top + slab_h, BAR_STOPS, steps=5)
    bands(0, 0, total_w, frame, BAR_STOPS, across=False, steps=5)
    if transom_h:
        bands(frame, frame + transom_h, inner_w, mull, BAR_STOPS, across=False, steps=4)
    edge_x = frame
    for i, (kind, _index) in enumerate(parts):
        width_here = side_w if kind == "sidelite" else slab_w
        nxt = parts[i + 1][0] if i + 1 < len(parts) else None
        if nxt and "sidelite" in (kind, nxt):
            bands(edge_x + width_here, door_top, mull, slab_h, BAR_STOPS, steps=4)
            edge_x += mull
        edge_x += width_here
    # The sill, darker toward the floor.
    bands(0, total_h - max(1.5 * scale, 0.8) / scale, total_w, max(1.5 * scale, 0.8) / scale, SILL_STOPS, across=False)
    # Where the dimension labels go (_with_dimensions), in this drawing's points.
    d._door_layout = {"scale": scale, "total_h": total_h, "frame": frame, "mull": mull, "parts": parts,
                      "slab_w": slab_w, "side_w": side_w, "slab_h": slab_h, "transom_h": transom_h, "door_top": door_top}
    return d


DIM_LEFT, DIM_BOTTOM = 15.0, 15.0  # points kept for the dimension labels
GLASS_FRAME_IN = 1.1  # the moulded frame round a glass insert
GLASS_LATTICE_IN = 4.0  # decorative glass: diagonal lattice spacing
GLASS_BORDER_IN = 1.2  # decorative glass: the border line inside the frame
GRAIN_SPACING_IN = 1.6
# Wood grain stays close to the stain colour so a flush slab doesn't look grooved
# (same numbers as Grain in DoorDrawing.tsx).
GRAIN_SHADE_DARK = 6  # lighter by this much per channel on a dark stain
GRAIN_SHADE_LIGHT = -7  # darker by this much on a light stain
GRAIN_STROKE_IN = 0.07
GRAIN_WAVE_IN = 0.5
GRAIN_WAVE_PERIOD = 9
# Oak grain under paint on a woodgrain fiberglass skin (same numbers as PaintGrain in DoorDrawing.tsx):
# lines about every 0.7" broken into streaks, a little stronger than a stain's grain so it reads under paint.
PAINT_GRAIN_SPACING_IN = 0.7
PAINT_GRAIN_STROKE_IN = 0.09
PAINT_GRAIN_SHADE_LIGHT = -12
PAINT_GRAIN_SHADE_DARK = 10
# A brushed stainless inlay strip, bottom layer first (INLAY_LAYERS in DoorDrawing.tsx): (hex, opacity,
# width in inlay widths + extra inches, offset toward the far side in inlay widths + inches). Shadow,
# edge, brushed body, a dull line on the far side, a bright one toward the light.
INLAY_LAYERS = [("#000000", 0.2, 1.0, 0.1, 0.0, 0.14), ("#6b7280", 1.0, 1.0, 0.12, 0.0, 0.0), ("#c3c8ce", 1.0, 1.0, 0.0, 0.0, 0.0),
                ("#8b929a", 1.0, 0.18, 0.0, 0.3, 0.0), ("#f8fafc", 1.0, 0.38, 0.0, -0.16, 0.0)]
# Under a painted door's drawing (PAINT_COLOUR_NOTE in DoorOpeningCard.tsx).
PAINT_COLOUR_NOTE = "Paint colour on screen or paper is approximate; Palma's colour chip is the reference."
# The look learned from competitor renders (same numbers as DoorDrawing.tsx): (offset, hex, opacity).
GLASS_STOPS = [(0.0, "#cdd3d8"), (0.2, "#eef1f3"), (0.5, "#ffffff"), (0.8, "#eef1f3"), (1.0, "#cdd3d8")]
GLASS_FROSTED_STOPS = [(0.0, "#dfe3e7"), (0.5, "#f4f6f8"), (1.0, "#dfe3e7")]
GLASS_FADE_STOPS = [(0.0, 0.55), (0.08, 0.0), (0.92, 0.0), (1.0, 0.55)]  # grey at a pane's top and bottom
SHADE_STOPS = [(0.0, "#ffffff", 0.16), (0.45, "#ffffff", 0.0), (0.45, "#000000", 0.0), (1.0, "#000000", 0.18)]  # light from the left
BAR_STOPS = [(0.0, "#000000", 0.4), (0.3, "#000000", 0.0), (0.31, "#ffffff", 0.0), (0.45, "#ffffff", 0.25), (0.6, "#ffffff", 0.0),
             (0.61, "#000000", 0.0), (1.0, "#000000", 0.45)]  # frame bars rounded like posts
METAL_STOPS = [(0.0, "#000000"), (0.35, "#2e2e2e"), (0.55, "#121212"), (1.0, "#000000")]
ASTRAGAL_IN = 1.4  # a little wider than the real strip so it reads
SILL_STOPS = [(0.0, "#3a3a3a"), (1.0, "#050505")]
PULL_BAR_IN = 1.6  # a little wider than the real bar so it reads on a dark stain
HANDLE_PHOTO_IN = 1.0  # the chosen multipoint handle's photo on a door card (DoorOpeningCard.tsx: 6rem)
HANDLE_PHOTO_NOTE = "Photo shows the style, not the finish."  # DoorOpeningCard.tsx says the same
STAIN_TILE_IN = 16.0  # inches of door across one stain photo, every other one mirrored (DoorDrawing.tsx, the website builder)
GLASS_VIEW_STOPS = [(0.0, "#cfe3f2"), (0.62, "#eef4f8"), (0.63, "#b9c7b4"), (1.0, "#93a68f")]  # clear glass: sky over a garden
SEE_THROUGH = {"clear", "grills", "sdl", "vented"}  # glass you see through (DoorDrawing.tsx SEE_THROUGH)
REED_IN = 0.75  # obscure (textured) glass: fine vertical reeds this far apart
HANDLE_FLOOR_IN = 37.2  # lever height off the floor (DoorDrawing.tsx)
HANDLE_PLATE = (1.6, 11.0, 44.0)  # a handle set's plate: width, height, its top off the floor
DOOR_GLASS_DIR = Path(__file__).resolve().parents[1] / "config" / "door_glass"
DOOR_STAINS_DIR = Path(__file__).resolve().parents[1] / "config" / "door_stains"
DIRECT_SET_RE = re.compile(r'\d+(\.\d+)?"-')


@functools.lru_cache(maxsize=1)
def _shading_class():
    from reportlab.graphics.shapes import DirectDraw
    from reportlab.lib import colors

    class Shading(DirectDraw):
        """An opaque linear gradient (a real PDF shading) filling a box, optionally rounded."""

        def __init__(self, x, y, w, h, stops, across, radius):
            self.box, self.stops, self.across, self.radius = (x, y, w, h), stops, across, radius

        def getBounds(self):
            x, y, w, h = self.box
            return x, y, x + w, y + h

        def drawDirectly(self, renderer):
            canvas = renderer._canvas
            x, y, w, h = self.box
            canvas.saveState()
            canvas.setFillAlpha(1)
            path = canvas.beginPath()
            if self.radius:
                path.roundRect(x, y, w, h, self.radius)
            else:
                path.rect(x, y, w, h)
            canvas.clipPath(path, stroke=0, fill=0)
            ends = (x, y, x + w, y) if self.across else (x, y + h, x, y)  # offsets run left to right, or down
            canvas.linearGradient(*ends, [colors.HexColor(colour) for _, colour in self.stops], [offset for offset, _ in self.stops], extend=False)
            canvas.restoreState()


    class StainFill(DirectDraw):
        """A stain photo (JPEG) across a box: ``tile`` points per photo from ``origin`` (the drawing's left edge),
        every other copy mirrored so the joins match, each stretched only along the grain (``img_y``/``img_h``:
        the whole drawing's height, as the screen drawing's pattern). Drawn with canvas.drawImage, so each photo
        is stored once in the PDF however many parts use it."""

        def __init__(self, x, y, w, h, path, tile, origin, img_y, img_h):
            self.box, self.path, self.tile, self.origin, self.img = (x, y, w, h), path, tile, origin, (img_y, img_h)

        def getBounds(self):
            x, y, w, h = self.box
            return x, y, x + w, y + h

        def drawDirectly(self, renderer):
            canvas = renderer._canvas
            x, y, w, h = self.box
            img_y, img_h = self.img
            canvas.saveState()
            canvas.setFillAlpha(1)
            path = canvas.beginPath()
            path.rect(x, y, w, h)
            canvas.clipPath(path, stroke=0, fill=0)
            index = math.floor((x - self.origin) / self.tile)
            left = self.origin + index * self.tile
            while left < x + w:
                if index % 2:
                    canvas.saveState()
                    canvas.translate(left + self.tile, img_y)
                    canvas.scale(-1, 1)
                    canvas.drawImage(self.path, 0, 0, self.tile, img_h)
                    canvas.restoreState()
                else:
                    canvas.drawImage(self.path, left, img_y, self.tile, img_h)
                left += self.tile
                index += 1
            canvas.restoreState()

    class PictureFill(DirectDraw):
        """A decorative glass design's picture filling a pane: stretched to it, or for a narrow strip the
        middle of the picture at its own proportions (``slice``), as the screen drawing."""

        def __init__(self, x, y, w, h, path, slice_):
            self.box, self.path, self.slice = (x, y, w, h), path, slice_

        def getBounds(self):
            x, y, w, h = self.box
            return x, y, x + w, y + h

        def drawDirectly(self, renderer):
            canvas = renderer._canvas
            x, y, w, h = self.box
            canvas.saveState()
            canvas.setFillAlpha(1)
            path = canvas.beginPath()
            path.rect(x, y, w, h)
            canvas.clipPath(path, stroke=0, fill=0)
            if self.slice:
                from reportlab.lib.utils import ImageReader

                iw, ih = ImageReader(self.path).getSize()
                cover = max(w / iw, h / ih)
                canvas.drawImage(self.path, x + (w - iw * cover) / 2, y + (h - ih * cover) / 2, iw * cover, ih * cover)
            else:
                canvas.drawImage(self.path, x, y, w, h)
            canvas.restoreState()

    return Shading, StainFill, PictureFill


def _Shading(x, y, w, h, stops, across, radius=0.0):  # noqa: N802 - built like a reportlab shape
    return _shading_class()[0](x, y, w, h, stops, across, radius)


def _StainFill(x, y, w, h, path, tile, origin, img_y, img_h):  # noqa: N802 - built like a reportlab shape
    return _shading_class()[1](x, y, w, h, path, tile, origin, img_y, img_h)


def _PictureFill(x, y, w, h, path, slice_=False):  # noqa: N802 - built like a reportlab shape
    return _shading_class()[2](x, y, w, h, path, slice_)


def _glass_picture(key: Any) -> str | None:
    """Trimlite's picture of a decorative design (config/door_glass/<key>.jpg), or None."""
    if not key or not re.fullmatch(r"[a-z0-9-]+", str(key)):
        return None
    path = DOOR_GLASS_DIR / f"{key}.jpg"
    return str(path) if path.is_file() else None


def _is_direct_set(size: Any) -> bool:
    """A direct-glazed glass size ("up to 27.5\"", "10\"-14\""): glass set in the frame itself."""
    text = str(size or "").lower()
    return "up to" in text or bool(DIRECT_SET_RE.search(text))


def _stain_swatch(key: Any) -> str | None:
    """Palma's photo of a standard stain (config/door_stains/<key>.jpg), or None."""
    if not key or not re.fullmatch(r"[a-z-]+", str(key)):
        return None
    path = DOOR_STAINS_DIR / f"{key}.jpg"
    return str(path) if path.is_file() else None


def _hash01(index: int) -> float:
    """A repeatable 0..1 number per index (grain positions; hash01() in DoorDrawing.tsx)."""
    value = math.sin(index * 12.9898 + 78.233) * 43758.5453
    return value - math.floor(value)


def _grain_lines(width: float) -> list[float]:
    """Grain line positions across a part, about every 1.6", unevenly."""
    count = int(width / GRAIN_SPACING_IN)
    out = []
    for index in range(count):
        x = (index + 0.5) * width / max(count, 1) + (_hash01(index) - 0.5) * 0.8
        if 0.4 < x < width - 0.4:
            out.append(x)
    return out


def paint_grain_lines(width: float, height: float) -> list[list[tuple[float, float]]]:
    """The streaks of a woodgrain skin's oak grain, in part inches (paintGrainLines() in DoorDrawing.tsx):
    each line broken into 3-11" streaks with 1.5-5.5" gaps, wavy."""
    count = int(width / PAINT_GRAIN_SPACING_IN)
    out: list[list[tuple[float, float]]] = []
    for index in range(count):
        x = (index + 0.5) * width / count + (_hash01(index + 500) - 0.5) * 0.5
        if not 0.3 < x < width - 0.3:
            continue
        y = _hash01(index * 7 + 1) * 6
        k = 0
        while y < height:
            seed = index * 31 + k * 2
            end = min(height, y + 3 + _hash01(seed) * 8)
            points, gy = [], y
            while True:
                points.append((x + 0.2 * math.sin(gy / 2.6 + index * 1.3) + 0.3 * math.sin(gy / 11 + index), gy))
                if gy >= end:
                    break
                gy = min(end, gy + 1)
            out.append(points)
            y = end + 1.5 + _hash01(seed + 1) * 4
            k += 1
    return out


def _grain_rows(height: float) -> list[float]:
    rows = [float(y) for y in range(0, int(height), 4)]
    return rows + [height]


def _clip_polygon(points: list[tuple[float, float]], box: tuple[float, float, float, float]) -> list[tuple[float, float]]:
    """Sutherland-Hodgman: a polygon cut to a box (x, y, w, h)."""
    x0, y0, w, h = box
    edges = [(lambda p: p[0] >= x0, lambda a, b: _cross_x(a, b, x0)), (lambda p: p[0] <= x0 + w, lambda a, b: _cross_x(a, b, x0 + w)),
             (lambda p: p[1] >= y0, lambda a, b: _cross_y(a, b, y0)), (lambda p: p[1] <= y0 + h, lambda a, b: _cross_y(a, b, y0 + h))]
    out = points
    for inside, cross in edges:
        if not out:
            break
        current, out = out, []
        for i, point in enumerate(current):
            prev = current[i - 1]
            if inside(point):
                if not inside(prev):
                    out.append(cross(prev, point))
                out.append(point)
            elif inside(prev):
                out.append(cross(prev, point))
    return out


def _cross_x(a: tuple[float, float], b: tuple[float, float], x: float) -> tuple[float, float]:
    t = (x - a[0]) / (b[0] - a[0])
    return x, a[1] + t * (b[1] - a[1])


def _cross_y(a: tuple[float, float], b: tuple[float, float], y: float) -> tuple[float, float]:
    t = (y - a[1]) / (b[1] - a[1])
    return a[0] + t * (b[0] - a[0]), y


def _lattice(box: tuple[float, float, float, float], shape: str, spacing: float) -> list[tuple[float, float, float, float]]:
    """Decorative glass: both diagonals every ``spacing`` inches, cut to the pane (a rectangle or an oval)."""
    x0, y0, w, h = box
    out = []
    for direction in (1, -1):
        # Lines y = direction * x + c through the box.
        corners = [y0 - direction * x0, y0 + h - direction * x0, y0 - direction * (x0 + w), y0 + h - direction * (x0 + w)]
        c = math.floor(min(corners) / spacing) * spacing
        while c <= max(corners):
            a, b = (x0 - w, direction * (x0 - w) + c), (x0 + 2 * w, direction * (x0 + 2 * w) + c)
            segment = _clip_to_oval(a, b, box) if shape == "oval" else _clip_to_box(a, b, box)
            if segment:
                out.append(segment)
            c += spacing
    return out


def _clip_to_box(a, b, box):
    """Liang-Barsky: the part of segment a-b inside the box, or None."""
    x0, y0, w, h = box
    dx, dy = b[0] - a[0], b[1] - a[1]
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, a[0] - x0), (dx, x0 + w - a[0]), (-dy, a[1] - y0), (dy, y0 + h - a[1])):
        if p == 0:
            if q < 0:
                return None
            continue
        t = q / p
        if p < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    return a[0] + t0 * dx, a[1] + t0 * dy, a[0] + t1 * dx, a[1] + t1 * dy


def _clip_to_oval(a, b, box):
    """The part of segment a-b inside the ellipse filling the box, or None."""
    x0, y0, w, h = box
    cx, cy, rx, ry = x0 + w / 2, y0 + h / 2, w / 2, h / 2
    ax, ay = (a[0] - cx) / rx, (a[1] - cy) / ry
    dx, dy = (b[0] - a[0]) / rx, (b[1] - a[1]) / ry
    qa, qb, qc = dx * dx + dy * dy, 2 * (ax * dx + ay * dy), ax * ax + ay * ay - 1
    disc = qb * qb - 4 * qa * qc
    if qa == 0 or disc <= 0:
        return None
    root = math.sqrt(disc)
    t0, t1 = max(0.0, (-qb - root) / (2 * qa)), min(1.0, (-qb + root) / (2 * qa))
    if t0 >= t1:
        return None
    return a[0] + t0 * (b[0] - a[0]), a[1] + t0 * (b[1] - a[1]), a[0] + t1 * (b[0] - a[0]), a[1] + t1 * (b[1] - a[1])


WINDOW_GROUP_MIN_LINES = 6
WINDOW_GROUP_MAX_GROUPS = 12
WINDOW_GROUP_MIN_AVERAGE = 2.5
WINDOW_CARD_MAX = 12  # up to this many windows are shown as cards; more are listed one a row
WINDOW_CARD_TEXT = 90  # as are windows with more than this many characters of their own to say


def _location_parts(location: Any) -> list[str]:
    """A location's levels: "Second floor · East · front elevation · N/201" -> 4 parts; notes in
    brackets ("North side (left)") are dropped."""
    text = re.sub(r"\s*\([^)]*\)", "", str(location or "")).strip()
    return [part.strip() for part in re.split(r"\s*[·•|]\s*", text) if part.strip()]


def window_cards(own: list[str]) -> bool:
    """Whether the windows (their own text, see shared_window_specs) are shown as cards, or listed one a
    row: cards for a few with little to say each. Mirrors windowCards() in frontend/lib/windowSpecs.ts."""
    return 2 <= len(own) <= WINDOW_CARD_MAX and all(len(text) <= WINDOW_CARD_TEXT for text in own)


def window_groups(locations: list[Any]) -> list[tuple[str, list[int]]] | None:
    """Window lines grouped by where they are, for an estimate with many: [(label, line indexes)].

    Locations are free text, often levels ("Second floor · East · front elevation · N/201") or a
    side with a note ("North side (left)"). The most specific level that groups well is used:
    at least 6 lines, 2 to 12 groups, 2.5 or more lines a group, and no more than one group (or a
    quarter of them) a single window (else the next level up). One window a room ("Kitchen",
    "Den") doesn't group, so None: the list stays as it is. Groups keep the order they first
    appear in; lines without a location go last, as "Other windows". Mirrors windowGroups() in
    frontend/lib/windowSpecs.ts.
    """
    if len(locations) < WINDOW_GROUP_MIN_LINES:
        return None
    parts = [_location_parts(location) for location in locations]
    deepest = max((len(item) for item in parts), default=0)
    for depth in range(deepest, 0, -1):
        groups: dict[str, list[int]] = {}
        labels: dict[str, str] = {}
        for index, item in enumerate(parts):
            label = " · ".join(item[:depth])
            key = label.casefold()
            groups.setdefault(key, []).append(index)
            labels.setdefault(key, label or "Other windows")
        named = [key for key in groups if key]
        if not 2 <= len(groups) <= WINDOW_GROUP_MAX_GROUPS or len(locations) / len(groups) < WINDOW_GROUP_MIN_AVERAGE:
            continue
        # A level where many groups are one window apiece reads as fragments: try a broader one.
        if sum(len(groups[key]) == 1 for key in named) > max(1.0, 0.25 * len(named)):
            continue
        ordered = named + ([""] if "" in groups else [])
        return [(labels[key], groups[key]) for key in ordered]
    return None


def shared_window_specs(descriptions: list[str]) -> tuple[list[str], list[str]]:
    """What every window line says, and what each says on its own.

    Window descriptions are " - "-joined parts (services/descriptions.py): the collection and
    product, size, sections, colours, glass, gas, jamb. With two or more lines, the parts every
    line has (colours, glass, jamb...) and a collection name every first part starts with are
    stated once; each line keeps the rest. Returns (shared parts, each line's own text).
    """
    split = [[part.strip() for part in str(text or "").split(" - ") if part.strip()] for text in descriptions]
    if len(split) < 2 or not all(split):
        return [], [str(text or "") for text in descriptions]
    common = [part for part in split[0][1:] if all(part in parts[1:] for parts in split[1:])]
    # "Classic 3 1/4" (WC-100 series) casement window" / "... 2-section window unit": the collection.
    firsts = [parts[0] for parts in split]
    prefix = firsts[0]
    for first in firsts[1:]:
        while prefix and not first.startswith(prefix):
            prefix = prefix[:-1]
    prefix = prefix[: prefix.rfind(")") + 1] if ")" in prefix else ""
    shared = ([prefix] if len(prefix) >= 8 else []) + common
    own = []
    for parts in split:
        head = parts[0][len(prefix):].strip() if len(prefix) >= 8 else parts[0]
        head = head[:1].upper() + head[1:]
        own.append(" - ".join([head, *[part for part in parts[1:] if part not in common]]))
    return shared, own


def _inch_label(value: float) -> str:
    """36 -> '36"', 10.5 -> '10-1/2"', 9.375 -> '9-3/8"' (as the custom door estimates write sizes)."""
    return f'{_fraction(float(value)).replace(" ", "-")}"'


def _dimensioned(inner):
    """``inner`` moved up and right to make room for dimension lines, and a ``span(a, b, text, horizontal)``
    that draws one: widths under the drawing, heights up its left side (points in the new drawing). A label
    may run 6pt past each end of its span; one longer is left off, its line kept."""
    from reportlab.graphics.shapes import Drawing, Group, Line, String
    from reportlab.lib import colors
    from reportlab.pdfbase.pdfmetrics import stringWidth

    rule, ink, font, size = colors.HexColor("#94a3b8"), colors.HexColor("#475569"), "Helvetica", 7.5
    out = Drawing(inner.width + DIM_LEFT + 2, inner.height + DIM_BOTTOM + 2)
    body = Group(*inner.contents)
    body.translate(DIM_LEFT, DIM_BOTTOM)
    out.add(body)

    def span(a: float, b: float, text: str | None, horizontal: bool) -> None:
        tick = 2.5
        if horizontal:
            at = DIM_BOTTOM - 5
            out.add(Line(a + 0.6, at, b - 0.6, at, strokeColor=rule, strokeWidth=0.5))
            for end in (a + 0.6, b - 0.6):
                out.add(Line(end, at - tick, end, at + tick, strokeColor=rule, strokeWidth=0.5))
            if text and stringWidth(text, font, size) <= b - a + 12:
                out.add(String((a + b) / 2, 1.5, text, fontName=font, fontSize=size, fillColor=ink, textAnchor="middle"))
            return
        at = DIM_LEFT - 4
        out.add(Line(at, a + 0.6, at, b - 0.6, strokeColor=rule, strokeWidth=0.5))
        for end in (a + 0.6, b - 0.6):
            out.add(Line(at - tick, end, at + tick, end, strokeColor=rule, strokeWidth=0.5))
        if text and stringWidth(text, font, size) <= b - a + 12:
            label = Group(String(0, 0, text, fontName=font, fontSize=size, fillColor=ink, textAnchor="middle"))
            label.transform = (0, 1, -1, 0, at - 2.5, (a + b) / 2)  # reads bottom to top, left of the line
            out.add(label)

    return out, span


def _with_dimensions(inner, geometry: dict[str, Any]):
    """``inner`` (a door_drawing_flowable) with dimension lines: each slab's (and each set sidelite's)
    width underneath, the door height (and a set transom height) up the left side. A size the drawing
    only assumes gets no line."""
    layout = inner._door_layout
    scale, total_h = layout["scale"], layout["total_h"]
    out, span = _dimensioned(inner)

    def x_pt(x: float) -> float:
        return DIM_LEFT + (x + 1.5) * scale

    def y_pt(y: float) -> float:  # y measured down from the top of the frame
        return DIM_BOTTOM + (total_h - y) * scale

    sidelite_label = geometry.get("sidelite_width_in")
    cursor = layout["frame"]
    for kind, index in layout["parts"]:
        if kind == "sidelite":
            right = index == 1
            cursor += layout["mull"] if right else 0
            if sidelite_label:
                span(x_pt(cursor), x_pt(cursor + layout["side_w"]), _inch_label(sidelite_label), True)
            cursor += layout["side_w"] + (0 if right else layout["mull"])
            continue
        span(x_pt(cursor), x_pt(cursor + layout["slab_w"]), _inch_label(layout["slab_w"]), True)
        cursor += layout["slab_w"]
    door_top, slab_h = layout["door_top"], layout["slab_h"]
    span(y_pt(door_top + slab_h), y_pt(door_top), str(geometry.get("height_label") or _inch_label(slab_h)), False)
    if layout["transom_h"] and geometry.get("transom_height_in"):
        span(y_pt(layout["frame"] + layout["transom_h"]), y_pt(layout["frame"]), _inch_label(geometry["transom_height_in"]), False)
    return out


def _js_round(value: float) -> int:
    """Math.round(): halves round up, so the PDF lays out like the on-screen drawing."""
    return math.floor(value + 0.5)


def _hex_colour(hex_value: str, amount: int = 0):
    """A reportlab colour, lightened or darkened by ``amount`` per channel (shade() in DoorDrawing.tsx)."""
    from reportlab.lib import colors

    if not str(hex_value).startswith("#") or len(hex_value) != 7:
        return colors.HexColor("#64748b")
    value = int(hex_value[1:], 16)
    channel = lambda shift: max(0, min(255, ((value >> shift) & 255) + amount)) / 255  # noqa: E731
    return colors.Color(channel(16), channel(8), channel(0))


def _slab_is_dark(hex_value: str) -> bool:
    """Luminance below 35%: grooves and panel edges are drawn lighter than the slab (brightness() in doorFaces.ts)."""
    if not str(hex_value).startswith("#") or len(hex_value) != 7:
        return False
    value = int(hex_value[1:], 16)
    r, g, b = (value >> 16) & 255, (value >> 8) & 255, value & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.35


def _luminance(hex_value: str) -> float:
    """0 (black) to 1 (white), as brightness() in frontend/lib/doorFaces.ts."""
    value = int(hex_value[1:], 16) if str(hex_value).startswith("#") and len(hex_value) == 7 else 0xF8FAFC
    return (0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255)) / 255


def _tint(slab_hex: str, amount: int, wood: bool):
    """A part ``amount`` lighter (or darker) than the slab, as (colour, opacity); mirrors tint() in DoorDrawing.tsx.

    On a stained slab it is see-through white or black over the stain photo, so the grain shows through
    panels and bevels; the strength matches what the shade does to the stain's average colour."""
    from reportlab.lib import colors

    if not wood:
        return _hex_colour(slab_hex, amount), 1.0
    if amount == 0:
        return None, 1.0
    level = _luminance(slab_hex) * 255
    opacity = amount / max(255 - level, 40) if amount > 0 else -amount / max(level, 40)
    return (colors.white if amount > 0 else colors.black), round(min(opacity, 0.85), 3)


def _draw_face(d, elements: list[dict[str, Any]], to_pt, scale: float, slab_w: float, slab_h: float, slab_hex: str, wood: bool = False) -> None:
    """Draw a slab face (services/doors/faces.py) on a reportlab drawing; mirrors FaceShapes in DoorDrawing.tsx.

    ``to_pt(x, y)`` maps slab inches (top-down) to drawing points. ``wood``: the slab is drawn with its stain
    photo, so fills are see-through light and shade and edges see-through lines (the grain shows through).
    """
    from reportlab.graphics.shapes import Line, Polygon, Rect
    from reportlab.lib import colors

    dark = _slab_is_dark(slab_hex)

    def stroke_of(solid_amount: int, light: float, deep: float):
        """A line: solid ``solid_amount`` off the slab, or over a stain see-through light (dark slab) or dark."""
        if wood:
            return (colors.white if dark else colors.black), (light if dark else deep)
        return _hex_colour(slab_hex, solid_amount), 1.0

    edge = stroke_of(45 if dark else -45, 0.32, 0.45)
    ink_line = stroke_of(55 if dark else -55, 0.32, 0.45)
    shine = (colors.white, 0.18) if wood else (_hex_colour(slab_hex, 22 if dark else 30), 1.0)
    bevel = _tint(slab_hex, 18 if dark else -14, wood)
    recess = _tint(slab_hex, 8 if dark else -6, wood)
    ink = _tint(slab_hex, 55 if dark else -55, wood)
    field = _tint(slab_hex, 0, wood)

    def polygon(element: dict[str, Any], fill, stroke, width: float) -> None:
        points = [value for x, y in door_faces.panel_outline(element, slab_w, slab_h) for value in to_pt(x, y)]
        shape(points, fill, stroke, width)

    def shape(points: list[float], fill, stroke, width: float) -> None:
        colour, opacity = fill if fill is not None else (None, 1.0)
        line_colour, line_opacity = stroke if stroke is not None else (None, 1.0)
        d.add(Polygon(points, fillColor=colour, fillOpacity=opacity, strokeColor=line_colour, strokeOpacity=line_opacity,
                      strokeWidth=width * scale if line_colour is not None else 0))

    def line(x1: float, y1: float, x2: float, y2: float, stroke, width: float, cap: int = 0) -> None:
        (ax, ay), (bx, by) = to_pt(x1, y1), to_pt(x2, y2)
        colour, opacity = stroke
        d.add(Line(ax, ay, bx, by, strokeColor=colour, strokeOpacity=opacity, strokeWidth=width * scale, strokeLineCap=cap))

    def stainless(x1: float, y1: float, x2: float, y2: float) -> None:
        """A brushed stainless inlay strip set into the slab (StainlessInlay in DoorDrawing.tsx), ends rounded."""
        across = abs(y2 - y1) < abs(x2 - x1)
        size = door_faces.INLAY_IN
        for hex_, opacity, width, extra, offset, shift in INLAY_LAYERS:
            o = offset * size + shift
            dx, dy = (0.0, o) if across else (o, 0.0)
            line(x1 + dx, y1 + dy, x2 + dx, y2 + dy, (colors.HexColor(hex_), opacity), width * size + extra, cap=1)

    for element in elements:
        kind = element.get("t")
        if kind == "p":
            raised = element.get("s") != "shaker"
            inset = 1.4 if raised else 0.6
            inner = dict(element, x=element["x"] + inset / slab_w, y=element["y"] + inset / slab_h,
                         w=max(element["w"] - 2 * inset / slab_w, 0.01), h=max(element["h"] - 2 * inset / slab_h, 0.01))
            square = (element.get("top") or "square") == "square"
            if raised and square:
                # The bevel lit from the top left: four faces, light top and left, shaded bottom and right.
                light, lit, shade, shaded = (_tint(slab_hex, v, wood) for v in ((42, 26, -6, 2) if dark else (24, 10, -42, -26)))
                ox_, oy_, ow, oh = element["x"] * slab_w, element["y"] * slab_h, element["w"] * slab_w, element["h"] * slab_h
                ix, iy, iw, ih = inner["x"] * slab_w, inner["y"] * slab_h, inner["w"] * slab_w, inner["h"] * slab_h
                for quad, tone in (([(ox_, oy_), (ox_ + ow, oy_), (ix + iw, iy), (ix, iy)], light),
                                   ([(ox_, oy_), (ix, iy), (ix, iy + ih), (ox_, oy_ + oh)], lit),
                                   ([(ox_, oy_ + oh), (ix, iy + ih), (ix + iw, iy + ih), (ox_ + ow, oy_ + oh)], shade),
                                   ([(ox_ + ow, oy_), (ox_ + ow, oy_ + oh), (ix + iw, iy + ih), (ix + iw, iy)], shaded)):
                    if tone[0] is not None:
                        shape([v for point in quad for v in to_pt(*point)], tone, None, 0)
                polygon(element, None, edge, 0.2)
                polygon(inner, _tint(slab_hex, 4 if dark else 6, wood), edge, 0.1)
            elif raised:
                polygon(element, bevel, edge, 0.25)
                polygon(inner, field, edge, 0.12)
            else:
                polygon(element, field, edge, 0.3)
                polygon(inner, recess, None, 0)
                if square:
                    # A recessed field: shadow under the top and left edges, light on the bottom and right.
                    ix, iy, iw, ih = inner["x"] * slab_w, inner["y"] * slab_h, inner["w"] * slab_w, inner["h"] * slab_h
                    dim = (colors.black, 0.3) if wood else (_hex_colour(slab_hex, -4 if dark else -34), 1.0)
                    glow = (colors.white, 0.16) if wood else (_hex_colour(slab_hex, 30 if dark else 18), 1.0)
                    line(ix, iy + 0.2, ix + iw, iy + 0.2, dim, 0.4)
                    line(ix + 0.2, iy, ix + 0.2, iy + ih, dim, 0.4)
                    line(ix, iy + ih - 0.15, ix + iw, iy + ih - 0.15, glow, 0.3)
                    line(ix + iw - 0.15, iy, ix + iw - 0.15, iy + ih, glow, 0.3)
            bottom = (inner["y"] + inner["h"]) * slab_h
            for x in element.get("planks") or []:
                top = door_faces.panel_top(inner, x) * slab_h
                line(x * slab_w, top, x * slab_w, bottom, edge, 0.25)
                line(x * slab_w + 0.3, top, x * slab_w + 0.3, bottom, shine, 0.12)
        elif kind == "g":
            x1, y1, x2, y2 = element["x1"] * slab_w, element["y1"] * slab_h, element["x2"] * slab_w, element["y2"] * slab_h
            if element.get("taper"):
                thick, thin = door_faces.TAPER_IN
                points = [to_pt(x1, y1 - thick / 2), to_pt(x2, y2 - thin / 2), to_pt(x2, y2 + thin / 2), to_pt(x1, y1 + thick / 2)]
                shape([v for point in points for v in point], ink, None, 0)
                continue
            across = abs(y2 - y1) < abs(x2 - x1)
            line(x1, y1, x2, y2, ink_line, door_faces.GROOVE_IN)
            dx, dy = (0.0, 0.45) if across else (0.45, 0.0)
            line(x1 + dx, y1 + dy, x2 + dx, y2 + dy, shine, 0.15)
        elif kind == "i":
            x1, y1, x2, y2 = element["x1"] * slab_w, element["y1"] * slab_h, element["x2"] * slab_w, element["y2"] * slab_h
            stainless(x1, y1, x2, y2)
        elif kind == "slot":
            x, y = to_pt(element["x"] * slab_w, element["y"] * slab_h + door_faces.SLOT_IN / 2)
            radius = door_faces.SLOT_IN / 2 * scale
            d.add(Rect(x, y, element["w"] * slab_w * scale, door_faces.SLOT_IN * scale, rx=radius, ry=radius,
                       fillColor=ink[0], fillOpacity=ink[1], strokeColor=edge[0], strokeOpacity=edge[1], strokeWidth=0.1 * scale))


def _door_panels(model: str, slab_w: float, slab_h: float, lites: list[tuple[float, float, float, float, str]]) -> list[tuple[float, float, float, float]]:
    """Raised panels on a slab as (x, y, w, h); mirrors panelRects() in frontend/components/DoorDrawing.tsx."""
    label = model.lower()
    inset = 4.0
    glass_bottom = max((ly + lh for _, ly, _, lh, _ in lites), default=0.0)
    top = glass_bottom + 4 if lites else inset + 2
    available = slab_h - top - inset - 2
    if re.search(r"flush|contemporary|plank|grooved|teak", label) or available < 10:
        return []
    if re.search(r"6-panel|6 panel|6-lite", label):
        rows = 3
    elif re.search(r"4-panel|4 panel", label):
        rows = 2
    elif re.search(r"3.?panel|craftsman", label):
        rows = 3
    elif re.search(r"2.?panel|london|orleans|soho|sydney|victoria|shaker", label):
        rows = 1
    else:
        rows = 2
    cols = 1 if re.search(r"3.?panel|craftsman|shaker|era|tao|oso|vog|linea", label) else 2
    if lites:
        rows = max(1, min(rows, _js_round(available / 22)))
    gap = 3.0
    w = (slab_w - inset * 2 - gap * (cols - 1)) / cols
    h = (available - gap * (rows - 1)) / rows
    return [(inset + c * (w + gap), top + r * (h + gap), w, h) for r in range(rows) for c in range(cols)]


# Brand palette of the on-screen estimate (frontend/components/EstimateDocument.tsx
# and the .estimate-* rules in frontend/app/globals.css); the PDF mirrors it.
PDF_BRAND = {
    # The customer's online estimate (CustomerPortal.tsx) and the live preview use the same colours.
    "blue": "#1b74ae",
    "navy": "#08243a",
    "muted": "#4d6577",
    "line": "#cfe0ec",
    "soft": "#eef5fb",
    "text": "#24435a",
    "row": "#e3ebf2",
    "good": "#0b6b45",
    "good_soft": "#ecfdf5",
    "good_line": "#a7e3c6",
}


def _document_title(view: dict[str, Any]) -> str:
    """Same title as the site preview: "Estimate", or "Accepted estimate" once signed."""
    if view.get("status") == "accepted":
        return "Accepted estimate"
    if view.get("preliminary"):
        return "Preliminary estimate"
    return "Estimate"


def product_title(view: dict[str, Any]) -> str:
    """ "Your new windows and front door": what the estimate is for; mirrors productTitle() in frontend/lib/estimateTitle.ts."""
    sections = view.get("sections") or {}
    lines = (sections.get("windows") or {}).get("lines") or []
    doors = (view.get("door_options") or {}).get("openings") or (sections.get("doors") or {}).get("openings") or []

    def count(items: list[dict[str, Any]]) -> float:
        return sum(float(item.get("qty") or 1) for item in items)

    patio = [line for line in lines if re.search(r"patio door", line.get("description") or "", re.IGNORECASE)]
    panes = [line for line in lines if line not in patio]
    places = {str(door.get("location") or "").strip().lower() for door in doors}
    front = len(places) == 1 and bool(re.search(r"front|entry|main", next(iter(places))))
    parts = [
        ("window" if count(panes) == 1 else "windows") if panes else "",
        ("patio door" if count(patio) == 1 else "patio doors") if patio else "",
        # Doors for the same place are options for one opening.
        ("front door" if front else "door" if len(places) == 1 else "doors") if doors else "",
    ]
    parts = [part for part in parts if part]
    if not parts:
        return "Your estimate"
    return "Your new " + (f"{', '.join(parts[:-1])} and {parts[-1]}" if len(parts) > 1 else parts[0])


def _long_date(value: Any) -> str:
    """ "2026-12-16" -> "December 16, 2026"; a time stamp is the day it was in Toronto."""
    text = str(value or "").strip()
    if not text:
        return ""
    try:
        if len(text) > 10:
            stamp = datetime.fromisoformat(text.replace("Z", "+00:00"))
            day = (_toronto(stamp) if stamp.tzinfo else stamp).date()
        else:
            day = date.fromisoformat(text)
    except ValueError:
        return text
    return f"{day:%B} {day.day}, {day.year}"


def _toronto(stamp: datetime) -> datetime:
    """The same moment on a Toronto clock (an evening signature is already the next day in UTC)."""
    try:
        return stamp.astimezone(ZoneInfo("America/Toronto"))
    except ZoneInfoNotFoundError:  # Windows without the tzdata package: daylight time from March to November
        utc = stamp.astimezone(timezone.utc)
        march, november = date(utc.year, 3, 1), date(utc.year, 11, 1)
        starts = datetime(utc.year, 3, 8 + (6 - march.weekday()) % 7, 7, tzinfo=timezone.utc)
        ends = datetime(utc.year, 11, 1 + (6 - november.weekday()) % 7, 6, tzinfo=timezone.utc)
        return utc.astimezone(timezone(timedelta(hours=-4 if starts <= utc < ends else -5)))


def _website(company: dict[str, Any]) -> str:
    """The company website, else the domain of its email (info@betterview.ca -> betterview.ca)."""
    website = str(company.get("website") or "").strip()
    if website:
        return re.sub(r"^https?://", "", website).rstrip("/")
    email = str(company.get("email") or "")
    return email.split("@", 1)[1] if "@" in email else ""


WINDOW_SIZE_RE = re.compile(r'^\d+(?:\.\d+)?(?:[ -]\d+/\d+)?"? x \d+(?:\.\d+)?(?:[ -]\d+/\d+)?"? ?(?:in)?$')


def shared_spec_rows(shared: list[str]) -> list[tuple[str, str]]:
    """What every window has, as label | value; mirrors sharedSpecRows() in frontend/lib/windowSpecs.ts.

    "Exterior colour: black" as is, the collection first, the size and the sections' order on
    their own rows, and glass, gas, jamb and the like together."""
    rows: list[tuple[str, str]] = []
    loose: list[str] = []
    for index, part in enumerate(shared):
        name, _, value = part.partition(": ")
        if value and len(name) <= 24:
            rows.append((name, value))
        elif index == 0 and "(" in part:
            rows.append(("Collection", part))
        elif re.match(r"WC-\d+", part, re.IGNORECASE):
            rows.append(("Style", part))
        elif WINDOW_SIZE_RE.match(part):
            rows.append(("Size", part))
        elif " | " in part:
            rows.append(("Layout", part))
        else:
            loose.append(part)
    if loose:
        rows.append(("Glass & options", " · ".join(loose)))
    return rows


@functools.lru_cache(maxsize=1)
def _card_class():
    from reportlab.lib import colors
    from reportlab.platypus import Flowable

    class Card(Flowable):
        """A rounded card of stacked parts, as the online estimate's. Each part is (flowables, fill, padding,
        least height); padding is (left, top, right, bottom) and contents sit in the middle of a part that is
        taller than they are. ``stretch`` is the part that takes up the slack, so a row of cards lines up."""

        def __init__(self, width, parts, *, line, fill="#ffffff", radius=7, accent=None, stretch=-1):
            super().__init__()
            self.width, self.parts, self.line, self.fill = width, parts, line, fill
            self.radius, self.accent, self.stretch, self.extra = radius, accent, stretch % len(parts), 0.0
            self._measure()

        def _measure(self):
            self.heights, self.contents = [], []
            for flowables, _, (left, top, right, bottom), least in self.parts:
                room = self.width - left - right
                sizes = [item.wrap(room, 10000) for item in flowables]
                content = sum(size[1] for size in sizes) + sum(item.getSpaceAfter() for item in flowables[:-1])
                self.contents.append((sizes, content))
                self.heights.append(max(content + top + bottom, least))
            self.height = sum(self.heights) + self.extra

        def reach(self, height):
            """Grow to ``height`` (the tallest card of its row)."""
            self.extra = max(0.0, height - sum(self.heights))
            self.height = sum(self.heights) + self.extra

        def wrap(self, available_width, available_height):
            self._measure()
            return self.width, self.height

        def draw(self):
            canvas = self.canv
            canvas.saveState()
            outline = canvas.beginPath()
            outline.roundRect(0, 0, self.width, self.height, self.radius)
            canvas.clipPath(outline, stroke=0, fill=0)
            canvas.setFillColor(colors.HexColor(self.fill))
            canvas.rect(0, 0, self.width, self.height, stroke=0, fill=1)
            top_edge = self.height
            for number, (flowables, fill, (left, top, right, bottom), _) in enumerate(self.parts):
                slack = self.extra if number == self.stretch else 0.0
                height = self.heights[number] + slack
                if fill:
                    canvas.setFillColor(colors.HexColor(fill))
                    canvas.rect(0, top_edge - height, self.width, height, stroke=0, fill=1)
                sizes, content = self.contents[number]
                spare = self.heights[number] - top - bottom - content
                y = top_edge - top - (spare / 2 if spare > 0 else 0)
                for item, (item_width, item_height) in zip(flowables, sizes):
                    y -= item_height
                    item.drawOn(canvas, left, y, _sW=self.width - left - right - item_width)
                    y -= item.getSpaceAfter()
                top_edge -= height
            if self.accent:
                canvas.setFillColor(colors.HexColor(self.accent))
                canvas.rect(0, self.height - 2.5, self.width, 2.5, stroke=0, fill=1)
            canvas.restoreState()
            canvas.setStrokeColor(colors.HexColor(self.line))
            canvas.setLineWidth(0.75)
            canvas.roundRect(0, 0, self.width, self.height, self.radius, stroke=1, fill=0)

    return Card


@functools.lru_cache(maxsize=1)
def _numbered_canvas():
    from reportlab.pdfgen.canvas import Canvas

    class NumberedCanvas(Canvas):
        """Prints "Page 1 of 4": the pages are kept until the last one says how many there are."""

        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._kept: list[dict[str, Any]] = []

        def showPage(self):
            self._kept.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            for kept in self._kept:
                self.__dict__.update(kept)
                draw = getattr(self, "draw_page_number", None)
                if draw is not None:
                    draw(self, len(self._kept))
                super().showPage()
            super().save()

    return NumberedCanvas


def render_pdf(view: dict[str, Any], *, signature_data_url: str | None = None) -> bytes:
    """The customer estimate as a PDF, in the design of the customer's online estimate (CustomerPortal.tsx).

    What it's for and who for, the options to choose from, what's included, the price and its
    payments, product features, general notes and terms, then the signature. The builder's live
    preview (EstimateDocument.tsx) is laid out the same way."""
    from reportlab.graphics.shapes import Circle, Drawing, PolyLine, Rect
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_RIGHT
    from reportlab.lib.pagesizes import LETTER
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import (BaseDocTemplate, CondPageBreak, Frame, Image, KeepTogether, NextPageTemplate,
                                    PageTemplate, Paragraph, Spacer, Table, TableStyle)

    Card = _card_class()
    blue, navy, muted = (colors.HexColor(PDF_BRAND[key]) for key in ("blue", "navy", "muted"))
    line_colour, soft, text_colour, row_rule = (colors.HexColor(PDF_BRAND[key]) for key in ("line", "soft", "text", "row"))

    # Print sizes: 10pt body, 9pt tables and standing copy, nothing under 7.5pt.
    body = ParagraphStyle("body", fontName="Helvetica", fontSize=10, leading=13.5, textColor=text_colour)
    small = ParagraphStyle("small", parent=body, fontSize=9, leading=12, textColor=muted)
    caption = ParagraphStyle("caption", parent=small, fontSize=7.5, leading=9.5, alignment=TA_CENTER)
    # Notes, terms and product features: the customer reads these before signing, so body colour.
    copy_text = ParagraphStyle("copy_text", parent=body, fontSize=9, leading=12)
    cell = ParagraphStyle("cell", parent=body, fontSize=9, leading=12)
    cell_right = ParagraphStyle("cell_right", parent=cell, alignment=TA_RIGHT)
    cell_strong = ParagraphStyle("cell_strong", parent=cell, fontName="Helvetica-Bold", textColor=navy)
    cell_strong_right = ParagraphStyle("cell_strong_right", parent=cell_strong, alignment=TA_RIGHT)
    head = ParagraphStyle("head", parent=small, fontName="Helvetica-Bold", fontSize=7.5, leading=9.5)
    head_right = ParagraphStyle("head_right", parent=head, alignment=TA_RIGHT)
    kicker = ParagraphStyle("kicker", parent=body, fontName="Helvetica-Bold", fontSize=7.5, leading=10, textColor=blue)
    kind_style = ParagraphStyle("kind", parent=body, fontName="Helvetica-Bold", fontSize=12.5, leading=16, textColor=navy, alignment=TA_RIGHT)
    number_style = ParagraphStyle("number", parent=small, fontSize=9.5, alignment=TA_RIGHT)
    title_style = ParagraphStyle("title", parent=body, fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=navy)
    customer_style = ParagraphStyle("customer", parent=body, fontSize=11.5, leading=15, textColor=muted)
    h2 = ParagraphStyle("h2", parent=body, fontName="Helvetica-Bold", fontSize=14, leading=18, textColor=navy)
    h3 = ParagraphStyle("h3", parent=body, fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=navy)
    h3_right = ParagraphStyle("h3_right", parent=h3, alignment=TA_RIGHT)

    def safe(text: Any) -> str:
        return str(text or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br/>")

    def p(text: Any, style=body) -> Paragraph:
        return Paragraph(safe(text), style)

    def label(text: str, style=kicker) -> Paragraph:
        # Small bold capitals, as .estimate-section-label.
        return Paragraph(safe(text).upper(), style)

    def plain(rows: list[list[Any]], widths: list[float], *extra: tuple, **options: Any) -> Table:
        """A table with no padding of its own, to place things side by side."""
        t = Table(rows, colWidths=widths, hAlign="LEFT", **options)
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                               ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0), *extra]))
        return t

    company = view.get("company") or {}
    copy = view.get("document") or {}
    gst_number = copy.get("gst_number") or ""
    totals = view.get("totals") or {}
    tax_label = totals.get("tax_label") or "HST"
    accepted = view.get("accepted")
    number = view.get("estimate_number") or ""
    if number and (view.get("revision_number") or 1) > 1:
        number += f" · Rev {view['revision_number']}"

    buffer = io.BytesIO()
    margin = 0.5 * inch
    footer_height = 0.3 * inch
    # US Letter. Page 1 opens with the letterhead; later pages carry a running header (company and
    # estimate number) above a shorter frame. Every page has the footer.
    header_height = 0.36 * inch
    doc = BaseDocTemplate(
        buffer, pagesize=LETTER, leftMargin=margin, rightMargin=margin,
        topMargin=0.4 * inch, bottomMargin=0.4 * inch + footer_height + 2,
        title=f"Estimate {view.get('estimate_number') or ''}".strip(), author=company.get("name", ""),
    )
    inner = doc.width - 12  # the frame keeps 6pt of padding on each side
    story: list[Any] = []

    def add(content: Any, top: float = 0) -> None:
        """Into the document, ``top`` points under what's above it (none at the top of a page)."""
        items = content if isinstance(content, list) else [content]
        if top:
            first = items[0]
            while isinstance(first, KeepTogether):
                first = first._content[0]
            first.spaceBefore = top
        story.extend(items)

    # ---- Letterhead: the logo, and what this document is.
    logo: Any = (Image(str(LOGO_PATH), width=2.2 * inch, height=0.58 * inch, kind="proportional")
                 if LOGO_PATH.exists() else p(company.get("name"), h2))
    if isinstance(logo, Image):
        logo.hAlign = "LEFT"
    kind = [p(_document_title(view), kind_style)] + ([p(number, number_style)] if number else [])  # drafts have no number yet
    contact = [company.get("phone"), company.get("email"), company.get("address"), f"GST/HST No. {gst_number}" if gst_number else ""]
    contact_line = Paragraph(" &nbsp;&nbsp; · &nbsp;&nbsp; ".join(safe(item) for item in contact if item),
                             ParagraphStyle("contact", parent=small, fontSize=8, leading=10))
    add(plain([[logo, kind], [contact_line, ""]], [inner - 2.6 * inch, 2.6 * inch],
              ("VALIGN", (0, 0), (-1, 0), "MIDDLE"), ("SPAN", (0, 1), (-1, 1)), ("TOPPADDING", (0, 1), (-1, 1), 7),
              ("BOTTOMPADDING", (0, 1), (-1, 1), 8), ("LINEBELOW", (0, 1), (-1, 1), 0.75, line_colour)))

    # ---- What it's for, who it's for, and when.
    who = f"Prepared for <font name='Helvetica-Bold' color='{PDF_BRAND['navy']}'>{safe(view.get('customer_name') or '—')}</font>"
    left: list[Any] = [p(product_title(view), title_style), Spacer(1, 5), Paragraph(who, customer_style)]
    left += [p(value, cell) for value in (view.get("company_name"), view.get("project_address"),
                                          " · ".join(filter(None, [view.get("email"), view.get("phone")]))) if value]
    details = [(name, value) for name, value in (
        ("Project", view.get("project_name")), ("Estimate date", _long_date(view.get("estimate_date"))),
        ("Valid until", _long_date(view.get("valid_until"))), ("Salesperson", view.get("salesperson"))) if value]
    if details:
        facts_w = 2.6 * inch
        facts = plain([[p(name, small), p(value, cell_strong)] for name, value in details], [0.95 * inch, facts_w - 0.95 * inch - 20],
                      ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2))
        add(plain([[left, Card(facts_w, [([facts], PDF_BRAND["soft"], (10, 7, 10, 7), 0)], line=PDF_BRAND["line"])]],
                  [inner - facts_w, facts_w], ("RIGHTPADDING", (0, 0), (0, 0), 14)), top=14)
    else:
        add(left, top=14)

    option_tiers = [tier for tier in view.get("tiers") or [] if tier.get("total") is not None]
    chosen = next((tier for tier in option_tiers if accepted and tier.get("name") == accepted.get("tier_name")), None)
    if accepted:
        # As the banner on the online estimate; the signature itself is at the end.
        option = accepted.get("tier_name") or ""
        if option and chosen and chosen.get("description"):
            option += f": {chosen['description']}"
        good = ParagraphStyle("good", parent=h3, textColor=colors.HexColor(PDF_BRAND["good"]))
        signed_on = f" on {_long_date(accepted.get('accepted_at'))}" if accepted.get("accepted_at") else ""
        lines = [Paragraph(f"Accepted by {safe(accepted.get('name'))}{signed_on}", good)]
        # With what stays as quoted under that option ("Kitchen stays in the original collection.").
        lines += [p(line, cell) for line in (option, (chosen or {}).get("customer_note"), f"{_money(accepted['total'])}, tax included" if accepted.get("total") is not None else "") if line]
        tick = Drawing(16, 16)
        tick.add(Circle(8, 8, 8, fillColor=colors.HexColor(PDF_BRAND["good"]), strokeColor=None))
        tick.add(PolyLine([4.4, 8, 7, 5.3, 11.8, 10.6], strokeColor=colors.white, strokeWidth=1.6, strokeLineCap=1, strokeLineJoin=1))
        add(Card(inner, [([plain([[tick, lines]], [24, inner - 48])], None, (12, 9, 12, 9), 0)],
                 line=PDF_BRAND["good_line"], fill=PDF_BRAND["good_soft"]), top=12)

    if view.get("preliminary"):
        notice = [p("Preliminary: subject to site measure", cell_strong), p(
            ("Window and door sizes are based on the builder's plans for this home model. "
             if view.get("sizes_from_model", True) else "The sizes in this estimate are approximate. ")
            + "Final sizes and pricing will be confirmed after we measure your home.", cell)]
        add(Card(inner, [(notice, None, (12, 7, 12, 8), 0)], line=PDF_BRAND["line"], fill=PDF_BRAND["soft"]), top=10)

    if view.get("description"):
        add([label("Project description"), Spacer(1, 3), p(view["description"])], top=12)

    # ---- Shared pieces.
    GAP = 9

    def heading(title: str, top: float = 16, needs: float = 1.5 * inch) -> None:
        """A section's title; it starts a new page rather than sit alone at the bottom of one."""
        story.append(CondPageBreak(needs + top + 24))
        add([p(title, h2), Spacer(1, 7)], top=top)

    def sub_heading(title: str, amount: Any = None, note: str = "") -> Table:
        text = safe(title) + (f" <font name='Helvetica' size=9 color='{PDF_BRAND['muted']}'>· {safe(note)}</font>" if note else "")
        return plain([[Paragraph(text, h3), p(_money(amount), h3_right) if amount is not None else ""]], [inner - 1.5 * inch, 1.5 * inch],
                     ("VALIGN", (0, 0), (-1, -1), "BOTTOM"), ("BOTTOMPADDING", (0, 0), (-1, -1), 6))

    def card_rows(cards: list[Any], columns: int) -> Table:
        """Cards side by side, each row as tall as its tallest; rows move to the next page whole."""
        width = cards[0].width
        rows = []
        for start in range(0, len(cards), columns):
            row = cards[start:start + columns]
            tallest = max(card.height for card in row)
            for card in row:
                card.reach(tallest)
            rows.append(row + [""] * (columns - len(row)))
        return plain(rows, [width + GAP] * (columns - 1) + [width], ("BOTTOMPADDING", (0, 0), (-1, -2), GAP))

    def per_row(count: int) -> int:
        """Two or three cards a row, so the last one isn't left alone; as columns() on the online estimate."""
        return 2 if count in (1, 2, 4) else 3

    def card_width(columns: int) -> float:
        return (inner - GAP * (columns - 1)) / columns

    def product_table(rows: list[list[Any]], widths: list[float], header: bool = True) -> Table:
        t = Table(rows, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
        style = [
            ("ROUNDEDCORNERS", [7, 7, 7, 7]), ("BOX", (0, 0), (-1, -1), 0.75, line_colour), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 1 if header else 0), (-1, -2), 0.5, row_rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("LEFTPADDING", (0, 0), (0, -1), 10), ("RIGHTPADDING", (-1, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ]
        if header:
            style += [("BACKGROUND", (0, 0), (-1, 0), soft), ("VALIGN", (0, 0), (-1, 0), "BOTTOM"), ("LINEBELOW", (0, 0), (-1, 0), 0.75, line_colour),
                      ("TOPPADDING", (0, 0), (-1, 0), 5), ("BOTTOMPADDING", (0, 0), (-1, 0), 5)]
        t.setStyle(TableStyle(style))
        return t

    def heads(*names: str) -> list[Paragraph]:
        numeric = {"Qty", "Unit", "Amount", "Total"}
        return [label(name, head_right if name in numeric else head) for name in names]

    def bullets(items: list[str], style=copy_text, columns: int = 1, total: float | None = None) -> Table | None:
        """A list of short items, split down ``columns`` columns ``total`` points wide (default the content width)."""
        if not items:
            return None
        total = total or inner
        hanging = ParagraphStyle(f"{style.name}_bullet", parent=style, leftIndent=8, bulletIndent=0, spaceAfter=1)
        paragraphs = [Paragraph(safe(item), hanging, bulletText="•") for item in items]
        # Columns of about the same height (a long item counts for more than a short one), in reading order.
        heights = [item.wrap(total / columns - 10, 10000)[1] for item in paragraphs]
        share, filled = sum(heights) / columns, 0.0
        cols: list[list[Any]] = [[] for _ in range(columns)]
        for item, height in zip(paragraphs, heights):
            cols[min(columns - 1, int((filled + height / 2) / share) if share else 0)].append(item)
            filled += height
        return plain([cols], [total / columns] * columns, ("RIGHTPADDING", (0, 0), (-1, -1), 10))

    schedule = copy.get("payment_schedule") or []
    configured_deposit = float(view.get("deposit") or 0)

    def payments(total: Any, deposit: Any = None) -> list[dict[str, Any]]:
        return payment_schedule.amounts(schedule, float(total or 0), float(deposit if deposit is not None else configured_deposit))

    # ---- The options to choose from, each a card with its price (gone once one is accepted).
    door_options = view.get("door_options") if (view.get("door_options") or {}).get("openings") else None
    choosing = bool(option_tiers) and not accepted
    option_name = ParagraphStyle("option_name", parent=h3, fontSize=12, leading=15)
    option_price = ParagraphStyle("option_price", parent=h3, fontSize=15, leading=18)
    option_part = ParagraphStyle("option_part", parent=small, fontSize=8.5, leading=10.5, leftIndent=7, bulletIndent=0)
    option_fact = ParagraphStyle("option_fact", parent=small, fontSize=8.5, leading=11)
    option_tax = ParagraphStyle("option_tax", parent=small, fontSize=8, leading=10)
    option_more = ParagraphStyle("option_more", parent=small, fontName="Helvetica-Bold", fontSize=9, leading=11.5, textColor=navy)
    option_note = ParagraphStyle("option_note", parent=option_fact, textColor=colors.HexColor("#7a4a00"))

    def option_door(tier: dict[str, Any]) -> dict[str, Any]:
        """The door only this option has, when doors are what the customer picks between."""
        return next((door for door in (door_options or {}).get("openings") or [] if not door.get("in_every_option")
                     and any(str(option.get("id")) == str(tier.get("id")) for option in door.get("options") or [])), {})

    def option_difference(tier: dict[str, Any], first: dict[str, Any]) -> str:
        """What it adds or saves beside the first one, so nobody has to subtract (optionDifference in the site's cards)."""
        more = float(tier.get("total") or 0) - float(first.get("total") or 0)
        if tier is first or abs(more) < 0.5:
            return ""
        name = "as quoted" if first.get("name") == "As quoted" else first.get("name")
        return f"{_money(abs(more))} {'more' if more > 0 else 'less'} than {name}"

    def option_card(tier: dict[str, Any], width: float, drawings: bool, first: dict[str, Any]) -> Any:
        door = option_door(tier) if drawings else {}
        parts: list[Any] = []
        sketch = door_drawing_flowable(door.get("drawing"), width - 30, 1.95 * inch, dimensions=True)
        if sketch is not None:
            sketch.hAlign = "CENTER"
            parts.append(([sketch], PDF_BRAND["soft"], (10, 9, 10, 7), 2.15 * inch))
        # The other options of an estimate with no doors to pick between: this one's lines are the ones listed below.
        listed = not door_options and tier.get("id") is not None and tier.get("id") == view.get("quoted_tier")
        name = safe(tier.get("name")) + (f" <font name='Helvetica' size=8.5 color='{PDF_BRAND['muted']}'>· detailed below</font>" if listed else "")
        text: list[Any] = [Paragraph(name, option_name)]
        scope = str(door.get("scope") or "")
        description = tier.get("description") or (scope.split(":", 1)[1].strip() if ":" in scope else scope)
        if description:
            text += [Spacer(1, 1), p(description, cell)]
        material = str(door.get("material") or "")
        # What the layout is, from the drawing itself, so the caption can't disagree with it.
        facts = " · ".join(filter(None, [str((door.get("drawing") or {}).get("layout_caption") or ""),
                                         material[:1].upper() + material[1:], door.get("finish_label")]))
        if facts:
            text.append(p(facts, option_fact))
        if tier.get("reasons"):
            text += [Spacer(1, 3), *(Paragraph(safe(item), option_part, bulletText="•") for item in tier["reasons"])]
        if tier.get("customer_note"):  # "Priced with the Option E door."
            text.append(p(tier["customer_note"], option_note))
        # What sets this option apart from the others (spec lines not shared by every option).
        different = ((door_options or {}).get("differences") or {}).get(str(tier.get("id"))) or []
        if different:
            text += [Spacer(1, 3), *(Paragraph(safe(item), option_part, bulletText="•") for item in different)]
        parts.append((text, None, (11, 9, 11, 4), 0))
        more = option_difference(tier, first)
        price = [p(_money(tier.get("total")), option_price), *([p(more, option_more)] if more else []),
                 p(f"Tax included ({_money(tier.get('subtotal'))} + {_money(tier.get('hst'))} {tax_label})", option_tax)]
        parts.append((price, None, (11, 3, 11, 9), 0))
        return Card(width, parts, line=PDF_BRAND["line"], stretch=-2)

    if choosing:
        door_ids = {str(option_id) for option_id in (door_options or {}).get("option_ids") or []}
        pickers = [tier for tier in option_tiers if str(tier.get("id")) in door_ids]
        others = [tier for tier in option_tiers if str(tier.get("id")) not in door_ids]
        both = bool(pickers and others)
        for position, (title, tiers) in enumerate((("Windows", others), ("Door", pickers))):
            if not tiers:
                continue
            columns = per_row(len(tiers))
            cards = [option_card(tier, card_width(columns), tiers is pickers, tiers[0]) for tier in tiers]
            first_row = max(card.height for card in cards[:columns])
            if position == 0 or not both:
                heading("Choose your option", needs=first_row + (20 if both else 0))
            else:
                story.append(CondPageBreak(first_row + 44))
            if both:
                add(sub_heading(title), top=14 if position else 0)
            add(card_rows(cards, columns))
        notes = ["Each option's price includes supply, delivery and installation as described."]
        if both:
            notes.append("Want one of these windows with another door? Tell us and we'll price that too.")
        if pickers:
            notes.append("Door drawings show the outside, for illustration. Hinge side and final sizes are confirmed at the site measure.")
        add(p(" ".join(notes), ParagraphStyle("option_notes", parent=small, fontSize=8, leading=10.5)), top=6)

    # ---- What's included.
    sections = view.get("sections") or {}
    windows = (sections.get("windows") or {}).get("lines") or []
    openings = (sections.get("doors") or {}).get("openings") or []
    adders = (sections.get("adders") or {}).get("lines") or []
    if windows or openings or adders or door_options:
        heading("What's included", needs=2.4 * inch)

    spec_label = ParagraphStyle("spec_label", parent=cell, fontName="Helvetica-Bold", textColor=navy)

    def window_specs_box(shared: list[str]) -> Any:
        """What every window has, in a pale card: labelled parts in two columns."""
        rows = [[p(name, spec_label), p(value, cell)] for name, value in shared_spec_rows(shared)]
        half = -(-len(rows) // 2)
        each = (inner - 24 - 14) / 2
        columns = [plain(column, [1.05 * inch, each - 1.05 * inch], ("BOTTOMPADDING", (0, 0), (-1, -1), 2)) if column else ""
                   for column in (rows[:half], rows[half:])]
        return Card(inner, [([label("Every window"), Spacer(1, 3), plain([[columns[0], "", columns[1]]], [each, 14, each])],
                             None, (12, 8, 12, 7), 0)], line=PDF_BRAND["line"], fill=PDF_BRAND["soft"])

    if windows:
        # What every window has is said once, above the list; each line keeps its own type, size and sections.
        shared, own = shared_window_specs([line.get("description") or "" for line in windows])
        groups = window_groups([line.get("location") for line in windows])
        place_style = ParagraphStyle("place", parent=h3, fontSize=10.5, leading=13)

        def window_text(line: dict[str, Any], text: str, titled: bool = False) -> list[Any]:
            """The window type in bold (unless it's the title already), then its size and sections, and its energy rating."""
            window_type, _, rest = text.partition(" - ")
            out: list[Any] = [] if titled else [p(window_type, cell_strong)]
            if rest:
                out.append(p(rest.replace(" - ", " · "), cell))
            if line.get("energy"):
                out.append(p(line["energy"], small))
            if line.get("price_note"):  # a custom size the factory prices on request
                out.append(p(line["price_note"], small))
            return out

        def quantity(line: dict[str, Any]) -> str:
            qty = float(line.get("qty") or 1)
            return f"{qty:g} × {_money(line.get('unit_price'))}" if qty != 1 else "Qty 1"

        def window_card(index: int, width: float) -> Any:
            line, parts = windows[index], []
            sketch = window_drawing_flowable(line.get("drawing"), width - 34, 1.1 * inch, dimensions=True)
            if sketch is not None:
                sketch.hAlign = "CENTER"
                parts.append(([sketch], PDF_BRAND["soft"], (10, 8, 10, 7), 1.35 * inch))
            place = line.get("location")
            top = plain([[p(place or own[index].partition(" - ")[0] or "Window", place_style), p(index + 1, cell_right)]], [width - 22 - 24, 24])
            parts.append(([top, Spacer(1, 1), *window_text(line, own[index], titled=not place)], None, (11, 8, 11, 4), 0))
            parts.append(([plain([[p(_money(line.get("line_total")), place_style), p(quantity(line), ParagraphStyle("qty", parent=small, alignment=TA_RIGHT))]],
                                 [(width - 22) * 0.5, (width - 22) * 0.5], ("VALIGN", (0, 0), (-1, -1), "BOTTOM"))], None, (11, 2, 11, 9), 0))
            return Card(width, parts, line=PDF_BRAND["line"], stretch=-2)

        def window_rows(indexes: list[int]) -> Table:
            """Many windows: one a row, numbered as on the order."""
            drawn = any(line.get("drawing") for line in windows)
            placed = any(line.get("location") for line in windows)
            # (heading, width, what each line has there); the description gets the room that's left
            columns: list[tuple[str, float, Any]] = [
                ("#", 0.4 * inch, lambda i, line: p(i + 1, cell_strong)),
                *([("", 1.25 * inch, lambda i, line: window_drawing_flowable(
                    line.get("drawing"), 1.25 * inch - 8, 0.95 * inch, dimensions=True) or "")] if drawn else []),
                ("Description", 0, lambda i, line: window_text(line, own[i])),
                *([("Location", 0.95 * inch, lambda i, line: p(line.get("location") or "—", cell))] if placed else []),
                ("Qty", 0.4 * inch, lambda i, line: p(line.get("qty"), cell_right)),
                ("Unit", 0.8 * inch, lambda i, line: p(_money(line.get("unit_price")), cell_right)),
                ("Amount", 0.85 * inch, lambda i, line: p(_money(line.get("line_total")), cell_strong_right)),
            ]
            spare = inner - sum(width for _, width, _ in columns)
            rows = [heads(*(name for name, _, _ in columns))] + [[content(i, windows[i]) for _, _, content in columns] for i in indexes]
            return product_table(rows, [width or spare for _, width, _ in columns])

        add(sub_heading("Windows", _before_discount(sections["windows"])))
        if shared:
            add([window_specs_box(shared), Spacer(1, GAP)])
        if groups:
            # Each group: its name, window count and subtotal, then its windows; the heading starts a page with its first window under it.
            for number_of_group, (label_text, indexes) in enumerate(groups):
                subtotal = sum(float(windows[i].get("line_total") or 0) for i in indexes)
                table = window_rows(indexes)
                table.wrap(inner, doc.height)
                story.append(CondPageBreak(sum(table._rowHeights[:2]) + 34))
                title = sub_heading(label_text, subtotal, f"{len(indexes)} window{'s' if len(indexes) != 1 else ''}")
                add([title, table], top=14 if number_of_group else 0)
        elif window_cards(own):
            columns = per_row(len(windows))
            add(card_rows([window_card(index, card_width(columns)) for index in range(len(windows))], columns))
        else:
            add(window_rows(list(range(len(windows)))))

    spec_name = ParagraphStyle("spec_name", parent=spec_label, leading=11)
    spec_value = ParagraphStyle("spec_value", parent=cell, leading=11)

    def door_specs(lines: list[str], total: float) -> Table:
        """A door's spec lines as label | value rows; a line without a label spans both."""
        label_width = 1.3 * inch
        rows, spans = [], []
        for number, line in enumerate(lines):
            name, _, value = line.partition(": ")
            if value and len(name) <= 24:
                rows.append([p(name, spec_name), p(value, spec_value)])
            else:
                rows.append([p(line, spec_value), ""])
                spans.append(("SPAN", (0, number), (1, number)))
        return plain(rows, [label_width, total - label_width], ("LINEBELOW", (0, 0), (-1, -2), 0.5, row_rule),
                     ("RIGHTPADDING", (0, 0), (0, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 1.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2), *spans)

    door_title = ParagraphStyle("door_title", parent=h3, fontSize=12, leading=15)
    door_price = ParagraphStyle("door_price", parent=h3_right, fontSize=12.5, leading=15)
    door_tax = ParagraphStyle("door_tax", parent=small, fontSize=8, leading=10, alignment=TA_RIGHT)
    door_part = ParagraphStyle("door_part", parent=cell, fontSize=8.5, leading=10.5, leftIndent=8, bulletIndent=0, spaceAfter=1)
    handle_note = ParagraphStyle("handle_note", parent=small, fontSize=7.5, leading=9.5)

    def handle_figure(handle: Any, total: float) -> Table | None:
        """The multipoint handle chosen: Palma's photo beside its name and finish (services/doors/handles.py)."""
        path = handle_photo_path(handle.get("photo")) if isinstance(handle, dict) else None
        if path is None:
            return None
        side, pad = HANDLE_PHOTO_IN * inch * 0.85, 3
        text: list[Any] = [label("Handle"), Spacer(1, 2), p(handle.get("model") or handle_library()[handle["photo"]]["name"], cell_strong)]
        if handle.get("finish"):
            text.append(p(handle["finish"], cell))
        # Palma's photos are in one finish each (the Miami 693 is black), so the photo is for the style.
        text += [Spacer(1, 3), p(HANDLE_PHOTO_NOTE, handle_note)]
        t = plain([[Image(str(path), width=side, height=side), text]], [side + 2 * pad, total - side - 2 * pad],
                  ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BOX", (0, 0), (0, 0), 0.5, row_rule),
                  ("LEFTPADDING", (0, 0), (0, 0), pad), ("RIGHTPADDING", (0, 0), (0, 0), pad),
                  ("TOPPADDING", (0, 0), (0, 0), pad), ("BOTTOMPADDING", (0, 0), (0, 0), pad), ("LEFTPADDING", (1, 0), (1, 0), 10))
        t.hAlign = "LEFT"
        return t

    def door_card(opening: dict[str, Any], index: int, kicker_override: str | None = None) -> Table:
        """One door as a card: item and price across the top, an elevation with its sizes in a shaded panel
        beside the spec rows, then what the price includes."""
        scope = str(opening.get("scope") or "")
        prefix = "To supply and install:"
        title = scope[len(prefix):].strip() if scope.startswith(prefix) else (scope or str(opening.get("label") or "Door"))
        place = str(opening.get("location") or "").strip()  # the label is the long order summary
        kicker_text = kicker_override or (f"Item {index}" + (f" · {place}" if place and place.lower() != title.lower() else ""))
        every_option = bool(opening.get("in_every_option"))
        material = str(opening.get("material") or "").strip()
        sub = " · ".join(filter(None, ["To supply and install" if scope.startswith(prefix) else "",
                                       material[:1].upper() + material[1:], opening.get("finish_label")]))
        top = plain([[[label(kicker_text), p(title, door_title), *([p(sub, small)] if sub else [])],
                      [p("In every option", door_tax)] if every_option else
                      [p(_money(_before_discount(opening)), door_price), p(f"+ {tax_label}", door_tax)]]], [inner - 24 - 1.5 * inch, 1.5 * inch])

        # Its parts: listed, unpriced (one price per door, as the QuickBooks estimates), × qty when more than one.
        parts = []
        for item in opening.get("items") or []:
            if not item.get("description"):
                continue
            try:
                qty = float(item.get("qty") or 1)
            except (TypeError, ValueError):
                qty = 1.0
            parts.append(str(item["description"]) + (f" × {qty:g}" if qty != 1 else ""))
        specs = door_spec_lines(opening)
        panel_w = 2.3 * inch
        sketch = door_drawing_flowable(opening.get("drawing"), panel_w - 16, 2.05 * inch, dimensions=True)
        right_w = inner - panel_w if sketch is not None else inner

        def parts_list(total: float, columns: int) -> list[Any]:
            names = " / ".join(str(o.get("name") or "") for o in opening.get("options") or [])
            return [label(f"{names if names and not every_option else f'Item {index}'} includes"), Spacer(1, 3),
                    bullets(parts, door_part, columns, total)]

        # Spec rows beside the drawing; a door without them (older snapshots) lists its parts there instead.
        detail: list[Any] = ([door_specs(specs, right_w - 24)] if specs else parts_list(right_w - 24, 1) if parts else [Spacer(1, 1)])
        figure = handle_figure(opening.get("handle"), right_w - 24)
        if figure is not None:
            detail += [Spacer(1, 6), figure]
        rows: list[list[Any]] = [[top] + ([""] if sketch is not None else [])]
        if sketch is not None:
            sketch.hAlign = "CENTER"
            if (opening.get("drawing") or {}).get("painted"):
                detail += [Spacer(1, 4), p(PAINT_COLOUR_NOTE, handle_note)]
            rows.append([[sketch, Spacer(1, 4), p("Exterior view, for illustration", caption)], detail])
        else:
            rows.append([detail])
        if specs and parts:
            rows.append([parts_list(inner - 24, 2)] + ([""] if sketch is not None else []))
        style = [
            ("ROUNDEDCORNERS", [7, 7, 7, 7]), ("BOX", (0, 0), (-1, -1), 0.75, line_colour), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 12), ("RIGHTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7), ("LINEBELOW", (0, 0), (-1, 0), 0.75, line_colour),
        ]
        if sketch is not None:
            style += [("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 1), (0, 1), soft), ("VALIGN", (0, 1), (0, 1), "MIDDLE"),
                      ("VALIGN", (1, 1), (1, 1), "MIDDLE"), ("LEFTPADDING", (0, 1), (0, 1), 8), ("RIGHTPADDING", (0, 1), (0, 1), 8)]
        for extra in range(2, len(rows)):
            style += [("LINEABOVE", (0, extra), (-1, extra), 0.75, line_colour)]
            if sketch is not None:
                style.append(("SPAN", (0, extra), (-1, extra)))
        card = Table(rows, colWidths=[panel_w, inner - panel_w] if sketch is not None else [inner])
        card.setStyle(TableStyle(style))
        return card

    def door_option_kicker(opening: dict[str, Any], index: int) -> str:
        """"Option A · Front entry"; "Item 3 · Side door · in every option" for a door every option has."""
        place = str(opening.get("location") or "").strip()
        if opening.get("in_every_option"):
            return " · ".join(filter(None, [f"Item {index}", place, "in every option"]))
        return " · ".join(filter(None, [" / ".join(str(o.get("name") or "") for o in opening.get("options") or []), place]))

    if door_options or openings:
        shown = (door_options or {}).get("openings") or openings
        cards = [door_card(opening, index, door_option_kicker(opening, index) if door_options else None)
                 for index, opening in enumerate(shown, start=1)]
        title = sub_heading("Your door options") if door_options else sub_heading(
            "Doors" if len(cards) > 1 else "Door", _before_discount(sections["doors"]))
        for position, card in enumerate(cards):
            # A door stays in one piece when a page can hold it; only a longer one runs on, after its drawing.
            height = card.wrap(inner, doc.height)[1]
            room = doc.height - header_height - 60
            story.append(CondPageBreak((height if height < room else sum(card._rowHeights[:2])) + (36 if position == 0 else GAP)))
            if position == 0:
                add(title, top=16 if windows else 0)
            add(card, top=0 if position == 0 else GAP)

    if adders:
        rows = [heads("Description", "Qty", "Unit", "Amount")]
        for line in adders:
            description = [p(line.get("name"), cell_strong)] + ([p(line["note"], small)] if line.get("note") else [])
            rows.append([description, p(f"{float(line.get('qty') or 0):g}", cell_right),
                         p(_money(line.get("unit_price")), cell_right), p(_money(line.get("line_total")), cell_strong_right)])
        story.append(CondPageBreak(1.3 * inch))
        add([sub_heading("Additional work", sections["adders"].get("subtotal")),
             product_table(rows, [inner - 2.85 * inch, 0.45 * inch, 1.2 * inch, 1.2 * inch])], top=16)

    # ---- The price, and when it's paid. Doors offered as options carry their totals on their own cards.
    payment_lines = copy.get("payment_terms") or []
    financing = view.get("financing")
    beside: list[Any] = []
    if payment_lines:
        beside += [label("Terms of payment"), Spacer(1, 3), *(p(line, copy_text) for line in payment_lines)]
    if financing and financing.get("options"):
        monthly = " · ".join(f"{option['months']} months: {_money(option['monthly_payment'])}/mo" for option in financing["options"])
        beside += [*([Spacer(1, 10)] if beside else []), label("Financing available"), Spacer(1, 3),
                   p(f"{monthly} at {financing.get('apr_percent', 0):g}% APR.", copy_text), p(financing.get("disclaimer"), small)]

    below: list[Any] = []
    if choosing:
        # What each payment comes to, option by option.
        shares = [payments(tier.get("total"), tier.get("deposit")) for tier in option_tiers]
        if shares and shares[0]:
            columns = [f"{share['percent']} {share['label']}" for share in shares[0]]
            # Beside the terms or the price when the columns fit there, else across the page under them.
            wide = inner * 0.56 if door_options else inner - 3.35 * inch - 20
            across = len(columns) > 2
            if across:
                wide = inner
            money_w = 1.1 * inch if door_options or across else 0.98 * inch
            table = product_table(
                [[label("Option", head)] + [label(name, head_right) for name in (*columns, "Total")]]
                + [[p(tier.get("name"), cell_strong)] + [p(_money(share["amount"]), cell_right) for share in row] + [p(_money(tier.get("total")), cell_strong_right)]
                   for tier, row in zip(option_tiers, shares)],
                [wide - money_w * (len(columns) + 1)] + [money_w] * (len(columns) + 1))
            if across:
                below = [Spacer(1, 10), table]
            elif door_options:
                beside = [plain([[beside, table]], [inner - wide, wide], ("RIGHTPADDING", (0, 0), (0, 0), 16))]
            else:
                beside += [*([Spacer(1, 10)] if beside else []), table]

    if not door_options:
        price_w = 3.35 * inch
        total_style = ParagraphStyle("total", parent=body, fontSize=9.5, leading=12.5)
        total_value = ParagraphStyle("total_value", parent=total_style, fontName="Helvetica-Bold", textColor=navy, alignment=TA_RIGHT)
        grand = ParagraphStyle("grand", parent=h3, fontSize=12, leading=18)
        grand_value = ParagraphStyle("grand_value", parent=h3, fontSize=17, leading=20, alignment=TA_RIGHT)
        rows = []
        if float(totals.get("base_subtotal") or 0) > float(totals.get("subtotal") or 0) + 0.01:
            rows.append([p("Original subtotal", total_style), p(_money(totals.get("base_subtotal")), total_value)])
        if float(totals.get("discount") or 0) > 0:
            rows.append([p("Offer discount", total_style), p(f"−{_money(totals.get('discount'))}", total_value)])
        rows.append([p("Subtotal", total_style), p(_money(totals.get("subtotal")), total_value)])
        for tax in totals.get("tax_lines") or [{"label": "HST", "amount": totals.get("hst")}]:
            rows.append([p(tax.get("label"), total_style), p(_money(tax.get("amount")), total_value)])
        grand_row = len(rows)
        rows.append([p("Total", grand), p(_money(totals.get("total")), grand_value)])
        due = payments(totals.get("total"))
        rows += [[p(f"{share['percent']} {share['label']}", total_style), p(_money(share["amount"]), total_value)] for share in due]
        if configured_deposit > 0 and not due:
            rows.append([p("Deposit due on acceptance", total_style), p(_money(configured_deposit), total_value)])
        summary = plain(rows, [1.6 * inch, price_w - 1.6 * inch - 28], ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                        ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                        ("LINEABOVE", (0, grand_row), (-1, grand_row), 0.75, colors.HexColor("#b5cddd")),
                        ("TOPPADDING", (0, grand_row), (-1, grand_row), 6), ("BOTTOMPADDING", (0, grand_row), (-1, grand_row), 4))
        quoted = next((tier.get("name") for tier in option_tiers if tier.get("id") is not None and tier.get("id") == view.get("quoted_tier")), "") if choosing else ""
        title = f"{accepted['tier_name']} summary" if accepted and accepted.get("tier_name") else f"{quoted} summary" if quoted else "Price as listed above" if choosing else "Price summary"
        content = [p(title, h3), Spacer(1, 4), summary]
        if gst_number:
            content += [Spacer(1, 4), p(f"GST/HST number: {gst_number}", ParagraphStyle("gst", parent=small, fontSize=8, leading=10))]
        price_card = Card(price_w, [(content, None, (14, 10, 14, 9), 0)], line=PDF_BRAND["line"], fill=PDF_BRAND["soft"])
        add(KeepTogether([plain([[beside, price_card]], [inner - price_w, price_w], ("RIGHTPADDING", (0, 0), (0, 0), 20)), *below]), top=16)
    else:
        if gst_number:
            beside += [Spacer(1, 4)] * bool(beside) + [p(f"GST/HST number: {gst_number}", ParagraphStyle("gst", parent=small, fontSize=8, leading=10))]
        if beside or below:
            add(KeepTogether([*beside, *below]), top=18)

    # ---- What comes with the windows, by collection.
    collections = copy.get("collections") or []
    if collections:
        boxes = []
        for block in collections:
            content: list[Any] = [p(block.get("title"), h3), Spacer(1, 2)]
            first, *colours = block.get("summary") or [""]  # what's supplied, then the colours on one line
            content += [p(line, cell) for line in (first, " · ".join(colours)) if line]
            features = bullets(block.get("features") or [], columns=2, total=inner - 24)
            if features is not None:
                content += [Spacer(1, 3), features]
            boxes.append(Card(inner, [(content, None, (12, 8, 12, 7), 0)], line=PDF_BRAND["line"], fill=PDF_BRAND["soft"]))
        heading("About your windows" if windows else "About your products", needs=boxes[0].height)
        for position, box in enumerate(boxes):
            add(box, top=GAP if position else 0)

    # ---- General notes, then notes and terms with the signature: what the customer reads before signing.
    general = bullets(copy.get("general_notes") or [], columns=2)
    if general is not None:
        add(KeepTogether([label("General notes"), Spacer(1, 4), general]), top=18)

    terms = [label("Terms"), Spacer(1, 3), p(view.get("terms") or "—", copy_text)]
    if view.get("notes"):
        notes = [label("Notes"), Spacer(1, 3), p(view["notes"], copy_text)]
        closing: list[Any] = [plain([[notes, terms]], [inner * 0.5, inner * 0.5], ("RIGHTPADDING", (0, 0), (0, 0), 16))]
    else:
        closing = [*terms]

    def rule_over(content: list[Any], width: float) -> Table:
        return plain([[content]], [width], ("LINEABOVE", (0, 0), (-1, 0), 0.75, navy), ("TOPPADDING", (0, 0), (-1, -1), 4))

    half = inner * 0.46
    if accepted:
        signed: list[Any] = []
        if signature_data_url and "," in signature_data_url:
            try:
                raw = base64.b64decode(signature_data_url.split(",", 1)[1])
                signature = Image(io.BytesIO(raw), width=2.4 * inch, height=0.75 * inch, kind="proportional")
                signature.hAlign = "LEFT"
                signed.append(signature)
            except Exception:  # an unreadable signature image never blocks the document
                pass
        when = _long_date(accepted.get("accepted_at"))
        signed.append(rule_over([label("Client signature"), p(", ".join(filter(None, [accepted.get("name"), when])), cell)], half))
        closing += [Spacer(1, 12), *signed]
    else:
        if choosing:
            # On a printed copy the choice is made beside the signature.
            def choice(tier: dict[str, Any]) -> Table:
                box = Drawing(10, 10)
                box.add(Rect(0.5, 0.5, 9, 9, rx=1.5, ry=1.5, fillColor=None, strokeColor=navy, strokeWidth=0.75))
                return plain([[box, Paragraph(f"<font name='Helvetica-Bold' color='{PDF_BRAND['navy']}'>{safe(tier.get('name'))}</font> &nbsp;{_money(tier.get('total'))}", cell)]],
                             [16, inner / 3 - 16], ("VALIGN", (0, 0), (-1, -1), "MIDDLE"))
            ticks = [choice(tier) for tier in option_tiers]
            rows = [ticks[i:i + 3] + [""] * (3 - len(ticks[i:i + 3])) for i in range(0, len(ticks), 3)]
            closing += [Spacer(1, 12), label("Tick the option you choose"), Spacer(1, 4),
                        plain(rows, [inner / 3] * 3, ("BOTTOMPADDING", (0, 0), (-1, -1), 4))]
        closing += [Spacer(1, 0.45 * inch), plain([[rule_over([label("Client signature")], half), "", rule_over([label("Sales rep signature")], half)]],
                                                   [half, inner - 2 * half, half])]
    # Notes, terms and signatures share a page, so the signature lines never sit alone.
    add(KeepTogether(closing), top=16)

    # ---- Header and footer of each page.
    phone_email = " · ".join(filter(None, [company.get("phone"), company.get("email")]))

    def footer(canvas, document) -> None:
        canvas.saveState()
        x, y = document.leftMargin + 6, 0.4 * inch
        canvas.setStrokeColor(line_colour)
        canvas.setLineWidth(0.75)
        canvas.line(x, y + footer_height - 4, x + inner, y + footer_height - 4)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(muted)
        canvas.drawString(x, y + 4, " · ".join(filter(None, [company.get("name"), _website(company)])))
        canvas.drawCentredString(x + inner / 2, y + 4, phone_email)
        canvas.restoreState()

        def page_number(page, count: int) -> None:
            page.saveState()
            page.setFont("Helvetica", 8)
            page.setFillColor(muted)
            page.drawRightString(x + inner, y + 4, f"Page {page._pageNumber} of {count}")
            page.restoreState()

        canvas.draw_page_number = page_number

    def running_header(canvas, document) -> None:
        """Company and estimate number across the top of every page after the letterhead."""
        footer(canvas, document)
        canvas.saveState()
        x, top = document.leftMargin + 6, LETTER[1] - document.topMargin
        canvas.setFont("Helvetica-Bold", 9)
        canvas.setFillColor(navy)
        canvas.drawString(x, top - 9, company.get("name") or "")
        canvas.setFont("Helvetica", 8.5)
        canvas.setFillColor(muted)
        canvas.drawRightString(x + inner, top - 9, " · ".join(filter(None, [_document_title(view), number])))
        canvas.setStrokeColor(line_colour)
        canvas.setLineWidth(0.75)
        canvas.line(x, top - 17, x + inner, top - 17)
        canvas.restoreState()

    doc.addPageTemplates([
        PageTemplate("letterhead", [Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="letterhead")], onPage=footer),
        PageTemplate("continued", [Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height - header_height, id="continued")],
                     onPage=running_header),
    ])
    doc.build([NextPageTemplate("continued"), *story], canvasmaker=_numbered_canvas())
    return buffer.getvalue()
