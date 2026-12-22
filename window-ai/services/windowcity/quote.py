"""Pricing engine: spec dict -> priced quote with per-line breakdowns.

Spec shape (JSON):
{
  "defaults": {            # order-level defaults inherited by every line
    "colour_ext": "black", "glazing": {...}, "accessories": [...]
  },
  "lines": [
    {"type": "window", "style": "WC-100", "width": 30, "height": 60, "qty": 2,
     "colour_ext": "white", "colour_int": "white",
     "glazing": {"loe180": true, "i89": false, "gas": "argon",
                  "triple": false, "tri_pane_lami": false, "frost_tint": false,
                  "coating": "loe180" | "loe272" | "neat" | "loe366",
                  "tint": "grey" | "frosted" | "glue_chip" | "sandblasted" |
                  "delta" | "bronze" | "black_painted",  # which glass frost_tint is
                  "tint_one_sash": false,        # hung/slider: only one sash tinted
                  "laminated": false,            # laminated inside pane
                  "thickness_mm": 3,             # 4 or 6 when ordered thicker
                  "tempered": 0},                # safety glass: 0, 1 or 2 sides
     "adders": ["egress"],                       # per-style $ notes
     "vent_latches": false,                      # double slider / double hung: set of vent latches
     "accessories": [{"kind": "brickmould", "name": "1\" brickmould (classic)"},
                      {"kind": "pvc_jamb", "name": "3 3/8\""}],
     "shape": {"family": "architectural", "name": "half round"},
     "custom_paint_exterior": false,             # Window City custom paint (WCP colours):
     "custom_paint_interior": false,             #   outside, inside, and the brickmould or
     "custom_paint_brickmould": false,           #   vinyl jamb (units, combinations, doors too)
     "mull": {"cols": 2, "rows": 1}},            # this line is one lite of a
                                                  # combination? no — see below
    {"type": "combination", "layout": {"cols": 2, "rows": 1},
     "lites": [ {window line}, {window line} ]},
    {"type": "unit", "series": "classic", "width": 72, "height": 60,
     "layout": {"split": "cols", "sizes": ["*", "*", "*"], "children": [
         {"op": "casement", "hinge": "left"}, {"op": "fixed"},
         {"op": "casement", "hinge": "right"}]},     # see layout.py
     "steel": null},       # steel mullions: null = by rule, false = none, ["h"]/["v"] = those joints
    {"type": "patio_sliding", "nominal_ft": 6, "assembled": true, ...},
    {"type": "patio_sliding", "width": 70, "height": 94, "operation": "OX",
     "transom_height": 12},                      # non-standard size; transom optional
    # "mulled_frame": {"width": 110, "height": 95.5} on a door mulled beside a
    # patio_lite sidelite line: steel mullion, and trim round the whole frame
    {"type": "patio_lite", "kind": "sidelite", "width": 42, "height": 79.5, ...},
    # "mulled_frame": {"width": 147.5, "height": 48.5, "steel": true} on the first
    # of several transoms mulled together over a door: the unit's steel mullion
    # and the trim round the whole frame, once
    {"type": "patio_swing", "kind": "single", "width": 34, "height": 82, ...},
    {"type": "bay_bow", "style": "bay", "series": "classic", "width": 94, "height": 60,
     "layout": {...},                            # one section per lite, side by side
     "head_seat": "up to 8ft wide", "insulated": true,  # or, with no head & seat:
     # "welded_brickmould_lites": 3 (brickmould, assembled) / "assembled": true / neither (loose)
     "steel": true}                              # optional steel in the joints
  ]
}

Every priced component carries the config discount chain:
list -> x discount x price_multiplier (x item_discount for keyed options)
-> + install -> x (1+markup) -> x (1+hst).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any

from . import arches, catalog, layout
from .catalog import CatalogError

CONFIG_PATH = Path(__file__).resolve().parent / "config.json"

GAS_KEYS = {"argon": "argon", "argon_krypton_5050": "argon_krypton_5050",
            "krypton": "krypton", "90/5": "argon_krypton_5050",
            "50/50": "argon_krypton_5050"}
GAS_LABELS = {"argon": "argon", "argon_krypton_5050": "50/50 argon/krypton",
              "krypton": "krypton"}


def load_config(overrides: dict | None = None) -> dict:
    with open(CONFIG_PATH, encoding="utf-8") as f:
        cfg = json.load(f)
    for k, v in (overrides or {}).items():
        if isinstance(v, dict) and isinstance(cfg.get(k), dict):
            cfg[k].update(v)
        else:
            cfg[k] = v
    return cfg


class Advisory(str):
    """A warning that is shown on the quote but doesn't hold up finalization."""


class CustomQuote(str):
    """A review that Window City's own price on the line settles (custom_quote): a size they make only on request."""


def _prefixed(prefix: str, message: str) -> str:
    """Prefix a warning, keeping its kind (Advisory, CustomQuote)."""
    return type(message)(prefix + message)


class Component:
    """One priced piece of a line: (label, list_amount, discount_key)."""

    def __init__(self, label: str, amount: float, discount_key: str | None = None,
                 factor: float | None = None):
        self.label = label
        self.amount = round(amount, 2)
        self.discount_key = discount_key
        # A product billed at its own dealer factor instead of 'discount'
        # (WC-500 patio doors: 0.81 of list, see config engine.patio).
        self.factor = factor

    def dealer(self, cfg: dict) -> float:
        mult = (self.factor if self.factor is not None else cfg["discount"]) * cfg["price_multiplier"]
        if self.discount_key:
            mult *= cfg["item_discounts"].get(self.discount_key, 1.0)
        return round(self.amount * mult, 2)


def _merged(defaults: dict, line: dict) -> dict:
    out = dict(defaults or {})
    for k, v in line.items():
        if k == "glazing" and isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        elif k == "accessories" and out.get(k) and v is not None:
            out[k] = v  # line list replaces default list entirely
        else:
            out[k] = v
    return out


def interior_matches(line: dict) -> bool:
    """True for a matching exterior/interior colour (black in / black out).

    Window City only offers an interior capstock as the same colour inside and
    out, so any other non-white interior is a spec error, never a free option.
    """
    exterior = str(line.get("colour_ext") or "white").strip().lower()
    interior = str(line.get("colour_int") or "white").strip().lower()
    if interior in ("", "white"):
        return False
    if interior != exterior:
        raise CatalogError(
            f"{interior} interior needs a {interior} exterior: Window City offers an interior "
            f"colour only as matching {interior} in / {interior} out")
    return True


# A hair over an even inch is drawing tolerance (the 1" brickmould measures
# 0.9988"), not another two inches of billing.
SIZE_TOLERANCE = 0.005


def billed_inches(value: float, cfg: dict) -> float:
    """One side as Window City bills it: rounded up to an even inch."""
    if cfg["engine"].get("sqft_rounding") == "even_inch":
        return math.ceil((value - SIZE_TOLERANCE) / 2) * 2
    return value


def _area_sqft(w: float, h: float, cfg: dict) -> float:
    return billed_inches(w, cfg) * billed_inches(h, cfg) / 144.0


# Tints whose pane only comes in 4 or 6 mm; Window City bills that thickness
# without the dealer discount.
PATTERNED_TINTS = ("glue_chip", "delta", "sandblasted")


def _glass_components(gl: dict, area: float, column, cfg: dict, warnings: list[str],
                      name: str, tempered_key: str | None = "tempered",
                      tempered_area: float | None = None) -> list[Component]:
    """The sealed unit's charges, pane by pane.

    ``area`` is the sqft glass is billed on and ``column`` returns a price
    book option column for it. Rates are Cantor's own (Price Report, December
    2026): the price is the sum of what each pane is, so LoE outside with i89
    inside is one LoE pane plus one i89 pane. Tempered glass is charged on
    ``tempered_area`` when given, which can differ from the option band
    (125401168 item 11.1: 30x56 = 11.67 sqft, tempered 93.33 while LoE is
    the 12 sqft band's 24.00).
    """
    rates = cfg["engine"]["glass"]
    comps: list[Component] = []
    triple = bool(gl.get("triple") or gl.get("tri_pane_lami"))
    laminated = bool(gl.get("laminated") or gl.get("tri_pane_lami"))
    coating = catalog.glass_coating(gl)
    tint = catalog.glass_tint(gl)

    if gl.get("loe180"):
        # A triple carries LoE on both outer panes unless the inside one is
        # i89 or laminated instead; Cantor bills each coated pane.
        panes = (cfg["engine"].get("triple_loe_panes", 2)
                 if triple and not (gl.get("i89") or laminated) else 1)
        label = catalog.GLASS_COATINGS[coating]
        if coating == "neat":
            # Its own discount key on a triple: before late May 2025 Cantor
            # discounted Neat less there (config item_discounts, _item_discounts).
            comps.append(Component(label, rates["neat_sqft"] * area, "neat_triple" if triple else "neat"))
            if panes > 1:
                comps.append(Component("LoE 180 inside pane", column("loe180") * (panes - 1)))
        else:
            each = rates["loe366_sqft"] * area if coating == "loe366" else column("loe180")
            comps.append(Component(label if panes == 1 else f"{label} x{panes} panes", each * panes))
    if laminated and gl.get("i89"):
        # Cantor's "Laminated I89 Glass" (L89) is one pane, the i89 included:
        # 13.00/sqft list, 4.50 net (test order, 2026-12-18; config note).
        comps.append(Component("Laminated i89 inside pane", rates["laminated_i89_sqft"] * area, "laminated_i89"))
    elif laminated:
        # "Laminated Clear Glass" (L30): 10.00/sqft list, 3.50 net.
        comps.append(Component("Laminated inside pane", rates["laminated_sqft"] * area, "laminated"))
    elif gl.get("i89"):
        comps.append(Component("i89 inside pane", rates["i89_sqft"] * area, "i89"))
    gas = gl.get("gas")
    if gas:
        key = GAS_KEYS.get(str(gas).lower())
        if key is None:
            raise CatalogError(f"unknown gas {gas!r}; use argon, 50/50 or krypton")
        label = {"argon": "Argon", "argon_krypton_5050": "50% Argon / 50% Krypton (90/5 mix billed as)",
                 "krypton": "Krypton"}[key]
        discount = key
        if triple and key == "argon":
            # Window City lists argon on a triple but discounts all of it
            # (125401103 item 8 in Cantor; order 125401151's triple sliders).
            label, discount = "Argon (free on triple)", "argon_triple"
        comps.append(Component(label, column(key), discount))
    if triple:
        comps.append(Component("Triple pane upcharge", column("triple_pane_upcharge"),
                               "triple_pane_upcharge"))
    if gl.get("frost_tint"):
        rate = rates["tints_sqft"].get(tint or "frosted")
        # Cantor prices the tint per sash of a hung or slider: one frosted sash
        # (a bathroom's bottom sash) is half (125401063 item 1, 12.00 of 24.00).
        one_sash = bool(gl.get("tint_one_sash"))
        label = catalog.GLASS_TINTS.get(tint, "Frost or tint")
        if tint == "black_painted" and gl.get("black_glass_only"):
            label = "Black painted glass"
        comps.append(Component(f"{label} (one sash)" if one_sash else label,
                               rate * area / (2 if one_sash else 1),
                               "undiscounted" if tint == "black_painted" else None))
        if tint == "black_painted" and not gl.get("black_glass_only"):
            # Cantor's "DUMMY WINDOW (Glass Painted Black)" option (125401172,
            # 125401089). An order without that line has black glass alone
            # (125401006 item 8.4: a shaped top); an import marks it black_glass_only.
            comps.append(Component("Dummy window charge", rates["dummy_window"], "undiscounted"))
        if tint == "bronze":
            warnings.append(Advisory(f"{name}: bronze glass is not stocked; Window City needs "
                                     "a longer delivery time"))

    sides = catalog.tempered_sides(gl.get("tempered"))
    if sides == 3 and not triple:
        raise catalog.CatalogError("tempered glass must be 1 or 2 sides on double glass, not 3")
    if sides:
        plain = sides - 1 if laminated and sides > 1 else sides
        t_area = area if tempered_area is None else tempered_area
        comps.append(Component(f"Tempered glass ({'1 side' if sides == 1 else f'{sides} sides'})",
                               rates["tempered_sqft"] * t_area * plain, tempered_key))
        if plain < sides:
            comps.append(Component("Tempered laminated pane",
                                   rates["tempered_laminated_sqft"] * t_area, "tempered"))

    # Thicker glass: 6 mm is charged from 35 sqft, until about 40 where the base
    # price covers it (125401111-1, 125401163-5); 4 mm is charged only where
    # the size doesn't already call for it.
    per_pane = rates["thickness_sqft"] * area
    free_from = rates["thickness_free_from_sqft"]
    needs_4mm = area >= (free_from["heritage"] if _is_heritage_frame(name) else free_from["classic"])
    patterned = tint in PATTERNED_TINTS
    if patterned and (tint == "sandblasted" or not needs_4mm):
        comps.append(Component(f"{6 if tint == 'sandblasted' else 4}mm {catalog.GLASS_TINTS[tint].lower()} "
                               "thickness", per_pane, "undiscounted"))
    plain_panes = (3 if triple else 2) - int(laminated) - int(patterned) - int(tint == "bronze")
    ordered = float(gl.get("thickness_mm") or 0)
    if area > rates["thickness_6mm_free_over_sqft"] and tint != "bronze":
        thick = 0  # the size calls for 6 mm, and it is in the base price
    elif area > cfg["engine"]["large_unit"]["threshold_sqft"] or ordered >= 6 or tint == "bronze":
        thick = 6
    elif (ordered >= 4 or sides) and not needs_4mm:
        thick = 4
    else:
        thick = 0
    if thick and plain_panes > 0:
        comps.append(Component(f"{thick}mm glass, {plain_panes} pane{'s' if plain_panes > 1 else ''}",
                               per_pane * plain_panes))
    return comps


