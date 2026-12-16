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
from datetime import date
from pathlib import Path
from typing import Any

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


def document_copy(row) -> dict[str, Any]:
    """Standing estimate copy (GST/HST number, general notes, payment terms, product features)."""
    pricing = row.pricing_snapshot or {}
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
    }


def door_spec_lines(opening: dict[str, Any]) -> list[str]:
    """A door's labelled spec lines (none for doors priced before them, or classic price-book doors)."""
    return list(opening.get("details") or []) if opening.get("scope") else []


def _company_schedule(settings: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        return payment_schedule.normalize(settings.get("payment_schedule"))
    except payment_schedule.PaymentScheduleError:
        return payment_schedule.normalize(payment_schedule.DEFAULT_SCHEDULE)


def customer_view(row) -> dict[str, Any]:
    pricing = row.pricing_snapshot or {}
    sections = pricing.get("sections") or {}
    tiers = [
        {key: tier.get(key) for key in ("id", "name", "description", "customer_note", "subtotal", "hst", "total", "financing", "deposit", "selected", "door_ids")}
        for tier in pricing.get("tiers") or []
        if not tier.get("error")
    ]
    acceptance = row.acceptance or None
    expired = bool(row.valid_until and row.valid_until < date.today())
    door_section = sections.get("doors") or {"openings": [], "subtotal": 0}
    house = _house_photos(row)
    door_section = {**door_section, "openings": _with_house_photos(_with_door_handles(door_section.get("openings") or [], row), house)}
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
        "totals": {
            key: (pricing.get("totals") or {}).get(key)
            for key in ("subtotal", "hst", "tax_label", "tax_lines", "total", "base_subtotal", "discount", "currency")
        },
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
    from reportlab.graphics.shapes import Drawing, Line, PolyLine, Rect
    from reportlab.lib import colors

    W, H = float(geometry["width"]), float(geometry["height"])
    if W <= 0 or H <= 0:
        return None
    scale = min(max_width / W, max_height / H)
    fill, edge = window_frame_colours(geometry.get("exterior_colour"))
    frame = colors.HexColor(edge)
    glass = colors.HexColor("#e0f2fe")
    mark = colors.HexColor("#64748b")
    d = Drawing(W * scale, H * scale)
    d.add(Rect(0, 0, W * scale, H * scale, fillColor=colors.HexColor(fill), strokeColor=frame, strokeWidth=0.5))
    inset = max(min(W, H) * scale * 0.035, 1.2)

    def pt(x: float, y: float) -> tuple[float, float]:
        return x * scale, (H - y) * scale  # drawings are top-down, reportlab bottom-up

    for sec in geometry["sections"]:
        x0, y0 = pt(sec["x"], sec["y"] + sec["height"])
        w, h = sec["width"] * scale, sec["height"] * scale
        x, y, iw, ih = x0 + inset, y0 + inset, max(w - 2 * inset, 0), max(h - 2 * inset, 0)
        d.add(Rect(x, y, iw, ih, fillColor=glass, strokeColor=colors.HexColor("#94a3b8"), strokeWidth=0.3))
        op, hinge = sec.get("op"), sec.get("hinge")
        bars = sec.get("grilles")
        if bars:
            across = grille_bar_positions(bars["across"], x, iw, op in ("single_slider", "double_slider"))
            down = grille_bar_positions(bars["down"], y, ih, op in ("single_hung", "double_hung"))
            runs = [(px, y, px, y + ih) for px in across] + [(x, py, x + iw, py) for py in down]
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
SECTION_HEADING_PT = 44.0  # a section heading (eyebrow, title, rule) and the space above it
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


def _location_parts(location: Any) -> list[str]:
    """A location's levels: "Second floor · East · front elevation · N/201" -> 4 parts; notes in
    brackets ("North side (left)") are dropped."""
    text = re.sub(r"\s*\([^)]*\)", "", str(location or "")).strip()
    return [part.strip() for part in re.split(r"\s*[·•|]\s*", text) if part.strip()]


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
    "blue": "#248fd0",
    "navy": "#08243a",
    "muted": "#5f7384",
    "line": "#d8e7f2",
    "soft": "#f2f9fe",
    "text": "#315269",
    "row": "#edf3f6",
}


def _document_title(view: dict[str, Any]) -> str:
    """Same title as the site preview: "Estimate", or "Accepted Estimate" once signed."""
    if view.get("status") == "accepted":
        return "Accepted Estimate"
    if view.get("preliminary"):
        return "Preliminary Estimate"
    return "Estimate"


def _website(company: dict[str, Any]) -> str:
    """The company website, else the domain of its email (info@betterview.ca -> betterview.ca)."""
    website = str(company.get("website") or "").strip()
    if website:
        return re.sub(r"^https?://", "", website).rstrip("/")
    email = str(company.get("email") or "")
    return email.split("@", 1)[1] if "@" in email else ""


