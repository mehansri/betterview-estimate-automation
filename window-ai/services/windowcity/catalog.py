"""Lookups over data/. Raises rather than guessing: a failed lookup is a
spec problem the caller must surface, never a silent zero.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"

_cache: dict[str, dict] = {}


def load(name: str) -> dict:
    from services.price_books import load_override

    override = load_override(f"windowcity/{name}")
    if override is not None:
        return override
    if name not in _cache:
        with open(DATA / f"{name}.json", encoding="utf-8") as f:
            _cache[name] = json.load(f)
    return _cache[name]


class CatalogError(LookupError):
    pass


# ------------------------------------------------------------------ windows
OPTION_COLUMNS = ["loe180", "loe180_i89", "argon", "argon_krypton_5050",
                  "krypton", "triple_pane_upcharge", "tri_pane_lami",
                  "frost_or_tint"]


def styles() -> list[dict]:
    return load("windows")["styles"]


def style(code_or_name: str) -> dict:
    q = code_or_name.strip().upper().replace(" ", "-")
    cands = [s for s in styles() if s["code"] == q]
    if not cands:  # try name search ('classic casement', 'double slider tilt')
        words = code_or_name.lower().split()
        cands = [s for s in styles()
                 if all(w in (s["collection"] + " " + s["name"]).lower().replace("_", " ")
                        for w in words)]
    if len(cands) == 1:
        return cands[0]
    if not cands:
        raise CatalogError(f"no window style matches {code_or_name!r}; "
                           f"known codes: {[s['code'] for s in styles()]}")
    raise CatalogError(f"{code_or_name!r} is ambiguous: "
                       f"{[(s['code'], s['collection'], s['name']) for s in cands]}")


def tier_for(style_row: dict, sqft: float) -> tuple[dict, dict | None]:
    """Return (tier_row, over12_row_or_None). Billing area below 6 sqft uses
    the 'up to 6' tier (minimum charge, book 15)."""
    tiers = style_row["tiers"]
    over12 = tiers[-1]
    if sqft > 12:
        return tiers[-2], over12  # price = 11-12 tier + rate x (sqft - 12)
    for t in tiers[:-1]:
        if sqft <= t["max_sqft"]:
            return t, None
    raise CatalogError(f"no tier for {sqft} sqft in {style_row['code']}")


def colour_pct(style_row: dict, colour: str, interior_too: bool = False) -> float:
    """Percent adder for an exterior capstock colour (0 for white)."""
    c = colour.strip().lower()
    if c in ("", "white"):
        return 0.0
    for cu in style_row["colour_upcharges"]:
        if interior_too != cu.get("interior_and_exterior", False):
            continue
        # Cantor names may extend the book's ('Jet Black' vs 'Black'), so
        # match on containment in either direction
        if any(c == kl or c in kl or kl in c
               for kl in (k.lower() for k in cu["colours"])):
            return cu["pct"] / 100.0
    raise CatalogError(
        f"colour {colour!r} (interior_too={interior_too}) not offered for "
        f"{style_row['code']}; page {style_row['source_page_pdf']} lists: "
        f"{style_row['colour_upcharges']}")


GRILLE_STYLES = {
    # order-checklist / UI name -> (book style, default size)
    "colonial": ("colonial flat bar", '5/8" x 1/4"'),
    "georgian": ("georgian", '11/16" x 1/4"'),
    "pencil": ("pencil", '5/16"'),
    "sdl heritage": ("simulated (heritage)", '3/4" x 1/4"'),
    "sdl classic": ("simulated (classic)", '1 1/4" x 1/4"'),
}


# The low-e coating and the tinted or patterned glass a glazing selection orders.
GLASS_COATINGS = {"loe180": "LoE 180", "loe272": "LoE 272 (sun control)",
                  "neat": "LoE 180 Neat", "loe366": "LoE 366"}
GLASS_TINTS = {"grey": "Grey tint", "bronze": "Bronze tint", "frosted": "Frosted glass",
               "glue_chip": "Glue chip glass", "sandblasted": "Sandblasted glass", "delta": "Delta glass",
               "black_painted": "Black painted glass (dummy window)"}


def glass_coating(glazing: dict | None) -> str:
    """The low-e coating ordered: "loe180" unless the glazing names another."""
    value = str((glazing or {}).get("coating") or "loe180").strip().lower()
    if value not in GLASS_COATINGS:
        raise CatalogError(f"unknown low-e coating {value!r}; use one of {sorted(GLASS_COATINGS)}")
    if value not in ("loe180", "neat") and (glazing or {}).get("i89"):
        raise CatalogError("i89 is only made with the LoE 180 coating")
    return value


def glass_tint(glazing: dict | None) -> str:
    """Which tint (or frosted glass) ``frost_tint`` is, "" when it isn't recorded."""
    value = str((glazing or {}).get("tint") or "").strip().lower()
    if not value or not (glazing or {}).get("frost_tint"):
        return ""
    if value not in GLASS_TINTS:
        raise CatalogError(f"unknown glass tint {value!r}; use one of {sorted(GLASS_TINTS)}")
    return value