def price_window(line: dict, cfg: dict, warnings: list[str],
                 in_combination: bool = False,
                 billed_outer: tuple[float, float] | None = None) -> list[Component]:
    s = catalog.style(line["style"])
    w, h = float(line["width"]), float(line["height"])

    # A brickmould grows the *billed* size to the BM outer dimensions, and the
    # accessory footage to the BM outer loop. A section of a mulled unit is
    # billed at its share of the assembly's outer size (``billed_outer``, see
    # _section_outer) while the trim wraps the assembly once.
    own_bm = _brickmould_width(line.get("accessories") or [],
                               single=not in_combination and billed_outer is None)
    # Older saved combinations kept the brickmould on each lite; those lites
    # still grow, and footage stays per lite as before.
    bm_width = 0.0 if in_combination else own_bm
    bw, bh = billed_outer or (w + 2 * own_bm, h + 2 * own_bm)
    sqft = _area_sqft(bw, bh, cfg)
    billed = max(sqft, 6.0)
    end_vent = bool(line.get("end_vent"))
    if end_vent:
        # A 3-lite slider, both end sashes operating: the book's 18 sqft
        # minimum charge covers the base and every glass option (Cantor
        # 125401186, 60x36 + 1" BM = 16.4 sqft billed as 18: base 378, LoE 36).
        if "SLIDER" not in s["name"].upper() or "DOUBLE" in s["name"].upper():
            raise CatalogError(f"{s['code']} {s['name'].title()}: end vents are a single-slider "
                               "option (WC-200, WC-300, WC-325)")
        billed = max(billed, END_VENT_MIN_SQFT)
    tier, over12 = catalog.tier_for(s, billed)

    comps: list[Component] = []

    def cell(col):
        # Over 12 sqft every column is the '>12' per-sqft rate x full area —
        # confirmed to the cent against Cantor order 125401135 (2026-08-04).
        # (For option columns this equals the tier table either way, since
        # their min-6 charge is exactly 6x the rate.)
        if over12 is not None:
            return over12[col] * billed
        return tier[col]

    # What glass options are billed on: whole feet up to 12 sqft, then exact.
    glass_area = billed if over12 is not None else float(tier["max_sqft"])
    base = cell("base_white")
    large = cfg["engine"]["large_unit"]
    base += next((add for over, add in reversed(large["base_add_sqft"]) if billed > over), 0.0) * billed
    kind = f"{s['name'].title()}, end vents (XOX)" if end_vent else s["name"].title()
    shown = (f"{sqft:.1f} sqft, billed {billed:g} minimum" if end_vent and billed > sqft
             else f"{sqft:.1f} sqft")
    comps.append(Component(f"{s['code']} {kind} {w:g}x{h:g} ({shown}) base white", base))

    gl = line.get("glazing") or {}
    if gl.get("tint_one_sash") and gl.get("frost_tint") and not re.search(r"HUNG|SLIDER", s["name"].upper()):
        warnings.append(f"{s['code']} {w:g}x{h:g}: frost or tint on one sash only is for hung windows "
                        "and sliders; charged on the whole window")
        gl = {**gl, "tint_one_sash": False}
    if billed > large["threshold_sqft"] and (gl.get("triple") or gl.get("tri_pane_lami")):
        warnings.append(
            f"{s['code']} {w:g}x{h:g}: {billed:.1f} sqft exceeds the "
            f"{large['threshold_sqft']} sqft triple-pane glass limit — "
            "confirm with Window City")
    # Tempered glass: whole feet up to 11 sqft, the exact size over that
    # (Cantor 12/2026: 4.4 sqft -> 6, 10.33 and 10.89 -> 11; 11.67, 13 and 23 exact).
    t_cut = cfg["engine"]["glass"].get("tempered_exact_over_sqft", 11.0)
    tempered_area = billed if billed > t_cut + 1e-9 else float(math.ceil(billed - 1e-9))
    comps += _glass_components(gl, glass_area, cell, cfg, warnings, f"{s['code']} {w:g}x{h:g}",
                               tempered_area=tempered_area)

    # Colour: Cantor bills the capstock upcharge on the base only, at one rate
    # for every exterior colour and one for black in / black out, not at the
    # book's printed percentages (those still say what is offered).
    colour = (line.get("colour_ext") or "white")
    int_too = interior_matches(line)
    try:
        pct = catalog.colour_pct(s, colour, interior_too=int_too)
    except CatalogError:
        if not int_too:
            raise
        if s["code"] not in cfg["engine"]["colour"].get("in_out_also_on", []):
            offered = [row["code"] for row in catalog.styles()
                       if any(cu.get("interior_and_exterior") for cu in row["colour_upcharges"])]
            raise CatalogError(
                f"{colour} interior is not offered on {s['code']} {s['name'].title()}; "
                f"black in / black out is offered on {', '.join(offered)}") from None
        # Not in the book, but Cantor bills it at the in/out rate with a
        # restriction flag (125401006 item 8.4: an HC-151 shaped top, 35%).
        pct = cfg["engine"]["colour"]["in_out_pct"]
        warnings.append(Advisory(
            f"{s['code']} {w:g}x{h:g}: black in / black out is not in the price book for this style; "
            "Window City has built and priced it, but confirm it with them"))
    if pct:
        ccfg = cfg["engine"]["colour"]
        eff = ccfg["in_out_pct" if int_too else "exterior_pct"] / 100.0
        base_amt = comps[0].amount
        name = f"{colour} in/out" if int_too else colour
        comps.append(Component(
            f"Colour {name} ({eff * 100:g}% of base)", base_amt * eff))

    adders = list(line.get("adders", []))
    if not any("reinforce" in str(a).lower() for a in adders) and sash_reinforcement_needed(
            s["name"], w, h, line.get("colour_ext"), line.get("colour_int")):
        adders.append("sash reinforcement")
    for frag in adders:
        a = catalog.style_adder(s, frag)
        comps.append(Component(a["name"].strip(": "), a["amount"]))
    if line.get("vent_latches"):
        # Cantor's "Set of Vent Latches", 2.00 list (125401167 items 1-2). Only
        # double sliders and double hungs carry them (160 order items, 2023-2026).
        if re.search(r"DOUBLE (SLIDER|HUNG)", s["name"].upper()):
            comps.append(Component("Vent latches (set)", cfg["engine"]["vent_latches_set"]))
        else:
            warnings.append(f"{s['code']} {w:g}x{h:g}: vent latches are for double sliders and "
                            "double hungs; left off")

    grilles = line.get("grilles")
    if grilles:
        style = str(grilles.get("style") or "colonial").lower()
        if style == "sdl":  # the simulated bar follows the frame: 3/4" heritage, 1 1/4" classic
            style = "sdl heritage" if s["code"].upper().startswith("HC") else "sdl classic"
        rate, label = catalog.grille_rate(style, grilles.get("colour", "white"), grilles.get("size"))
        if style == "sdl heritage" and "black" in str(grilles.get("colour", "")).lower():
            rate = cfg["engine"].get("sdl_heritage_black") or rate
        squares = int(grilles.get("squares") or 0)
        if squares:
            comps.append(Component(f"Grilles: {label}, {squares} squares @ {rate:.2f}", rate * squares))
            if line.get("shape"):
                warnings += _shaped_grille_notes(line["shape"], style, rate * squares)

    comps += _accessory_components(line.get("accessories", []), w, h, bm_width, bool(pct), cfg)
    warnings += _brickmould_notes(line.get("accessories"))

    if line.get("shape"):
        sh = catalog.shape_charge(line["shape"]["family"], line["shape"]["name"])
        comps.append(Component(f"Shape charge: {sh['name']} (frame)",
                               sh["charges"]["vinyl_frame"]))
        warnings += [Advisory(f"{arches.label(line['shape'])} {w:g}x{h:g}: {note}")
                     for note in arches.size_notes(line["shape"], w, h)]
        comps += _shaped_trim(line)

    comps += _custom_paint(s, w, h, line, cfg, warnings)
    if not in_combination:
        comps += _painted_brickmould(line, f"{s['code']} {w:g}x{h:g}", cfg, warnings)

    if end_vent:
        _check_end_vent_limits(s, w, h, warnings)
    else:
        _check_limits(s, w, h, gl, warnings, cfg)
    return comps


PAINT_FLAGS = ("custom_paint_exterior", "custom_paint_interior", "custom_paint_brickmould")


def _custom_paint(s: dict, w: float, h: float, line: dict, cfg: dict,
                  warnings: list[str]) -> list[Component]:
    """Window City's custom paint (any WCP colour) on a window's frame.

    Exterior, and the casement / fixed interior: a rate for the kind of window
    times frame sqft / 6 rounded up, from 2 to 4 times. Slider and hung
    interiors are one flat price (Cantor 2026-12-17, see config custom_paint).
    """
    ext, inside = bool(line.get("custom_paint_exterior")), bool(line.get("custom_paint_interior"))
    if not (ext or inside):
        return []
    pc = cfg["engine"]["custom_paint"]
    tag = f"{s['code']} {w:g}x{h:g}"
    group = next((g for g in pc["groups"] if s["code"] in g["styles"]), None)
    if group is None:
        warnings.append(f"{tag}: custom paint has no price on this style; add it by hand")
        return []
    sqft = w * h / 144.0
    steps = min(max(math.ceil(sqft / pc["step_sqft"] - 1e-9), pc["min_steps"]), pc["max_steps"])
    comps = []
    if ext:
        rate = group["exterior_per_step"]
        comps.append(Component(f"Custom painted exterior ({sqft:.2f} sqft: {steps} x {rate:g})", rate * steps))
    if inside:
        if group.get("interior_flat") is not None:
            comps.append(Component("Custom painted interior", group["interior_flat"]))
        else:
            rate = group["interior_per_step"]
            comps.append(Component(f"Custom painted interior ({sqft:.2f} sqft: {steps} x {rate:g})",
                                   rate * steps))
    if s["code"] in pc.get("not_read_in_cantor", []):
        warnings.append(Advisory(f"{tag}: custom paint is priced at the tilt model's rates; Window City's "
                                 "price on a lift-out has not been checked"))
    return comps


def _painted_brickmould(line: dict, tag: str, cfg: dict, warnings: list[str],
                        factor: float | None = None) -> list[Component]:
    """Painted brickmould or vinyl jamb: one charge a unit (book p.17 'per box')."""
    if not line.get("custom_paint_brickmould"):
        return []
    if not any(a.get("kind") in ("brickmould", "pvc_jamb") for a in line.get("accessories") or []):
        warnings.append(f"{tag}: painted brickmould, but there is no brickmould or vinyl jamb to paint; left off")
        return []
    return [Component("Custom painted brickmould", cfg["engine"]["custom_paint"]["brickmould_per_unit"],
                      factor=factor)]


