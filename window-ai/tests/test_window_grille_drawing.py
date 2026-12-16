"""Grilles on the flat window drawings: the squares priced and described are the squares drawn."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from reportlab.graphics.shapes import Line, PolyLine, Rect

from services.customer_estimates import apply_tier_checked
from services.descriptions import window_description
from services.estimate_documents import grille_colours, render_pdf, window_drawing_flowable, window_frame_colours
from services.windowcity.grilles import without_grilles
from services.windowcity.layout import drawing
from services.windowcity.quote import price_quote

LOOKS = json.loads((Path(__file__).parent / "fixtures" / "window_walkthrough.json").read_text(encoding="utf-8"))["looks"]
TRIO = {"split": "cols", "sizes": ["1/4", "1/2", "1/4"], "children": [
    {"op": "casement", "hinge": "left"}, {"op": "fixed"}, {"op": "casement", "hinge": "right"}]}


def _grid(across: int, down: int, style: str = "colonial", colour: str = "white") -> dict:
    return {"style": style, "colour": colour, "across": across, "down": down, "squares": across * down}


def _unit(layout: dict, width: float = 96, height: float = 60, **extra) -> dict:
    return {"type": "unit", "series": "classic", "width": width, "height": height, "colour_ext": "white",
            "glazing": {"loe180": True, "gas": "argon"}, "layout": layout, **extra}


def _grids(spec: dict) -> list:
    return [(s["grilles"]["across"], s["grilles"]["down"]) if "grilles" in s else None for s in drawing(spec)["sections"]]


def _bars(spec: dict, fill: str = "white") -> list[Line]:
    """The bars drawn in this colour on the PDF's drawing (their edges are drawn in another)."""
    wanted = "0x" + window_frame_colours(fill)[0][1:]
    return [s for s in window_drawing_flowable(drawing(spec), 160, 120).contents if isinstance(s, Line) and s.strokeColor.hexval() == wanted]


def test_one_grid_goes_in_every_section_and_a_sections_own_wins() -> None:
    whole = _unit(TRIO, grilles=_grid(2, 3, "sdl", "black"))
    assert _grids(whole) == [(2, 3)] * 3
    assert drawing(whole)["sections"][0]["grilles"] == {"across": 2, "down": 3, "style": "sdl", "colour": "black"}

    own = {**TRIO, "children": [{**child, "grilles": _grid(*grid)} for child, grid in zip(TRIO["children"], [(2, 4), (4, 4), (2, 4)])]}
    assert _grids(_unit(own)) == [(2, 4), (4, 4), (2, 4)]
    middle = {**TRIO, "children": [TRIO["children"][0], own["children"][1], TRIO["children"][2]]}
    assert _grids(_unit(middle)) == [None, (4, 4), None]
    assert _grids(_unit(middle, grilles=_grid(1, 2))) == [(1, 2), (4, 4), (1, 2)]


def test_windows_combinations_and_bays_read_grilles_where_the_price_does() -> None:
    assert _grids({"type": "window", "style": "WC-175", "width": 36, "height": 48, "grilles": _grid(3, 3)}) == [(3, 3)]
    lites = [{"style": "WC-175", "width": 30, "height": 60, "grilles": _grid(2, 4)}, {"style": "WC-100", "width": 30, "height": 60}]
    combo = {"type": "combination", "layout": {"cols": 2, "rows": 1}, "lites": lites}
    assert _grids(combo) == [(2, 4), None]
    assert _grids({**combo, "defaults": {"grilles": _grid(2, 2)}}) == [(2, 4), (2, 2)]
    # A grid on the assembly itself isn't priced on a combination, so it isn't drawn either.
    assert _grids({**combo, "grilles": _grid(3, 3)}) == [(2, 4), None]
    assert _grids({"type": "bay_bow", "style": "bay", "lites": [*lites, lites[0]]}) == [(2, 4), None, (2, 4)]
    assert _grids({**_unit(TRIO, grilles=_grid(2, 2)), "type": "bay_bow", "style": "bay"}) == [(2, 2)] * 3
    assert _grids({"type": "patio_sliding", "nominal_ft": 6, "grilles": _grid(2, 2)}) == [None, None]


@pytest.mark.parametrize("look", LOOKS)
def test_the_designers_windows_draw_the_squares_they_are_priced_and_described_with(look) -> None:
    for line in LOOKS[look]:
        spec = line["spec"]
        labels = [item["label"] for item in price_quote({"lines": [spec]})["lines"][0]["components"]]
        priced = [int(found.group(1)) for label in labels if (found := re.search(r"Grilles: .* (\d+) squares @", label))]
        drawn = [grid for grid in _grids(spec) if grid]
        assert [across * down for across, down in drawn] == priced, line["id"]
        grids = re.search(r"grilles ([\dx| ]+),", window_description({"spec": spec}))
        described = [f"{across} x {down}" for across, down in drawn]
        # One grid in every section is said once.
        assert (grids.group(1).split(" | ") if grids else []) == (described if len(set(described)) > 1 else described[:1]), line["id"]


