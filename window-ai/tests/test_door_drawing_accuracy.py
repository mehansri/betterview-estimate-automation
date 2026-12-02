"""Door drawings as the website's door builder draws them: stain photos tiled every 16" (every other one
mirrored), panels see-through over a stain, glass by family, Trimlite's own decorative glass pictures,
a handle set plate and no hinges outside (services/estimate_documents.py, frontend/components/DoorDrawing.tsx)."""

from __future__ import annotations

import json
from pathlib import Path

from services.doors.pipeline import _glass_ref, glass_design_keys
from services.estimate_documents import _PictureFill, _StainFill, _tint, door_drawing_flowable

ROOT = Path(__file__).resolve().parents[1]


def _geometry(**extra) -> dict:
    return {"doors": 1, "sidelites": 0, "transom": False, "slab_width": 36, "slab_height": 80, "model": "flush",
            "slab_colour": "#3e2517", "frame_colour": "#3e2517", "lock": "multipoint", **extra}


def test_glass_design_pictures_in_both_copies_and_the_same_library():
    library = json.loads((ROOT / "config" / "door_glass.json").read_text(encoding="utf-8"))
    assert json.loads((ROOT / "frontend" / "lib" / "doorGlass.data.json").read_text(encoding="utf-8")) == library
    assert len(library["designs"]) == 17
    for key in library["designs"]:
        pdf, screen = ROOT / "config" / "door_glass" / f"{key}.jpg", ROOT / "frontend" / "public" / "door-glass" / f"{key}.jpg"
        assert pdf.read_bytes() == screen.read_bytes(), key
    # Every design is one the price book prices (data/doors/glass_groups.json), by name.
    priced = {item["name"].lower() for item in json.loads((ROOT / "data" / "doors" / "glass_groups.json").read_text(encoding="utf-8"))}
    assert set(glass_design_keys()) <= priced


def test_drawings_carry_the_decorative_design_they_have_a_picture_of():
    assert _glass_ref({"glazed": True, "size": "22x36", "family": "decorative", "design": "Riverton"}) == {"size": "22x36", "family": "decorative", "design": "riverton"}
    assert _glass_ref({"glazed": True, "size": "22x36", "family": "decorative", "design": "Allure"}) == {"size": "22x36", "family": "decorative"}
    # Obscure patterns are not decorative designs.
    assert "design" not in _glass_ref({"glazed": True, "size": "22x36", "family": "obscure", "design": "Glue Chip"})


def test_panels_over_a_stain_are_see_through_light_and_shade():
    colour, opacity = _tint("#3e2517", -14, wood=False)
    assert opacity == 1.0 and colour is not None
    white, lighter = _tint("#3e2517", 42, wood=True)
    black, darker = _tint("#3e2517", -42, wood=True)
    assert (white.red, black.red) == (1, 0) and 0 < lighter < 0.85 and 0 < darker <= 0.85
    assert _tint("#3e2517", 0, wood=True) == (None, 1.0)  # the field is the stain itself


def test_pdf_tiles_the_stain_and_draws_design_pictures():
    drawing = door_drawing_flowable(_geometry(stain="english-oak", frame_stain="english-oak",
                                              door_glass={"size": "22x36", "family": "decorative", "design": "riverton"}), 200, 300)
    fills = [shape for shape in drawing.contents if isinstance(shape, type(_StainFill(0, 0, 1, 1, "", 1, 0, 0, 1)))]
    assert fills and all(abs(fill.tile / drawing._door_layout["scale"] - 16) < 1e-6 for fill in fills)
    pictures = [shape for shape in drawing.contents if isinstance(shape, type(_PictureFill(0, 0, 1, 1, "")))]
    assert len(pictures) == 1 and pictures[0].path.endswith("riverton.jpg")
    # Without a picture the design is drawn as the lattice, as before.
    plain = door_drawing_flowable(_geometry(door_glass={"size": "22x36", "family": "decorative"}), 200, 300)
    assert not [shape for shape in plain.contents if isinstance(shape, type(_PictureFill(0, 0, 1, 1, "")))]


# -- handle side and the inside view ---------------------------------------------------------


