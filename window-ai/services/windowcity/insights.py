"""What one window or door costs from Window City, and what it would cost a little different.

For a single quote line, on the dealer cost (what Window City charges Better View):

* price breaks -- Window City bills on sizes rounded up to even inches and changes rates at size
  limits: 95 5/8" and 96" doors, 84", 95 5/8" and 107 1/2" door heights, 35 and 45 sq ft units, steel in
  mullions from 62", 66" and 70", sash steel on dark casements past 62", 6 mm glass under 40 sq ft.
  A size just past one of them costs noticeably more than one an eighth of an inch smaller. Rather
  than list every limit (and miss one), each dimension is cut in 1/8" steps up to ``MAX_CUT_IN`` and
  the smallest cut that saves at least ``MIN_SAVING`` is reported. A custom sliding door within reach
  of a standard size is also priced as that standard door.
* glass -- the same line with every glass the product is made with, what each adds, and its
  certified energy rating where Window City has one on file.
* colours -- the same line in every exterior colour and black in / black out, or why it isn't made.

Only smaller sizes are tried: a bigger frame may not fit the opening. Whether a smaller frame still
fits is the measurer's call; this only says what it would save.
"""
from __future__ import annotations

import copy
from typing import Any

from . import catalog, layout
from .catalog import CatalogError
from .quote import Advisory, _unit_sections, load_config, price_quote

STEP_IN = 0.125
MAX_CUT_IN = 1.0
MIN_SAVING = 10.0          # dealer dollars a unit
MIN_SAVING_SHARE = 0.01    # ... and at least 1% of the unit
STANDARD_DOOR_REACH_IN = 1.0

PRICING_ERRORS = (CatalogError, KeyError, TypeError, ValueError, ZeroDivisionError, IndexError)

COLOURS = ["white", "black", "dark bronze", "charcoal", "sandstone", "sandalwood"]

WINDOW_GLASS = [
    ("double", "Double pane, LoE 180", {"loe180": True, "gas": "argon"}),
    ("double_i89", "Double pane + i89", {"loe180": True, "i89": True, "gas": "argon"}),
    ("double_laminated", "Double pane, laminated inside pane", {"loe180": True, "laminated": True, "gas": "argon"}),
    ("double_tempered", "Double pane, tempered both sides", {"loe180": True, "gas": "argon", "tempered": 2}),
    ("loe272", "Double pane, LoE 272 sun control", {"loe180": True, "coating": "loe272", "gas": "argon"}),
    ("loe366", "Double pane, LoE 366", {"loe180": True, "coating": "loe366", "gas": "argon"}),
    ("triple", "Triple pane, 2x LoE 180", {"loe180": True, "triple": True, "gas": "90/5"}),
    ("triple_i89", "Triple pane + i89", {"loe180": True, "triple": True, "i89": True, "gas": "90/5"}),
    ("triple_laminated", "Triple pane, laminated inside pane", {"loe180": True, "triple": True, "laminated": True, "gas": "90/5"}),
]
SLIDING_GLASS = [
    ("regular", "Regular: LoE 180, argon", {"loe180": True, "gas": "argon"}),
    ("energy_star", "LoE 180 + i89", {"loe180": True, "i89": True, "gas": "argon"}),
    ("laminated", "Laminated inside pane", {"loe180": True, "laminated": True, "gas": "argon"}),
    ("blinds", "Blinds between the glass", {"loe180": True, "blinds": True, "gas": "argon"}),
    ("triple", "Triple pane, 2x LoE 180", {"loe180": True, "triple": True, "gas": "argon"}),
    ("triple_laminated", "Triple pane, laminated inside pane", {"loe180": True, "triple": True, "laminated": True, "gas": "argon"}),
]
SWING_GLASS = [
    ("regular", "Regular: LoE 180, argon", {"loe180": True, "gas": "argon"}),
    ("energy_star", "LoE 180 + i89", {"loe180": True, "i89": True, "gas": "argon"}),
    ("triple", "Triple pane, 2x LoE 180", {"loe180": True, "triple": True, "gas": "argon"}),
]
# Kept from the line's own glass whatever package is tried: they are about the opening, not the package.
KEPT_GLASS = ("frost_tint", "tint", "tempered", "thickness_mm")