def tempered_sides(value) -> int:
    """How many panes of a window's glass are tempered: 0, 1, 2 or (triple) 3.

    Each pane is billed, so a bare yes is refused rather than guessed at.
    """
    if value is None or value is False or value in ("", 0, "0"):
        return 0
    if value is not True and str(value).strip() in ("1", "2", "3"):
        return int(str(value).strip())
    raise CatalogError(f"tempered glass must be 1 or 2 sides, not {value!r}")


def tempered_fits(glazing: dict, whole: dict | None = None) -> dict:
    """All three tempered panes of a triple become both sides when the glass is made double.

    ``whole`` is the window's own glass, for a section that only says what differs from it.
    """
    seen = {**(whole or {}), **glazing}
    if str(glazing.get("tempered")) == "3" and not (seen.get("triple") or seen.get("tri_pane_lami")):
        return {**glazing, "tempered": 2}
    return glazing


def grille_rate(style: str, colour: str = "white", size: str | None = None) -> tuple[float, str]:
    """List price per grille square (one pane of the grid), book p.24.

    Columns: white, pewter or black, two-tone (colour out / white in), solid brass.
    """
    key = str(style or "colonial").strip().lower()
    book_style, default_size = GRILLE_STYLES.get(key, (key, None))
    rows = [r for r in load("options")["grilles_flat"]["per_sq_unit"]
            if r["style"].lower() == book_style and (size or default_size) in (None, r["size"])]
    if not rows:
        raise CatalogError(f"no grille row for {style!r} {size or default_size or ''}".strip())
    row = rows[0]
    c = str(colour or "white").strip().lower()
    column = ("solid_brass" if "brass" in c else "two_tone_out_white_in" if "two" in c
              else "white" if c in ("", "white") else "pewter_or_black")
    value = row["values"][row["columns"].index(column)]
    m = re.match(r"\s*([\d.]+)", value)
    if not m and book_style.startswith("simulated") and column == "pewter_or_black":
        # SDL is not listed in black; Window City builds it (jj on orders), so
        # price it at the two-tone column rather than refuse the window.
        column = "two_tone_out_white_in"
        m = re.match(r"\s*([\d.]+)", row["values"][row["columns"].index(column)])
    if not m:
        raise CatalogError(f"{row['style']} {row['size']} grilles are not offered in {column.replace('_', ' ')}")
    return float(m.group(1)), f"{row['style']} {row['size']} {column.replace('_', ' ')}"


def style_adder(style_row: dict, name_frag: str) -> dict:
    f = name_frag.lower()
    for a in style_row["adders"]:
        if f in a["name"].lower():
            return a
    raise CatalogError(f"{style_row['code']} has no '{name_frag}' adder; "
                       f"available: {[a['name'] for a in style_row['adders']]}")


# -------------------------------------------------------------- accessories
def accessory(section: str, name_frag: str) -> dict:
    rows = [r for r in load("accessories")["rows"] if r["section"] == section]
    if not rows:
        raise CatalogError(f"unknown accessory section {section!r}")
    f = name_frag.lower()
    hits = [r for r in rows if f in r["name"].lower()]
    if len(hits) == 1:
        return hits[0]
    # A full row name can be a substring of another row ('2" brickmould
    # (heritage)' sits inside '1 1/2" brickmould (heritage)'); an exact name
    # still identifies one row.
    exact = [r for r in hits if r["name"].lower() == f]
    if len(exact) == 1:
        return exact[0]
    if not hits:
        raise CatalogError(f"no {section} row matches {name_frag!r}; "
                           f"available: {[r['name'] for r in rows]}")
    raise CatalogError(f"{name_frag!r} ambiguous in {section}: "
                       f"{[r['name'] for r in hits]}")


def wood_jamb_for_depth(depth_in: float) -> dict:
    """The wood-jamb row that prices a jamb of this depth.

    A printed depth uses its own row; any other depth uses the book's custom
    row for its range (up to 4 1/4", or over 4 1/4" to 7 1/2").
    """
    rows = [r for r in load("accessories")["rows"] if r["section"] == "wood_jamb"]
    import re
    for r in rows:
        m = re.match(r"([\d/ ]+)\"", r["name"])
        if m and not r["name"].lower().startswith("custom") and abs(inches(m.group(1) + '"') - depth_in) < 1e-6:
            return r
    if depth_in <= 0:
        raise CatalogError(f"wood jamb depth must be positive, got {depth_in!r}")
    frag = "up to 4 1/4" if depth_in <= 4.25 else ">4 1/4" if depth_in <= 7.5 else None
    if frag is None:
        raise CatalogError(f"no wood jamb row for a {depth_in:g}\" depth; custom depths go up to 7 1/2\"")
    return accessory("wood_jamb", frag)


