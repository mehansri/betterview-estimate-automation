"""Does it fit? One answer, from the price book, for every window screen.

The screens used to check sizes four different ways (the customer walkthrough by the printed
ranges, the measure sheet by width/height pairs, the rep's configurator not at all until after
pricing), and some disagreed with the pricing itself: a picture window over 72" x 72" looked fine
but was held for Window City's custom price, and awnings the pricing takes to 54" x 48" were
greyed out. Here every answer comes from pricing the window (``engine.line_messages``), so a
screen can't offer what the quote then refuses, and the rules live in one place.

For one window (a quote line), ``fit`` says before anything is picked:

* the line as it is: fits, fits with a note, a custom quote, or doesn't fit, and why;
* the same for every other window type in its frame line, every glass, and the house packages;
* for anything that doesn't fit (or is a custom size), fixes: divisions that do fit (two
  casements, a casement under a fixed window ...) and the nearest size that's made.

Each answer carries its certified energy rating and whether it is ENERGY STAR, so a screen can
keep a window ENERGY STAR without pricing every choice itself.

Statuses: "fits"; "note" (made, with something to know: no warranty past a size, the factory's
OK); "custom" (made on request, priced by Window City later); "no" (refused or held: divide it,
change the size or pick another window). Reasons are worded for the customer (no maker names).
"""
from __future__ import annotations

import copy
import json
from typing import Any

from services.customer_estimates import friendly_reason
from services.windowcity import catalog, layout
from services.windowcity.catalog import CatalogError
from services.windowcity.engine import house_packages_payload, line_messages
from services.windowcity.insights import KEPT_GLASS, WINDOW_GLASS, _sections_fit
from services.windowcity.insights import energy as insights_energy
from services.windowcity.quote import Advisory, CustomQuote, load_config

STATUSES = ("fits", "note", "custom", "no")
RANK = {status: index for index, status in enumerate(STATUSES)}
USABLE = frozenset({"fits", "note"})
MAX_FIXES = 3
# A fixed window above a shortened casement is only offered when it is at least this tall.
MIN_TRANSOM_IN = 12.0
# "Make it W x H" is only a fix when the frame changes this little; past it, divide the opening.
NEAREST_REACH_IN = 6.0
# How a window type is named in a sentence: one of them, and two or more.
NAMES = {
    "casement": ("casement", "casements"), "awning": ("awning", "awnings"),
    "fixed": ("fixed window", "fixed windows"), "slim_fixed": ("slim fixed window", "slim fixed windows"),
    "single_slider": ("single slider", "single sliders"), "double_slider": ("double slider", "double sliders"),
    "single_hung": ("single hung window", "single hung windows"),
    "double_hung": ("double hung window", "double hung windows"),
}
# Sliders and hung windows are made in the Classic frame only (house packages, walkthrough).
CLASSIC_ONLY_OPS = ("single_slider", "double_slider", "single_hung", "double_hung")
OPERABLE = ("casement", "awning", "single_slider", "double_slider", "single_hung", "double_hung")


# ----------------------------------------------------------------------------- grading


class _Grader:
    """Grades lines through the price book, each distinct line once."""

    def __init__(self, cfg: dict[str, Any] | None = None) -> None:
        self.cfg = cfg or load_config()
        self._cache: dict[str, dict[str, Any]] = {}

    def __call__(self, spec: dict[str, Any]) -> dict[str, Any]:
        key = json.dumps(spec, sort_keys=True, default=str)
        if key not in self._cache:
            self._cache[key] = _grade(spec, self.cfg)
        return self._cache[key]


def _dedupe(items: list[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))