def _fraction(value: float) -> str:
    from services.descriptions import _fraction as fraction

    return fraction(value)


def _priced(line: dict, cfg: dict) -> dict | None:
    """Dealer cost each and what Window City would want confirmed, or None when it can't be made."""
    try:
        result = price_quote({"lines": [{**line, "qty": 1}]}, cfg)
    except PRICING_ERRORS as exc:
        return {"error": str(exc)}
    review = [str(w) for w in result["warnings"] if not isinstance(w, Advisory)]
    return {"dealer_each": result["lines"][0]["dealer_each"], "review": review, "error": None}


def _sized(line: dict) -> bool:
    kind = line.get("type", "window")
    if kind in ("unit", "window", "patio_lite", "patio_swing") or (kind == "bay_bow" and line.get("layout")):
        return bool(line.get("width")) and bool(line.get("height"))
    return kind == "patio_sliding" and bool(line.get("width")) and bool(line.get("height"))


def _worth_it(base: float, cost: float) -> bool:
    return base - cost >= max(MIN_SAVING, base * MIN_SAVING_SHARE) - 1e-9


def price_breaks(line: dict, cfg: dict, base: float) -> list[dict]:
    breaks: list[dict] = []
    cuts: dict[str, float] = {}
    if _sized(line):
        for dim in ("width", "height"):
            value = float(line[dim])
            for step in range(1, int(round(MAX_CUT_IN / STEP_IN)) + 1):
                cut = step * STEP_IN
                trial = _priced({**line, dim: round(value - cut, 4)}, cfg)
                if trial["error"] or not _worth_it(base, trial["dealer_each"]):
                    continue
                cuts[dim] = cut
                breaks.append({
                    "kind": dim, "cut_in": cut, "to_in": round(value - cut, 4),
                    "dealer_each": trial["dealer_each"], "saving": round(base - trial["dealer_each"], 2),
                    "message": (f"{_fraction(value)}\" {dim} -> {_fraction(value - cut)}\" ({_fraction(cut)}\" less) "
                                f"saves ${base - trial['dealer_each']:,.2f} a unit"),
                })
                break
        if len(cuts) == 2:
            both = {**line, "width": round(float(line["width"]) - cuts["width"], 4),
                    "height": round(float(line["height"]) - cuts["height"], 4)}
            trial = _priced(both, cfg)
            if not trial["error"] and trial["dealer_each"] < min(b["dealer_each"] for b in breaks) - 0.005:
                breaks.append({
                    "kind": "both", "cut_in": max(cuts.values()), "to_in": None,
                    "dealer_each": trial["dealer_each"], "saving": round(base - trial["dealer_each"], 2),
                    "message": (f"Both cuts together ({_fraction(both['width'])}\" x {_fraction(both['height'])}\") "
                                f"save ${base - trial['dealer_each']:,.2f} a unit"),
                })
    breaks += _standard_door(line, cfg, base)
    return breaks


def _standard_door(line: dict, cfg: dict, base: float) -> list[dict]:
    """A custom sliding door a little bigger than a standard one, priced as the standard door."""
    if line.get("type") != "patio_sliding" or not _sized(line):
        return []
    width, height = float(line["width"]), float(line["height"])
    transom = float(line.get("transom_height") or 0)
    door_height = height - (transom + cfg["engine"]["patio"]["transom_joint_in"] / 2 if transom else 0)
    panels = 4 if str(line.get("operation") or "").upper() == "OXXO" else 2
    found = []
    for row in catalog.load("patio_doors")["sliding"]["standard"]["rows"]:
        if int(row["panels"]) != panels:
            continue
        w, h = catalog.inches(row["frame_width"]), catalog.inches(row["frame_height"])
        if not (0 <= width - w <= STANDARD_DOOR_REACH_IN and 0 <= door_height - h <= STANDARD_DOOR_REACH_IN):
            continue
        standard = {k: v for k, v in line.items() if k not in ("width", "height")}
        standard["nominal_ft"] = int(row["nominal_size_ft"])
        trial = _priced(standard, cfg)
        if trial["error"] or not _worth_it(base, trial["dealer_each"]):
            continue
        found.append({
            "kind": "standard_size", "cut_in": round(max(width - w, door_height - h), 4), "to_in": None,
            "dealer_each": trial["dealer_each"], "saving": round(base - trial["dealer_each"], 2),
            "message": (f"The standard {row['nominal_size_ft']}' door ({_fraction(w)}\" x {_fraction(h)}\") "
                        f"saves ${base - trial['dealer_each']:,.2f} a unit"),
        })
    return found


