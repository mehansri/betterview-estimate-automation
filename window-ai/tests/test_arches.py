"""Arched windows end to end: price, words, drawing and what keeps the shape (services/windowcity/arches.py)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.customer_estimates import _apply_collection
from services.descriptions import _own_notes
from services.estimate_documents import window_drawing_flowable
from services.home_models import mirror_window
from services.windowcity import arches, catalog, layout
from services.windowcity.quote import price_quote

FIXTURE = json.loads((Path(__file__).resolve().parents[1] / "frontend/lib/__tests__/arches.fixture.json").read_text(encoding="utf-8"))
GLASS = {"loe180": True, "gas": "argon"}


def shape(name, **details):
    return {"family": "architectural", "name": name, **details}


def leaf(name, **details):
    return {"op": "slim_fixed", "style": "HC-151", "shape": shape(name, **details)}


def unit(tree, w, h, **more):
    return {"type": "unit", "series": "classic", "width": w, "height": h, "qty": 1, "colour_ext": "white", "glazing": GLASS, "layout": tree, **more}


@pytest.mark.parametrize("case", FIXTURE, ids=lambda case: case["label"] + str(case["shape"].get("legs_in", "")))
def test_labels_and_outlines_match_the_screen(case) -> None:
    assert arches.label(case["shape"]) == case["label"]
    points = arches.outline(case["shape"], case["w"], case["h"])
    assert [v for p in points for v in p] == pytest.approx([v for p in case["outline"] for v in p], abs=0.002)
    assert all(-1e-6 <= x <= case["w"] + 1e-6 and -1e-6 <= y <= case["h"] + 1e-6 for x, y in points)
    assert catalog.shape_charge(case["shape"]["family"], case["shape"]["name"])["charges"]["vinyl_frame"] >= 300


def test_an_arch_on_a_section_prices_as_the_line_cantor_was_checked_on() -> None:
    line = price_quote({"lines": [unit(leaf("half round"), 48, 24)]})["lines"][0]
    whole = price_quote({"lines": [{"type": "window", "style": "HC-151", "width": 48, "height": 24, "colour_ext": "white",
                                    "glazing": GLASS, "shape": shape("half round")}]})["lines"][0]
    assert line["dealer_each"] == whole["dealer_each"] == pytest.approx(371.14)


def test_trim_round_a_mulled_arch_is_charged_when_the_line_says_its_shape() -> None:
    tree = {"split": "rows", "sizes": [24, "*"], "children": [leaf("half round"), {"op": "fixed"}]}
    trim = {"accessories": [{"kind": "brickmould", "name": '1" brickmould (classic)'}]}
    plain = price_quote({"lines": [unit(tree, 48, 84, **trim)]})["lines"][0]
    bent = price_quote({"lines": [unit(tree, 48, 84, shape=shape("half round"), **trim)]})["lines"][0]
    assert bent["list_each"] - plain["list_each"] == pytest.approx(200)
    assert sum("(frame)" in c["label"] for c in bent["components"]) == 1  # the frame once, on its section


def test_a_shape_at_the_wrong_size_is_priced_with_a_note() -> None:
    def notes(name, w, h):
        return " ".join(price_quote({"lines": [unit(leaf(name), w, h)]})["warnings"])

    assert "eyebrow" in notes("half round", 48, 16)
    assert "outside the printed sizes" in notes("eyebrow", 80, 20)
    assert "template" in notes("ellipse", 60, 30)
    assert notes("half round", 48, 24) == ""


def test_the_shape_survives_a_collection_variation_and_a_mirrored_house() -> None:
    tree = {"split": "rows", "sizes": [24, "*"], "children": [leaf("half round"), {"op": "fixed", "style": "WC-175"}]}
    moved = _apply_collection(unit(tree, 48, 84), "heritage_maximum")
    assert moved["layout"]["children"] == [leaf("half round"), {"op": "fixed"}]
    window = {"type": "window", "style": "HC-151", "shape": shape("half round")}
    assert _apply_collection(window, "classic")["style"] == "HC-151"
    flipped = mirror_window({"spec": unit(leaf("quarter round"), 36, 36)})
    assert flipped["spec"]["layout"]["shape"]["high"] == "left"


def test_an_arch_is_named_and_drawn_in_the_pdf() -> None:
    from reportlab.graphics.shapes import Line, Polygon, Rect

    spec = unit(leaf("half round"), 48, 24, grilles={"style": "colonial", "colour": "white", "squares": 6, "across": 3, "down": 2})
    geometry = layout.drawing(spec)
    assert geometry["sections"][0]["shape"] == shape("half round")
    drawing = window_drawing_flowable(geometry, 96, 48)
    assert not [item for item in drawing.contents if isinstance(item, Rect)]
    frame, glass = [item for item in drawing.contents if isinstance(item, Polygon)]
    assert max(frame.points[1::2]) == pytest.approx(drawing.height, abs=0.01)
    bars = [item for item in drawing.contents if isinstance(item, Line)]
    assert bars and max(bar.y2 for bar in bars if bar.x1 == bar.x2) < max(glass.points[1::2])  # they stop at the curve
    legacy = {"type": "window", "style": "HC-151", "width": 48, "height": 24, "shape": shape("half round")}
    assert layout.drawing(legacy)["sections"][0]["shape"] == shape("half round")
    # A rectangle's drawing is what it was.
    assert "shape" not in layout.drawing(unit({"op": "fixed"}, 48, 24))["sections"][0]
