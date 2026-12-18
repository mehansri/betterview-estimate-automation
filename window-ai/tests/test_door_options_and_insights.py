"""Custom sliding doors, transoms, sidelites and door options: their wording, drawings,
and the price check that shows what a smaller size, another glass or colour would cost."""
from __future__ import annotations

import pytest

from services.descriptions import window_description
from services.windowcity.catalog import energy_package
from services.windowcity.insights import line_insights
from services.windowcity.layout import patio_layout
from tests.test_customer_estimates import _client

LOE = {"loe180": True, "gas": "argon"}


def _sliding(**changes) -> dict:
    return {"type": "patio_sliding", "operation": "OX", "colour_ext": "white", "glazing": dict(LOE), **changes}


# -- wording (mirrored in frontend/lib/productDescriptions.ts) -------------------------------------------------

def test_sidelite_and_transom_wording() -> None:
    sidelite = {"type": "patio_lite", "kind": "sidelite", "width": 42, "height": 79.5, "colour_ext": "white",
                "glazing": dict(LOE)}
    transom = {**sidelite, "kind": "transom", "width": 72, "height": 14, "colour_ext": "jet black"}
    assert window_description({"spec": sidelite}) == \
        "Patio door sidelite - 42 x 79.5 in - Exterior colour: white - LoE 180 - Argon gas"
    assert window_description({"spec": transom}) == \
        "Patio door transom - 72 x 14 in - Exterior colour: jet black - LoE 180 - Argon gas"


def test_custom_door_with_every_option_reads_in_full() -> None:
    spec = _sliding(width=70, height=94, glazing={**LOE, "laminated": True, "blinds": True}, security_bar=True,
                    handle="classic-14", grilles={"style": "prairie"})
    assert window_description({"spec": spec}) == (
        "Sliding patio door - 70 x 94 in - OX - Exterior colour: white - LoE 180 - Laminated glass - "
        "Blinds between the glass - Argon gas - Prairie grilles - Security bar - Classic-14 handle")


def test_custom_paint_is_named_after_the_grilles() -> None:
    spec = _sliding(nominal_ft=6, accessories=[{"kind": "brickmould", "name": "Brickmould EP326 installed"}],
                    custom_paint_exterior=True, custom_paint_brickmould=True, kick_lock=True)
    assert window_description({"spec": spec}) == (
        "Sliding patio door - 6 ft - OX - Exterior colour: white - LoE 180 - Argon gas - Brickmould EP326 installed - "
        "Custom painted exterior - Painted brickmould - Kick lock")


def test_standard_door_with_a_transom_reads_its_height() -> None:
    spec = _sliding(nominal_ft=6, transom_height=12)
    assert window_description({"spec": spec}) == \
        "Sliding patio door - 6 ft - OX - Transom above, 12 in high - Exterior colour: white - LoE 180 - Argon gas"


# -- drawings (mirrored in frontend/lib/patioLayout.ts) ---------------------------------------------------------

def test_a_sidelite_draws_as_one_fixed_lite() -> None:
    layout, width, height = patio_layout({"type": "patio_lite", "kind": "sidelite", "width": 24, "height": 79.5})
    assert (layout, width, height) == ({"op": "fixed"}, 24.0, 79.5)


def test_a_transom_sits_above_the_door_and_adds_its_height() -> None:
    layout, width, height = patio_layout(_sliding(nominal_ft=6, transom_height=12))
    assert width == pytest.approx(71.625)
    assert height == pytest.approx(79.5 + 12 + 0.5162)   # half the steel joint
    assert layout["split"] == "rows" and layout["sizes"][0] == 12.0
    assert layout["children"][0] == {"op": "fixed"}
    assert [leaf["op"] for leaf in layout["children"][1]["children"]] == ["fixed", "single_slider"]


def test_a_custom_door_draws_at_its_own_size() -> None:
    layout, width, height = patio_layout(_sliding(width=70, height=94))
    assert (width, height) == (70.0, 94.0)
    assert [leaf["op"] for leaf in layout["children"]] == ["fixed", "single_slider"]