END_VENT_MIN_SQFT = 18.0


def _check_end_vent_limits(s: dict, w: float, h: float, warnings: list[str]) -> None:
    """End vents have their own printed size row (WC-200: 42-96" wide)."""
    row = next((r for r in s["sizes"] if (r["label"] or "").lower().startswith("end vent")
                and r["ranges"]), None)
    if row is None:
        warnings.append(f"{s['code']}: no printed end-vent size row")
        return
    rngs = row["ranges"]
    if not (any(r["min"] <= w <= r["max"] for r in rngs[0::2])
            and any(r["min"] <= h <= r["max"] for r in rngs[1::2])):
        warnings.append(f"{s['code']} {w:g}x{h:g} end vents outside printed range {row['raw']!r} "
                        f"(book p.{s['source_page_book']}) — Cantor may refuse")


def _shaped_trim(line: dict) -> list[Component]:
    """What bending the trim around a shaped window (or mulled unit) adds."""
    if not line.get("shape"):
        return []
    sh = catalog.shape_charge(line["shape"]["family"], line["shape"]["name"])
    comps = []
    for acc in line.get("accessories") or []:
        key = {"brickmould": "brickmould", "pvc_jamb": "vinyl_jamb",
               "wood_jamb": "wood_jamb", "pvc_casing": "vinyl_casing"}.get(acc["kind"])
        if key and sh["charges"].get(key):
            comps.append(Component(f"Shape charge: {sh['name']} ({key})", sh["charges"][key]))
    return comps


# The 1" profiles measure a little under an inch, which decides the even inch
# a size rounds up to when the order gives a whole-inch outer size. The classic
# EP326 adds 0.9988" a side round a mulled assembly but 0.9563" round a single
# frame: the orders print "Total outer dimension 60 x 40" over a 58.0874 x
# 38.0874 single frame and "61 x 40" over a 59.0024 x 38.0024 mulled one (511
# single and 525 mulled frames in 2023-2026 orders; Cantor 125401122 item 5 is
# billed on 60 x 40). The heritage EP328 is 0.9421" on both.
BRICKMOULD_WIDTHS = {'1" brickmould (classic)': 0.9988, '1" brickmould (heritage)': 0.9421}
SINGLE_FRAME_BRICKMOULD_WIDTHS = {'1" brickmould (classic)': 0.9563, '1" brickmould (heritage)': 0.9421}


def _brickmould_width(accessories: list[dict], single: bool = False) -> float:
    """How far the brickmould grows the frame on each side; ``single`` for a
    window in its own frame (not a section or the whole of a mulled unit)."""
    for acc in accessories:
        if acc["kind"] == "brickmould":
            if acc.get("width_in") is not None:  # EP326-0 sits inside the frame size
                return float(acc["width_in"])
            name = catalog.accessory_row(acc)["name"]
            widths = SINGLE_FRAME_BRICKMOULD_WIDTHS if single else BRICKMOULD_WIDTHS
            if name.lower() in widths:
                return widths[name.lower()]
            m = re.match(r"([\d/ .]+)\"", name)
            return catalog.inches(m.group(1) + '"') if m else 1.0
    return 0.0


def _accessory_components(accessories: list[dict], w: float, h: float, bm_width: float,
                          coloured: bool, cfg: dict) -> list[Component]:
    """Lineal-foot accessories around a W x H frame (a window or a whole assembly)."""
    comps: list[Component] = []
    for acc in accessories:
        row = catalog.accessory_row(acc)
        lf = acc.get("lineal_ft") or (
            2 * (billed_inches(w + 2 * bm_width, cfg) + billed_inches(h + 2 * bm_width, cfg))
            + cfg["engine"]["accessory_footage_allowance_in"]) / 12.0
        white_lf, colour_lf = row["price_white_lf"], row.get("price_colour_lf")
        if acc["kind"] == "brickmould":
            # Cantor's installed 1" profile (EP326), flush or not. The wider ones
            # were never read in Cantor and take the book's own rate (pdf p.32).
            ov = cfg["engine"].get("brickmould_override")
            if ov and row["name"].lower() in BRICKMOULD_WIDTHS:
                white_lf, colour_lf = ov["rate_white_lf"], ov["rate_colour_lf"]
        label = _accessory_label(acc, row)
        if "(each)" in row["name"]:
            qty = int(acc.get("qty") or 2)
            comps.append(Component(f"{label} x{qty}", qty * white_lf))
            continue
        if acc["kind"] == "wood_jamb":
            # Cantor's own rate for the stock depths the book prices otherwise
            depth = catalog.wood_jamb_depth(acc)
            stock = cfg["engine"].get("stock_wood_jamb_rates_lf") or {}
            match = next((float(rate) for key, rate in stock.items()
                          if depth is not None and abs(float(key) - depth) < 1e-6), None)
            if match is not None:
                white_lf = colour_lf = match
                label = f"{depth:g}\" stock wood jamb"
        rate = colour_lf if (coloured and colour_lf) else white_lf
        comps.append(Component(f"{label} {lf:.2f} lf @ {rate:.2f}", lf * rate))
    return comps


def _brickmould_notes(accessories: list[dict]) -> list[Advisory]:
    """A brickmould wider than the 1" profiles is the book's price, not one read in Cantor."""
    return [Advisory(f"{acc['name']}: the price book's rate, not yet checked against a Window City order")
            for acc in accessories or [] if acc.get("kind") == "brickmould"
            and catalog.accessory_row(acc)["name"].lower() not in BRICKMOULD_WIDTHS]


def _shaped_grille_notes(shape: dict, style: str, charged: float) -> list[Advisory]:
    """The book prices grilles in a shaped window by pattern (pdf p.26), not by the square."""
    bar = next((b for word, b in (("colonial", "Colonial Flat Bar"), ("georgian", "georgian Bar"),
                                  ("pencil", "Pencil Bar"), ("sdl", "Simulated (SDL)")) if style.startswith(word)), None)
    name = str(shape.get("name") or "").lower().replace("ext.", "extended")
    prices = [p for row in catalog.load("options").get("grilles_shaped") or []
              if row["shape_name"].lower().removeprefix("snoitpo ") == name  # a page heading read into the name
              for p in row["bars"].get(bar) or [] if p]
    book = f" Its patterns for this shape run ${min(prices):g} to ${max(prices):g} list." if prices else ""
    return [Advisory(f"{arches.label(shape)}: grilles are charged ${charged:g} list by the square, but the price book "
                     f"prices them by pattern in a shaped window.{book} Confirm with Window City")]


def _accessory_label(acc: dict, row: dict) -> str:
    """Catalog row name; a custom-depth wood jamb also shows its depth."""
    if acc.get("kind") == "wood_jamb" and acc.get("depth_in") is not None             and row["name"].lower().startswith("custom"):
        return f"{float(acc['depth_in']):g}\" wood jamb ({row['name']})"
    return row["name"]


def _check_limits(s: dict, w: float, h: float, gl: dict, warnings: list[str],
                  cfg: dict | None = None):
    # The book prints casements to 78" with sash reinforcement, but Better View
    # caps them at 72" (user rule 2026-10-15); taller openings get a division.
    cap = ((cfg or {}).get("engine") or {}).get("casement_max_height_in")
    if cap and s["name"].strip().upper() == "CASEMENT" and h > float(cap) + layout.EPS:
        warnings.append(
            f"{s['code']} {w:g}x{h:g}: casement sashes max out at {float(cap):g}\" tall — "
            "divide the opening (e.g. add a fixed transom)")
        return
    largest = (((cfg or {}).get("engine") or {}).get("max_size_in") or {}).get(s["code"]) or (None, None)
    rule = largest if isinstance(largest, dict) else {"max": largest}
    max_w, max_h = rule.get("max") or (None, None)
    if (max_w and w > max_w + layout.EPS) or (max_h and h > max_h + layout.EPS):
        said = (f"{s['code']} {w:g}x{h:g}: Window City's maximum is "
                + " and ".join(f"{v:g}\" {side}" for v, side in ((max_w, "wide"), (max_h, "tall")) if v)
                + " in one frame when entered in Cantor")
        up_w, up_h = rule.get("custom_quote_up_to") or (None, None)
        if up_w and up_h and w <= up_w + layout.EPS and h <= up_h + layout.EPS:
            # Made on request up to the largest they have built (config note): held until their price is on the line.
            warnings.append(CustomQuote(
                f"{said} — custom quote: Window City made {rule.get('made') or 'bigger ones'} on request, "
                "so ask them to price this one and enter their price on the line"))
            return
        biggest = f": the largest Window City has made is {up_w:g}\" x {up_h:g}\"" if up_w and up_h else ""
        warnings.append(f"{said} — divide the opening{biggest}")
        return
    # Sizes past which Cantor asks "continue anyway?" (awnings, single hungs): a review, not a refusal.
    prompt = (((cfg or {}).get("engine") or {}).get("cantor_prompt_size_in") or {}).get(s["code"])
    if prompt:
        lo_w, lo_h = prompt.get("min") or (None, None)
        hi_w, hi_h = prompt.get("max") or (None, None)
        if (hi_w and w > hi_w + layout.EPS) or (hi_h and h > hi_h + layout.EPS):
            limit = " x ".join(f"{v:g}\" {side}" for v, side in ((hi_w, "wide"), (hi_h, "tall")) if v)
            advice = prompt.get("advice") or ("Better View has ordered bigger awnings with sash steel, "
                                              "but confirm with Window City")
            warnings.append(f"{s['code']} {w:g}x{h:g}: over Cantor's maximum of {limit}. "
                            f"Cantor asks before accepting it; {advice}")
            return
        if (lo_w and w < lo_w - layout.EPS) or (lo_h and h < lo_h - layout.EPS):
            warnings.append(
                f"{s['code']} {w:g}x{h:g}: under Cantor's minimum of {lo_w:g}\" wide x {lo_h:g}\" tall. "
                "Cantor asks before accepting it")
            return
    triple = gl.get("triple") or gl.get("tri_pane_lami")
    wanted = ("triple" if triple else "double")
    for row in s["sizes"]:
        label = (row["label"] or "").lower()
        if not row["ranges"]:
            continue
        if (wanted == "double") != label.startswith("double"):
            continue
        rngs = row["ranges"]
        w_ok = any(r["min"] <= w <= r["max"] for r in rngs[0::2])
        h_ok = any(r["min"] <= h <= r["max"] for r in rngs[1::2])
        if not (w_ok and h_ok):
            # Window City builds triple-pane casements past the printed 32"
            # width up to 36" with warranty; past that there is none
            # (user rule 2026-10-16). That band is a warning, not a review.
            warn_w = ((cfg or {}).get("engine") or {}).get("triple_casement_warn_width_in")
            max_w = max(r["max"] for r in rngs[0::2])
            if (triple and warn_w and h_ok and s["name"].strip().upper() == "CASEMENT"
                    and max_w < w <= float(warn_w) + layout.EPS
                    and any(r["min"] <= max_w <= r["max"] and rh["min"] <= h <= rh["max"]
                            for r, rh in zip(rngs[0::2], rngs[1::2]))):
                warnings.append(Advisory(
                    f"{s['code']} {w:g}x{h:g}: triple-pane casement wider than the printed "
                    f"{max_w:g}\" (book p.{s['source_page_book']}). Window City builds it up to "
                    f"{float(warn_w):g}\" with warranty; wider has no warranty"))
                return
            if prompt:
                printed = " or ".join(f"{rw['min']:g}-{rw['max']:g}\" wide x {rh['min']:g}-{rh['max']:g}\" tall"
                                      for rw, rh in zip(rngs[0::2], rngs[1::2]))
                outside = (f"{s['code']} {w:g}x{h:g}: outside the printed {wanted} range ({printed}, book "
                           f"p.{s['source_page_book']}).")
                if prompt.get("no_warranty_past_printed"):
                    # Cantor takes it, but says the size voids the warranty (single hung 42x72).
                    warnings.append(f"{outside} Cantor takes it, but Window City gives no warranty past the "
                                    "recommended size")
                    return
                # Inside Cantor's own limits (checked above) it takes the size with no restriction.
                limit = " x ".join(f"{v:g}\"" for v in prompt["max"] if v)
                warnings.append(Advisory(f"{outside} Cantor takes it with no restriction up to {limit}, and "
                                         "Better View has ordered many like it"))
                return
            warnings.append(
                f"{s['code']} {w:g}x{h:g} outside printed {wanted} range "
                f"{row['raw']!r} (book p.{s['source_page_book']}) — Cantor "
                "may refuse or void warranty")
        return
    warnings.append(f"{s['code']}: no printed size row for {wanted} glazing")


