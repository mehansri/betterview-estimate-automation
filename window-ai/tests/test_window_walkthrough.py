"""The window designer (frontend/lib/windowWalkthrough.ts) and the pricing engine agree on every window and option.

The fixture is written by its vitest suite: the same nine windows in eight looks, and the option that turns each look
into each other one. An option on an estimate changes lines server-side, so what it makes has to be the window the
customer was shown, at the price they were shown.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.customer_estimates import _LineChecker, apply_tier_checked
from services.descriptions import window_description
from services.windowcity.engine import line_messages
from services.windowcity.grilles import grid, with_grilles, without_grilles
from services.windowcity.quote import Advisory, price_quote
from utils.sync_window_designer import CODE, CODE_OUT, DEFAULT_SOURCE, PICTURES, PICTURES_OUT, code_for

CASES = json.loads((Path(__file__).parent / "fixtures" / "window_walkthrough.json").read_text(encoding="utf-8"))


def _plain(spec: dict) -> dict:
    """A spec without the glass keys that only say "nothing here"."""
    glazing = {key: value for key, value in spec["glazing"].items()
               if not (key in ("tint", "tempered") and not value) and (key, value) != ("coating", "loe180")}
    out = {**spec, "glazing": glazing}
    if out.get("colour_int") == "white":
        out.pop("colour_int")
    return out


def _price(spec: dict) -> float:
    return price_quote({"defaults": {}, "lines": [spec]})["lines"][0]["list_each"]


@pytest.mark.parametrize("look", CASES["looks"])
def test_every_window_in_every_look_can_be_priced_and_finalized(look):
    for line in CASES["looks"][look]:
        error, messages = line_messages(line["spec"])
        assert error is None, (look, line["id"], error)
        assert [m for m in messages if not isinstance(m, Advisory)] == [], (look, line["id"])


def test_an_option_makes_the_windows_the_customer_saw():
    checker = _LineChecker()
    for case in CASES["options"]:
        made, report = apply_tier_checked(CASES["looks"][case["from"]], case["tier"], checker)
        assert report["kept"] == [], (case["from"], case["to"], report["kept"])
        for line, shown in zip(made, CASES["looks"][case["to"]]):
            assert _plain(line["spec"]) == _plain(shown["spec"]), (case["from"], case["to"], line["id"])
            assert _price(line["spec"]) == _price(shown["spec"])


def test_grille_squares_match_the_picture():
    for case in CASES["grids"]:
        assert grid(case["series"], case["op"], case["w"], case["h"]) == (case["across"], case["down"]), case


def test_each_sections_grilles_are_priced_and_described():
    bars = CASES["looks"]["heritage"][0]["spec"]
    labels = [item["label"] for item in price_quote({"lines": [bars]})["lines"][0]["components"]]
    squares = [child["grilles"]["squares"] for child in bars["layout"]["children"]]
    for number in squares:
        assert any(f"{number} squares" in label for label in labels)
    grids = " | ".join(f"{child['grilles']['across']} x {child['grilles']['down']}" for child in bars["layout"]["children"])
    assert f"Colonial grilles {grids}, white" in window_description({"spec": bars})

    plain = without_grilles(bars)
    assert "grilles" not in json.dumps(plain)
    assert with_grilles(plain, {"style": "colonial", "colour": "white", "fit": True}) == bars
    same = with_grilles(bars, {"style": "colonial", "colour": "white", "across": 2, "down": 2, "squares": 4})
    assert same["grilles"]["squares"] == 4 and "grilles" not in json.dumps(same["layout"])


@pytest.mark.skipif(not (DEFAULT_SOURCE / "components").exists(), reason="the website repo isn't checked out next to this one")
def test_the_3d_designer_matches_the_website():
    for name in CODE:
        source = (DEFAULT_SOURCE / "components" / "guides" / name).read_text(encoding="utf-8")
        assert (CODE_OUT / name).read_text(encoding="utf-8") == code_for(name, source), f"{name}: run python -m utils.sync_window_designer"
    for name in PICTURES:
        assert (PICTURES_OUT / name).read_bytes() == (DEFAULT_SOURCE / "public" / name).read_bytes(), name
