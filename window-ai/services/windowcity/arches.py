"""Arched and round windows: what a section's ``shape`` is called, looks like and should measure.

A section carries ``{"family": "architectural", "name": "half round"}`` beside its type; catalog.shape_charge
prices it. Two details only the order and the drawing need are kept with it: ``legs_in``, the straight sides
below the curve of an extended shape, and ``high`` ("left" or "right", from outside), the tall side of a
quarter round. frontend/lib/arches.ts mirrors ``label`` and ``outline``; tests hold the two to the same answers.
"""
from __future__ import annotations

import math
from typing import Any

from . import catalog

# The product every shaped window is made in (price book p.50).
STYLE = "HC-151"
SERIES = "heritage"

LABELS = {
    "half round": "Half round arch",
    "extended half round": "Half round arch with straight sides",
    "eyebrow": "Eyebrow arch",
    "extended eyebrow": "Eyebrow arch with straight sides",
    "quarter round": "Quarter round",
    "extended quarter round": "Quarter round with straight sides",
    "ellipse": "Elliptical arch",
    "extended ellipse": "Elliptical arch with straight sides",
    "gothic": "Gothic arch",
    "extended gothic": "Gothic arch with straight sides",
    "round": "Round",
    "oval": "Oval",
}
STEPS = 32
PROPORTION_IN = 0.5  # how far off half its width a half round may be before it is another shape


def of(node: Any) -> dict | None:
    """The shape on a layout section or window line, or None for a rectangle."""
    shape = node.get("shape") if isinstance(node, dict) else None
    return shape if isinstance(shape, dict) and shape.get("name") else None


def key(shape: dict) -> str:
    """One spelling for a shape's name; the price book writes "Extended Segement" and "Segment | Eyebrow"."""
    name = str(shape.get("name") or "").strip().lower().replace("ext. ", "extended ")
    if name.startswith("extended seg"):
        return "extended eyebrow"
    return "eyebrow" if name.startswith("segment") else name


def label(shape: dict) -> str:
    name = key(shape)
    return LABELS.get(name) or name[:1].upper() + name[1:]


def _rise(name: str, w: float, h: float, legs: Any) -> float:
    """How tall the curve is: all of it, less the straight sides of an extended shape."""
    if not name.startswith("extended "):
        return h
    base = name[len("extended "):]
    if base == "half round":
        return min(w / 2, h)
    try:
        given = float(legs or 0)
    except (TypeError, ValueError):
        given = 0.0
    if 0 < given < h:
        return h - given
    if base == "quarter round":
        return min(w, h * 0.8)
    return min(w * {"eyebrow": 0.25, "ellipse": 1 / 3, "gothic": 0.6}[base], h * 0.6)


def outline(shape: dict | None, w: float, h: float) -> list[tuple[float, float]] | None:
    """The shape's outline in a ``w`` x ``h`` box, y down from the top, or None when it is drawn as its box."""
    name = key(shape) if shape else ""
    if name not in LABELS or w <= 0 or h <= 0:
        return None
    a = w / 2
    if name in ("round", "oval"):
        return [(a - a * math.cos(2 * math.pi * i / (2 * STEPS)), h / 2 - h / 2 * math.sin(2 * math.pi * i / (2 * STEPS)))
                for i in range(2 * STEPS)]
    rise = _rise(name, w, h, shape.get("legs_in"))
    base = name.replace("extended ", "")
    points = []
    for i in range(STEPS + 1):
        x = a - a * math.cos(math.pi * i / STEPS)
        edge = min(x, w - x)  # in from the nearer side
        if base == "quarter round":
            across = x if shape.get("high") == "left" else w - x
            up = rise * math.sqrt(max(1 - (across / w) ** 2, 0))
        elif base == "eyebrow" and rise < a:
            r = (a * a + rise * rise) / (2 * rise)
            up = math.sqrt(max(r * r - (x - a) ** 2, 0)) - (r - rise)
        elif base == "gothic":
            r = (a * a + rise * rise) / (2 * a)
            up = math.sqrt(max(r * r - (r - edge) ** 2, 0)) if rise >= a else rise * (edge / a) ** 0.6
        else:
            up = rise * math.sqrt(max(1 - ((x - a) / a) ** 2, 0))
        points.append((x, rise - min(max(up, 0), rise)))
    return [*points, (w, h), (0.0, h)]


def span(points: list[tuple[float, float]], at: float, vertical: bool) -> tuple[float, float] | None:
    """Where a bar at x (``vertical``) or y = ``at`` enters and leaves an outline."""
    i, j = (0, 1) if vertical else (1, 0)
    hits = []
    for p, q in zip(points, [*points[1:], points[0]]):
        if min(p[i], q[i]) <= at <= max(p[i], q[i]) and abs(q[i] - p[i]) > 1e-9:
            hits.append(p[j] + (q[j] - p[j]) * (at - p[i]) / (q[i] - p[i]))
    return (min(hits), max(hits)) if len(hits) > 1 else None


def size_notes(shape: dict, w: float, h: float) -> list[str]:
    """What to check about a shape at this size: another shape's proportions, or past the printed sizes."""
    name, notes, half = key(shape), [], w / 2
    if name == "half round" and abs(h - half) > PROPORTION_IN:
        notes.append(f'a half round is half as tall as it is wide ({half:g}" here); '
                     + ("a flatter arch is an eyebrow" if h < half else "a taller one has straight sides"))
    elif name == "extended half round" and h <= half:
        notes.append(f'with straight sides it is taller than half its width ({half:g}" here)')
    elif name == "eyebrow" and h >= half:
        notes.append(f'an eyebrow is flatter than a half round (under {half:g}" tall here)')
    elif name in ("round", "quarter round") and abs(w - h) > PROPORTION_IN:
        notes.append("it is as wide as it is tall")
    row = catalog.shape_charge(shape["family"], shape["name"])
    lo_w, hi_w, lo_h, hi_h = (row.get(k) for k in ("width_min", "width_max", "height_min", "height_max"))
    if None not in (lo_w, hi_w, lo_h, hi_h) and not (lo_w <= w <= hi_w and lo_h <= h <= hi_h):
        notes.append(f'outside the printed sizes ({lo_w:g}-{hi_w:g}" wide, {lo_h:g}-{hi_h:g}" tall); '
                     "confirm it with Window City")
    if any("template" in str(note).lower() for note in row.get("notes") or []):
        notes.append("Window City needs a template for it")
    return notes