def _glass_signature(gl: dict) -> tuple:
    return (bool(gl.get("i89")), bool(gl.get("triple") or gl.get("tri_pane_lami")),
            bool(gl.get("laminated") or gl.get("tri_pane_lami")), bool(gl.get("blinds")),
            int(gl.get("tempered") or 0), str(gl.get("coating") or "loe180").lower())


def energy(line: dict) -> dict | None:
    """The certified rating of a window line, or None when any part has none on file."""
    from services.descriptions import energy_summary

    try:
        if line.get("type") == "unit":
            _, sections = _unit_sections(line)
            ratings = [catalog.energy_rating(s["style"], s["glazing"], s.get("grilles")) for s in sections]
        elif line.get("type", "window") == "window" and line.get("style"):
            ratings = [catalog.energy_rating(catalog.style(str(line["style"]))["code"], line.get("glazing"),
                                             line.get("grilles"))]
        else:
            return None
    except PRICING_ERRORS:
        return None
    if not ratings or any(r is None for r in ratings):
        return None
    stars = {r.get("energy_star") for r in ratings}
    star = "most_efficient" if stars == {"most_efficient"} else "qualified" if None not in stars else None
    return {"energy_star": star, "er_min": min(r["er"] for r in ratings), "er_max": max(r["er"] for r in ratings),
            "u_ip_max": max(r["u_ip"] for r in ratings), "summary": energy_summary(ratings),
            "nrcan": nrcan_check(ratings)}


def nrcan_check(ratings: list[dict]) -> dict:
    """Whether Natural Resources Canada lists every part of a line, for the rep.

    One listing per distinct model; "listed_until" is the earliest end date,
    and "note" says what to tell or check before promising ENERGY STAR.
    """
    found = [r["nrcan"] for r in ratings if r.get("nrcan")]
    listings = list({c["ref"]: c for c in found}.values())
    statuses = {c["status"] for c in found}
    confirmed = len(found) == len(ratings) and "delisted" not in statuses
    until = min((c["listed_until"] for c in found), default=None)
    if not found:
        note = ("Not on Natural Resources Canada's ENERGY STAR list for Window City: "
                "don't promise ENERGY STAR for this glass.")
    elif not confirmed and "delisted" in statuses:
        note = f"Natural Resources Canada's listing ended {until}: don't promise ENERGY STAR until it is renewed."
    elif not confirmed:
        note = ("Only part of this window is on Natural Resources Canada's ENERGY STAR list: "
                "don't promise ENERGY STAR for the whole window.")
    elif "expiring" in statuses:
        note = (f"Confirmed on Natural Resources Canada's ENERGY STAR list, but the listing ends {until}: "
                "check it has been renewed before the install.")
    else:
        note = f"Confirmed on Natural Resources Canada's ENERGY STAR list, listed until {until}."
    return {"confirmed": confirmed, "status": "delisted" if "delisted" in statuses
            else "expiring" if "expiring" in statuses else "listed" if confirmed else "not_listed",
            "listed_until": until, "checked": found[0]["checked"] if found else None,
            "listings": [{"ref": c["ref"], "model": c["model"], "url": c["url"]} for c in listings],
            "note": note}