def accessory_row(acc: dict) -> dict:
    """Resolve a line accessory: by name, or a wood jamb by its depth alone.

    A wood jamb whose name is not a printed row (the 4 1/2" patio door jamb)
    falls back to its depth.
    """
    depth = acc.get("depth_in")
    if acc.get("kind") == "wood_jamb" and not acc.get("name") and depth is not None:
        return wood_jamb_for_depth(float(depth))
    try:
        return accessory(acc["kind"], acc["name"])
    except CatalogError:
        if acc.get("kind") == "wood_jamb" and depth is not None:
            return wood_jamb_for_depth(float(depth))
        raise


def wood_jamb_depth(acc: dict) -> float | None:
    """A wood jamb's depth in inches, from ``depth_in`` or its row name."""
    import re
    if acc.get("depth_in") is not None:
        return float(acc["depth_in"])
    m = re.match(r"\s*(\d[\d/ ]*)(?:\"|$)", str(acc.get("name") or ""))
    try:
        return inches(m.group(1).strip() + '"') if m else None
    except CatalogError:
        return None


def mullion_lf_price(direction: str) -> float:
    """1\" vertical = 22/lf, 2\" horizontal = 30/lf (book 28). Both frame
    depths (3 1/4\" and 4 1/2\") carry the same lineal price."""
    rows = [r for r in load("accessories")["rows"]
            if r["section"] == "reinforcement_mullion"
            and direction.lower() in r["name"].lower()]
    if not rows:
        raise CatalogError(f"no {direction} reinforcement mullion rows")
    prices = {r["price_white_lf"] for r in rows}
    if len(prices) != 1:
        raise CatalogError(f"{direction} mullion prices differ by depth: {rows}")
    return prices.pop()


def mullion_rules() -> dict:
    return load("accessories")["mullion_reinforcement"]


# ------------------------------------------------------------------- shapes
def shape_charge(family: str, name_frag: str) -> dict:
    rows = load("shapes")[family]
    f = name_frag.lower()
    hits = [r for r in rows if f in r["name"].lower()]
    if len(hits) == 1:
        return hits[0]
    exact = [r for r in hits if r["name"].lower() == f]
    if len(exact) == 1:
        return exact[0]
    raise CatalogError(f"shape {name_frag!r} in {family}: "
                       f"{'ambiguous ' + str([r['name'] for r in hits]) if hits else 'not found'}")


# -------------------------------------------------------------- patio doors
def sliding_row(nominal_ft: int) -> dict:
    for r in load("patio_doors")["sliding"]["standard"]["rows"]:
        if r["nominal_size_ft"] == nominal_ft:
            return r
    raise CatalogError(f"WC-500 has no {nominal_ft}' standard size; "
                       "standard sizes are 5/6/8/10/12/16")


def swing_row(kind: str, width: float, height: float) -> dict:
    doors = load("patio_doors")["swing"][kind]
    for r in doors["rows"]:
        if inches(r["width_from"]) <= width <= inches(r["width_to"]) and \
           inches(r["height_from"]) <= height <= inches(r["height_to"]):
            return r
    raise CatalogError(f"{kind} swing door: no band for {width}x{height}; "
                       f"rows: {[r['raw'] for r in doors['rows']]}")


def swing_colour_add(kind: str, colour_group: str, height: float) -> float:
    adds = load("patio_doors")["swing"][kind]["colour_adders"]
    key = "height_to_84" if height <= 84 else "height_to_98"
    g = colour_group.lower()
    for a in adds:
        if g in a["group"].lower() or g in a["raw"].lower():
            return a[key]
    raise CatalogError(f"no swing colour group matching {colour_group!r}: "
                       f"{[a['raw'] for a in adds]}")


def door_lite_table(name_frag: str) -> dict:
    tabs = (load("patio_doors")["sliding"]["sidelites_transoms"]
            + load("patio_doors")["swing"]["sidelites_transoms"])
    f = name_frag.lower()
    for t in tabs:
        if f in (t.get("name", "") + " " + t.get("page_group", "")).lower():
            return t
    raise CatalogError(f"no door sidelite/transom table matches {name_frag!r}: "
                       f"{[(t.get('name'), t.get('page_group')) for t in tabs]}")


