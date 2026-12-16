"""Grille squares that fit each pane of glass, as the website's 3D designer draws them.

The book charges for every square of the grid (p.24), so a window is quoted right only when the squares counted are the
ones the customer saw. The website's scene (Betterview components/guides/windowScene.js, `glazing`) makes squares about
12" wide and 14" tall from the glass that shows; this is the same sum, and frontend/lib/grilleGrid.ts is its mirror.
tests/fixtures/grille_grids.json holds both to it.
"""
from __future__ import annotations

import copy
import math
from typing import Any

from services.windowcity import catalog, layout

IN = 0.0254
# How far the frame covers the glass, in metres, for a window that doesn't open and for a sash (windowSections.js FACES).
FIXED_FACE = {"classic": 0.076, "heritage": 0.0498, "heritage_maximum": 0.046}
SASH_FACE = {"classic": 0.0737, "heritage": 0.077, "heritage_maximum": 0.052}
SLIDERS = ("single_slider", "double_slider")
HUNG = ("single_hung", "double_hung")


def _count(glass: float, square: float) -> int:
    return max(2 if glass > 0.36 else 1, math.floor(glass / square + 0.5))


def grid(series: str | None, op: str, width_in: float, height_in: float) -> tuple[int, int]:
    """Squares across and down one section. A slider's or hung window's two sashes are counted together."""
    key = series if series in FIXED_FACE else "classic"
    w, h = float(width_in) * IN, float(height_in) * IN
    if op in SLIDERS or op in HUNG:
        iw, ih = w - 0.09, h - 0.09
        slides = op in SLIDERS
        glass_w = (iw / 2 + 0.024 if slides else iw) - 0.08
        glass_h = (ih if slides else ih / 2 + 0.024) - 0.08
        across, down = _count(glass_w, 0.3), _count(glass_h, 0.36)
        return (across * 2, down) if slides else (across, down * 2)
    if op in ("fixed", "slim_fixed"):
        taken = FIXED_FACE[key] * 2 - 0.012
    else:
        taken = 0.04 + SASH_FACE[key] * 2 - 0.012
    return _count(w - taken, 0.3), _count(h - taken, 0.36)


def _fitted(grilles: dict[str, Any], series: str | None, op: str, width: float, height: float) -> dict[str, Any]:
    across, down = grid(series, op, width, height)
    rest = {key: value for key, value in grilles.items() if key not in ("fit", "across", "down", "squares")}
    return {**rest, "across": across, "down": down, "squares": across * down}


def without_grilles(spec: dict[str, Any]) -> dict[str, Any]:
    """The line with no grilles anywhere: not on it, its lites, or any section of its layout."""
    out = copy.deepcopy(spec)

    def clear(node: Any) -> None:
        if isinstance(node, dict):
            node.pop("grilles", None)
            for child in node.get("children") or []:
                clear(child)

    clear(out)
    clear(out.get("layout"))
    for lite in out.get("lites") or []:
        clear(lite)
    return out


def with_grilles(spec: dict[str, Any], grilles: dict[str, Any]) -> dict[str, Any]:
    """The line with these grilles instead of its own.

    ``{"style", "colour", "fit": True}`` works out the squares for every section's own glass; ``across``, ``down`` and
    ``squares`` put that same grid in every section, and ``{}`` takes the grilles off.
    """
    out = without_grilles(spec)
    if not grilles.get("fit"):
        if not grilles.get("squares"):
            return out
        lites = [lite for lite in out.get("lites") or [] if isinstance(lite, dict)]
        for target in lites or [out]:
            target["grilles"] = dict(grilles)
        return out

    if out.get("layout"):
        series = out.get("series") or layout.DEFAULT_SERIES
        resolved = layout.resolve(out["layout"], float(out["width"]), float(out["height"]))
        fitted = [_fitted(grilles, series, sec.node["op"], sec.width, sec.height) for sec in resolved.sections]
        if all(item == fitted[0] for item in fitted):
            out["grilles"] = fitted[0]  # one grid everywhere: kept on the window, where the builder edits it
            return out
        for section, item in zip(resolved.sections, fitted):
            section.node["grilles"] = item  # the layout's own node: resolve() doesn't copy them
        return out

    for target in [lite for lite in out.get("lites") or [] if isinstance(lite, dict)] or [out]:
        code = catalog.style(str(target.get("style") or ""))["code"]
        series = next((key for key, item in layout.SERIES.items() if code in item["styles"].values()), None)
        target["grilles"] = _fitted(
            grilles, series, layout.STYLE_OPERATIONS.get(code, "fixed"), float(target["width"]), float(target["height"]))
    return out
