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
