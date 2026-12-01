"""Palma standard colours: the backend list and the configurator's copy agree."""

from __future__ import annotations

import re
from pathlib import Path

from services.doors import colours
from services.doors.pipeline import custom_colours, finish_hex


TS = Path(__file__).resolve().parents[1] / "frontend" / "lib" / "palmaColours.ts"


def test_frontend_colour_list_mirrors_the_backend():
    text = TS.read_text(encoding="utf-8")
    paints = re.findall(r'\{ name: "([^"]+)", code: "([^"]*)", hex: "(#[0-9a-f]{6})" \}', text)
    stains = re.findall(r'\{ name: "([^"]+)", hex: "(#[0-9a-f]{6})" \}', text)
    assert paints == list(colours.PAINT_COLOURS)
    assert stains == list(colours.STAIN_COLOURS)
    for alias, name in colours._PAINT_ALIASES.items():
        assert f'"{alias}": "{name}"' in text


def test_standard_names_codes_and_aliases():
    assert colours.standard_name("painted", "g-525") == "Black"
    assert colours.standard_name("painted", "5P6 Iron Ore") == "Iron Ore"
    assert colours.standard_name("painted", "Irion Ore") == "Iron Ore"  # the book's spelling
    assert colours.standard_name("painted", "white") == colours.STANDARD_WHITE
    assert colours.standard_name("stained", "dark walnut") == "Dark Walnut"
    assert colours.standard_name("stained", "Walnut") is None
    assert colours.standard_name("painted", "") is None


def test_name_then_code_is_the_standard_colour_not_a_custom_match():
    # As estimates and the colour chips write it ("Black 525 (Gentek)" on EST2209).
    for typed in ("Black 525", "Black G-525", "black (525)", "Black #525", "Black - 525", "Black 525 (Gentek)", "525 Black"):
        assert colours.standard_name("painted", typed) == "Black", typed
    assert colours.standard_name("painted", "Black 999") is None
    assert colours.standard_name("painted", "Blackish") is None
    picked = {"exterior": {"type": "painted", "colour": "Black 525"}, "interior": {"type": "white"}}
    assert custom_colours(picked) == []


def test_typed_black_525_prices_without_a_custom_colour_match():
    from services.doors.pricing import load_config, quote

    def opening(colour: str) -> dict:
        return {"label": "Front", "material": "steel", "opening_type": "single_door", "pipeline": {
            "material": "steel", "width": 36, "height": '6\'8"', "configuration": "single", "frame_depth": "4.625",
            "model": "flush", "colours": {"exterior": {"type": "painted", "colour": colour}, "interior": {"type": "white"}},
            "glass": {"door": {"glazed": False}}, "standard": {"lock": "double_bore"}}}

    cfg = load_config()
    typed, picked = quote(opening("Black 525"), cfg), quote(opening("Black"), cfg)
    assert typed["list_total"] == picked["list_total"]
    assert not any("Custom colour match" in item["description"] for item in typed["line_items"])


def test_frontend_colour_lookup_mirrors_the_backend_key():
    text = TS.read_text(encoding="utf-8")
    assert r"/[()#,]|\s[-–—]\s|\bgentek\b/g" in text
    assert "`${paint.name} ${paint.code}`, `${paint.name} ${short}`" in text


def test_custom_colours_are_distinct_and_ignore_blanks():
    picked = {
        "exterior": {"type": "painted", "colour": "Barn Red"},
        "interior": {"type": "painted", "colour": "barn red"},
        "frame": {"mode": "split", "exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "painted"}},
    }
    assert custom_colours(picked) == [("painted", "Barn Red")]
    assert finish_hex("painted", "G-525") == "#1a1a1c"
    assert finish_hex("stained", "Walnut") == "#5d3a1a"  # saved before the Palma list: legacy swatch


def test_every_palma_stain_has_its_swatch_photo_for_the_pdf_and_the_screen():
    from services.doors.pipeline import stain_key
    from services.estimate_documents import _stain_swatch

    root = Path(__file__).resolve().parents[1]
    for name, _hex in colours.STAIN_COLOURS:
        key = stain_key({"type": "stained", "colour": name})
        assert key and _stain_swatch(key), name
        pdf = root / "config" / "door_stains" / f"{key}.jpg"
        screen = root / "frontend" / "public" / "door-stains" / f"{key}.jpg"
        assert screen.read_bytes() == pdf.read_bytes(), name


def test_stain_key_only_for_standard_stains():
    from services.doors.pipeline import stain_key

    assert stain_key({"type": "stained", "colour": "dark walnut"}) == "dark-walnut"
    assert stain_key({"type": "stained", "colour": "Early American Black"}) == "early-american-black"
    assert stain_key({"type": "stained", "colour": "My custom brown"}) is None
    assert stain_key({"type": "painted", "colour": "Iron Ore"}) is None
    assert stain_key(None) is None
