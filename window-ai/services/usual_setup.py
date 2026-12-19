"""The usual setup: what Better View quotes most, to start a new estimate from.

A new window used to start as a white Classic window with plain double glass and no brickmould,
whatever the company actually sells, so every estimate began with the same few changes. This looks
at the windows on past estimates and starts from the most common frame line, colours, glass and
trim instead.

Two sources, each window counted by its quantity:

* estimates built here (customer_estimates): exact specs, so every field counts;
* the imported history (estimates/windows, parsed from past estimate PDFs): it names the colour,
  the glass (panes, i89, gas), the brickmould and the jamb, but only the frame's material, not
  its line, so it doesn't count toward the frame line.

The glass is chosen as a whole (panes + i89 + gas), not field by field, so it is always a glass
that was sold. With too few windows on file the answer is the Good house package (Classic double
+ i89, ENERGY STAR) with brickmould and a primed 5 1/2" jamb, and says so.
"""
from __future__ import annotations

from collections import Counter
from functools import lru_cache
from typing import Any

from sqlalchemy.orm import Session

from db.models import CustomerEstimate, Estimate, Window
from services.windowcity import catalog, layout
from services.windowcity.catalog import CatalogError

MIN_WINDOWS = 20
COLOURS = ("white", "black", "dark bronze", "charcoal", "sandstone", "sandalwood", "jet black", "brown", "beige", "grey")
SERIES_LABELS = {key: row["label"].split(" (")[0] for key, row in layout.SERIES.items()}
DEFAULT_JAMB = '5 1/2"'

FALLBACK = {
    "unit_series": "classic", "colour_ext": "white", "colour_int": "white",
    "glazing": {"loe180": True, "i89": True, "triple": False, "gas": "argon"},
    "brickmould": True, "wood_jamb": True, "jamb_depth": DEFAULT_JAMB,
}


@lru_cache(maxsize=1)
def _jamb_depths() -> frozenset[str]:
    """The jamb depths the builder offers, by name ('5 1/2"')."""
    from services.windowcity.engine import _wood_jamb_payload

    return frozenset(row["name"] for row in _wood_jamb_payload(catalog.load("accessories"))["depths"])


def _series_of(spec: dict[str, Any]) -> str | None:
    if spec.get("type") == "unit":
        series = spec.get("series") or layout.DEFAULT_SERIES
        return series if series in layout.SERIES else None
    try:
        code = catalog.style(str(spec.get("style")))["code"]
    except (CatalogError, KeyError, TypeError):
        return None
    return next((key for key, row in layout.SERIES.items() if code in row["styles"].values()), None)


def _colour(value: Any) -> str | None:
    text = str(value or "").strip().lower()
    if text == "bronze":
        return "dark bronze"
    if text == "gray":
        return "grey"
    return text if text in COLOURS else None


def _gas(value: Any) -> str:
    text = str(value or "").lower().replace(" ", "")
    if "90/5" in text or ("argon" in text and "krypton" in text):
        return "90/5"
    if "krypton" in text:
        return "krypton"
    return "argon"


def _glass_key(triple: bool, i89: bool, gas: str) -> tuple[bool, bool, str]:
    """A glass as sold: panes, i89 and gas together."""
    return (triple, i89, gas)


class _Tally:
    def __init__(self) -> None:
        self.fields: dict[str, Counter] = {key: Counter() for key in
                                           ("unit_series", "colour_ext", "colour_int", "glazing", "brickmould",
                                            "wood_jamb", "jamb_depth")}
        self.windows = 0
        self.estimates: set[str] = set()

    def add(self, field: str, value: Any, qty: int) -> None:
        if value is not None:
            self.fields[field][value] += qty

    def top(self, field: str) -> tuple[Any, float] | None:
        counts = self.fields[field]
        total = sum(counts.values())
        if not total:
            return None
        value, count = counts.most_common(1)[0]
        return value, round(count / total, 2)


