"""Natural Resources Canada's ENERGY STAR listings for Window City windows.

``data/energy_nrcan.json`` is NRCan's searchable product list as it stood on its
``checked`` date: every Window City window certified ENERGY STAR, with its ER,
U-factor, NRCan reference and the date the listing ends. Window City's model
numbers spell out the frame and the glass (``WC-100-180ESC-ARG-I89`` is a
Classic casement in LoE 180 + i89 with argon), so each listing decodes to the
estimator's style code, glass package and grilles. A rating the estimator shows
is only called ENERGY STAR when a current listing confirms it.
"""
from __future__ import annotations

import re
from datetime import date

from services.windowcity import catalog

# NRCan glass code (the model number between the style and any "-GRL") -> the
# estimator's glass package. ESC/plain = LoE on that pane, CLR/CCL/CCl = clear,
# ARG/ARG97 = argon, ARG90/KRY5 (ARG/KRY, ARGKRY) = 90% argon / 5% krypton,
# Cl3/0.030PVB/i89 and i89-LAMI = a laminated inside pane with i89.
GLASS_CODES = {
    "180ESC-ARG-CLR": "double_loe180_argon",
    "180ESC-ARG97-CCl": "double_loe180_argon",
    "180ESC-ARG-I89": "double_loe180_i89_argon",
    "180ESC-ARG97-i89": "double_loe180_i89_argon",
    "180ESC-ARG90/KRY5-I89": "double_loe180_i89_90_5",
    "180ESC-ARG/KRY-I89": "double_loe180_i89_90_5",
    "272-arg97-i89": "double_loe272_i89_argon",
    "180-ARG90/KRY5-Cl3/0.030PVB/i89-3-KS": "double_loe180_lami_i89_90_5",
    "180-ARGKRY-i89-LAMI": "double_loe180_lami_i89_90_5",
    "180-ARGKRYHC401--i89-LAMI": "double_loe180_lami_i89_90_5",
    "272-ARG90/KRY5-Cl3/0.030PVB/i89-3-KS": "double_loe272_lami_i89_90_5",
    "180ESC-ARG-CLR-ARG-180ESC": "triple_2loe180_argon",
    "180ESC-ARG97-CCl-ARG97-180ESC": "triple_2loe180_argon",
    "180-ARG90/KRY5-CCL-ARG90/KRY5-180-KS": "triple_2loe180_90_5",
    "180-ARG/KRY-CCL-ARG/KRY-180-KS": "triple_2loe180_90_5",
    "272-ARG90/KRY5-CCL-ARG90/KRY5-272-KS": "triple_2loe272_90_5",
    "272-ARG/KRY-CCL-ARG/KRY-272-KS": "triple_2loe272_90_5",
    "366-ARG90/KRY5-CCL-ARG90/KRY5-366-KS": "triple_2loe366_90_5",
    "366-ARG/KRY-CCL-ARG/KRY-366-KS": "triple_2loe366_90_5",
    "180ESC-ARG-CLR-ARG-I89": "triple_loe180_clear_i89_argon",
    # Triples with LoE on two panes plus i89 or a laminated i89 pane. Cantor
    # bills one LoE pane when the inside pane is i89 or laminated, so the
    # estimator's triple + i89 is the clear-centre make-up above, not these.
    "180ESC-ARG97-180ESC-ARG-I89": "triple_2loe180_i89_argon",
    "180ESC-ARG-180ESC-ARG-I89": "triple_2loe180_i89_argon",
    "180ESC-ARG97-180ESC-ARG97-i89": "triple_2loe180_i89_argon",
    "180ESC-ARG90/KRY5-180ESC-ARG90/KRY5-I89": "triple_2loe180_i89_90_5",
    "180ESC-ARG/KRY-180ESC-ARG/KRY-I89": "triple_2loe180_i89_90_5",
    "180ESC-ARG48/KRY47-180ESC-ARG48/KRY47-i89": "triple_2loe180_i89_48_47",
    "180-ARG90/KRY5-180-ARG90/KRY5-Cl3/0.030PVB/i89-3-KS": "triple_2loe180_lami_i89_90_5",
    "180-ARGKRY-180-ARGKRY-i89-LAMI": "triple_2loe180_lami_i89_90_5",
    "272-ARG90/KRY5-272-ARG90/KRY5-Cl3/0.030PVB/i89-3-KS": "triple_2loe272_lami_i89_90_5",
}
# Model numbers that name no glass package NRCan's other listings use.
UNDECODED = ("HC-476-180ESC-ARG-CLR-180ESC-I89-GRL",)

