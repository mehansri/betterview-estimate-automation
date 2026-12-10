"""More of the door on the estimate, accurately (Dec 2026, from the fiberglass "How it looks" draft):
a painted woodgrain fiberglass skin shows its oak grain, stainless inlays look like brushed steel,
each door option is captioned from its own layout, and a painted door notes the colour is approximate.
Screen (frontend/components/DoorDrawing.tsx) and PDF (services/estimate_documents.py) draw the same."""

from __future__ import annotations

import json
from pathlib import Path

from services.doors import faces
from services.doors.pipeline import door_drawing, layout_caption
from services.estimate_documents import INLAY_LAYERS, PAINT_COLOUR_NOTE, door_drawing_flowable, paint_grain_lines

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "frontend/lib/__tests__/doorDetail.expected.json"
BRIGHT_WHITE = {"type": "painted", "colour": "Bright White"}


def _spec(model: str = "contemporary-stainless-steel-og-ss", configuration: str = "single", material: str = "fiberglass",
          exterior: dict | None = None, **overrides) -> dict:
    side = exterior or BRIGHT_WHITE
    pipeline = {"material": material, "width": 42, "height": "6'8\"", "configuration": configuration, "frame_depth": "4.625",
                "model": model, "colours": {"exterior": side, "interior": side},
                "glass": {"door": {"glazed": False}, "sidelites": [{"glazed": True, "size": "up to 27.5\"", "family": "clear"}] * 2},
                "standard": {"lock": "multipoint"}, **overrides}
    return {"label": "Front entry", "material": material, "opening_type": "single_door", "pipeline": pipeline}


def test_a_painted_woodgrain_skin_is_drawn_with_its_grain_and_a_smooth_one_flat():
    wgss = door_drawing(_spec(slab_design="WGSS03"))
    assert (wgss["paint_grain"], wgss["grain"], wgss["painted"]) == (True, False, True)
    # White is the woodgrain skin too; a stain draws its own grain (or Palma's photo) instead.
    assert door_drawing(_spec(exterior={"type": "white"}))["paint_grain"] is True
    stained = door_drawing(_spec(exterior={"type": "stained", "colour": "Dark Walnut"}))
    assert (stained["paint_grain"], stained["grain"], stained["painted"]) == (False, True, False)
    # Smooth fiberglass skins and steel stay flat.
    assert door_drawing(_spec("1-panel-shaker-smo01-80"))["paint_grain"] is False
    assert door_drawing(_spec("flush", material="steel", exterior={"type": "painted", "colour": "Black"}))["paint_grain"] is False


def test_each_layout_is_captioned_from_the_drawing():
    assert door_drawing(_spec(configuration="single_1sl", sidelite_width_in=15.5))["layout_caption"] == '42" door + one 15-1/2" sidelite'
    assert door_drawing(_spec(configuration="single_2sl", sidelite_width_in=7))["layout_caption"] == '42" door + two 7" sidelites'
    assert door_drawing(_spec(width=36, configuration="single_2sl", sidelite_width_in=10))["layout_caption"] == '36" door + two 10" sidelites'
    # An assumed sidelite width or transom height is not written, as the drawing leaves it unlabelled.
    assert door_drawing(_spec(configuration="single_2sl"))["layout_caption"] == '42" door + two sidelites'
    assert layout_caption(2, 0, True, 32, None, 14) == 'Two 32" doors + 14" transom'
    assert layout_caption(1, 0, False, 35.75) == '35-3/4" door'


def test_painted_grain_stays_on_the_part_and_is_repeatable():
    streaks = paint_grain_lines(42, 80)
    assert len(streaks) > 150 and streaks == paint_grain_lines(42, 80)
    for streak in streaks:
        assert len(streak) >= 2
        assert all(0 <= x <= 42 and 0 <= y <= 80 for x, y in streak)
    assert paint_grain_lines(0.5, 80) == []  # too narrow for a line


def _browser_fixture() -> dict:
    size = faces.INLAY_IN
    return {
        "paint_grain": {f"{w}x{h}": [[[round(x, 4), round(y, 4)] for x, y in streak] for streak in paint_grain_lines(w, h)]
                        for w, h in ((42, 80), (7, 80), (15.5, 96))},
        "inlay_layers": [{"colour": hex_, "opacity": opacity, "width": round(width * size + extra, 4), "offset": round(offset * size + shift, 4)}
                         for hex_, opacity, width, extra, offset, shift in INLAY_LAYERS],
        "paint_colour_note": PAINT_COLOUR_NOTE,
    }


def test_the_browser_parity_fixture_is_current():
    """frontend/lib/__tests__/doorDetail.test.ts holds the screen's grain, inlay and note to these."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == _browser_fixture(), (
        "Regenerate doorDetail.expected.json: json.dump(_browser_fixture(), open(FIXTURE, 'w'), indent=0, sort_keys=True)"
    )


def _shapes(drawing, kind):
    return [shape for shape in drawing.contents if type(shape).__name__ == kind]


def test_the_pdf_draws_the_grain_under_paint_and_brushed_stainless_inlays():
    from reportlab.lib import colors

    painted = door_drawing(_spec(slab_design="WGSS03"))
    flat = dict(painted, paint_grain=False)
    grained, plain = door_drawing_flowable(painted, 200, 300), door_drawing_flowable(flat, 200, 300)
    assert len(_shapes(grained, "PolyLine")) - len(_shapes(plain, "PolyLine")) == len(paint_grain_lines(42, 80))

    # Four WGSS03 inlays, each the shadow, edge, body, dull and bright lines, ends rounded.
    body = colors.HexColor("#c3c8ce")
    inlay_lines = [line for line in _shapes(plain, "Line") if line.strokeLineCap == 1]
    assert len(inlay_lines) == 4 * len(INLAY_LAYERS)
    assert sum(1 for line in inlay_lines if line.strokeColor == body) == 4

    # A stained door keeps its own grain only.
    stained = door_drawing(_spec(exterior={"type": "stained", "colour": "Dark Walnut"}))
    assert not stained["paint_grain"]