# -- price check ------------------------------------------------------------------------------------------------

def test_a_96_inch_door_shows_the_95_5_8_price_break() -> None:
    report = line_insights(_sliding(width=96, height=82, colour_ext="jet black"))
    width_break = next(b for b in report["price_breaks"] if b["kind"] == "width")
    assert width_break["to_in"] == 95.625
    assert width_break["saving"] > 500


def test_a_door_just_over_a_standard_size_offers_the_standard_door() -> None:
    report = line_insights(_sliding(width=72, height=80))
    standard = [b for b in report["price_breaks"] if b["kind"] == "standard_size"]
    assert standard and "standard 6' door" in standard[0]["message"]


def test_no_price_break_is_reported_where_the_size_is_already_at_a_limit() -> None:
    report = line_insights(_sliding(nominal_ft=6))
    assert report["price_breaks"] == []


def test_glass_and_colour_choices_are_priced_against_the_line() -> None:
    report = line_insights(_sliding(width=96, height=82))
    glass = {g["id"]: g for g in report["glass"]}
    assert glass["regular"]["current"] and glass["regular"]["difference"] == 0
    assert glass["triple"]["difference"] > glass["laminated"]["difference"] > 0
    assert "loe272" not in glass                           # not made for sliding doors
    colours = {c["id"]: c for c in report["colours"]}
    assert colours["white"]["current"]
    assert colours["black_in_out"]["difference"] > colours["black"]["difference"] > 0


def test_window_glass_choices_carry_their_energy_rating() -> None:
    casement = {"type": "unit", "series": "classic", "width": 24, "height": 48, "colour_ext": "white",
                "glazing": dict(LOE), "layout": {"op": "casement", "hinge": "left"}}
    report = line_insights(casement)
    glass = {g["id"]: g for g in report["glass"]}
    assert glass["triple"]["energy"]["energy_star"] == "most_efficient"
    assert glass["double_laminated"]["energy"] is None     # laminated is not a rated package
    assert glass["double_tempered"]["energy"] is not None  # tempering does not change the rating


def test_a_tempered_triple_is_compared_with_double_glass_tempered_both_sides() -> None:
    """Double glass can be tempered on two sides only, so a triple tempered on all three is tried at two."""
    triple = {**LOE, "triple": True, "gas": "90/5", "tempered": 3}
    whole = {"type": "unit", "series": "classic", "width": 60, "height": 48, "colour_ext": "white",
             "glazing": triple, "layout": {"op": "fixed"}}
    split = {**whole, "glazing": {**LOE, "triple": True, "gas": "90/5"},
             "layout": {"split": "cols", "sizes": ["*", "*"], "children": [
                 {"op": "fixed"}, {"op": "casement", "hinge": "left", "glazing": {"tempered": 3}}]}}
    for line in (whole, split):
        glass = {g["id"]: g for g in line_insights(line)["glass"]}
        assert [g["id"] for g in glass.values() if g["error"]] == [], line["layout"]
        assert glass["triple"]["current"] and glass["triple"]["difference"] == 0
        assert glass["double"]["difference"] < 0 and glass["double_laminated"]["dealer_each"] > 0
    glass = {g["id"]: g for g in line_insights(whole)["glass"]}
    assert glass["double"]["dealer_each"] == glass["double_tempered"]["dealer_each"]  # both sides either way


def test_laminated_and_blinds_have_no_rating_on_file() -> None:
    assert energy_package(LOE) == "double_loe180_argon"
    assert energy_package({**LOE, "laminated": True}) is None
    assert energy_package({**LOE, "blinds": True}) is None


def test_a_line_that_cannot_be_made_reports_why() -> None:
    report = line_insights(_sliding(width=120, height=82))
    assert report["error"] and report["dealer_each"] is None


def test_insights_route(tmp_path, monkeypatch) -> None:
    client = _client(tmp_path, monkeypatch)
    response = client.post("/api/quotes/insights", json=_sliding(width=96, height=82))
    assert response.status_code == 200, response.text
    assert response.json()["price_breaks"]