def _grade(spec: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    error, messages = line_messages(spec, cfg)
    if error:
        return {"status": "no", "reasons": [friendly_reason(error)], "notes": []}
    held = [str(m) for m in messages if not isinstance(m, (Advisory, CustomQuote))]
    custom = [str(m) for m in messages if isinstance(m, CustomQuote)]
    notes = _dedupe([friendly_reason(str(m)) for m in messages if isinstance(m, Advisory)])
    if held:
        return {"status": "no", "reasons": _dedupe([friendly_reason(m) for m in held]), "notes": notes}
    if custom:
        return {"status": "custom", "reasons": _dedupe([friendly_reason(m) for m in custom]), "notes": notes}
    return {"status": "note" if notes else "fits", "reasons": [], "notes": notes}


def energy(spec: dict[str, Any]) -> dict[str, Any]:
    """ER and ENERGY STAR for a line; ``rated`` is False when any part has no rating on file."""
    rating = insights_energy(spec)
    if rating is None:
        return {"rated": False, "energy_star": False, "most_efficient": False, "er": None, "summary": ""}
    return {
        "rated": True,
        "energy_star": rating["energy_star"] is not None,
        "most_efficient": rating["energy_star"] == "most_efficient",
        "er": rating["er_min"],
        "summary": rating["summary"],
    }


# ----------------------------------------------------------------------------- one window, other ways


def _series_of(spec: dict[str, Any]) -> str:
    if spec.get("type", "window") == "unit":
        return str(spec.get("series") or layout.DEFAULT_SERIES)
    code = _style_code(spec)
    for key, row in layout.SERIES.items():
        if code in row["styles"].values():
            return key
    return layout.DEFAULT_SERIES


def _style_code(spec: dict[str, Any]) -> str | None:
    try:
        return catalog.style(str(spec.get("style")))["code"] if spec.get("style") else None
    except CatalogError:
        return None


def leaf_op(spec: dict[str, Any]) -> str | None:
    """The window type of a one-section line, or None for a multi-section unit or anything else."""
    kind = spec.get("type", "window")
    if kind == "unit":
        node = spec.get("layout") or {}
        return node.get("op") if isinstance(node, dict) and node.get("op") in layout.OPERATIONS else None
    if kind == "window":
        code = _style_code(spec)
        for op, style_code in layout.SERIES[_series_of(spec)]["styles"].items():
            if style_code == code:
                return op
    return None


def _grilles(spec: dict[str, Any]) -> Any:
    """The one section's own grilles, carried onto each new section (the line's own ``grilles`` stay on the line)."""
    if spec.get("type", "window") == "unit":
        return (spec.get("layout") or {}).get("grilles")
    return None


def _node(op: str, hinge: str | None = None, grilles: Any = None) -> dict[str, Any]:
    hinges = layout.OPERATIONS[op]["hinges"]
    chosen = hinge if hinge in hinges else (hinges[0] if hinges else None)
    return {"op": op, **({"hinge": chosen} if chosen else {}), **({"grilles": copy.deepcopy(grilles)} if grilles else {})}


def _series_for(op: str, series: str) -> str:
    return series if op in layout.SERIES.get(series, {}).get("styles", {}) else "classic"


def as_op(spec: dict[str, Any], op: str, series: str | None = None) -> dict[str, Any]:
    """The same opening as a one-section window of another type (sliders and hungs stay Classic)."""
    series = _series_for(op, series or _series_of(spec))
    out = copy.deepcopy(spec)
    if spec.get("type", "window") == "unit":
        hinge = (spec.get("layout") or {}).get("hinge")
        out.pop("preset", None)  # a preset names the old layout
        out.update(series=series, layout=_node(op, hinge, _grilles(spec)))
    else:
        out["style"] = layout.SERIES[series]["styles"][op]
    return out


def _unit(spec: dict[str, Any], node: dict[str, Any], series: str) -> dict[str, Any]:
    keep = {k: copy.deepcopy(v) for k, v in spec.items() if k not in ("style", "layout", "type", "series", "preset")}
    return {**keep, "type": "unit", "series": series, "layout": node}


def _split(direction: str, sizes: list[Any], children: list[dict[str, Any]]) -> dict[str, Any]:
    return {"split": direction, "sizes": sizes, "children": children}


def _inches(value: float) -> str:
    from services.descriptions import _fraction

    return f'{_fraction(value)}"'


def _article(name: str) -> str:
    return ("an " if name[0] in "aeiou" else "a ") + name


# ----------------------------------------------------------------------------- fixes


def _printed_pairs(code: str, triple: bool) -> list[tuple[dict, dict]]:
    pairs: list[tuple[dict, dict]] = []
    for row in catalog.style(code).get("sizes") or []:
        ranges = row.get("ranges") or []
        if not ranges or (not triple) != (row.get("label") or "").lower().startswith("double"):
            continue
        pairs.extend(zip(ranges[0::2], ranges[1::2]))
    return pairs


def _tallest(op: str, series: str, glazing: dict[str, Any], cfg: dict[str, Any]) -> float | None:
    """The tallest one section of this type is made, by the book and Better View's own limits."""
    code = layout.SERIES[series]["styles"].get(op)
    if not code:
        return None
    triple = bool(glazing.get("triple") or glazing.get("tri_pane_lami"))
    heights = [rh["max"] for _, rh in _printed_pairs(code, triple)]
    if not heights:
        return None
    tallest = max(heights)
    engine = cfg.get("engine") or {}
    if op == "casement" and engine.get("casement_max_height_in"):
        tallest = min(tallest, float(engine["casement_max_height_in"]))
    rule = (engine.get("max_size_in") or {}).get(code)
    rule = rule if isinstance(rule, dict) else {"max": rule}
    if rule and rule.get("max") and rule["max"][1]:
        tallest = min(tallest, float(rule["max"][1]))
    return tallest


def divisions(spec: dict[str, Any], op: str, grade: _Grader) -> list[dict[str, Any]]:
    """Ways to divide the opening into sections that are made, the simplest first."""
    h = float(spec["height"])
    series = _series_for(op, _series_of(spec))
    g = _grilles(spec)
    one, many = NAMES[op]
    operable = op in OPERABLE
    candidates: list[tuple[str, dict[str, Any]]] = [
        (f"Two {many} side by side",
         _split("cols", ["*", "*"], [_node(op, "left", g), _node(op, "right", g)])),
    ]
    if operable:
        candidates.append((f"A fixed window beside {_article(one)}",
                           _split("cols", ["*", "*"], [_node("fixed", None, g), _node(op, "right", g)])))
    tallest = _tallest(op, series, spec.get("glazing") or {}, grade.cfg)
    if tallest and h - tallest >= MIN_TRANSOM_IN - layout.EPS:
        candidates.append((f"A {_inches(tallest)} {one} with a fixed window above",
                           _split("rows", ["*", tallest], [_node("fixed", None, g), _node(op, "left", g)])))
    candidates.append((f"Two {many} one above the other",
                       _split("rows", ["*", "*"], [_node(op, "left", g), _node(op, "left", g)])))
    if operable:
        candidates.append((f"{one.capitalize()}, fixed window, {one}",
                           _split("cols", ["*", "*", "*"], [_node(op, "left", g), _node("fixed", None, g),
                                                           _node(op, "right", g)])))
    else:
        candidates.append((f"Three {many} side by side",
                           _split("cols", ["*", "*", "*"], [_node(op, None, g)] * 3)))
    found = []
    for text, node in candidates:
        unit = _unit(spec, node, series)
        result = grade(unit)
        if result["status"] in USABLE:
            found.append({"kind": "divide", "label": text, "status": result["status"], "notes": result["notes"],
                          "sections": len(node["children"]), "spec": unit, "energy": energy(unit)})
    found.sort(key=lambda item: (RANK[item["status"]], item["sections"]))
    return found[:MAX_FIXES]


def nearest_size(spec: dict[str, Any], op: str, grade: _Grader) -> dict[str, Any] | None:
    """The closest size this window type is made in, if the opening is outside it."""
    w, h = float(spec["width"]), float(spec["height"])
    trial = as_op(spec, op) if leaf_op(spec) != op else spec
    series = _series_for(op, _series_of(spec))
    code = layout.SERIES[series]["styles"].get(op)
    if not code:
        return None
    glazing = spec.get("glazing") or {}
    triple = bool(glazing.get("triple") or glazing.get("tri_pane_lami"))
    engine = grade.cfg.get("engine") or {}
    caps: list[tuple[float | None, float | None]] = []
    if op == "casement" and engine.get("casement_max_height_in"):
        caps.append((None, float(engine["casement_max_height_in"])))
    rule = (engine.get("max_size_in") or {}).get(code)
    rule = rule if isinstance(rule, dict) else {"max": rule}
    if rule and rule.get("max"):
        caps.append(tuple(rule["max"]))  # type: ignore[arg-type]

    def clamp(value: float, lo: float, hi: float) -> float:
        return min(max(value, lo), hi)

    def capped(cw: float, ch: float) -> tuple[float, float]:
        for mw, mh in caps:
            cw = min(cw, mw) if mw else cw
            ch = min(ch, mh) if mh else ch
        return cw, ch

    sizes = {capped(clamp(w, rw["min"], rw["max"]), clamp(h, rh["min"], rh["max"]))
             for rw, rh in _printed_pairs(code, triple)}
    prompt = (engine.get("cantor_prompt_size_in") or {}).get(code) or {}
    if prompt.get("max"):
        pw, ph = prompt["max"]
        sizes.add(capped(min(w, pw) if pw else w, min(h, ph) if ph else h))
    best = None
    for cw, ch in sizes:
        if abs(cw - w) < layout.EPS and abs(ch - h) < layout.EPS:
            continue
        if abs(cw - w) > NEAREST_REACH_IN + layout.EPS or abs(ch - h) > NEAREST_REACH_IN + layout.EPS:
            continue  # too far from the opening: divide it instead
        sized = {**trial, "width": cw, "height": ch}
        result = grade(sized)
        if result["status"] not in USABLE:
            continue
        key = (abs(cw - w) + abs(ch - h), RANK[result["status"]])
        if best is None or key < best[0]:
            best = (key, {"kind": "size", "label": f"Make it {_inches(cw)} × {_inches(ch)}",
                          "width": cw, "height": ch, "status": result["status"], "notes": result["notes"],
                          "spec": sized, "energy": energy(sized)})
    return best[1] if best else None


def fixes(spec: dict[str, Any], op: str, grade: _Grader) -> list[dict[str, Any]]:
    found = divisions(spec, op, grade)
    size = nearest_size(spec, op, grade)
    return found + ([size] if size else [])


# ----------------------------------------------------------------------------- the answer


def _answer(spec: dict[str, Any], grade: _Grader) -> dict[str, Any]:
    return {**grade(spec), "energy": energy(spec)}


def _glass_choices(spec: dict[str, Any], grade: _Grader) -> list[dict[str, Any]]:
    own = spec.get("glazing") or {}
    kept = {k: own[k] for k in KEPT_GLASS if k in own}
    triple_gas = own.get("gas") if own.get("triple") else None
    out = []
    for key, label, patch in WINDOW_GLASS:
        glazing = {**kept, **patch}
        if patch.get("triple") and triple_gas:
            glazing["gas"] = triple_gas
        trial = _sections_fit({**spec, "glazing": catalog.tempered_fits(glazing)})
        out.append({"key": key, "label": label, "glazing": trial["glazing"], **_answer(trial, grade)})
    return out


def _package_choices(spec: dict[str, Any], op: str | None, grade: _Grader) -> list[dict[str, Any]]:
    out = []
    for package in house_packages_payload():
        if op:
            trial = as_op(spec, op, package["series"])
        elif spec.get("type", "window") == "unit":
            trial = {**copy.deepcopy(spec), "series": package["series"]}
        else:
            continue
        trial = _sections_fit({**trial, "glazing": catalog.tempered_fits(
            {**{k: v for k, v in (spec.get("glazing") or {}).items() if k in KEPT_GLASS}, **package["glazing"]})})
        out.append({"key": package["id"], "label": package.get("name") or package["id"],
                    "role": package.get("role"), "tier": package.get("tier"), **_answer(trial, grade)})
    return out


def fit(spec: dict[str, Any], *, detail: str = "full", cfg: dict[str, Any] | None = None,
        grade: _Grader | None = None) -> dict[str, Any]:
    """Everything a screen needs to steer one window before anything is picked.

    ``detail="status"`` answers only for the line as it is (plus fixes when it doesn't fit): cheap
    enough for every row of a measure sheet. ``"full"`` adds every window type, glass and house
    package for this opening.
    """
    grade = grade or _Grader(cfg)
    op = leaf_op(spec)
    answer: dict[str, Any] = {"op": op, **_answer(spec, grade)}
    sized = bool(spec.get("width")) and bool(spec.get("height"))
    answer["fixes"] = fixes(spec, op, grade) if op and sized and answer["status"] in ("no", "custom") else []
    if detail != "full":
        return answer
    series = _series_of(spec)
    if spec.get("type", "window") in ("unit", "window") and sized and (op or spec.get("type") == "window"):
        ops = list(layout.SERIES[series]["styles"]) + [o for o in CLASSIC_ONLY_OPS if o not in layout.SERIES[series]["styles"]]
        answer["options"] = []
        for other in ops:
            trial = as_op(spec, other) if other != op else spec
            item = {"op": other, "label": layout.OPERATIONS[other]["label"], "series": _series_for(other, series),
                    "current": other == op, **_answer(trial, grade)}
            if item["status"] in ("no", "custom") and not item["current"]:
                item["fixes"] = fixes(trial, other, grade)[:1]
            answer["options"].append(item)
    else:
        answer["options"] = []
    answer["glass"] = _glass_choices(spec, grade) if spec.get("type", "window") in ("unit", "window") else []
    answer["packages"] = _package_choices(spec, op, grade)
    return answer


def fit_many(specs: list[dict[str, Any]], *, detail: str = "status", cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    grade = _Grader(cfg)
    return [fit(spec, detail=detail, grade=grade) for spec in specs]