def _is_heritage_frame(style: str | None) -> bool:
    """Whether a style is on the 4 1/2" Heritage frame (HC-4xx)."""
    return str(style or "").upper().replace(" ", "").startswith(("HC-4", "HC4"))


def _joint_load(line, rects: list[tuple[float, float, float, float]]) -> float:
    """Inches of window a mulled joint carries: half of the section on each side."""
    def facing(near: bool) -> float:
        best = 0.0
        for x, y, w, h in rects:
            lo, size, a, b = (x, w, y, y + h) if line.orient == "v" else (y, h, x, x + w)
            edge = lo + size if near else lo
            if abs(edge - line.pos) < 0.05 and min(b, line.end) - max(a, line.start) > 0.05:
                best = max(best, size)
        return best
    return (facing(True) + facing(False)) / 2.0


def _steel_joints(lines: list, rects: list[tuple[float, float, float, float]],
                  total_w: float, total_h: float, cfg: dict,
                  wanted: Any = None, notes: list | None = None) -> tuple[list, bool]:
    """The joints that get a steel-reinforced mullion, and whether the unit's
    full-height and full-width joints cross.

    The book's chart (64-65) catches few of them, so the rule is read from the
    order checklists (1,755 mulled units, 224 reinforced, 2024-2026):

    * a vertical joint over 66" long, or from 62" when it carries 40" or more
      of window (125401090-4: 66" joint between 32" and 64");
    * a horizontal joint from 70" long, whatever the unit's height;
    * where a full-height and a full-width joint cross (four-panel units), the
      horizontal one only from 108", and the vertical one only on units from
      100" wide or with a joint from 120" long. Since July 2025 Window City
      steeled the vertical joint of 3 four-panel units out of 19: 100" and
      111" wide, and 120" tall (decided with Better View 2026-12-17). Below
      that a note says what it would add.

    Steel is chosen when the order is entered, so the rule misses both ways
    near its limits (125400937 item 7: a 71" horizontal joint, 125401176
    items 3-4: a 67" vertical one, both without). ``wanted`` is the unit's
    ``steel`` field: False for none, or the directions that have it
    (["h"], ["v"], ["h", "v"]) as an imported order lists them; None keeps
    the rule. A listed direction steels every joint that way, whatever its
    length: an order's steel piece count equals its joints in that direction
    on 217 of 218 past units, short ones included (125401116 item 3: two 65"
    joints).
    """
    mcfg = cfg["engine"]["mullion"]
    full_v = any(l.orient == "v" and l.length >= total_h - layout.EPS for l in lines)
    full_h = any(l.orient == "h" and l.length >= total_w - layout.EPS for l in lines)
    cross = full_v and full_h
    min_h = mcfg["horizontal_min_crossed_in"] if cross else mcfg["horizontal_min_in"]
    if wanted is not None and not isinstance(wanted, (bool, list, tuple)):
        raise CatalogError(f"steel must be false or a list of 'h'/'v', not {wanted!r}")
    allowed = ({"h", "v"} if wanted is None or wanted is True
               else set() if wanted is False else {str(o).lower()[:1] for o in wanted})
    listed = isinstance(wanted, (list, tuple))
    steel = []
    for line in lines:
        if line.orient not in allowed:
            continue
        if listed:
            steel.append(line)
        elif line.orient == "h":
            if line.length >= min_h - layout.EPS:
                steel.append(line)
        elif line.length > mcfg["vertical_over_in"] + layout.EPS or (
                line.length >= mcfg["vertical_loaded_min_in"] - layout.EPS
                and _joint_load(line, rects) >= mcfg["vertical_load_in"] - layout.EPS):
            if cross and not (total_w >= mcfg["crossed_vertical_min_width_in"] - layout.EPS
                              or line.length >= mcfg["crossed_vertical_min_length_in"] - layout.EPS):
                if notes is not None:
                    dealer = (billed_inches(line.length, cfg) / 12.0 * catalog.mullion_lf_price("vertical")
                              * cfg["discount"])
                    notes.append(Advisory(
                        f"no steel priced in this four-panel unit's {line.length:g}\" vertical joint: Window City "
                        f"adds it from {mcfg['crossed_vertical_min_width_in']:g}\" wide or "
                        f"{mcfg['crossed_vertical_min_length_in']:g}\" tall; if the order has it, "
                        f"about ${dealer:,.2f} more"))
                continue
            steel.append(line)
    return steel, cross


def _mullion_components(steel: list, cross: bool, heritage: bool, cfg: dict,
                        warnings: list[str]) -> list[Component]:
    """What the steel mullions cost: by the foot, each length rounded up to the
    even inch like everything else. Both directions bill as the 1" profile
    (125401186, 125401107), not the book's 2" EP-156; the 4 1/2" Heritage
    frame's EP-455 adds a flat charge each (125401165, 125401192, 125401201)."""
    mcfg = cfg["engine"]["mullion"]
    v = [billed_inches(l.length, cfg) / 12.0 for l in steel if l.orient == "v"]
    v_lf = sum(v)
    h_lf = sum(billed_inches(l.length, cfg) / 12.0 for l in steel if l.orient == "h")
    comps: list[Component] = []
    if v_lf:
        comps.append(Component(f"1\" vertical reinforcement mullion {v_lf:.2f} lf",
                               v_lf * catalog.mullion_lf_price("vertical")))
        if heritage:
            comps.append(Component(f"Heritage 4 1/2\" mullion profile x{len(v)}",
                                   mcfg["heritage_vertical_each"] * len(v)))
    if h_lf:
        comps.append(Component(f"{mcfg['horizontal_label']} {h_lf:.2f} lf",
                               h_lf * mcfg["horizontal_rate_lf"]))
    return comps


def _mulled_assembly(w: float, h: float, cfg: dict) -> list[Component]:
    """Cantor's 'mulled elements assembled' on a large mulled window unit: a
    per-sqft charge at full list over a size, rounded up to the next $5
    (config engine.mulled_assembly)."""
    mcfg = cfg["engine"].get("mulled_assembly")
    if not mcfg:
        return []
    area = w * h / 144.0
    if area <= mcfg["over_sqft"] + 1e-9:
        return []
    rate = mcfg["rate_sqft_list"]
    step = mcfg.get("round_up_to") or 0.0
    charge = rate * area
    if step:
        charge = math.ceil(charge / step - 1e-6) * step
    return [Component(f"Mulled elements assembled, large unit {area:.1f} sqft @ {rate:.2f} (full list"
                      + (f", rounded up to ${step:g})" if step else ")"), charge, "undiscounted")]


def _assembly_accessories(line: dict, fallback_colour: str, w: float, h: float,
                          cfg: dict) -> list[Component]:
    accessories = line.get("accessories") or []
    if not accessories:
        return []
    colour = str(line.get("colour_ext") or fallback_colour or "white").lower()
    sub = _accessory_components(accessories, w, h, _brickmould_width(accessories),
                                colour not in ("", "white"), cfg)
    for c in sub:
        c.label = f"assembly: {c.label}"
    return sub


# What a section's frame loses to the joint on each side of it, beside a plain
# coupler or a 1" steel mullion (the frame sizes printed on the orders).
JOINT_IN = 0.025
STEEL_JOINT_IN = 0.5162


def _section_outer(total: tuple[float, float], bm_width: float,
                   rect: tuple[float, float, float, float], lines: list,
                   steel: list) -> tuple[float, float]:
    """A mulled section's billed size: its own frame, plus its share of the brickmould.

    The frame is the section's division less what each joint beside it takes.
    The brickmould grows the sections in proportion, so a 118" unit with 1"
    brickmould split 1:2:1 bills sections 30, 60 and 30" wide (125401131), and
    78" in three with steel between bills 28, 26 and 28" (125401192).
    """
    x, y, w, h = rect
    spans = {"v": (x, w, y, y + h), "h": (y, h, x, x + w)}
    out = []
    for orient, whole in (("v", total[0]), ("h", total[1])):
        start, size, a, b = spans[orient]
        loss = 0.0
        for edge in (start, start + size):
            beside = [l for l in lines if l.orient == orient and abs(l.pos - edge) < 0.05
                      and min(b, l.end) - max(a, l.start) > 0.05]
            if beside:
                loss += STEEL_JOINT_IN if any(l in steel for l in beside) else JOINT_IN
        out.append((size - loss) * (whole + 2 * bm_width) / whole)
    return out[0], out[1]