# "WC-100-180ESC-ARG-I89-GRL", "WC325-SSLO-180ESC-ARG97-i89-SSLO", "HC76-FC-180-ARGKRY-i89-LAMI, ks-GRL"
_MODEL = re.compile(r"^(WC|HC)-?(\d{2,3})-(?:CAS-|FC-|SST-|SSLO-|DSLO-)?(.*?)(?:-SSLO|-SS)?(?:, ks)?(-GRL)?$")
_PREFIX = re.compile(r"^((?:WC|HC)-\d{3})-")
# A listing within this many days of its delisting date is flagged for the rep.
EXPIRING_DAYS = 365
_index_cache: dict[int, dict] = {}


def data() -> dict:
    return catalog.load("energy_nrcan")


def _product_line(verification_ref: str) -> str:
    """'KCPL-00126-0006-0002.0' -> '0006', Keystone's number for the product line."""
    parts = verification_ref.split("-")
    return parts[2] if len(parts) > 2 else ""


def _line_styles(listings: list[dict]) -> dict[str, str]:
    """Keystone product line -> style code, from the listings whose model starts with one."""
    styles: dict[str, str] = {}
    for row in listings:
        m = _PREFIX.match(row["model"])
        if m:
            styles.setdefault(_product_line(row["verification_ref"]), m.group(1))
    return styles


def parse_model(model: str, verification_ref: str = "", line_styles: dict[str, str] | None = None
                ) -> tuple[str | None, str | None, bool]:
    """(style code, glass package, grilles) a Window City model number names.

    Model numbers without the usual "WC-100-" prefix ("HC76-FC-...") take their
    style from the Keystone product line in the verification reference, which
    the other listings tie to a style code (0019 is HC-476).
    """
    m = _MODEL.match(model)
    if not m:
        return None, None, False
    styles = line_styles if line_styles is not None else _line_styles(data()["listings"])
    style = styles.get(_product_line(verification_ref)) or f"{m.group(1)}-{int(m.group(2)):03d}"
    return style, GLASS_CODES.get(m.group(3)), bool(m.group(4))


def _index() -> dict[tuple[str, str, bool], dict]:
    doc = data()
    key = id(doc)
    if key not in _index_cache:
        styles = _line_styles(doc["listings"])
        index: dict[tuple[str, str, bool], dict] = {}
        for row in doc["listings"]:
            style, package, grilles = parse_model(row["model"], row["verification_ref"], styles)
            if style and package:
                index[(style, package, grilles)] = row
        _index_cache.clear()
        _index_cache[key] = index
    return _index_cache[key]


def listing(style_code: str, package: str, grilles: bool = False) -> dict | None:
    """NRCan's listing for a style in a glass package, with or without grilles, or None."""
    return _index().get((style_code, package, bool(grilles)))


def level(row: dict) -> str:
    """Every listing is ENERGY STAR; NRCan marks the Most Efficient ones."""
    return "most_efficient" if row["most_efficient"] else "qualified"


def u_ip(u_si: float) -> float:
    """W/m2K -> Btu/h.ft2.F, to two places as Window City prints it."""
    return round(u_si * 0.17611, 2)


def _today() -> date:
    return date.today()


def confirmation(row: dict, today: date | None = None) -> dict:
    """What a rep needs to cite the listing: reference, model, link and how long it lasts."""
    doc = data()
    today = today or _today()
    ends = date.fromisoformat(row["delisting"])
    status = ("delisted" if today > ends
              else "expiring" if (ends - today).days <= EXPIRING_DAYS else "listed")
    return {
        "ref": row["nrcan_ref"], "model": row["model"], "er": row["er"], "u_si": row["u_si"],
        "energy_star": level(row), "listed_until": row["delisting"], "status": status,
        "url": doc["details_url"].format(id=row["id"]), "checked": doc["checked"],
    }


__all__ = ["GLASS_CODES", "UNDECODED", "EXPIRING_DAYS", "data", "parse_model", "listing", "level", "u_ip",
           "confirmation"]