@pytest.mark.parametrize("grilles", [None, {}, {"style": "colonial", "colour": "white"}, {"style": "colonial", "squares": 0, "across": 2, "down": 2},
                                     {"style": "colonial", "squares": 8}, {"squares": 4, "across": "two", "down": 2}])
def test_a_window_without_a_grid_keeps_todays_geometry_and_drawing(grilles) -> None:
    plain = _unit(TRIO)
    assert drawing({**plain, "grilles": grilles}) == drawing(plain)
    assert all(set(s) == {"index", "x", "y", "width", "height", "op", "hinge"} for s in drawing(plain)["sections"])
    shapes = window_drawing_flowable(drawing(plain), 160, 120).contents
    assert [type(s) for s in shapes] == [Rect, Rect, PolyLine, Rect, Rect, PolyLine]


def test_the_pdf_draws_the_right_number_of_squares_under_the_swing_lines() -> None:
    glass_w, glass_h = 160 - 2 * 0.035 * 100, 100 - 2 * 0.035 * 100  # 96 x 60 at 160 points wide
    spec = _unit({"op": "casement", "hinge": "left"}, grilles=_grid(4, 3))
    bars = _bars(spec)
    upright, level = [b for b in bars if b.x1 == b.x2], [b for b in bars if b.y1 == b.y2]
    assert (len(upright), len(level)) == (3, 2)  # 4 x 3 squares
    assert [round(b.x1 - 3.5, 3) for b in upright] == [round(glass_w * i / 4, 3) for i in (1, 2, 3)]
    assert all(round(b.y2 - b.y1, 3) == round(glass_h, 3) for b in upright)  # the bars stay inside the glass
    shapes = window_drawing_flowable(drawing(spec), 160, 120).contents
    assert isinstance(shapes[-1], PolyLine)  # the swing lines go on top

    divided = _bars(_unit(TRIO, grilles=_grid(2, 4, "sdl", "black")), "black")
    assert len([b for b in divided if b.x1 == b.x2]) == 3 and len([b for b in divided if b.y1 == b.y2]) == 9
    assert divided[0].strokeWidth > bars[0].strokeWidth  # a divided-lite bar is the wider one


def test_sliding_and_hung_sashes_share_the_squares_at_the_meeting_rail() -> None:
    slider = _bars(_unit({"op": "single_slider", "hinge": "left"}, 60, 36, grilles=_grid(4, 2)))
    assert (len([b for b in slider if b.x1 == b.x2]), len([b for b in slider if b.y1 == b.y2])) == (2, 1)
    hung = _bars(_unit({"op": "single_hung"}, 30, 60, grilles=_grid(2, 4)))
    assert (len([b for b in hung if b.x1 == b.x2]), len([b for b in hung if b.y1 == b.y2])) == (1, 2)


def test_bars_take_their_colour_as_seen_from_outside() -> None:
    assert grille_colours("white", "black") == window_frame_colours("white")
    assert grille_colours("black", "white") == window_frame_colours("black")
    assert grille_colours("two-tone", "dark bronze") == window_frame_colours("dark bronze")
    assert grille_colours("brass", "white") not in (window_frame_colours("white"), window_frame_colours("black"))
    fill, edge = grille_colours("white", "white")
    assert fill != edge  # white bars are outlined, so they show on white


def test_an_option_that_changes_the_grilles_draws_its_own() -> None:
    windows = [{"id": "w1", "spec": _unit(TRIO, grilles=_grid(2, 2))}]
    tier = lambda grilles: {"id": "t", "name": "t", "window_overrides": {"glazing": {}, "grilles": grilles}}
    fitted, _ = apply_tier_checked(windows, tier({"style": "sdl", "colour": "black", "fit": True}))
    shown = drawing(fitted[0]["spec"])["sections"]
    assert {s["grilles"]["style"] for s in shown} == {"sdl"} and shown[0]["grilles"]["across"] < shown[1]["grilles"]["across"]
    plain, _ = apply_tier_checked(windows, tier({}))
    assert _grids(plain[0]["spec"]) == [None] * 3
    assert drawing(plain[0]["spec"]) == drawing(without_grilles(windows[0]["spec"]))


def test_the_estimate_pdf_prints_windows_with_grilles() -> None:
    lines = [{"description": "w", "qty": 1, "unit_price": 1, "line_total": 1, "drawing": drawing(line["spec"])}
             for look in LOOKS for line in LOOKS[look]]
    assert render_pdf({"sections": {"windows": {"subtotal": 1, "lines": lines}}, "totals": {}})[:4] == b"%PDF"