def price_combination(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    cols = int(line["layout"]["cols"])
    rows_n = int(line["layout"]["rows"])
    comps: list[Component] = []
    # Brickmould and jambs wrap the whole assembly once.
    assembly_bm = _brickmould_width(line.get("accessories") or [])
    widths = [float(l["width"]) for l in line["lites"]]
    heights = [float(l["height"]) for l in line["lites"]]
    total_w = sum(widths[:cols])
    total_h = sum(heights[::cols][:rows_n])
    xs = [sum(widths[:c]) for c in range(cols + 1)]
    ys = [sum(heights[::cols][:r]) for r in range(rows_n + 1)]
    grid_lines = ([layout.Line("v", x, 0, total_h) for x in xs[1:cols]]
                  + [layout.Line("h", y, 0, total_w) for y in ys[1:rows_n]])
    rects = [(xs[i % cols], ys[i // cols], widths[i], heights[i]) for i in range(len(line["lites"]))]
    steel, cross = _steel_joints(grid_lines, rects, total_w, total_h, cfg, line.get("steel"), warnings)
    painted = {k: True for k in PAINT_FLAGS[:2] if line.get(k)}
    for i, lite in enumerate(line["lites"], 1):
        merged = {**painted, **_merged(line.get("defaults", {}), lite)}
        # Older saved combinations kept the brickmould on each lite
        bm = max(assembly_bm, _brickmould_width(merged.get("accessories") or []))
        sub = price_window(merged, cfg, warnings, in_combination=True,
                           billed_outer=_section_outer((total_w, total_h), bm, rects[i - 1], grid_lines, steel))
        for c in sub:
            c.label = f"lite {i}: {c.label}"
        comps += sub
    # 0-degree couplers are free (book 29); steel mullions when the chart says so
    heritage = any(_is_heritage_frame(_merged(line.get("defaults", {}), l).get("style")) for l in line["lites"])
    comps += _mullion_components(steel, cross, heritage, cfg, warnings)
    first_colour = line["lites"][0].get("colour_ext") if line["lites"] else ""
    comps += _mulled_assembly(total_w, total_h, cfg)
    comps += _assembly_accessories(line, first_colour, total_w, total_h, cfg)
    comps += _painted_brickmould(line, f"Combination {total_w:g}x{total_h:g}", cfg, warnings)
    comps.insert(0, Component(
        f"Combination {cols}x{rows_n} overall {total_w:g}x{total_h:g} "
        "(0-degree couplers included)", 0.0))
    return comps


DARK_COLOURS = ("black", "bronze", "charcoal")

# Sash reinforcement thresholds (inches). Cantor adds the steel itself: it was
# tried size by size in December 2026, and every order since 125401000 agrees.
# Black, bronze and charcoal casements get it past 62" tall whatever the inside
# colour (older orders had black in / black out from about 48"); white and
# sandalwood never did up to the 72" maximum. Awnings of any colour get it past
# 48" either way.
SASH_REINFORCEMENT_HEIGHT = {"dark": 62.0, "light": 72.0}
AWNING_REINFORCEMENT_SIZE = 48.0


def sash_reinforcement_needed(style_name: str, width: float, height: float,
                              colour_ext: str | None, colour_int: str | None) -> bool:
    """Whether Window City steel-reinforces this casement or awning sash."""
    name = str(style_name or "").strip().upper()
    if name == "AWNING":
        return max(width, height) > AWNING_REINFORCEMENT_SIZE + layout.EPS
    if name != "CASEMENT":
        return False
    ext = str(colour_ext or "white").lower()
    inside = str(colour_int or "white").lower()
    dark = any(colour in shade for colour in DARK_COLOURS for shade in (ext, inside))
    limit = SASH_REINFORCEMENT_HEIGHT["dark" if dark else "light"]
    return height > limit + layout.EPS


def _unit_sections(line: dict) -> tuple[layout.Resolved, list[dict]]:
    """Resolve a unit's layout and build one window line per section."""
    w, h = float(line["width"]), float(line["height"])
    resolved = layout.resolve(line.get("layout"), w, h)
    series = line.get("series") or layout.DEFAULT_SERIES
    unit_glazing = line.get("glazing") or {}
    section_lines = []
    for section in resolved.sections:
        node = section.node
        style_code = layout.style_for(section, series)
        adders = list(node.get("adders") or [])
        # Listed on the section so the unit's details show it; price_window
        # adds the same adder to lines that arrive without it.
        if not any("reinforce" in str(a).lower() for a in adders) and sash_reinforcement_needed(
                catalog.style(style_code)["name"], section.width, section.height,
                line.get("colour_ext"), line.get("colour_int")):
            adders.append("sash reinforcement")
        section_lines.append({
            "type": "window", "style": style_code,
            "width": round(section.width, 4), "height": round(section.height, 4),
            **{k: line[k] for k in ("colour_ext", "colour_int") if k in line},
            "glazing": {**unit_glazing, **(node.get("glazing") or {})},
            "adders": adders,
            **({"end_vent": True} if node.get("end_vent") else {}),
            **({"vent_latches": True} if node.get("vent_latches") else {}),
            # Paint on one section only (the orders list it per section).
            **{k: True for k in PAINT_FLAGS[:2] if node.get(k)},
            **({"grilles": node.get("grilles") or line.get("grilles")}
               if node.get("grilles") or line.get("grilles") else {}),
            **({"shape": node["shape"]} if node.get("shape") else {}),
        })
    return resolved, section_lines


def price_unit(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    """A layout-first window: overall frame, divisions, a product per section."""
    resolved, section_lines = _unit_sections(line)
    if len(section_lines) == 1:
        # A one-section unit is exactly a single-frame window.
        single = {**section_lines[0],
                  "accessories": line.get("accessories") or [],
                  **({"shape": line["shape"]} if line.get("shape") else {}),
                  **{k: True for k in PAINT_FLAGS if line.get(k)}}
        return price_window(single, cfg, warnings)

    painted = {k: True for k in PAINT_FLAGS[:2] if line.get(k)}
    section_lines = [{**sec, **painted} for sec in section_lines]
    if any(sec.get(k) for sec in section_lines for k in PAINT_FLAGS[:2]):
        # The orders list a paint line on each section, sized to the section.
        warnings.append(Advisory(
            f"Unit {resolved.width:g}x{resolved.height:g}: custom paint on a mulled unit is priced section "
            "by section, as Window City lists it; not yet checked against a priced order"))
    comps: list[Component] = []
    assembly_bm = _brickmould_width(line.get("accessories") or [])
    total = (resolved.width, resolved.height)
    rects = [(s.x, s.y, s.width, s.height) for s in resolved.sections]
    steel, cross = _steel_joints(resolved.lines, rects, *total, cfg, line.get("steel"), warnings)
    for section, sec_line, rect in zip(resolved.sections, section_lines, rects):
        sec_warnings: list[str] = []
        sub = price_window(sec_line, cfg, sec_warnings, in_combination=True,
                           billed_outer=_section_outer(total, assembly_bm, rect, resolved.lines, steel))
        name = layout.section_label(section)
        for c in sub:
            c.label = f"S{section.index} {name}: {c.label}"
        comps += sub
        warnings.extend(_prefixed(f"Section {section.index} ({name}): ", m) for m in sec_warnings)
    heritage = any(_is_heritage_frame(l["style"]) for l in section_lines)
    comps += _mullion_components(steel, cross, heritage, cfg, warnings)
    comps += _mulled_assembly(resolved.width, resolved.height, cfg)
    comps += _assembly_accessories(line, "", resolved.width, resolved.height, cfg)
    warnings += _brickmould_notes(line.get("accessories"))
    comps += _shaped_trim(line)
    comps += _painted_brickmould(line, f"Unit {resolved.width:g}x{resolved.height:g}", cfg, warnings)
    comps.insert(0, Component(
        f"Unit {resolved.width:g}x{resolved.height:g}, {len(section_lines)} sections: "
        f"{layout.summary(line.get('layout'), resolved.width, resolved.height)} "
        "(0-degree couplers included)", 0.0))
    return comps


def unit_details(line: dict) -> dict:
    """Section geometry, products and energy ratings for display."""
    resolved, section_lines = _unit_sections(line)
    sections = []
    for section, sec_line in zip(resolved.sections, section_lines):
        sections.append({
            "index": section.index, "path": section.path,
            "op": section.node["op"], "hinge": section.node.get("hinge"),
            "label": layout.section_label(section), "style": sec_line["style"],
            **({"shape": shape} if (shape := arches.of(section.node)) else {}),
            "x": round(section.x, 4), "y": round(section.y, 4),
            "width": sec_line["width"], "height": sec_line["height"],
            "energy": catalog.energy_rating(sec_line["style"], sec_line["glazing"], sec_line.get("grilles")),
        })
    return {
        "summary": layout.summary(line.get("layout"), resolved.width, resolved.height),
        "sections": sections,
        "mullions": [{"orient": l.orient, "pos": round(l.pos, 4), "start": round(l.start, 4),
                      "end": round(l.end, 4)} for l in resolved.lines],
    }


SLIDING_OPERATIONS = {2: ("XO", "OX"), 4: ("OXXO",)}


def _patio_footage(width: float, height: float, bm_width: float, cfg: dict,
                   all_round: bool = False) -> float:
    """Trim footage on a patio door: head and both jambs (all four sides for a
    sidelite, a transom or a door with a transom above), on the billed size.

    Known gap: Cantor bills a 68x84 1/8 door's trim as 70 + 2 x 86, where this
    gives 88 ($2.51 more); printed 76x81 and 180x95 doors need both brickmoulds
    on the height, so the exact rounding rule is still open."""
    w = billed_inches(width + 2 * bm_width, cfg)
    h = billed_inches(height + 2 * bm_width, cfg)
    return ((2 * w if all_round else w) + 2 * h) / 12.0


PATIO_TYPES = ("patio_sliding", "patio_swing", "patio_lite")


def wood_jamb_finish(acc: dict, product: str, cfg: dict | None = None) -> str:
    """'primed' or 'unfinished' for a wood jamb on a window or patio door.

    Primed white is the default and is offered up to a depth limit per
    product (6 1/4" windows, 4 1/2" patio doors); anything deeper, or a jamb
    the rep left unfinished, is unfinished.
    """
    cfg = cfg or load_config()
    limits = (cfg.get("defaults") or {}).get("wood_jamb_primed_max_in") or {}
    limit = float(limits.get("patio" if product in ("patio", *PATIO_TYPES) else "window", 6.25))
    depth = catalog.wood_jamb_depth(acc)
    wanted = str(acc.get("finish") or "primed").lower()
    return "primed" if wanted == "primed" and depth is not None and depth <= limit + 1e-6 else "unfinished"


DOOR_BRICKMOULD_WIDTH = 0.9988  # EP326, the 1" classic profile
LIGHT_DOOR_COLOURS = ("sandstone", "sandalwood")


def _door_brickmould_width(accessories: list[dict]) -> float:
    for acc in accessories:
        if acc["kind"] == "brickmould":
            return DOOR_BRICKMOULD_WIDTH if acc.get("width_in") is None else float(acc["width_in"])
    return 0.0


def _patio_accessories(line: dict, width: float, height: float, coloured: bool, cfg: dict,
                       all_round: bool = False) -> list[Component]:
    """Brickmould, wood jamb, casing and flange around a patio door, at the normal discount."""
    pcfg = cfg["engine"]["patio"]
    # Sidelites and transoms take the windows' brickmould rate (order 125401145).
    bm = cfg["engine"]["brickmould_override"] if line.get("type") == "patio_lite" else pcfg["brickmould"]
    comps: list[Component] = []
    accessories = line.get("accessories") or []
    bm_width = _door_brickmould_width(accessories)
    for acc in accessories:
        lf = float(acc.get("lineal_ft") or _patio_footage(width, height, bm_width, cfg, all_round))
        if acc["kind"] == "brickmould":
            rate = bm["rate_colour_lf"] if coloured else bm["rate_white_lf"]
            # On doors sandstone and sandalwood add 15%, the darker colours 20%.
            if coloured and str(line.get("colour_ext") or "").strip().lower() in LIGHT_DOOR_COLOURS \
                    and not interior_matches(line):
                rate = bm.get("rate_light_colour_lf", rate)
            comps.append(Component(f"Brickmould {bm['code']} installed {lf:.2f} lf @ {rate:.2f}", lf * rate))
        elif acc["kind"] == "wood_jamb":
            row = catalog.accessory_row(acc)
            depth = acc.get("depth_in")
            if depth is None:
                m = re.match(r"([\d/ ]+)\"", row["name"])
                depth = catalog.inches(m.group(1) + '"') if m else None
            # Door jambs up to 4 1/2" bill at one rate; deeper jambs as on windows.
            stock = cfg["engine"].get("stock_wood_jamb_rates_lf") or {}
            rate = (pcfg["wood_jamb_rate_lf_to_4_5"] if depth is not None and float(depth) <= 4.5
                    else float(stock.get(f"{float(depth):g}", row["price_white_lf"]))
                    if depth is not None else row["price_white_lf"])
            finish = wood_jamb_finish(acc, "patio", cfg)
            label = f"{float(depth):g}\" {finish} wood jamb" if depth is not None else row["name"]
            comps.append(Component(f"{label} {lf:.2f} lf @ {rate:.2f}", lf * rate))
        elif acc["kind"] in ("pvc_casing", "misc"):
            row = catalog.accessory_row(acc)
            rate = row["price_white_lf"]
            if "drywall" in row["name"].lower() and acc.get("lineal_ft") is None:
                # Cantor runs a door's drywall return round all four sides of
                # the brickmould size: 30 ft ($60) on an 8' door, 34 ft ($68)
                # on a 10' (125401099), not the brickmould's three.
                lf = _patio_footage(width, height, bm_width, cfg, all_round=True)
            if "(each)" in row["name"]:
                qty = int(acc.get("qty") or 2)
                comps.append(Component(f"{row['name']} x{qty}", qty * rate))
            else:
                comps.append(Component(f"{row['name']} {lf:.2f} lf @ {rate:.2f}", lf * rate))
        else:
            raise CatalogError("patio doors take brickmould, wood jamb, vinyl casing and nailing flange, "
                               f"not {acc['kind']!r}")
    return comps


STANDARD_DOOR_TOLERANCE = 0.126  # a frame this close to a standard size is that size


def patio_size(line: dict, cfg: dict) -> dict:
    """Which WC-500 door a line is: a standard size, or a custom one and its price band.

    ``width``/``height`` give the whole frame; a ``transom_height`` at the top
    of it belongs to the transom above the door, and half the steel joint
    between the two comes off the door's own frame.
    """
    width, height = line.get("width"), line.get("height")
    transom = float(line.get("transom_height") or 0)
    joint = cfg["engine"]["patio"]["transom_joint_in"] / 2 if transom else 0.0
    if not width or not height:
        row = catalog.sliding_row(int(line["nominal_ft"]))
        width, height = catalog.inches(row["frame_width"]), catalog.inches(row["frame_height"])
        return {"row": row, "width": width, "height": height + joint + transom, "door_height": height,
                "transom": transom, "band": None}
    width, height = float(width), float(height)
    door_height = height - transom - joint
    panels = 4 if str(line.get("operation") or "").upper() == "OXXO" else 2
    rows = [r for r in catalog.load("patio_doors")["sliding"]["standard"]["rows"] if int(r["panels"]) == panels]
    rows.sort(key=lambda r: catalog.inches(r["frame_width"]))
    size = {"width": width, "height": height, "door_height": door_height, "transom": transom}
    for row in rows:
        # Any width past a standard frame is the next size up: Cantor bills
        # 190 1/2 x 79 1/2 at the over-16' rate (2026-12-18), not as a 16' door.
        over_by = width - catalog.inches(row["frame_width"])
        if (-STANDARD_DOOR_TOLERANCE <= over_by <= layout.EPS
                and abs(catalog.inches(row["frame_height"]) - door_height) <= STANDARD_DOOR_TOLERANCE):
            return {**size, "row": row, "band": None}
    custom = cfg["engine"]["patio"]["custom"]
    max_w = custom["max_width_2_panel_in"] * panels / 2
    # Past 96" Cantor asks "continue anyway?" on a 2-panel door rather than
    # refusing it, and bills the over-8' rates (125401173: 101" wide).
    priced_w = custom.get("priced_max_width_2_panel_in", max_w) if panels == 2 else max_w
    if width > max(max_w, priced_w) + layout.EPS:
        limit = (f"Window City's maximum is {max_w:g}\""
                 + (f" ({priced_w:g}\" has been built and priced)" if priced_w > max_w else ""))
        raise CatalogError(f"{panels}-panel sliding door {width:g}\" wide: {limit}; get a price from Window City")
    if door_height > custom["max_height_in"] + layout.EPS:
        raise CatalogError(f"sliding door {door_height:g}\" tall: Window City's maximum is "
                           f"{custom['max_height_in']:g}\"")
    row = next((r for r in rows if width <= catalog.inches(r["frame_width"]) + layout.EPS), rows[-1])
    past_largest = width > catalog.inches(row["frame_width"]) + layout.EPS
    over = panels == 2 and past_largest
    over_16 = panels == 4 and past_largest
    if over_16:
        # Past the standard 16' (190 3/8") a 4-panel door has its own base and
        # LoE (Cantor, 2026-12-18); the i89 and the rest keep the 16' rates.
        loe = custom["over_16ft"]["loe180_per_panel"] * panels
        row = {**row, "loe180_add": loe,
               "loe180_i89_argon_add": loe + row["loe180_i89_argon_add"] - row["loe180_add"]}
    if over:
        # Past the standard 8' (95 5/8") a 2-panel door has its own colour and LoE rates.
        wide = custom["over_8ft"]
        # i89 is 163 a panel to 96" wide, 192 past it (125401173 at 96" and 101").
        past_96 = width > custom["max_width_2_panel_in"] + layout.EPS
        i89 = wide["i89_per_panel_over_96" if past_96 else "i89_per_panel"] * panels
        row = {**row, "two_tone_capstock_add": wide["two_tone"], "black_in_out_add": wide["black_in_out"],
               "loe180_add": wide["loe180_per_panel"] * panels,
               "loe180_i89_argon_add": wide["loe180_per_panel"] * panels + i89,
               "triple_upcharge_per_panel": wide["triple_upcharge_per_panel"],
               "laminated_per_panel": wide["laminated_per_panel"]}
    band = next(i for i, top in enumerate(custom["height_bands_in"]) if door_height <= top + layout.EPS)
    return {**size, "row": row, "band": band, "over": over, "over_16": over_16}


def _patio_lite_components(kind: str, width: float, height: float, bm_width: float, gl: dict,
                           pct: float, cfg: dict, warnings: list[str]) -> list[Component]:
    """A WC-550 sidelite or WC-551 transom: frame and colour at the door's
    factor, glass at the normal discount."""
    pcfg = cfg["engine"]["patio"]
    lites = pcfg["lites"]
    code = {"sidelite": "WC-550 sidelite", "transom": "WC-551 transom"}[kind]
    name = f"{code} {width:g}x{height:g}"
    area = max(_area_sqft(width, height, cfg), lites["min_sqft"])
    base = lites["base_sqft"] * area
    comps = [Component(f"{name} ({area:.1f} sqft) white", base, factor=pcfg["dealer_factor"])]
    if pct:
        comps.append(Component(f"Colour ({pct:g}% of base)", base * pct / 100.0, factor=pcfg["dealer_factor"]))
    table = catalog.door_lite_table("wc-551 transom")
    per_sqft = dict(zip(table["columns"], table["rows"][-1]["values"]))
    glass_area = max(_area_sqft(width + 2 * bm_width, height + 2 * bm_width, cfg), lites["min_sqft"])
    # Sidelites are door glass: always tempered.
    glazing = {**gl, "tempered": 2 if kind == "sidelite" else gl.get("tempered")}
    comps += _glass_components(glazing, glass_area, lambda col: per_sqft[col] * glass_area, cfg, warnings,
                               name, tempered_key=None if kind == "sidelite" else "tempered")
    return comps


def _patio_colour(line: dict) -> tuple[str, bool]:
    """The exterior colour ('' for white), and whether it is black in / black out."""
    colour = str(line.get("colour_ext") or "white").strip().lower()
    black_in_out = interior_matches(line)
    if black_in_out and "black" not in colour:
        raise CatalogError(f"WC-500 sliding door: {colour} in/out is not offered; only black in / black out")
    return ("" if colour == "white" else colour), black_in_out


def price_patio_lite(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    """A sidelite or transom ordered on its own, beside or above a sliding door."""
    kind = str(line.get("kind") or "sidelite")
    if kind not in ("sidelite", "transom"):
        raise CatalogError(f"patio_lite kind must be sidelite or transom, not {kind!r}")
    w, h = float(line["width"]), float(line["height"])
    colour, black_in_out = _patio_colour(line)
    ccfg = cfg["engine"]["colour"]
    pct = ccfg["in_out_pct"] if black_in_out else ccfg["exterior_pct"] if colour else 0
    bm = _door_brickmould_width(line.get("accessories") or [])
    comps = _patio_lite_components(kind, w, h, bm, line.get("glazing") or {}, pct, cfg, warnings)
    mulled = line.get("mulled_frame")
    if mulled:
        # Lites mulled side by side beside or over a door ordered as its own line
        # (Cantor "2 Panel" of WC-551s, 125401117 item 19): this line carries the
        # unit's charges once - the steel mullion between the door and the frame,
        # rounded up to an even inch (147.5" wide -> 148 -> 370 list), and the trim
        # round the whole frame (4 1/2" jamb 33 lf on 147.5 x 48.5). Sidelites take
        # the mullion on the height, as a door's mulled sidelite does (unchecked).
        mw, mh = float(mulled["width"]), float(mulled["height"])
        if mulled.get("steel", True):
            lf = billed_inches(mw if kind == "transom" else mh, cfg) / 12.0
            comps.append(Component(f"Steel mullion between door and {kind}s {lf:.2f} lf",
                                   lf * cfg["engine"]["patio"]["transom_mullion_lf"]))
        return comps + _patio_accessories(line, mw, mh, bool(colour), cfg, all_round=True)
    return comps + _patio_accessories(line, w, h, bool(colour), cfg, all_round=True)


def _patio_glass(gl: dict, r: dict, custom: bool, pcfg: dict, warnings: list[str],
                 name: str) -> list[Component]:
    """A sliding door's glass, per panel, at the rates of its standard width."""
    door = pcfg["dealer_factor"]
    panels = int(r["panels"])
    nominal = int(r["nominal_size_ft"])
    pair = nominal * 2 // panels  # a 12' door's panels are the 6' door's
    coating = catalog.glass_coating(gl)
    coating_name = catalog.GLASS_COATINGS[coating]
    if coating != "loe180" and gl.get("loe180"):
        # Cantor: 3mm LoE 272 tempered is not made, and 4mm LoE 272 is not a valid door pane.
        raise CatalogError(f"{name}: {coating_name} is not offered on sliding doors; use LoE 180")
    gas = GAS_KEYS.get(str(gl.get("gas") or "argon").lower())
    if gas is None:
        raise CatalogError(f"unknown gas {gl.get('gas')!r}; use argon, 50/50 or krypton")
    comps: list[Component] = []
    loe, triple, laminated = r["loe180_add"], bool(gl.get("triple")), bool(gl.get("laminated"))
    if triple:
        col = {"argon": "triple_2loe180_argon", "argon_krypton_5050": "triple_2loe180_50_50",
               "krypton": "triple_2loe180_krypton"}[gas]
        argon_pkg, v = r["triple_2loe180_argon"], r[col]
        if argon_pkg is None and custom and gas == "argon":
            # The book has no 8' triple, but Cantor prices it in a custom size.
            upcharge = r.get("triple_upcharge_per_panel") or pcfg["triple_upcharge_per_panel"].get(str(pair))
            argon_pkg = v = loe + upcharge * panels if upcharge else None
        if v is None or argon_pkg is None:
            raise CatalogError(f"{name} is not available in triple pane")
        # The book's triple package is one LoE pane plus the triple upcharge;
        # Window City bills the second LoE pane on top (orders 125401186 and
        # 125401102) unless the inside pane is i89 or laminated instead.
        if gl.get("i89") or laminated:
            comps.append(Component(coating_name, loe, factor=door))
            comps.append(Component("Triple pane upcharge", argon_pkg - loe, factor=door))
        else:
            comps.append(Component(coating_name, loe, factor=door))
            comps.append(Component("Triple pane 2x LoE180 (argon)", argon_pkg, factor=door))
        if custom:
            comps.append(Component(f"Triple pane in a non-standard size, {panels} panels",
                                   pcfg["custom"]["triple_extra_per_panel"] * panels, factor=door))
        if gas != "argon":
            # Only the gas upgrade takes the gas item discount, so a free 90/5
            # fill never zeroes the glass itself.
            comps.append(Component(f"Triple pane gas upgrade ({GAS_LABELS[gas]})",
                                   v - argon_pkg, gas, factor=door))
    else:
        if gas != "argon":
            raise CatalogError(f"{name}: {GAS_LABELS[gas]} gas is only priced in the triple-pane package")
        if gl.get("loe180"):
            comps.append(Component(coating_name, loe, factor=door))
    if gl.get("i89"):
        comps.append(Component("i89 inside pane", r["loe180_i89_argon_add"] - loe, factor=door))
    if laminated:
        # Over 95 5/8" wide Cantor bills the 5' rate (231), not the 8' (371).
        rate = r.get("laminated_per_panel") or pcfg["laminated_per_panel"][str(pair)]
        comps.append(Component("Laminated inside pane", rate * panels, factor=door))
        if custom:
            warnings.append(Advisory(f"{name}: a non-standard door takes the 8mm laminated (8L30), "
                                     "not the 6mm; same price"))
    if gl.get("blinds"):
        if triple:
            raise CatalogError(f"{name}: blinds between the glass are only made in double pane")
        rate = pcfg["blinds_per_panel"].get(str(pair))
        if rate is None:
            warnings.append(f"{name}: blinds between the glass have no confirmed price in this width and "
                            "were not charged; confirm with Window City")
        else:
            comps.append(Component(f"Blinds between the glass, {panels} panels", rate * panels, factor=door))
    if gl.get("frost_tint"):
        tint = catalog.glass_tint(gl)
        if r["grey_bronze_tint_add"] is None or tint not in ("", "grey", "bronze"):
            raise CatalogError(f"{name}: {catalog.GLASS_TINTS.get(tint, 'tint').lower()} is not offered")
        comps.append(Component("Grey or bronze tint", r["grey_bronze_tint_add"], factor=pcfg["tint_factor"]))
    return comps


def price_patio_sliding(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    size = patio_size(line, cfg)
    r, width, height = size["row"], size["width"], size["height"]
    custom = size["band"] is not None
    pcfg = cfg["engine"]["patio"]
    door = pcfg["dealer_factor"]
    panels, sets = int(r["panels"]), int(r["panels"]) // 2
    times = "" if sets == 1 else f" x{sets}"
    nominal = int(r["nominal_size_ft"])
    operation = str(line.get("operation") or SLIDING_OPERATIONS[panels][0]).upper()
    if operation not in SLIDING_OPERATIONS.get(panels, ()):
        raise CatalogError(f"{nominal}' sliding door is {panels}-panel: operation must be "
                           f"one of {', '.join(SLIDING_OPERATIONS[panels])}")
    if custom:
        name = f"{width:g}x{size['door_height']:g} sliding door"
        wide = size["over"] or size["over_16"]
        tier = "over_8ft" if size["over"] else "over_16ft" if size["over_16"] else None
        base = pcfg["custom"][tier]["base_white"] if tier else pcfg["custom"]["base_white"][str(nominal)]
        comps = [Component(f"WC-500 sliding {operation} non-standard size {width:g} x "
                           f"{size['door_height']:g} (priced as {'over ' if wide else ''}{nominal}') white",
                           base[size["band"]], factor=door)]
        if size["over_16"]:
            # Cantor takes a 4-panel door to 192"; past the 16' frame it bills
            # its own base and LoE, read only at 79 1/2" tall in white, LoE 180.
            gl = line.get("glazing") or {}
            unread = [part for part, used in (
                ("the extra for a door over 84\" tall", size["band"] > 0),
                ("the colour", str(line.get("colour_ext") or "white").strip().lower() != "white"),
                ("i89", gl.get("i89")), ("triple glass", gl.get("triple")), ("laminated glass", gl.get("laminated")),
                ("blinds", gl.get("blinds")), ("the tint", gl.get("frost_tint"))) if used]
            warnings.append(Advisory(
                f"{name}: wider than the standard 16' frame ({r['frame_width']}), so Cantor bills its "
                "higher over-16' base and LoE"
                + (f". Not yet read past 16' in Cantor, so priced at the 16' rate: {', '.join(unread)}; "
                   "confirm with Window City" if unread else "")))
        max_w = pcfg["custom"]["max_width_2_panel_in"]
        if panels == 2 and width > max_w + layout.EPS:
            warnings.append(Advisory(
                f"{name}: wider than Window City's {max_w:g}\" maximum for a 2-panel door. Cantor asks "
                "to confirm it, and a 101\" door was built and billed at these over-8' rates, but "
                "check with Window City before ordering"))
    else:
        name = f"{nominal}' sliding door"
        comps = [Component(f"WC-500 sliding {nominal}' {operation} "
                           f"({r['frame_width']} x {r['frame_height']}) white",
                           r["white_standard"], factor=door)]
    colour, black_in_out = _patio_colour(line)
    if black_in_out:
        comps.append(Component("Black in/out capstock", r["black_in_out_add"], factor=door))
        comps.append(Component(f"Black/black hardware{times}",
                               pcfg["black_interior_hardware_list"] * sets, factor=door))
        if panels > 2:
            warnings.append(f"{name}, black in/out: the black hardware price is read from 2-panel "
                            "doors only; confirm with Window City")
    elif colour:
        comps.append(Component(f"Two-tone capstock ({colour} exterior, white interior)",
                               r["two_tone_capstock_add"], factor=door))
    gl = line.get("glazing") or {}
    comps += _patio_glass(gl, r, custom, pcfg, warnings, name)
    accessories = line.get("accessories") or []
    assembled = line.get("assembled", True)
    if not assembled and any(a["kind"] in ("brickmould", "wood_jamb", "pvc_jamb") for a in accessories):
        warnings.append("Sliding doors ordered with brickmould or a jamb extension must be "
                        "assembled; assembly was added")
        assembled = True
    if assembled:
        comps.append(Component("Assembly", 80.0 * sets, factor=door))
    if line.get("kick_lock"):
        comps.append(Component(f"Kick lock{times}", pcfg["kick_lock_list"] * sets, factor=door))
    if line.get("security_bar"):
        comps.append(Component(f"Security bar{times}", pcfg["security_bar_list"] * sets, factor=door))
    handle = str(line.get("handle") or "").strip().lower()
    if handle:
        price = pcfg["handles_list"].get(handle)
        if price is None:
            raise CatalogError(f"no price for the {line['handle']} handle; priced handles are "
                               + ", ".join(k for k, v in pcfg["handles_list"].items() if v is not None))
        if price:
            comps.append(Component(f"{handle.title()} handle{times}", price * sets, factor=door))
    if line.get("grilles"):
        pair = str(nominal * 2 // panels)
        rate = pcfg["grille_prairie_per_panel"].get(pair)
        if rate is None or str(line["grilles"].get("style") or "").lower() != "prairie":
            warnings.append(f"{name}: these grilles have no confirmed price and were not charged; "
                            "confirm with Window City")
        else:
            comps.append(Component(f"Prairie grilles, {panels} panels", rate * panels, factor=door))
            if line["grilles"].get("non_standard"):
                comps.append(Component(f"Non-standard grille pattern, {panels} panels",
                                       pcfg["grille_non_standard_per_panel"] * panels, factor=door))
    if size["transom"]:
        joint = pcfg["transom_joint_in"] / 2
        ccfg = cfg["engine"]["colour"]
        pct = ccfg["in_out_pct"] if black_in_out else ccfg["exterior_pct"] if colour else 0
        sub = _patio_lite_components("transom", width, size["transom"] - joint, 0.0,
                                     line.get("transom_glazing") or gl, pct, cfg, warnings)
        for c in sub:
            c.label = f"transom: {c.label}"
        comps += sub
        lf = billed_inches(width, cfg) / 12.0
        comps.append(Component(f"Steel mullion between door and transom {lf:.2f} lf",
                               lf * pcfg["transom_mullion_lf"]))
    comps += _patio_paint(line, r, door, cfg, warnings, name)
    mulled = line.get("mulled_frame")
    if mulled:
        # Mulled beside a WC-550 sidelite (priced as its own line): a steel
        # mullion the door's height, and the trim round the whole frame
        # (Cantor 125401086 item 5: 96 in -> 8 lf x 30; 4 1/2" jamb 34.33 lf).
        if size["transom"]:
            raise CatalogError(f"{name}: a door with both a transom and a mulled sidelite is not priced here")
        lf = billed_inches(size["door_height"], cfg) / 12.0
        comps.append(Component(f"Steel mullion between door and sidelite {lf:.2f} lf",
                               lf * pcfg["transom_mullion_lf"]))
        comps += _patio_accessories(line, float(mulled["width"]), float(mulled["height"]), bool(colour), cfg,
                                    all_round=True)
    else:
        comps += _patio_accessories(line, width, height, bool(colour), cfg, all_round=bool(size["transom"]))
    return comps


def _patio_paint(line: dict, r: dict, door: float, cfg: dict, warnings: list[str],
                 name: str) -> list[Component]:
    """Custom paint on a sliding door: the price book's exterior table (p.17)."""
    if not any(line.get(k) for k in PAINT_FLAGS):
        return []
    pc = cfg["engine"]["custom_paint"]
    comps: list[Component] = []
    if line.get("custom_paint_interior"):
        warnings.append(f"{name}: Window City paints patio doors on the outside only; interior paint left off")
    if line.get("custom_paint_exterior"):
        panels, nominal = int(r["panels"]), int(r["nominal_size_ft"])
        row = next((p for p in pc["patio_door_exterior"]
                    if p["panels"] == panels and nominal <= p["up_to_ft"]), None)
        if row is None:
            warnings.append(f"{name}: no painted-door price for a {panels}-panel {nominal}' door; add it by hand")
        else:
            comps.append(Component(f"Custom painted exterior ({row['up_to_ft']}' {panels}-panel door, "
                                   "includes the screen frame)", row["list"], factor=door))
    comps += _painted_brickmould(line, name, cfg, warnings)
    if comps:
        warnings.append(Advisory(
            f"{name}: custom paint on a patio door is the price book's (p.17); Cantor would not take the "
            "window paint codes on a door, so confirm the price with Window City"))
    return comps


def price_patio_swing(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    kind = line.get("kind", "single")
    w, h = float(line["width"]), float(line["height"])
    r = catalog.swing_row(kind, w, h)
    comps = [Component(f"{r.get('height_band') or ''} {kind} swing door "
                       f"{w:g}x{h:g} white tempered".strip(), r["white_base"])]
    gl = line.get("glazing") or {}
    if gl.get("loe180") and gl.get("i89"):
        comps.append(Component("LoE 180 with i89", r["loe180_i89"]))
    elif gl.get("loe180"):
        comps.append(Component("LoE 180", r["loe180"]))
    if gl.get("gas"):
        if GAS_KEYS.get(str(gl["gas"]).lower()) != "argon":
            raise CatalogError(f"{kind} swing door: only argon gas is priced "
                               f"(requested {gl['gas']!r})")
        comps.append(Component("Argon", r["argon"]))
    if gl.get("triple"):
        comps.append(Component("Triple pane tempered", r["triple_tempered_upcharge"]))
    colour = str(line.get("colour_ext") or "white").lower()
    black_in_out = interior_matches(line)
    if colour not in ("", "white"):
        if black_in_out:
            if colour != "black":
                raise CatalogError(f"{kind} swing door: {colour} in/out is not offered; "
                                   "only black in / black out")
            group = "Black in/out"
        elif colour in ("black", "dark bronze", "charcoal"):
            group = "Dark Bronze, Black, Charcoal"
        elif colour in ("sandalwood", "sandstone"):
            group = "Sandalwood & Sandstone"
        else:
            raise CatalogError(f"{kind} swing door: no capstock price group "
                               f"for colour {colour!r}")
        comps.append(Component(f"Capstock colour ({'black in/out' if black_in_out else colour})",
                               catalog.swing_colour_add(kind, group, h)))
    comps += _patio_accessories(line, w, h, colour not in ("", "white"), cfg)
    return comps


BAY_ANGLES = {"bay": (30, 45), "bow": (10, 15)}


def bay_lites(line: dict) -> list[dict]:
    """The window lines that make up a bay or bow.

    A layout-first bay (``layout`` + ``width`` + ``height`` + ``series``) is
    resolved exactly like a unit: one lite per section, its product from the
    series. Older saved bays list their ``lites`` directly.
    """
    if line.get("layout"):
        resolved, section_lines = _unit_sections(line)
        if len(section_lines) < 3 or len(section_lines) > 6:
            raise CatalogError("a bay or bow has 3 to 6 lites")
        if any(abs(sec.height - resolved.height) > layout.EPS for sec in resolved.sections):
            raise CatalogError("bay and bow lites sit side by side; split the bay across, not top to bottom")
        return section_lines
    return [_merged(line.get("defaults", {}), lite) for lite in line["lites"]]


def _bay_brickmould(line: dict, lites: list[dict]) -> dict | None:
    """The brickmould Window City puts round an assembled bay with no head & seat.

    Cantor bills it by the foot round the bay's frame (125401186 item 8: 26.67 ft
    on a 94 1/4 x 60 bay; 125401188 item 1: 31 ft on 114 3/4 x 64 3/8).
    """
    if line.get("head_seat") or not line.get("welded_brickmould_lites") or not line.get("layout"):
        return None
    heritage = any(_is_heritage_frame(lite.get("style")) for lite in lites)
    return {"kind": "brickmould", "name": f'1" brickmould ({"heritage" if heritage else "classic"})'}


def _bay_lite_outers(resolved: layout.Resolved, bm_width: float) -> list[tuple[float, float]]:
    """The size each bay or bow lite is billed on.

    A lite's frame is its division less 0.025" for each coupler beside it (the
    frame sizes printed on the orders). The brickmould round a bay is shared
    out equally, not in proportion as on a flat mulled unit: every lite is
    2 x brickmould / lites wider and 2 x brickmould taller. Cantor, Dec 2026:
    125400811 item 14 bills its 41 1/8" centre lite 42 wide (in proportion it
    would be 44), and 125401188 item 1 its 65 1/2" centre 68.
    """
    n = len(resolved.sections)
    out = []
    for s in resolved.sections:
        joints = sum(1 for edge in (s.x, s.x + s.width)
                     if any(l.orient == "v" and abs(l.pos - edge) < 0.05 for l in resolved.lines))
        out.append((s.width - JOINT_IN * joints + 2 * bm_width / n, s.height + 2 * bm_width))
    return out


def price_bay_bow(line: dict, cfg: dict, warnings: list[str]) -> list[Component]:
    bb = catalog.baybow()
    bcfg = cfg["engine"].get("baybow", {})
    comps: list[Component] = []
    lites = bay_lites(line)
    bay_bm = _bay_brickmould(line, lites)
    outers: list[tuple[float, float] | None] = [None] * len(lites)
    if line.get("layout"):
        resolved = layout.resolve(line["layout"], float(line["width"]), float(line["height"]))
        outers = _bay_lite_outers(resolved, _brickmould_width([bay_bm]) if bay_bm else 0.0)
    for i, (lite, outer) in enumerate(zip(lites, outers), 1):
        sub = price_window(lite, cfg, warnings, in_combination=True, billed_outer=outer)
        for c in sub:
            c.label = f"lite {i}: {c.label}"
        comps += sub
    hs = line.get("head_seat")
    if hs:
        row = next((r for r in bb["head_seat_plywood"] if r["size"] == hs), None)
        if row is None:
            raise CatalogError(f"head_seat must be one of "
                               f"{[r['size'] for r in bb['head_seat_plywood']]}")
        comps.append(Component(f"Plywood head & seat ({hs})", row["standard_plywood"]))
        if line.get("insulated"):
            # Cantor bills the insulated add at full list (125400816 and
            # 125400817: 370 on the 8-10 ft size, outside the 23% discount).
            comps.append(Component("Insulated head & seat add", row["insulated_add"], "undiscounted"))
    elif line.get("welded_brickmould_lites") or line.get("assembled"):
        # "Mulled elements assembled": Cantor charges it on every bay or bow
        # assembled without a head & seat, brickmould or not (3 lites 350,
        # 4 lites 400, 5 lites 450; Dec 2026). Without it the lites come
        # loose, joined by their couplers only (125401103).
        n = len(lites) if line.get("layout") else int(line.get("welded_brickmould_lites") or len(lites))
        row = next((r for r in bb["brickmould_no_head_seat"] if r["lites"] == n), None)
        if row is None:
            raise CatalogError("an assembled bay or bow has 3 to 6 lites")
        assembled = (bcfg.get("assembled_no_head_seat_list") or {}).get(str(n))
        if assembled is None:
            assembled = row["price"]
            warnings.append(f"Bay/bow: the {n}-lite assembly is the price book's ${row['price']:.0f}; "
                            "Cantor was checked on 3, 4 and 5 lites only; confirm with Window City")
        comps.append(Component(f"Mulled elements assembled, {n} lite, no head/seat", assembled))
    if line.get("cable_support"):
        comps.append(Component("Grip-Tite cable support", bb["cable_support"]["price"]))
    lf = line.get("coupler_lineal_ft")
    if lf is None and line.get("layout"):
        # Bay 30/45 and bow 10/15 couplers: the book's 3.00/lf on (lites + 1)
        # lengths of the billed height, bays and bows alike (Cantor, Dec 2026:
        # bay3 64" -> 64.00, bay5 66" -> 99.00, bow4 44" -> 55.00, bow5 60" -> 90.00).
        lf = round((len(lites) + 1) * billed_inches(float(line["height"]), cfg) / 12.0, 2)
    if lf:
        style = str(line.get("style") or "bay").lower()
        angle = line.get("angle") or BAY_ANGLES.get(style, BAY_ANGLES["bay"])[0]
        rate = bcfg.get("coupler_rate_lf", bb["angled_coupler_lineal"]["price_lf"])
        label = f"{style.title()} {angle}° couplers {lf:g} lf @ {rate:.2f}"
        amount = lf * rate
        if str(line.get("colour_int") or "white").strip().lower() not in ("", "white"):
            # Black in / black out couplers are 20% more (125400816, 125400817,
            # 125401173), with or without head & seat, in either frame depth.
            factor = bcfg.get("coupler_coloured_interior_factor", 1.0)
            amount *= factor
            label += f" x{factor:g} coloured interior"
        comps.append(Component(label, amount))
    if line.get("steel") and line.get("layout"):
        # Steel in the joints is an option a bay is ordered with (125400770:
        # two 1" EP-155 pieces the billed height, 22.00/lf), never automatic.
        joints = len(lites) - 1
        v_lf = joints * billed_inches(float(line["height"]), cfg) / 12.0
        comps.append(Component(f"1\" vertical reinforcement mullion {v_lf:.2f} lf",
                               v_lf * catalog.mullion_lf_price("vertical")))
        if any(_is_heritage_frame(lite.get("style")) for lite in lites):
            comps.append(Component(f"Heritage 4 1/2\" mullion profile x{joints}",
                                   cfg["engine"]["mullion"]["heritage_vertical_each"] * joints))
    accessories = line.get("accessories") or []
    if hs and any(a.get("kind") == "wood_jamb" for a in accessories):
        # The plywood head & seat comes with its own 5 7/8" jamb: Cantor bills
        # no wood jamb on a head & seat bay (125400770, 125400816, 125400817).
        accessories = [a for a in accessories if a.get("kind") != "wood_jamb"]
        warnings.append(Advisory("Bay/bow: the plywood head & seat has its own 5 7/8\" jamb, "
                                 "so the wood jamb is not charged"))
    if any(a.get("kind") == "brickmould" for a in accessories):
        raise CatalogError("bay/bow brickmould is the welded option (no head & seat); "
                           "use welded_brickmould_lites instead of a brickmould accessory")
    if bay_bm:
        accessories = [bay_bm, *accessories]
    if accessories and line.get("layout"):
        comps += _assembly_accessories({**line, "accessories": accessories}, "",
                                       float(line["width"]), float(line["height"]), cfg)
    return comps


PRICERS = {
    "window": price_window,
    "combination": price_combination,
    "unit": price_unit,
    "patio_sliding": price_patio_sliding,
    "patio_swing": price_patio_swing,
    "patio_lite": price_patio_lite,
    "bay_bow": price_bay_bow,
}


def _install_each(line: dict, kind: str, cfg: dict) -> float:
    """$rate x sqft, minimum sqft per window (per lite on multi-lite lines).
    Frame dimensions in inches; brickmould does not change install area."""
    rate = cfg["install"].get("rate_per_sqft", 0)
    min_sqft = cfg["install"].get("min_sqft_per_window", 0)
    if not rate:
        return 0.0

    def unit(w, h):
        return max(float(w) * float(h) / 144.0, min_sqft)

    if kind in ("window", "patio_swing", "patio_lite"):
        sqft = unit(line["width"], line["height"])
    elif kind == "combination":
        sqft = sum(unit(l["width"], l["height"]) for l in line["lites"])
    elif kind == "bay_bow":
        sqft = sum(unit(l["width"], l["height"]) for l in bay_lites(line))
    elif kind == "unit":
        resolved = layout.resolve(line.get("layout"), float(line["width"]), float(line["height"]))
        sqft = sum(unit(sec.width, sec.height) for sec in resolved.sections)
    elif kind == "patio_sliding":
        size = patio_size(line, cfg)
        sqft = unit(size["width"], size["height"])
    else:
        sqft = min_sqft
    return round(rate * sqft, 2)


# Names and quantity: a custom price is per window, whatever room it is for.
_NOT_PRICED = frozenset({"custom_quote", "qty", "location", "room", "label", "description", "notes", "note", "id"})


def _plain(value: Any) -> Any:
    """JSON-stable form: whole floats as ints, no empty values, keys sorted by json.dumps."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def custom_quote_key(line: dict) -> str:
    """Which window a custom price was given for: the line less its price, quantity and names.

    Any change to size, glass, colour or trim gives another key, so the price no longer applies."""
    kept = _plain({k: v for k, v in line.items() if k not in _NOT_PRICED})
    return hashlib.sha256(json.dumps(kept, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]


def _custom_price(line: dict, raw_line: dict, comps: list[Component], fresh: list[str], cfg: dict
                  ) -> tuple[list[Component], list[str], dict]:
    """A size Window City makes only on request: their price on the line (custom_quote), or the book price held."""
    key = custom_quote_key(raw_line)
    book = round(sum(c.dealer(cfg) for c in comps), 2)
    info: dict = {"needed": True, "key": key, "book_dealer_each": book}
    quoted = line.get("custom_quote") if isinstance(line.get("custom_quote"), dict) else {}
    try:
        dealer = round(float(quoted.get("dealer") or 0), 2)
    except (TypeError, ValueError):
        dealer = 0.0
    if dealer <= 0:
        return comps, fresh, info
    if quoted.get("key") != key:
        info["stale"] = True
        return comps, [CustomQuote(f"{m}; the price on the line was for another size, glass or colour, so ask again")
                       if isinstance(m, CustomQuote) else m for m in fresh], info
    ref = str(quoted.get("ref") or "").strip()
    named = f"Window City's custom quote{' ' + ref if ref else ''}"
    info.update({"priced": True, "dealer_each": dealer, "ref": ref})
    notes = [Advisory(f"{m.split(' — ')[0]} — priced from {named}: {dealer:,.2f} dealer each "
                      f"(book price {book:,.2f})") if isinstance(m, CustomQuote) else m for m in fresh]
    # Their price is the dealer cost as they quote it, already discounted.
    return [Component(f"{named} (book price {book:,.2f})", dealer, factor=1.0 / cfg["price_multiplier"])], notes, info


def price_quote(spec: dict, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config(spec.get("config_overrides"))
    warnings: list[str] = []
    out_lines = []
    for i, raw_line in enumerate(spec.get("lines", []), 1):
        line = _merged(spec.get("defaults", {}), raw_line)
        kind = line.get("type", "window")
        if kind not in PRICERS:
            raise CatalogError(f"line {i}: unknown type {kind!r}")
        start = len(warnings)
        comps = PRICERS[kind](line, cfg, warnings)
        custom: dict = {}
        if any(isinstance(m, CustomQuote) for m in warnings[start:]):
            comps, warnings[start:], custom = _custom_price(line, raw_line, comps, warnings[start:], cfg)
        if kind in ("bay_bow", "patio_lite", "patio_swing") and any(line.get(k) for k in PAINT_FLAGS):
            warnings.append(f"line {i}: custom paint on a {kind.replace('_', ' ')} has no price here; "
                            "add it by hand")
        qty = int(line.get("qty", 1))
        list_each = round(sum(c.amount for c in comps), 2)
        dealer_each = round(sum(c.dealer(cfg) for c in comps), 2)
        install_each = _install_each(line, kind, cfg)
        details: dict = {}
        if kind in ("unit", "bay_bow") and (kind == "unit" or line.get("layout")):
            details = {"unit": unit_details(line)}
        elif kind == "window":
            details = {"energy": catalog.energy_rating(
                catalog.style(line["style"])["code"], line.get("glazing"), line.get("grilles"))}
        out_lines.append({
            **details,
            **({"custom_quote": custom} if custom else {}),
            "line": i, "type": kind, "qty": qty,
            "components": [{"label": c.label, "list": c.amount,
                            "dealer": c.dealer(cfg),
                            "discount_key": c.discount_key} for c in comps],
            "list_each": list_each, "dealer_each": dealer_each,
            "install_each": install_each,
            "list_total": round(list_each * qty, 2),
            "dealer_total": round(dealer_each * qty, 2),
            "install_total": round(install_each * qty, 2),
        })
    list_total = round(sum(l["list_total"] for l in out_lines), 2)
    dealer_total = round(sum(l["dealer_total"] for l in out_lines), 2)
    install_total = round(sum(l["install_total"] for l in out_lines), 2)
    sell = round((dealer_total + install_total) * (1 + cfg["markup"]), 2)
    total = round(sell * (1 + cfg["hst"]), 2)
    return {
        "config": {k: cfg[k] for k in
                   ("discount", "price_multiplier", "markup", "hst",
                    "item_discounts", "install", "engine")},
        "lines": out_lines,
        "warnings": warnings,
        "totals": {
            "list": list_total,
            "dealer_cost": dealer_total,
            "install": install_total,
            "sell_before_tax": sell,
            "hst": round(sell * cfg["hst"], 2),
            "customer_total": total,
        },
    }


def render_text(q: dict) -> str:
    L = []
    for l in q["lines"]:
        L.append(f"— line {l['line']} ({l['type']}, qty {l['qty']}) "
                 f"list ${l['list_each']:,.2f} / dealer ${l['dealer_each']:,.2f} each")
        for c in l["components"]:
            tag = f"  [{c['discount_key']}]" if c["discount_key"] else ""
            L.append(f"    {c['label']:<62} {c['list']:>10,.2f}{tag}")
    t = q["totals"]
    L += [
        "",
        f"{'List total':<30} ${t['list']:>12,.2f}",
        f"{'Dealer cost':<30} ${t['dealer_cost']:>12,.2f}",
        f"{'Installation':<30} ${t['install']:>12,.2f}",
        f"{'Sell (before tax)':<30} ${t['sell_before_tax']:>12,.2f}",
        f"{'HST':<30} ${t['hst']:>12,.2f}",
        f"{'CUSTOMER TOTAL':<30} ${t['customer_total']:>12,.2f}",
    ]
    if q["warnings"]:
        L += ["", "WARNINGS:"] + [f"  ! {w}" for w in q["warnings"]]
    return "\n".join(L)