# ------------------------------------------------------------------ bay/bow
def baybow() -> dict:
    return load("baybow")


def inches(s: str) -> float:
    """Parse band strings like '38 1/4\"', '38 1⁄4\"', '21½\"'."""
    import re
    s = s.strip().rstrip('"”').replace("⁄", "/")
    for glyph, frac in (("½", " 1/2"), ("¼", " 1/4"), ("¾", " 3/4"),
                        ("⅛", " 1/8"), ("⅜", " 3/8"), ("⅝", " 5/8"), ("⅞", " 7/8")):
        s = s.replace(glyph, frac)
    m = re.fullmatch(r"(\d+)(?:\s+(\d+)/(\d+))?", s.strip())
    if not m:
        raise CatalogError(f"cannot parse inches: {s!r}")
    v = float(m.group(1))
    if m.group(2):
        v += int(m.group(2)) / int(m.group(3))
    return v


# ------------------------------------------------------------------- energy
_ENERGY_COATINGS = {"loe180": "loe180", "neat": "loe180", "loe272": "loe272", "loe366": "loe366"}
_ENERGY_GASES = {"argon": "argon", "90/5": "90_5", "50/50": "90_5", "argon_krypton_5050": "90_5"}


def energy_package(glazing: dict | None) -> str | None:
    """The glass package a glazing selection is rated as (data/energy.json, NRCan's listings), if any.

    Named like the packages: "double_loe180_i89_argon", "triple_2loe180_90_5".
    Neat (LoE 180+) rates the same as LoE 180. Cantor bills a triple with an
    i89 inside pane with LoE on the outside pane only, so it is the clear-centre
    triple NRCan lists for the Heritage fixed windows. A clear laminated pane
    (L30), a triple with a laminated pane, tints and blinds have no listing.
    """
    gl = glazing or {}
    if not gl.get("loe180") or gl.get("tri_pane_lami") or gl.get("frost_tint") or gl.get("blinds"):
        return None
    coat = _ENERGY_COATINGS.get(str(gl.get("coating") or "loe180").lower())
    gas = _ENERGY_GASES.get(str(gl.get("gas") or "").lower())
    if coat is None or gas is None:
        return None
    i89, laminated = bool(gl.get("i89")), bool(gl.get("laminated"))
    if gl.get("triple"):
        if laminated:
            return None
        return f"triple_{coat}_clear_i89_{gas}" if i89 else f"triple_2{coat}_{gas}"
    if laminated:
        return f"double_{coat}_lami_i89_{gas}" if i89 else None
    return f"double_{coat}_i89_{gas}" if i89 else f"double_{coat}_{gas}"


def energy_rating(style_code: str, glazing: dict | None, grilles: object = None) -> dict | None:
    """Certified ER / U-factor for a style + glass package, or None if not on file.

    The figures are Natural Resources Canada's listing for that model
    (data/energy_nrcan.json), and only a listing still current makes it
    ENERGY STAR; "nrcan" carries the reference and link for the rep. Without
    a listing, the Keystone line Window City prints on its orders
    (data/energy.json) still gives the ER and U-factor, but not ENERGY STAR.
    Grilles take 2-4 ER points off and are listed separately: a window with
    grilles uses the grilles listing, and has no rating when there is none.
    """
    from services.windowcity import nrcan

    package = energy_package(glazing)
    if package is None:
        return None
    energy = load("energy")
    labels = energy["packages"]
    row = next((r for r in energy["ratings"] if r["style"] == style_code and r["package"] == package), None)
    listed = nrcan.listing(style_code, package, bool(grilles))
    if listed is not None:
        confirmed = nrcan.confirmation(listed)
        rating = {"style": style_code, "package": package, "er": listed["er"], "u_si": listed["u_si"],
                  "u_ip": nrcan.u_ip(listed["u_si"]),
                  "energy_star": None if confirmed["status"] == "delisted" else confirmed["energy_star"],
                  **{k: row[k] for k in ("pg_class", "size_tested") if row and k in row},
                  **({"grilles": True} if grilles else {}), "nrcan": confirmed}
        return {**rating, "package_label": labels.get(package, package)}
    if row is None:
        return None
    rating = {k: v for k, v in row.items()
              if k not in ("with_grilles", "items", "orders", "source", "window_city_prints")}
    if grilles:
        with_grilles = row.get("with_grilles")
        if not with_grilles or with_grilles.get("er") is None:
            return None
        rating.update({k: v for k, v in with_grilles.items() if k != "window_city_prints"}, grilles=True)
    rating.update(energy_star=None, nrcan=None)
    return {**rating, "package_label": labels.get(package, package)}