def _sections_fit(line: dict) -> dict:
    """A section or lite tempered on all three panes keeps both sides when the package tried is double glass."""
    whole = line.get("glazing") or {}

    def fit(node):
        if not isinstance(node, dict):
            return node
        out = dict(node)
        if isinstance(out.get("glazing"), dict):
            out["glazing"] = catalog.tempered_fits(out["glazing"], whole)
        if isinstance(out.get("children"), list):
            out["children"] = [fit(child) for child in out["children"]]
        return out

    out = dict(line)
    if isinstance(out.get("layout"), dict):
        out["layout"] = fit(out["layout"])
    if isinstance(out.get("lites"), list):
        out["lites"] = [fit(lite) for lite in out["lites"]]
    return out


def glass_options(line: dict, cfg: dict, base: float) -> list[dict]:
    kind = line.get("type", "window")
    packages = {"patio_sliding": SLIDING_GLASS, "patio_swing": SWING_GLASS}.get(kind, WINDOW_GLASS)
    if kind == "combination":
        return []
    own = line.get("glazing") or {}
    kept = {k: own[k] for k in KEPT_GLASS if k in own}
    if kind.startswith("patio_"):
        kept.pop("tempered", None)  # door glass is tempered already
    if own.get("triple") and own.get("gas"):
        triple_gas = own["gas"]
    else:
        triple_gas = None
    current = _glass_signature(own)
    out = []
    for key, label, patch in packages:
        if kind == "patio_lite" and patch.get("tempered"):
            continue
        glazing = {**kept, **patch}
        if patch.get("triple") and triple_gas:
            glazing["gas"] = triple_gas
        glazing = catalog.tempered_fits(glazing)
        trial_line = _sections_fit({**line, "glazing": glazing})
        trial = _priced(trial_line, cfg)
        out.append({
            "id": key, "label": label, "current": _glass_signature(glazing) == current,
            "dealer_each": trial.get("dealer_each"), "error": trial["error"],
            "difference": None if trial["error"] else round(trial["dealer_each"] - base, 2),
            "review": trial.get("review") or [], "energy": None if trial["error"] else energy(trial_line),
        })
    return out


def _with_colour(line: dict, ext: str, inner: str) -> dict:
    out = copy.deepcopy(line)
    out["colour_ext"], out["colour_int"] = ext, inner
    if isinstance(out.get("lites"), list):
        out["lites"] = [{**lite, "colour_ext": ext, "colour_int": inner} if isinstance(lite, dict) else lite
                        for lite in out["lites"]]
    return out


def colour_options(line: dict, cfg: dict, base: float) -> list[dict]:
    ext = str(line.get("colour_ext") or "white").lower()
    inner = str(line.get("colour_int") or "white").lower()
    choices = [(c, c, "white", c.title()) for c in COLOURS] + [("black_in_out", "black", "black", "Black in / black out")]
    out = []
    for key, c_ext, c_int, label in choices:
        trial = _priced(_with_colour(line, c_ext, c_int), cfg)
        same = (c_int == inner) and (c_ext == ext or (c_ext == "black" and ext in ("black", "jet black")))
        out.append({
            "id": key, "label": label, "colour_ext": c_ext, "colour_int": c_int, "current": same,
            "dealer_each": trial.get("dealer_each"), "error": trial["error"],
            "difference": None if trial["error"] else round(trial["dealer_each"] - base, 2),
            "review": trial.get("review") or [],
        })
    return out


def line_insights(line: dict, cfg: dict | None = None) -> dict[str, Any]:
    """Price breaks, glass and colour choices for one quote line, on the dealer cost."""
    cfg = cfg or load_config()
    # Every choice is compared at the book price: Window City's custom price fits only the window it was given for.
    line = {key: value for key, value in line.items() if key != "custom_quote"}
    base = _priced(line, cfg)
    if base["error"]:
        return {"error": base["error"], "dealer_each": None, "energy": None,
                "price_breaks": [], "glass": [], "colours": []}
    each = base["dealer_each"]
    return {
        "error": None,
        "dealer_each": each,
        "review": base["review"],
        "energy": energy(line),
        "price_breaks": price_breaks(line, cfg, each),
        "glass": glass_options(line, cfg, each),
        "colours": colour_options(line, cfg, each),
    }


__all__ = ["line_insights", "price_breaks", "glass_options", "colour_options", "energy", "nrcan_check", "layout"]