def _from_spec(tally: _Tally, spec: dict[str, Any], qty: int) -> None:
    tally.add("unit_series", _series_of(spec), qty)
    tally.add("colour_ext", _colour(spec.get("colour_ext")), qty)
    tally.add("colour_int", _colour(spec.get("colour_int") or "white"), qty)
    gl = spec.get("glazing") or {}
    if gl.get("loe180", True):
        triple = bool(gl.get("triple") or gl.get("tri_pane_lami"))
        tally.add("glazing", _glass_key(triple, bool(gl.get("i89")), _gas(gl.get("gas"))), qty)
    accessories = [acc for acc in spec.get("accessories") or [] if isinstance(acc, dict)]
    tally.add("brickmould", any(acc.get("kind") == "brickmould" for acc in accessories), qty)
    jamb = next((acc for acc in accessories if acc.get("kind") == "wood_jamb"), None)
    tally.add("wood_jamb", jamb is not None, qty)
    if jamb and str(jamb.get("name") or "") in _jamb_depths():
        tally.add("jamb_depth", str(jamb["name"]), qty)


def _from_history(tally: _Tally, row: Window) -> None:
    qty = max(int(row.quantity or 1), 1)
    tally.add("colour_ext", _colour(row.exterior_finish or row.color), qty)
    tally.add("colour_int", _colour(row.interior_finish) or "white", qty)
    triple = (row.glass_layers or 0) >= 3 or str(row.glass or "").lower() == "triple"
    tally.add("glazing", _glass_key(triple, "i89" in str(row.low_e or "").lower(), _gas(row.gas_fill)), qty)
    tally.add("brickmould", bool(row.brickmould), qty)
    tally.add("wood_jamb", bool(row.wood_jamb), qty)


def tally_setup(session: Session | None) -> _Tally:
    tally = _Tally()
    if session is None:
        return tally
    for est in session.query(CustomerEstimate).filter(CustomerEstimate.deleted_at.is_(None)).all():
        for line in est.windows or []:
            spec = (line or {}).get("spec") or {}
            if spec.get("type", "window") not in ("window", "unit"):
                continue
            qty = max(int(spec.get("qty") or 1), 1)
            _from_spec(tally, spec, qty)
            tally.windows += qty
            tally.estimates.add(f"c:{est.id}")
    for row in session.query(Window).join(Estimate, Window.estimate_id == Estimate.id).all():
        _from_history(tally, row)
        tally.windows += max(int(row.quantity or 1), 1)
        tally.estimates.add(f"h:{row.estimate_id}")
    return tally


def _glass_words(glazing: dict[str, Any]) -> str:
    panes = "triple" if glazing["triple"] else "double"
    gas = {"90/5": "argon-krypton", "krypton": "krypton"}.get(glazing["gas"], "argon")
    return f"{panes}{' + i89' if glazing['i89'] else ''}, {gas}"


def usual_setup(session: Session | None) -> dict[str, Any]:
    """The setup a new window starts from, what it is based on, and how common each part is (None: no database)."""
    tally = tally_setup(session)
    fallback = tally.windows < MIN_WINDOWS
    setup = {key: (dict(value) if isinstance(value, dict) else value) for key, value in FALLBACK.items()}
    shares: dict[str, float] = {}
    if not fallback:
        for field in ("unit_series", "colour_ext", "colour_int", "brickmould", "wood_jamb", "jamb_depth"):
            found = tally.top(field)
            if found:
                setup[field], shares[field] = found
        found = tally.top("glazing")
        if found:
            (triple, i89, gas), shares["glazing"] = found
            setup["glazing"] = {"loe180": True, "i89": i89, "triple": triple, "gas": gas}
    if setup["colour_int"] == "black" and setup["colour_ext"] not in ("black", "jet black"):
        setup["colour_int"] = "white"  # a black interior is only made with a black exterior
    parts = [SERIES_LABELS.get(setup["unit_series"], setup["unit_series"]),
             setup["colour_ext"] + ("" if setup["colour_int"] == "white" else f" / {setup['colour_int']} inside"),
             _glass_words(setup["glazing"]),
             "brickmould" if setup["brickmould"] else "no brickmould",
             f"{setup['jamb_depth']} jamb" if setup["wood_jamb"] else "no jamb"]
    return {
        "setup": setup,
        "summary": ", ".join(parts),
        "fallback": fallback,
        "based_on": {"windows": tally.windows, "estimates": len(tally.estimates)},
        "shares": shares,
    }