def render_pdf(view: dict[str, Any], *, signature_data_url: str | None = None) -> bytes:
    """The customer estimate as a PDF, laid out like the site preview (EstimateDocument.tsx)."""
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_RIGHT
    from reportlab.lib.pagesizes import LETTER
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import (BaseDocTemplate, CondPageBreak, Frame, Image, Indenter, KeepTogether, NextPageTemplate,
                                    PageTemplate, Paragraph, Spacer, Table, TableStyle)

    blue, navy, muted = (colors.HexColor(PDF_BRAND[key]) for key in ("blue", "navy", "muted"))
    line_colour, soft, text_colour, row_rule = (colors.HexColor(PDF_BRAND[key]) for key in ("line", "soft", "text", "row"))

    # Print sizes: 10pt body, 9pt tables and standing copy, nothing under 7.5pt.
    body = ParagraphStyle("body", fontName="Helvetica", fontSize=10, leading=13.5, textColor=text_colour)
    small = ParagraphStyle("small", parent=body, fontSize=9, leading=12, textColor=muted)
    # Notes, terms and product features: the customer reads these before signing, so body colour.
    copy_text = ParagraphStyle("copy_text", parent=body, fontSize=9, leading=12.5)
    cell = ParagraphStyle("cell", parent=body, fontSize=9, leading=12)
    cell_right = ParagraphStyle("cell_right", parent=cell, alignment=TA_RIGHT)
    cell_strong = ParagraphStyle("cell_strong", parent=cell, fontName="Helvetica-Bold", textColor=navy)
    cell_strong_right = ParagraphStyle("cell_strong_right", parent=cell_strong, alignment=TA_RIGHT)
    head = ParagraphStyle("head", parent=small, fontName="Helvetica-Bold", fontSize=7.5, leading=9.5)
    head_right = ParagraphStyle("head_right", parent=head, alignment=TA_RIGHT)
    kicker = ParagraphStyle("kicker", parent=body, fontName="Helvetica-Bold", fontSize=7.5, leading=10, textColor=blue)
    kicker_right = ParagraphStyle("kicker_right", parent=kicker, alignment=TA_RIGHT)
    title_style = ParagraphStyle("title", parent=body, fontName="Helvetica-Bold", fontSize=17, leading=21, textColor=navy, alignment=TA_RIGHT)
    number_style = ParagraphStyle("number", parent=small, fontSize=9, alignment=TA_RIGHT)
    company_style = ParagraphStyle("company", parent=small, fontName="Helvetica-Bold", fontSize=8, leading=10)
    customer_style = ParagraphStyle("customer", parent=body, fontName="Helvetica-Bold", fontSize=13, leading=16, textColor=navy)
    h2 = ParagraphStyle("h2", parent=body, fontName="Helvetica-Bold", fontSize=13, leading=16, textColor=navy)
    h2_right = ParagraphStyle("h2_right", parent=h2, fontSize=11.5, alignment=TA_RIGHT)
    h3 = ParagraphStyle("h3", parent=body, fontName="Helvetica-Bold", fontSize=10.5, leading=13, textColor=navy)
    h3_right = ParagraphStyle("h3_right", parent=h3, alignment=TA_RIGHT)

    def p(text: Any, style=body) -> Paragraph:
        escaped = str(text or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br/>")
        return Paragraph(escaped, style)

    def label(text: str, style=kicker) -> Paragraph:
        # Small bold capitals, as .estimate-section-label.
        return Paragraph(text.upper(), style)

    company = view.get("company") or {}
    buffer = io.BytesIO()
    margin = 0.5 * inch
    footer_height = 0.34 * inch
    # US Letter. Page 1 opens with the letterhead; later pages carry a running header (company,
    # phone · email, website) above a shorter frame. Every page has the footer.
    header_height = 0.42 * inch
    doc = BaseDocTemplate(
        buffer, pagesize=LETTER, leftMargin=margin, rightMargin=margin,
        topMargin=0.4 * inch, bottomMargin=margin + footer_height + 4,
        title=f"Estimate {view.get('estimate_number') or ''}".strip(), author=company.get("name", ""),
    )
    width = doc.width - 12  # the frame keeps 6pt of padding on each side
    pad = 16  # inner padding, like the preview's 2rem gutters inside the card
    story: list[Any] = []

    def padded(content: Any, top: float = 0, bottom: float = 0) -> list[Any]:
        """Content inset by the gutter (bands like the header run the full width); tables still split across pages."""
        items = content if isinstance(content, list) else [content]
        return [Spacer(1, top), Indenter(pad, pad), *items, Indenter(-pad, -pad), *([Spacer(1, bottom)] if bottom else [])]

    # Header: logo and company name | "Customer document" title block with a rule on its left.
    logo: Any = (Image(str(LOGO_PATH), width=2.2 * inch, height=0.62 * inch, kind="proportional")
                 if LOGO_PATH.exists() else p(company.get("name"), h2))
    if isinstance(logo, Image):
        logo.hAlign = "LEFT"
    number = view.get("estimate_number") or ""
    if number and (view.get("revision_number") or 1) > 1:
        number += f" · Rev {view['revision_number']}"
    brand_block = [logo, Spacer(1, 4), p(company.get("name"), company_style)]
    title_block = [label("Customer document", kicker_right), Spacer(1, 2), p(_document_title(view), title_style)]
    if number:  # drafts have no number yet; the title alone is enough
        title_block.append(p(number, number_style))
    title_width = 2.35 * inch
    header = Table([[brand_block, title_block]], colWidths=[width - title_width, title_width])
    header.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (0, 0), pad), ("RIGHTPADDING", (-1, 0), (-1, 0), pad),
        ("LEFTPADDING", (1, 0), (1, 0), 14), ("LINEBEFORE", (1, 0), (1, 0), 0.75, line_colour),
        ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
    ]))
    story.append(header)

    # Contact bar: blue top rule over a pale band.
    copy = view.get("document") or {}
    gst_number = copy.get("gst_number") or ""
    contact = [company.get("phone"), company.get("email"), company.get("address"),
               f"GST/HST No. {gst_number}" if gst_number else ""]
    contact_text = " &nbsp; &nbsp; &nbsp; ".join(
        str(item).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;") for item in contact if item)
    bar = Table([[Paragraph(contact_text, ParagraphStyle("contact", parent=small, fontSize=8, leading=10))]], colWidths=[width])
    bar.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), soft), ("LINEABOVE", (0, 0), (-1, -1), 2.25, blue),
        ("LINEBELOW", (0, 0), (-1, -1), 0.75, line_colour),
        ("LEFTPADDING", (0, 0), (-1, -1), pad), ("RIGHTPADDING", (0, 0), (-1, -1), pad),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    story.append(bar)

    if view.get("preliminary"):
        notice = [p("PRELIMINARY — SUBJECT TO SITE MEASURE", cell_strong), p(
            ("Window and door sizes are based on the builder's plans for this home model. "
             if view.get("sizes_from_model", True) else "The sizes in this estimate are approximate. ")
            + "Final sizes and pricing will be confirmed after we measure your home.", body)]
        box = Table([[notice]], colWidths=[width - 2 * pad])
        box.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), soft), ("BOX", (0, 0), (-1, -1), 0.75, line_colour),
            ("LEFTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        story.extend(padded(box, top=12))

    # Prepared for | project details (label column + value, a light rule under each row).
    customer = [label("Prepared for"), Spacer(1, 4), p(view.get("customer_name") or "—", customer_style)]
    for value in (view.get("company_name"), view.get("email"), view.get("phone"), view.get("project_address")):
        if value:
            customer += [Spacer(1, 2), p(value)]
    detail_rows = [[p(key, small), p(value or "—")] for key, value in (
        ("Project", view.get("project_name")), ("Estimate date", view.get("estimate_date")),
        ("Valid until", view.get("valid_until")), ("Salesperson", view.get("salesperson")))]
    right_width = (width - 2 * pad) * 0.4
    details = Table(detail_rows, colWidths=[0.95 * inch, right_width - 0.95 * inch])
    details.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LINEBELOW", (0, 0), (-1, -1), 0.5, row_rule),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    meta = Table([[customer, details]], colWidths=[width - 2 * pad - right_width, right_width])
    meta.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (-1, 0), (-1, 0), 0),
    ]))
    story.extend(padded(meta, top=14))

    if view.get("description"):
        story.extend(padded([label("Project description"), Spacer(1, 4), p(view["description"])], top=14))

    def section_heading(eyebrow: str, title: str, amount: Any = None) -> list[Any]:
        """Eyebrow, title and amount over a blue rule; starts a new page rather than sit alone at the bottom."""
        left = [label(eyebrow), Spacer(1, 2), p(title, h2)]
        t = Table([[left, p(_money(amount), h2_right) if amount is not None else ""]],
                  colWidths=[width - 2 * pad - 1.6 * inch, 1.6 * inch])
        t.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "BOTTOM"), ("LINEBELOW", (0, 0), (-1, -1), 1.5, blue),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        return [CondPageBreak(1.6 * inch), t]

    def product_table(rows: list[list[Any]], widths: list[float], header: bool = True) -> Table:
        t = Table(rows, colWidths=widths, repeatRows=1 if header else 0)
        style = [
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 1 if header else 0), (-1, -1), 0.5, row_rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]
        if header:
            style += [("LINEBELOW", (0, 0), (-1, 0), 0.75, line_colour),
                      ("TOPPADDING", (0, 0), (-1, 0), 7), ("BOTTOMPADDING", (0, 0), (-1, 0), 5)]
        t.setStyle(TableStyle(style))
        return t

    spec_label = ParagraphStyle("spec_label", parent=cell, fontName="Helvetica-Bold", textColor=navy)

    def door_specs(lines: list[str], total: float) -> Table:
        """A door's spec lines as label | value rows; a line without a label spans both."""
        label_width = 1.3 * inch
        rows, spans = [], []
        for number, line in enumerate(lines):
            name, _, value = line.partition(": ")
            if value and len(name) <= 24:
                rows.append([p(name, spec_label), p(value, cell)])
            else:
                rows.append([p(line, cell), ""])
                spans.append(("SPAN", (0, number), (1, number)))
        t = Table(rows, colWidths=[label_width, total - label_width])
        t.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEABOVE", (0, 0), (-1, 0), 0.5, row_rule), ("LINEBELOW", (0, 0), (-1, -1), 0.5, row_rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            *spans,
        ]))
        return t

    door_kicker = ParagraphStyle("door_kicker", parent=kicker, fontSize=8, leading=10.5)
    door_title = ParagraphStyle("door_title", parent=h2, fontSize=12.5, leading=15.5)
    door_price = ParagraphStyle("door_price", parent=h2_right, fontSize=13, leading=16)
    door_tax = ParagraphStyle("door_tax", parent=small, fontSize=8, leading=10, alignment=TA_RIGHT)
    door_caption = ParagraphStyle("door_caption", parent=small, fontSize=7.5, leading=9.5, alignment=TA_CENTER)
    door_part = ParagraphStyle("door_part", parent=cell, fontSize=8.5, leading=11, leftIndent=8, bulletIndent=0, spaceAfter=2)

    handle_note = ParagraphStyle("handle_note", parent=small, fontSize=7.5, leading=9.5)

    def handle_figure(handle: Any, total: float) -> Table | None:
        """The multipoint handle chosen: Palma's photo beside its name and finish (services/doors/handles.py)."""
        path = handle_photo_path(handle.get("photo")) if isinstance(handle, dict) else None
        if path is None:
            return None
        side, pad = HANDLE_PHOTO_IN * inch, 3
        text: list[Any] = [label("Handle", door_kicker), Spacer(1, 2),
                           p(handle.get("model") or handle_library()[handle["photo"]]["name"], cell_strong)]
        if handle.get("finish"):
            text.append(p(handle["finish"], cell))
        # Palma's photos are in one finish each (the Miami 693 is black), so the photo is for the style.
        text += [Spacer(1, 3), p(HANDLE_PHOTO_NOTE, handle_note)]
        t = Table([[Image(str(path), width=side, height=side), text]], colWidths=[side + 2 * pad, total - side - 2 * pad])
        t.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BOX", (0, 0), (0, 0), 0.5, row_rule),
            ("LEFTPADDING", (0, 0), (0, 0), pad), ("RIGHTPADDING", (0, 0), (0, 0), pad),
            ("TOPPADDING", (0, 0), (0, 0), pad), ("BOTTOMPADDING", (0, 0), (0, 0), pad),
            ("LEFTPADDING", (1, 0), (1, 0), 10), ("RIGHTPADDING", (1, 0), (1, 0), 0),
            ("TOPPADDING", (1, 0), (1, 0), 0), ("BOTTOMPADDING", (1, 0), (1, 0), 0),
        ]))
        t.hAlign = "LEFT"
        return t

    def door_card(opening: dict[str, Any], index: int, tax_label: str, kicker_override: str | None = None) -> Table:
        """One door as a card, like the custom door estimates: item and price across the top, a large
        elevation with its sizes in a shaded panel beside the spec rows, then what the price includes."""
        scope = str(opening.get("scope") or "")
        prefix = "To supply and install:"
        title = scope[len(prefix):].strip() if scope.startswith(prefix) else (scope or str(opening.get("label") or "Door"))
        place = str(opening.get("location") or "").strip()  # the label is the long order summary
        kicker_text = kicker_override or (f"Item {index}" + (f" · {place}" if place and place.lower() != title.lower() else ""))
        every_option = bool(opening.get("in_every_option"))
        material = str(opening.get("material") or "").strip()
        sub = " · ".join(filter(None, ["To supply and install" if scope.startswith(prefix) else "",
                                       material[:1].upper() + material[1:], opening.get("finish_label")]))
        heading = Table([[[label(kicker_text, door_kicker), Spacer(1, 3), p(title, door_title),
                           *([Spacer(1, 2), p(sub, small)] if sub else [])],
                          [p("In every option", door_tax)] if every_option else
                          [p(_money(_before_discount(opening)), door_price), Spacer(1, 1), p(f"+ {tax_label}", door_tax)]]],
                        colWidths=[inner - 24 - 1.5 * inch, 1.5 * inch])
        heading.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                     ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                     ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))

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
        panel_w = 2.6 * inch
        sketch = door_drawing_flowable(opening.get("drawing"), panel_w - 20, 3.4 * inch, dimensions=True)
        right_w = inner - panel_w if sketch is not None else inner

        def parts_list(total: float, columns: int) -> list[Any]:
            per = -(-len(parts) // columns)
            cols = [[Paragraph(str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"), door_part, bulletText="•")
                     for text in parts[i * per:(i + 1) * per]] for i in range(columns)]
            t = Table([cols], colWidths=[total / columns] * columns)
            t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                   ("RIGHTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
            names = " / ".join(str(o.get("name") or "") for o in opening.get("options") or [])
            return [label(f"{names if names and not every_option else f'Item {index}'} includes"), Spacer(1, 4), t]

        # Spec rows beside the drawing; a door without them (older snapshots) lists its parts there instead.
        if specs:
            detail: list[Any] = [door_specs(specs, right_w - 24)]
        elif parts:
            detail = parts_list(right_w - 24, 1)
        else:
            detail = [Spacer(1, 1)]
        figure = handle_figure(opening.get("handle"), right_w - 24)
        if figure is not None:
            detail += [Spacer(1, 8), figure]
        rows: list[list[Any]] = [[heading] + ([""] if sketch is not None else [])]
        body_row: list[Any] = []
        if sketch is not None:
            sketch.hAlign = "CENTER"
            caption = "Exterior view, for illustration"
            if (opening.get("drawing") or {}).get("painted"):
                caption += f"\n{PAINT_COLOUR_NOTE}"
            body_row.append([sketch, Spacer(1, 5), p(caption, door_caption)])
        body_row.append(detail)
        rows.append(body_row)
        if specs and parts:
            rows.append([parts_list(inner - 24, 2)] + ([""] if sketch is not None else []))
        widths = [panel_w, inner - panel_w] if sketch is not None else [inner]
        style = [
            ("BOX", (0, 0), (-1, -1), 0.75, line_colour), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 12), ("RIGHTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 10), ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
            ("LINEABOVE", (0, 0), (-1, 0), 2.25, blue), ("LINEBELOW", (0, 0), (-1, 0), 0.75, line_colour),
        ]
        if sketch is not None:
            style += [("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 1), (0, 1), soft),
                      ("LINEAFTER", (0, 1), (0, 1), 0.75, line_colour), ("VALIGN", (0, 1), (0, 1), "MIDDLE"),
                      ("TOPPADDING", (0, 1), (0, 1), 14), ("BOTTOMPADDING", (0, 1), (0, 1), 10),
                      ("LEFTPADDING", (0, 1), (0, 1), 10), ("RIGHTPADDING", (0, 1), (0, 1), 10)]
        for extra in range(2, len(rows)):
            style += [("LINEABOVE", (0, extra), (-1, extra), 0.75, line_colour)]
            if sketch is not None:
                style.append(("SPAN", (0, extra), (-1, extra)))
        card = Table(rows, colWidths=widths)
        card.setStyle(TableStyle(style))
        return card

    strip_title = ParagraphStyle("strip_title", parent=h3, fontSize=10, leading=12.5, alignment=TA_CENTER)
    strip_kicker = ParagraphStyle("strip_kicker", parent=door_kicker, alignment=TA_CENTER)
    strip_layout = ParagraphStyle("strip_layout", parent=small, fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=navy, alignment=TA_CENTER)
    strip_sub = ParagraphStyle("strip_sub", parent=small, fontSize=7.5, leading=9.5, alignment=TA_CENTER)
    strip_price = ParagraphStyle("strip_price", parent=body, fontName="Helvetica-Bold", fontSize=11.5, leading=14, textColor=navy, alignment=TA_CENTER)

    def door_option_kicker(opening: dict[str, Any], index: int) -> str:
        """"Option A · Front entry"; "Item 3 · Side door · in every option" for a door every option has."""
        place = str(opening.get("location") or "").strip()
        if opening.get("in_every_option"):
            return " · ".join(filter(None, [f"Item {index}", place, "in every option"]))
        return " · ".join(filter(None, [" / ".join(str(o.get("name") or "") for o in opening.get("options") or []), place]))

    def door_options_strip(door_options: dict[str, Any], tiers: list[dict[str, Any]], tax_label: str) -> Table | None:
        """Each door option's door, name and price side by side (up to four a row), as page 2 of the
        custom door estimates, so the customer compares them before the details."""
        by_id = {str(tier.get("id")): tier for tier in tiers}
        cells: list[Any] = []
        for option_id in door_options.get("option_ids") or []:
            tier = by_id.get(str(option_id))
            if tier is None:
                continue
            doors = [o for o in door_options["openings"] if not o.get("in_every_option")
                     and any(str(x.get("id")) == str(option_id) for x in o.get("options") or [])]
            door = doors[0] if doors else {}
            scope = str(door.get("scope") or "")
            title = tier.get("description") or (scope.split(":", 1)[1].strip() if ":" in scope else scope)
            cells.append((tier, door, title))
        if not cells:
            return None
        columns = min(4, len(cells))
        cell_w = inner / columns
        boxes = []
        for tier, door, title in cells:
            # Fixed rows (title, drawing, finish) so the tiles line up whatever wraps.
            sketch = door_drawing_flowable(door.get("drawing"), cell_w - 30, 2.4 * inch, dimensions=True)
            if sketch is not None:
                sketch.hAlign = "CENTER"
            material = str(door.get("material") or "")
            sub = " · ".join(filter(None, [material[:1].upper() + material[1:], door.get("finish_label")]))
            price = Paragraph(f"{_money(tier.get('subtotal'))} <font size=8 color='{PDF_BRAND['muted']}'>+ {tax_label}</font>", strip_price)
            # What the layout is, from the drawing itself, so the caption can't disagree with it.
            layout = str((door.get("drawing") or {}).get("layout_caption") or "")
            box = Table([[label(str(tier.get("name") or "Option"), strip_kicker)], [p(title, strip_title)], [sketch or ""],
                         [p(layout, strip_layout)], [p(sub, strip_sub)], [price]],
                        colWidths=[cell_w - 8], rowHeights=[14, 28, 2.4 * inch + 6, 24, 22, 20])
            box.setStyle(TableStyle([
                ("BOX", (0, 0), (-1, -1), 0.75, line_colour), ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"), ("VALIGN", (0, 1), (0, 1), "MIDDLE"), ("VALIGN", (0, 2), (0, 2), "BOTTOM"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (0, 0), 8), ("TOPPADDING", (0, 3), (0, 3), 4), ("VALIGN", (0, 3), (0, 3), "MIDDLE"),
            ]))
            boxes.append(box)
        rows = [boxes[i:i + columns] + [""] * (columns - len(boxes[i:i + columns])) for i in range(0, len(boxes), columns)]
        strip = Table(rows, colWidths=[cell_w] * columns)
        strip.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 4),
                                   ("RIGHTPADDING", (0, 0), (-1, -1), 4), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
        return strip

    spec_name = ParagraphStyle("spec_name", parent=cell, fontName="Helvetica-Bold", textColor=navy)

    def window_specs_box(shared: list[str]) -> Table:
        """The specs every window has, in a pale box: labelled parts (Exterior colour: black) as label | value,
        the collection first, and glass, gas, jamb and the like together."""
        rows: list[list[Any]] = []
        loose: list[str] = []
        for index, part in enumerate(shared):
            name, _, value = part.partition(": ")
            if value and len(name) <= 24:
                rows.append([p(name, spec_name), p(value, cell)])
            elif index == 0 and "(" in part:
                rows.append([p("Collection", spec_name), p(part, cell)])
            elif re.match(r"WC-\d+", part, re.IGNORECASE):
                rows.append([p("Style", spec_name), p(part, cell)])
            else:
                loose.append(part)
        if loose:
            rows.append([p("Glass & options", spec_name), p(" · ".join(loose), cell)])
        half = -(-len(rows) // 2)
        columns = [rows[:half], rows[half:]]
        tables = []
        for column in columns:
            t = Table(column or [["", ""]], colWidths=[1.15 * inch, (inner - 24) / 2 - 1.15 * inch - 8])
            t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                   ("RIGHTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 2),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
            tables.append(t)
        grid = Table([tables], colWidths=[(inner - 24) / 2] * 2)
        grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                  ("RIGHTPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                  ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
        box = Table([[[label("Every window"), Spacer(1, 5), grid]]], colWidths=[inner])
        box.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), soft), ("BOX", (0, 0), (-1, -1), 0.75, line_colour),
            ("LEFTPADDING", (0, 0), (-1, -1), 12), ("RIGHTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 9), ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
        ]))
        return box

    def heads(*names: str) -> list[Paragraph]:
        numeric = {"Qty", "Unit", "Amount", "Total"}
        return [label(name, head_right if name in numeric else head) for name in names]

    inner = width - 2 * pad

    def bullets(items: list[str], style=copy_text, columns: int = 1, total: float | None = None) -> Table | None:
        """A list of short items, split down ``columns`` columns ``total`` points wide (default the content width)."""
        if not items:
            return None
        total = total or inner
        per = -(-len(items) // columns)
        hanging = ParagraphStyle(f"{style.name}_bullet", parent=style, leftIndent=8, bulletIndent=0, spaceAfter=1.5)
        cols = [[Paragraph(str(item).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"), hanging, bulletText="•")
                 for item in items[i * per:(i + 1) * per]] for i in range(columns)]
        t = Table([cols], colWidths=[total / columns] * columns)
        t.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        return t

    def collection_blocks() -> list[Any]:
        """Scope summary and features per collection, in a pale box like the preliminary notice, after the totals."""
        out: list[Any] = []
        for block in copy.get("collections") or []:
            content: list[Any] = [p(block.get("title"), h3), Spacer(1, 3)]
            content += [p(line, cell) for line in block.get("summary") or []]
            features = bullets(block.get("features") or [], columns=2)
            if features is not None:
                content += [Spacer(1, 5), features]
            box = Table([[content]], colWidths=[inner])
            box.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), soft), ("BOX", (0, 0), (-1, -1), 0.75, line_colour),
                ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
            ]))
            out += [Spacer(1, 8), box]
        return out

    sections = view.get("sections") or {}
    windows = (sections.get("windows") or {}).get("lines") or []
    if windows:
        # What every window has is said once, above the list; each line keeps its own type, size and sections.
        shared, own = shared_window_specs([line.get("description") or "" for line in windows])
        drawing_w = 1.45 * inch
        window_rows: list[list[Any]] = []
        for index, (line, text) in enumerate(zip(windows, own), start=1):
            sketch = window_drawing_flowable(line.get("drawing"), drawing_w - 8, 1.25 * inch, dimensions=True)
            # The window type in bold, then its size and sections.
            window_type, _, rest = text.partition(" - ")
            escape = lambda value: value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            description: list[Any] = [Paragraph(escape(window_type), cell_strong)]
            if rest:
                description.append(Paragraph(escape(rest.replace(" - ", " · ")), cell))
            if line.get("energy"):
                description.append(p(line["energy"], small))
            window_rows.append([p(index, cell_strong), sketch or "", description, p(line.get("location") or "—", cell),
                                p(line.get("qty"), cell_right), p(_money(line.get("unit_price")), cell_right),
                                p(_money(line.get("line_total")), cell_strong_right)])
        widths = [0.3 * inch, drawing_w, inner - 3.4 * inch - drawing_w, 1.0 * inch, 0.4 * inch, 0.85 * inch, 0.85 * inch]
        columns = heads("#", "", "Description", "Location", "Qty", "Unit", "Amount")
        block: list[Any] = [*section_heading("Scope of work", "Windows", _before_discount(sections["windows"]))]
        if shared:
            block += [Spacer(1, 8), window_specs_box(shared)]
        groups = window_groups([line.get("location") for line in windows])
        if not groups:
            block.append(product_table([columns, *window_rows], widths))
            story.extend(padded(block, top=14))
        else:
            story.extend(padded(block, top=14))
            # Each group: its name, window count and subtotal, then its windows (numbered as on the order);
            # the heading starts a page with its first window under it.
            for label_text, indexes in groups:
                subtotal = sum(float(windows[i].get("line_total") or 0) for i in indexes)
                count = f"{len(indexes)} window{'s' if len(indexes) != 1 else ''}"
                heading = Table([[Paragraph(f"{label_text.replace('&', '&amp;').replace('<', '&lt;')} <font size=9 color='{PDF_BRAND['muted']}'>· {count}</font>", h3),
                                  p(_money(subtotal), h3_right)]], colWidths=[inner - 1.4 * inch, 1.4 * inch])
                heading.setStyle(TableStyle([
                    ("VALIGN", (0, 0), (-1, -1), "BOTTOM"), ("LINEBELOW", (0, 0), (-1, -1), 0.75, line_colour),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]))
                table = product_table([columns, *[window_rows[i] for i in indexes]], widths)
                table.wrap(inner, doc.height)
                first = sum(table._rowHeights[:2])
                story.extend(padded([CondPageBreak(first + 34), heading, table], top=12))

    door_options = (view.get("door_options") or {}) if (view.get("door_options") or {}).get("openings") else None
    option_tiers = [tier for tier in view.get("tiers") or [] if tier.get("total") is not None]
    if door_options:
        tax_label = (view.get("totals") or {}).get("tax_label") or "HST"
        strip = door_options_strip(door_options, option_tiers, tax_label)
        # The heading starts a page with the options under it, never alone at the bottom.
        story.append(CondPageBreak(SECTION_HEADING_PT + 24 + (strip.wrap(inner, doc.height)[1] if strip is not None else 0)))
        story.extend(padded(section_heading("Choose one", "Your door options"), top=14))
        if strip is not None:
            story.extend(padded([strip, Spacer(1, 4), p(
                "Front elevations (exterior view), for illustration. Hinge side and final sizes are confirmed at the site measure.",
                ParagraphStyle("strip_note", parent=small, fontSize=7.5, leading=9.5, alignment=TA_CENTER))], top=10))
        for index, opening in enumerate(door_options["openings"], start=1):
            card = door_card(opening, index, tax_label, door_option_kicker(opening, index))
            card.wrap(inner, doc.height)
            story.extend(padded([CondPageBreak(sum(card._rowHeights[:2])), card], top=12))

    openings = (sections.get("doors") or {}).get("openings") or []
    if openings and not door_options:
        tax_label = (view.get("totals") or {}).get("tax_label") or "HST"
        cards = [door_card(opening, index, tax_label) for index, opening in enumerate(openings, start=1)]
        cards[0].wrap(inner, doc.height)
        # The heading starts a page with its first door's title and drawing, never alone at the bottom.
        story.append(CondPageBreak(SECTION_HEADING_PT + 26 + sum(cards[0]._rowHeights[:2])))
        story.extend(padded(section_heading("Scope of work", "Doors", _before_discount(sections["doors"])), top=14))
        for card in cards:
            # Title and drawing stay together (a new page when they don't fit); the parts list may run on.
            card.wrap(inner, doc.height)
            story.extend(padded([CondPageBreak(sum(card._rowHeights[:2])), card], top=12))

    adders = (sections.get("adders") or {}).get("lines") or []
    if adders:
        rows = [heads("Description", "Qty", "Unit", "Amount")]
        for line in adders:
            description = [p(line.get("name"), cell)] + ([p(line["note"], small)] if line.get("note") else [])
            rows.append([description, p(f"{float(line.get('qty') or 0):g}", cell_right),
                         p(_money(line.get("unit_price")), cell_right), p(_money(line.get("line_total")), cell_strong_right)])
        story.extend(padded([*section_heading("Scope of work", "Additional work", sections["adders"].get("subtotal")),
                             product_table(rows, [inner - 2.85 * inch, 0.45 * inch, 1.2 * inch, 1.2 * inch])], top=18))

    # Totals: right-aligned block, a blue rule over the grand total.
    totals = view.get("totals") or {}
    total_style = ParagraphStyle("total", parent=body, fontSize=10)
    total_value = ParagraphStyle("total_value", parent=total_style, fontName="Helvetica-Bold", textColor=navy, alignment=TA_RIGHT)
    grand = ParagraphStyle("grand", parent=body, fontName="Helvetica-Bold", fontSize=13, leading=16, textColor=navy)
    grand_value = ParagraphStyle("grand_value", parent=grand, alignment=TA_RIGHT)
    total_rows: list[list[Any]] = []
    if float(totals.get("base_subtotal") or 0) > float(totals.get("subtotal") or 0) + 0.01:
        total_rows.append([p("Original subtotal", total_style), p(_money(totals.get("base_subtotal")), total_value)])
    if float(totals.get("discount") or 0) > 0:
        total_rows.append([p("Offer discount", total_style), p(f"−{_money(totals.get('discount'))}", total_value)])
    total_rows.append([p("Subtotal", total_style), p(_money(totals.get("subtotal")), total_value)])
    for tax in totals.get("tax_lines") or [{"label": "HST", "amount": totals.get("hst")}]:
        total_rows.append([p(tax.get("label"), total_style), p(_money(tax.get("amount")), total_value)])
    grand_row = len(total_rows)
    total_rows.append([p("Total", grand), p(_money(totals.get("total")), grand_value)])
    deposit = float(view.get("deposit") or 0)
    if deposit > 0:
        total_rows.append([p("Deposit due on acceptance", total_style), p(_money(deposit), total_value)])
    totals_table = Table(total_rows, colWidths=[2.15 * inch, 1.35 * inch], hAlign="RIGHT")
    totals_table.setStyle(TableStyle([
        ("LINEABOVE", (0, 0), (-1, 0), 0.75, line_colour),
        ("LINEABOVE", (0, grand_row), (-1, grand_row), 1.5, blue),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, 0), 8), ("TOPPADDING", (0, grand_row), (-1, grand_row), 8),
    ]))
    totals_block: list[Any] = [totals_table]
    if gst_number:
        totals_block += [Spacer(1, 4), Table([[p(f"GST/HST number: {gst_number}", ParagraphStyle(
            "gst", parent=small, alignment=TA_RIGHT))]], colWidths=[3.5 * inch], hAlign="RIGHT",
            style=[("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)])]
    if door_options:
        tax_name = (view.get("totals") or {}).get("tax_label") or "HST"
        ticking = not view.get("accepted")
        difference_style = ParagraphStyle("difference", parent=small, fontSize=7.5, leading=9.5, leftIndent=8, bulletIndent=0, spaceBefore=1)

        def tick_box():
            """An empty box to tick on a printed copy."""
            from reportlab.graphics.shapes import Drawing, Rect
            box = Drawing(10, 10)
            box.add(Rect(0.5, 0.5, 9, 9, fillColor=None, strokeColor=navy, strokeWidth=0.75))
            return box

        rows = [([""] if ticking else []) + [label("Option", head)] + [label(name, head_right) for name in ("Subtotal", tax_name, "Total")]]
        for tier in option_tiers:
            name = f"<b>{tier.get('name')}</b>" + (f" — {tier['description']}" if tier.get("description") else "")
            # With what the customer should know about it ("Priced with the Option E door."), as on the online estimate.
            different = [*filter(None, [tier.get("customer_note")]), *((door_options.get("differences") or {}).get(str(tier.get("id"))) or [])]
            option_cell: list[Any] = [Paragraph(name.replace("&", "&amp;"), cell)]
            # What sets this option apart from the others (spec lines not shared by every option).
            option_cell += [Paragraph(str(text).replace("&", "&amp;").replace("<", "&lt;"), difference_style, bulletText="•") for text in different]
            rows.append(([tick_box()] if ticking else [])
                        + [option_cell, p(_money(tier.get("subtotal")), cell_right),
                           p(_money(tier.get("hst")), cell_right), p(_money(tier.get("total")), cell_strong_right)])
        widths = ([0.3 * inch] if ticking else []) + [inner - 3.3 * inch - (0.3 * inch if ticking else 0), 1.1 * inch, 1.0 * inch, 1.2 * inch]
        summary = product_table(rows, widths)
        note = ("Tick the option you choose. " if ticking else "") + "Each option's price includes supply, delivery and installation as described."
        block: list[Any] = [*section_heading("Pick one option", "Pricing summary"), summary, Spacer(1, 4), p(note, small)]
        if gst_number:
            block += [Spacer(1, 2), p(f"GST/HST number: {gst_number}", small)]
        story.extend(padded(KeepTogether(block), top=14))
    else:
        story.extend(padded(KeepTogether(totals_block), top=12))
    blocks = collection_blocks()
    if blocks:
        story.extend(padded(blocks, top=6))

    tiers = view.get("tiers") or []
    if tiers and not door_options:
        rows = [heads("Option", "What changes", "Total")]
        for tier in tiers:
            name = tier.get("name") + (" (quoted above)" if tier.get("selected") else "")
            rows.append([p(name, cell_strong), p(" ".join(filter(None, [tier.get("description"), tier.get("customer_note")])) or "—", cell), p(_money(tier.get("total")), cell_strong_right)])
        story.extend(padded(KeepTogether([*section_heading("Choose your package", "Options"),
                                          product_table(rows, [1.6 * inch, inner - 2.8 * inch, 1.2 * inch])]), top=18))

    financing = view.get("financing")
    if financing and financing.get("options"):
        payments = " · ".join(f"{option['months']} months: {_money(option['monthly_payment'])}/mo" for option in financing["options"])
        story.extend(padded([label("Financing available"), Spacer(1, 4),
                             p(f"{payments} at {financing.get('apr_percent', 0):g}% APR."), p(financing.get("disclaimer"), small)], top=14))

    accepted = view.get("accepted")
    if accepted:
        summary = f"Accepted by {accepted.get('name')} on {str(accepted.get('accepted_at') or '')[:10]}"
        if accepted.get("tier_name"):
            summary += f" — option {accepted['tier_name']}"
        if accepted.get("total") is not None:
            summary += f" — {_money(accepted.get('total'))}"
        block = [label("Acceptance"), Spacer(1, 4), p(summary + ".")]
        if signature_data_url and "," in signature_data_url:
            try:
                raw = base64.b64decode(signature_data_url.split(",", 1)[1])
                signature = Image(io.BytesIO(raw), width=2.4 * inch, height=0.8 * inch, kind="proportional")
                signature.hAlign = "LEFT"
                block.append(signature)
            except Exception:  # an unreadable signature image never blocks the document
                pass
        story.extend(padded(KeepTogether(block), top=14))

    # General notes | Terms of payment, the company's standing copy.
    payment = [p(line, copy_text) for line in copy.get("payment_terms") or []]
    general_width = inner * 0.62 if payment else inner
    general = bullets(copy.get("general_notes") or [], total=general_width)
    if general is not None or payment:
        cells = [cell for cell in (
            [label("General notes"), Spacer(1, 4), general] if general is not None else None,
            [label("Terms of payment"), Spacer(1, 4), *payment] if payment else None,
        ) if cell]
        grid = Table([cells], colWidths=[general_width, inner - general_width] if len(cells) == 2 else [inner])
        grid.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("LEFTPADDING", (1, 0), (1, 0), 14), ("LINEBEFORE", (1, 0), (1, 0), 0.75, line_colour),
        ]))
        story.extend(padded(grid, top=18))

    # Notes | Terms side by side, as .estimate-copy-grid.
    notes = [label("Notes"), Spacer(1, 4), p(view.get("notes") or "—", copy_text)]
    terms = [label("Terms"), Spacer(1, 4), p(view.get("terms") or "—", copy_text)]
    copy_grid = Table([[notes, terms]], colWidths=[inner * 0.5, inner * 0.5])
    copy_grid.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (0, 0), 14), ("RIGHTPADDING", (1, 0), (1, 0), 0),
    ]))
    closing: list[Any] = [copy_grid]
    if not accepted:
        # Signature lines for a printed copy; an accepted estimate carries the signature above.
        signatures = Table([[label("Client signature"), "", label("Sales rep signature")]],
                           colWidths=[inner * 0.45, inner * 0.1, inner * 0.45])
        signatures.setStyle(TableStyle([
            ("LINEABOVE", (0, 0), (0, 0), 0.75, navy), ("LINEABOVE", (2, 0), (2, 0), 0.75, navy),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        closing += [Spacer(1, 0.45 * inch), signatures]
    # Notes, terms and signatures share a page, so the signature lines never sit alone.
    story.extend(padded(KeepTogether(closing), top=14, bottom=6))

    footer_items = [company.get("name"), " · ".join(filter(None, [company.get("phone"), company.get("email")])), _website(company)]

    def footer(canvas, document) -> None:
        canvas.saveState()
        x, y = document.leftMargin + 6, margin
        canvas.setFillColor(soft)
        canvas.setStrokeColor(line_colour)
        canvas.setLineWidth(0.75)
        canvas.rect(x, y, width, footer_height, stroke=0, fill=1)
        canvas.line(x, y + footer_height, x + width, y + footer_height)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(muted)
        baseline = y + footer_height / 2 - 2.5
        canvas.drawString(x + pad, baseline, footer_items[0] or "")
        canvas.drawCentredString(x + width / 2, baseline, footer_items[1] or "")
        right_text = " · ".join(filter(None, [footer_items[2], f"Page {document.page}"]))
        canvas.drawRightString(x + width - pad, baseline, right_text)
        canvas.restoreState()

    def running_header(canvas, document) -> None:
        """Company, phone · email and website across the top of every page after the letterhead."""
        footer(canvas, document)
        canvas.saveState()
        x, top = document.leftMargin + 6, LETTER[1] - document.topMargin
        baseline = top - 12
        canvas.setFont("Helvetica-Bold", 9)
        canvas.setFillColor(navy)
        canvas.drawString(x + pad, baseline, footer_items[0] or "")
        canvas.setFont("Helvetica", 8.5)
        canvas.setFillColor(muted)
        canvas.drawCentredString(x + width / 2, baseline, footer_items[1] or "")
        canvas.drawRightString(x + width - pad, baseline, footer_items[2] or "")
        canvas.setStrokeColor(blue)
        canvas.setLineWidth(1.5)
        canvas.line(x, top - 20, x + width, top - 20)
        canvas.restoreState()

    doc.addPageTemplates([
        PageTemplate("letterhead", [Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="letterhead")], onPage=footer),
        PageTemplate("continued", [Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height - header_height, id="continued")],
                     onPage=running_header),
    ])
    doc.build([NextPageTemplate("continued"), *story])
    return buffer.getvalue()