def _pipe(configuration: str = "single", **standard) -> dict:
    return {"material": "steel", "width": 36, "height": '6\'8"', "configuration": configuration, "frame_depth": "4.625", "model": "flush",
            "colours": {"exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "white"}},
            "glass": {"door": {"glazed": False}}, "standard": {"lock": "multipoint", **standard}}


def test_handing_is_on_the_estimate_and_the_order_once_set():
    from api.schemas.doors import PipelineStandard
    from services.doors.pipeline import door_drawing, handing_wording, pipeline_spec_lines, pipeline_summary

    assert PipelineStandard(hinge_side="right").hinge_side == "right"  # the schema keeps it (Pydantic drops unknown fields)
    assert handing_wording(_pipe(hinge_side="left")) == "Handing: Hinges on the left, handle on the right, seen from outside"
    assert handing_wording(_pipe("double", hinge_side="right")) == "Handing: Active door on the right, seen from outside"
    assert handing_wording(_pipe()) is None
    assert "Handing: Hinges on the right, handle on the left, seen from outside" in pipeline_spec_lines(_pipe(hinge_side="right"))
    assert not any(line.startswith("Handing") for line in pipeline_spec_lines(_pipe()))
    assert any(line.startswith("Handing") for line in pipeline_summary(_pipe(hinge_side="right")))
    spec = {"label": "Front", "material": "steel", "opening_type": "single_door", "pipeline": _pipe(hinge_side="right")}
    assert door_drawing(spec)["hinge_side"] == "right"
    assert door_drawing({**spec, "pipeline": _pipe()})["hinge_side"] == "left"


def test_pdf_puts_the_handle_on_the_side_away_from_the_hinges():
    from reportlab.graphics.shapes import Rect

    from services.estimate_documents import HANDLE_PLATE

    def plate_x(side: str) -> float:
        drawing = door_drawing_flowable(_geometry(hinge_side=side), 200, 300)
        scale = drawing._door_layout["scale"]
        plates = [shape for shape in drawing.contents if isinstance(shape, Rect) and abs(shape.height - HANDLE_PLATE[1] * scale) < 1e-6]
        return plates[-1].x / drawing.width

    assert plate_x("left") > 0.7  # hinges on the left: the handle near the right edge
    assert plate_x("right") < 0.3


# -- top lites on blank-top slabs ------------------------------------------------------------


def test_a_half_moon_sits_in_the_blank_top_of_4_panel_bt_and_keeps_all_four_panels():
    from services.doors import faces
    from services.doors.pipeline import door_drawing, door_lites, face_top

    face = faces.door_face("steel", "4-panel-bt", None)["elements"]
    band = face_top(face, 80)
    assert abs(band - 16.8) < 1e-6  # Palma's picture: panels start 21% down
    (x, y, w, h, shape), = door_lites("Half-Moon", 36, 80, face)
    assert (w, h, shape) == (22.0, 10.0, "half") and abs(y - 3.4) < 1e-6  # 22x10, centred in the 16.8" blank top
    assert door_lites("22x10 Camber", 36, 80, face)[0][4] == "camber"
    for size in ("Half-Moon", "22x10 Camber"):
        pipe = {"material": "steel", "width": 36, "height": '6\'8"', "configuration": "single", "frame_depth": "4.625", "model": "4-panel-bt",
                "colours": {"exterior": {"type": "white"}, "interior": {"type": "white"}},
                "glass": {"door": {"glazed": True, "size": size, "family": "clear"}}, "standard": {"lock": "multipoint"}}
        drawing = door_drawing({"label": "Front", "material": "steel", "opening_type": "single_door", "pipeline": pipe})
        assert len(drawing["face"]["elements"]) == 4, size
        assert door_drawing_flowable(drawing, 200, 300) is not None
    # A top lite that doesn't fit above the panels (6-panel's 22x10) takes the two small top panels' place, centred
    # on their row and clear of the middle panels.
    six = faces.door_face("steel", "6-panel", None)["elements"]
    (x, y, w, h, _shape), = door_lites("22x10", 36, 80, six)
    assert abs(y - 3.8) < 1e-6 and y + h + 1.1 < 0.21 * 80
    assert len(faces.without_glass(six, door_lites("22x10", 36, 80, six), 36, 80)) == 4
    # A 3/4 lite's 22x48 sits where its tall upper panel was, clear of the bottom panel; two narrow lites sit side by side.
    three_quarter = faces.door_face("fiberglass", "oak-3-4-panel", None)["elements"]
    assert abs(door_lites("22x48", 36, 80, three_quarter)[0][1] - 4.48) < 0.01
    pair = door_lites("08x48 (x2)", 36, 80, three_quarter)
    assert pair[1][0] - pair[0][0] >= 8 + 3 and abs(pair[0][1] - 4.48) < 0.01


def _every_door_glass() -> dict[str, list]:
    """Every catalog model x glass size as the server places it: "material/model/height/width/size" -> lites."""
    from services.doors import faces
    from services.doors.pipeline import door_lites, pipeline_catalog
    from services.doors.pricing import load_config

    heights = {"6'8\"": 80.0, "7'0\"": 84.0, "8'0\"": 96.0}
    out: dict[str, list] = {}
    for material, info in pipeline_catalog(load_config())["materials"].items():
        for model in info["models"]:
            face = faces.door_face(material, model["key"], None)
            for offer in model["offers"]:
                h, w = heights.get(offer["height"], 80.0), float(max(offer["widths"]))
                for size in offer.get("glass") or []:
                    lites = door_lites(size, w, h, face["elements"] if face else None)
                    out[f"{material}/{model['key']}/{h:g}/{w:g}/{size}"] = [[round(v, 2) if isinstance(v, float) else v for v in lite] for lite in lites]
    return out


def test_every_models_glass_fits_the_door_and_matches_the_screen():
    current = _every_door_glass()
    assert len(current) > 150
    for key, lites in current.items():
        w, h = (float(v) for v in key.split("/")[2:4][::-1])
        for x, y, lw, lh, _shape in lites:
            assert x >= 0 and y >= 0 and x + lw <= w + 0.01 and y + lh <= h + 0.01, key  # no glass off the slab
    path = ROOT / "frontend/lib/__tests__/doorLites.expected.json"
    assert json.loads(path.read_text(encoding="utf-8")) == current, (
        "Regenerate doorLites.expected.json: json.dump(_every_door_glass(), open(path, 'w'), indent=0, sort_keys=True)"
    )
