"""Layout-first window units, calibrated on Window City order 125401186.

The order ("Common Configs", 2026-09-28) quotes ten Classic 3 1/4" configurations
plus triple-pane versions. Every unit below carries the order's 1" classic
brickmould and 5 1/2" wood jamb, and the expected value is Window City's net
(dealer) unit price printed on the order.
"""
from __future__ import annotations

import pytest

from services.windowcity import layout
from services.windowcity.catalog import CatalogError, energy_rating
from services.windowcity.engine import PriceBookReviewRequired, catalog_payload, price_quote
from services.windowcity.quote import load_config, price_unit

ACCESSORIES = [{"kind": "brickmould", "name": "(classic)"}, {"kind": "wood_jamb", "name": "5 1/2"}]
DOUBLE = {"loe180": True, "gas": "argon"}
TRIPLE = {"loe180": True, "gas": "90/5", "triple": True}


def leaf(op, hinge=None):
    return {"op": op, **({"hinge": hinge} if hinge else {})}


def unit(width, height, tree, glazing=DOUBLE):
    return {"type": "unit", "series": "classic", "width": width, "height": height,
            "colour_ext": "white", "colour_int": "white", "glazing": glazing,
            "accessories": ACCESSORIES, "layout": tree}


AW5 = {"split": "rows", "sizes": [48, 24], "children": [
    leaf("fixed"),
    {"split": "cols", "sizes": [36, 36], "children": [leaf("awning", "top"), leaf("awning", "top")]}]}

ORDER_125401186 = [
    ("1 C1 casement", unit(24, 48, leaf("casement", "left")), 347.02),
    ("2 AW1 awning", unit(36, 42, leaf("awning", "top")), 370.12),
    ("3 F1 fixed", unit(24, 48, leaf("fixed")), 277.72),
    ("4 C3 fixed + casement", unit(60, 60, {"split": "cols", "sizes": [30, 30], "children": [
        leaf("fixed"), leaf("casement", "right")]}), 722.48),
    ("5 C5 casement + fixed + casement", unit(72, 60, {"split": "cols", "sizes": [24, 24, 24], "children": [
        leaf("casement", "left"), leaf("fixed"), leaf("casement", "right")]}), 920.67),
    ("6 F5 fixed over fixed", unit(30, 96, {"split": "rows", "sizes": [48, 48], "children": [
        leaf("fixed"), leaf("fixed")]}), 599.58),
    ("7 AW5 fixed over two awnings", unit(72, 72, AW5), 1193.66),
    ("9 VS1 single slider", unit(36, 24, leaf("single_slider", "left")), 260.01),
    ("11 triple C1", unit(24, 48, leaf("casement", "left"), TRIPLE), 397.42),
    ("12 triple F1", unit(24, 48, leaf("fixed"), TRIPLE), 328.12),
    ("13 triple AW5", unit(72, 72, AW5, TRIPLE), 1393.73),
]


@pytest.mark.parametrize("name,line,expected", ORDER_125401186, ids=[c[0] for c in ORDER_125401186])
def test_order_125401186_dealer_prices(name, line, expected) -> None:
    priced = price_quote({"lines": [line]})["lines"][0]
    assert priced["dealer_each"] == pytest.approx(expected, abs=0.05), name


def test_same_units_expressed_with_shares_match_inches() -> None:
    by_share = unit(72, 72, {"split": "rows", "sizes": ["2/3", "*"], "children": [
        leaf("fixed"), {"split": "cols", "children": [leaf("awning"), leaf("awning")]}]})
    assert price_quote({"lines": [by_share]})["lines"][0]["dealer_each"] == pytest.approx(1193.66, abs=0.05)


def test_one_section_unit_prices_exactly_like_a_window_line() -> None:
    window = {"type": "window", "style": "WC-100", "width": 30, "height": 60,
              "colour_ext": "black", "glazing": DOUBLE, "accessories": ACCESSORIES}
    as_unit = {**unit(30, 60, leaf("casement", "right")), "colour_ext": "black"}
    a = price_quote({"lines": [window]})["lines"][0]
    b = price_quote({"lines": [as_unit]})["lines"][0]
    assert a["dealer_each"] == b["dealer_each"]
    assert a["install_each"] == b["install_each"]


def test_aw5_reinforces_only_the_full_width_horizontal_joint() -> None:
    comps = price_quote({"lines": [unit(72, 72, AW5)]})["lines"][0]["components"]
    mullions = [c for c in comps if "mullion" in c["label"]]
    assert len(mullions) == 1
    assert "horizontal" in mullions[0]["label"] and "6.00 lf" in mullions[0]["label"]
    assert mullions[0]["list"] == pytest.approx(132.0)


def test_legacy_combination_uses_the_assembly_brickmould_growth() -> None:
    lite = {"type": "window", "width": 24, "height": 60, "glazing": DOUBLE, "colour_ext": "white"}
    combination = {"type": "combination", "layout": {"cols": 3, "rows": 1}, "accessories": ACCESSORIES,
                   "lites": [{**lite, "style": "WC-100"}, {**lite, "style": "WC-175"}, {**lite, "style": "WC-100"}]}
    assert price_quote({"lines": [combination]})["lines"][0]["dealer_each"] == pytest.approx(920.67, abs=0.05)


def test_unit_details_report_sections_in_reading_order_with_energy() -> None:
    priced = price_quote({"lines": [unit(72, 72, AW5, TRIPLE)]})["lines"][0]
    details = priced["unit"]
    assert details["summary"] == "Fixed / Awning | Awning"
    assert [(s["style"], s["width"], s["height"]) for s in details["sections"]] == [
        ("WC-175", 72, 48), ("WC-125", 36, 24), ("WC-125", 36, 24)]
    assert details["sections"][0]["energy"]["er"] == 44
    assert details["sections"][1]["energy"]["energy_star"] == "most_efficient"
    assert {m["orient"] for m in details["mullions"]} == {"h", "v"}


def test_window_lines_report_energy_only_for_rated_packages() -> None:
    rated = price_quote({"lines": [{"type": "window", "style": "WC-175", "width": 24, "height": 48,
                                    "glazing": DOUBLE}]})["lines"][0]
    assert rated["energy"]["u_ip"] == 0.27
    assert energy_rating("WC-175", {"loe180": True, "i89": True, "gas": "krypton"}) is None
    assert energy_rating("HC-126", DOUBLE) is None  # no Heritage awning rating on file
    assert energy_rating("HC-101", DOUBLE)["er"] == 32  # read in Cantor; not ENERGY STAR


def test_energy_ratings_match_window_city_orders() -> None:
    """Keystone lines printed on Window City orders (mined 2026-12-17)."""
    i89 = {"loe180": True, "i89": True, "gas": "argon"}
    triple = {"loe180": True, "triple": True, "gas": "90/5"}
    # A plain LoE 180 Classic casement or awning is not ENERGY STAR; i89 makes it qualified.
    assert energy_rating("WC-100", DOUBLE)["energy_star"] is None
    assert (energy_rating("WC-100", i89)["er"], energy_rating("WC-100", i89)["energy_star"]) == (36, "qualified")
    assert (energy_rating("WC-125", i89)["er"], energy_rating("WC-125", i89)["u_si"]) == (35, 1.29)
    assert energy_rating("WC-175", i89)["energy_star"] == "most_efficient"
    # Heritage Maximum doubles are qualified without i89; the triple is Most Efficient.
    assert (energy_rating("HC-401", DOUBLE)["er"], energy_rating("HC-401", DOUBLE)["energy_star"]) == (35, "qualified")
    assert (energy_rating("HC-476", triple)["er"], energy_rating("HC-476", triple)["u_ip"]) == (48, 0.15)
    assert energy_rating("HC-426", triple)["energy_star"] == "most_efficient"
    # Neat rates the same as LoE 180.
    assert energy_rating("HC-401", {**i89, "coating": "neat"})["er"] == 39


def test_grilles_lower_the_energy_rating() -> None:
    triple = {"loe180": True, "triple": True, "gas": "90/5"}
    assert energy_rating("HC-401", triple, {"style": "colonial"})["er"] == 40
    assert energy_rating("HC-401", triple, None)["er"] == 43
    # Window City prints no rating for a Classic casement in double + i89 with grilles.
    assert energy_rating("WC-100", {"loe180": True, "i89": True, "gas": "argon"}, {"style": "colonial"}) is None
    grilled = price_quote({"lines": [{"type": "window", "style": "HC-476", "width": 36, "height": 48,
                                      "glazing": triple, "grilles": {"style": "colonial", "across": 2, "down": 2}}]})
    assert grilled["lines"][0]["energy"]["er"] == 46


def test_install_is_per_section() -> None:
    priced = price_quote({"lines": [unit(72, 60, {"split": "cols", "children": [
        leaf("casement"), leaf("fixed"), leaf("casement")]})]})["lines"][0]
    assert priced["install_each"] == pytest.approx(3 * 23.0 * 24 * 60 / 144)


def test_tall_casement_sections_get_sash_reinforcement() -> None:
    comps = price_quote({"lines": [unit(30, 76, leaf("casement", "left"))]})["lines"][0]["components"]
    assert any("Sash Reinforcement" in c["label"] for c in comps)
    dark = {**unit(30, 70, leaf("casement", "left")), "colour_ext": "black"}
    comps = price_quote({"lines": [dark]})["lines"][0]["components"]
    assert any("Sash Reinforcement" in c["label"] for c in comps)


def test_section_size_warnings_name_the_section() -> None:
    result = price_quote({"lines": [unit(96, 60, {"split": "cols", "sizes": [40, "*"], "children": [
        leaf("casement", "left"), leaf("fixed")]})]})
    assert result["review_required"] is True
    assert any(w["message"].startswith("Section 1 (Casement (left))") for w in result["warnings"])


@pytest.mark.parametrize("sizes,total,expected", [
    (None, 72, [36, 36]),
    (["*", "*"], 72, [36, 36]),
    (["1/3", "*"], 72, [24, 48]),
    (["25%", "*"], 80, [20, 60]),
    ([24.5, "*"], 72, [24.5, 47.5]),
    (["23 1/2", "*"], 72, [23.5, 48.5]),
    ([30, 42], 72, [30, 42]),
])
def test_division_sizes(sizes, total, expected) -> None:
    assert layout.resolve_sizes(sizes, 2, total) == pytest.approx(expected)


@pytest.mark.parametrize("sizes", [[30, 30], [72, "*"], ["abc", "*"], [10]])
def test_bad_divisions_are_rejected(sizes) -> None:
    with pytest.raises(CatalogError):
        layout.resolve_sizes(sizes, 2, 72)


def test_invalid_units_fail_closed() -> None:
    with pytest.raises(PriceBookReviewRequired):
        price_quote({"lines": [unit(48, 48, {"split": "cols", "children": [leaf("fixed")]})]})
    with pytest.raises(PriceBookReviewRequired):
        price_quote({"lines": [unit(48, 48, leaf("skylight"))]})
    with pytest.raises(PriceBookReviewRequired):  # sliders are not offered in heritage
        price_quote({"lines": [{**unit(48, 30, leaf("single_slider")), "series": "heritage"}]})


def test_merged_lines_and_side_by_side_count() -> None:
    four = layout.resolve({"split": "rows", "children": [
        {"split": "cols", "children": [leaf("fixed"), leaf("fixed")]},
        {"split": "cols", "children": [leaf("casement"), leaf("casement")]}]}, 60, 72)
    vertical = [l for l in four.lines if l.orient == "v"]
    assert len(vertical) == 1 and vertical[0].length == 72  # two row joints merge
    assert four.max_side_by_side == 2


def test_every_preset_prices() -> None:
    for preset in layout.PRESETS:
        line = unit(preset["width"], preset["height"], preset["layout"])
        result = price_quote({"lines": [line]})
        assert result["lines"][0]["dealer_each"] > 0, preset["id"]


def test_catalog_exposes_layout_options() -> None:
    payload = catalog_payload()["layout"]
    assert payload["default_series"] == "classic"
    assert {p["id"] for p in payload["presets"]} >= {"C1", "C3", "C5", "F5", "AW5"}
    classic = next(s for s in payload["series"] if s["id"] == "classic")
    assert classic["styles"]["casement"] == "WC-100"


def test_price_unit_directly() -> None:
    comps = price_unit(unit(60, 60, {"split": "cols", "children": [leaf("fixed"), leaf("casement")]}),
                       load_config(), [])
    assert comps[0].label.startswith("Unit 60x60, 2 sections: Fixed | Casement")


def test_unit_description_lists_layout_sections_and_energy() -> None:
    from services.descriptions import window_description

    text = window_description({"spec": unit(72, 72, AW5, TRIPLE)})
    assert "3-section window unit - 72 x 72 in - Fixed / Awning | Awning" in text
    assert "Sections: Fixed 72 x 48, Awning 36 x 24, Awning 36 x 24" in text
    assert "ENERGY" not in text  # energy is its own estimate field


def test_line_energy_summaries() -> None:
    from services.descriptions import line_energy

    assert line_energy(unit(72, 72, AW5, TRIPLE)) == "ENERGY STAR Most Efficient - ER 38-44 - U-factor 0.17-0.18"
    assert line_energy(unit(24, 48, leaf("fixed"))) == "ENERGY STAR qualified - ER 36 - U-factor 0.27"
    assert line_energy(unit(60, 60, {"split": "cols", "children": [leaf("fixed"), leaf("casement")]})) == "ER 33-36 - U-factor 0.26-0.27"
    assert line_energy({"type": "window", "style": "WC-100", "glazing": DOUBLE}) == "ER 33 - U-factor 0.26"
    assert line_energy({"type": "window", "style": "HC-126", "glazing": DOUBLE}) == ""
    assert line_energy({"type": "window", "style": "HC-101", "glazing": DOUBLE}) == "ER 32 - U-factor 0.26"


def test_tier_glazing_upgrade_reaches_section_overrides() -> None:
    from services.customer_estimates import apply_tier

    spec = unit(60, 60, {"split": "cols", "children": [
        {"op": "fixed", "glazing": {"frost_tint": True}}, leaf("casement")]})
    upgraded = apply_tier([{"spec": spec}], {"window_overrides": {"glazing": {"triple": True}}})[0]["spec"]
    assert upgraded["glazing"]["triple"] is True
    assert upgraded["layout"]["children"][0]["glazing"] == {"frost_tint": True, "triple": True}
    assert spec["layout"]["children"][0]["glazing"] == {"frost_tint": True}


def test_quote_api_prices_units_and_returns_section_details(tmp_path, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from db.init_db import init_db
    from db.session import reset_engine

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'units.db'}")
    reset_engine()
    init_db()
    from api.main import app

    client = TestClient(app)
    catalog = client.get("/api/quotes/catalog").json()
    assert any(p["id"] == "AW5" for p in catalog["layout"]["presets"])
    response = client.post("/api/quotes/price", json={"lines": [unit(72, 72, AW5)]})
    assert response.status_code == 200, response.text
    line = response.json()["lines"][0]
    assert line["type"] == "unit"
    assert line["dealer_each"] == pytest.approx(1193.66, abs=0.05)
    assert [s["label"] for s in line["unit"]["sections"]] == ["Fixed", "Awning", "Awning"]


def test_unit_description_matches_the_frontend_text() -> None:
    """frontend/lib/__tests__/windowLayout.test.ts asserts the same string; the
    estimate de-duplicates the saved and generated text case-insensitively."""
    from services.descriptions import window_description

    spec = {"type": "unit", "series": "classic", "width": 72, "height": 72, "colour_ext": "white",
            "glazing": {"loe180": True, "gas": "argon"},
            "layout": {"split": "rows", "sizes": ["2/3", "*"], "children": [
                {"op": "fixed"}, {"split": "cols", "children": [leaf("awning", "top"), leaf("awning", "top")]}]}}
    frontend = ('Classic 3 1/4" (WC-100 series) 3-section window unit - 72 x 72 in - Fixed / Awning | Awning - '
                "Sections: Fixed 72 x 48, Awning 36 x 24, Awning 36 x 24 - Exterior colour: white - LoE 180 - argon gas")
    assert window_description({"spec": spec}).casefold() == frontend.casefold()
    assert window_description({"spec": spec, "description": frontend}) == frontend


def test_estimate_pdf_draws_window_units() -> None:
    from services.estimate_documents import render_pdf, window_drawing_flowable
    from services.windowcity.layout import drawing

    geometry = drawing(unit(72, 72, AW5))
    assert [s["op"] for s in geometry["sections"]] == ["fixed", "awning", "awning"]
    assert drawing({"type": "window", "style": "WC-100", "width": 30, "height": 60})["sections"][0]["hinge"] == "left"
    combo = drawing({"type": "combination", "layout": {"cols": 2, "rows": 1}, "lites": [
        {"style": "WC-175", "width": 30, "height": 60}, {"style": "WC-100", "width": 30, "height": 60}]})
    assert combo["width"] == 60 and [s["op"] for s in combo["sections"]] == ["fixed", "casement"]
    door = drawing({"type": "patio_sliding", "nominal_ft": 6, "operation": "OX"})
    assert door["width"] == 71.625 and [s["op"] for s in door["sections"]] == ["fixed", "single_slider"]
    assert drawing({"type": "patio_sliding", "nominal_ft": 7}) is None
    assert window_drawing_flowable(geometry, 80, 60) is not None
    view = {"sections": {"windows": {"subtotal": 100, "lines": [
        {"description": "AW5", "energy": "ER 36", "qty": 1, "unit_price": 100, "line_total": 100, "drawing": geometry},
        {"description": "old line without drawing", "qty": 1, "unit_price": 0, "line_total": 0}]}}, "totals": {}}
    assert render_pdf(view)[:4] == b"%PDF"


def test_window_drawings_carry_the_exterior_colour() -> None:
    from reportlab.graphics.shapes import Rect
    from services.estimate_documents import window_drawing_flowable, window_frame_colours
    from services.windowcity.layout import drawing

    assert drawing(unit(72, 72, AW5))["exterior_colour"] == "white"
    assert drawing({**unit(72, 72, AW5), "colour_ext": "black"})["exterior_colour"] == "black"
    assert drawing({"type": "window", "style": "WC-100", "width": 30, "height": 60, "colour_ext": "Black"})["exterior_colour"] == "black"
    # Combinations keep the colour on their lites.
    combo = drawing({"type": "combination", "layout": {"cols": 2, "rows": 1}, "lites": [
        {"style": "WC-175", "width": 30, "height": 60, "colour_ext": "black"},
        {"style": "WC-100", "width": 30, "height": 60, "colour_ext": "black"}]})
    assert combo["exterior_colour"] == "black"
    assert drawing({"type": "patio_sliding", "nominal_ft": 6, "colour_ext": "black"})["exterior_colour"] == "black"

    assert window_frame_colours("black") == window_frame_colours("Jet Black") == ("#1f2328", "#0b0d10")
    assert window_frame_colours(None) == window_frame_colours("unknown") == window_frame_colours("white")
    black = window_drawing_flowable(drawing({**unit(72, 72, AW5), "colour_ext": "black"}), 80, 60)
    white = window_drawing_flowable(drawing(unit(72, 72, AW5)), 80, 60)
    frame_fill = lambda d: next(shape for shape in d.contents if isinstance(shape, Rect)).fillColor.hexval()
    assert frame_fill(black) == "0x1f2328"
    assert frame_fill(white) == "0xf8fafc"


def test_customer_view_colours_drawings_priced_before_they_carried_one() -> None:
    from types import SimpleNamespace

    from services.estimate_documents import _with_window_colours
    from services.windowcity.layout import drawing

    old = {k: v for k, v in drawing(unit(72, 72, AW5)).items() if k != "exterior_colour"}
    windows = {"subtotal": 100, "lines": [{"id": "a", "drawing": old}, {"id": "b", "drawing": old}, {"id": "c"}]}
    row = SimpleNamespace(tiers=[], windows=[
        {"id": "a", "spec": {**unit(72, 72, AW5), "colour_ext": "black"}},
        {"id": "b", "spec": unit(72, 72, AW5)}])
    lines = _with_window_colours(windows, row, {})["lines"]
    assert [line.get("drawing", {}).get("exterior_colour") for line in lines] == ["black", "white", None]
    # The option the customer picked decides the colour.
    row.tiers = [{"id": "t1", "window_overrides": {"colour_ext": "black"}}]
    lines = _with_window_colours(windows, row, {"selected_tier": "t1"})["lines"]
    assert [line["drawing"]["exterior_colour"] for line in lines[:2]] == ["black", "black"]
    current = {"lines": [{"id": "a", "drawing": drawing(unit(72, 72, AW5))}]}
    assert _with_window_colours(current, row, {}) is current


@pytest.mark.parametrize("width,severity", [(32, None), (36, "warning"), (37, "review")])
def test_wide_triple_casements_warn_to_36_then_need_review(width, severity) -> None:
    """Triple casements past the printed 32" are built to 36" with warranty (user rule 2026-10-16)."""
    single = price_quote({"lines": [unit(width, 42, leaf("casement", "left"), TRIPLE)]})
    mulled = price_quote({"lines": [unit(width * 2, 42, {"split": "cols", "children": [
        leaf("casement", "left"), leaf("casement", "right")]}, TRIPLE)]})
    for result, sections in ((single, 1), (mulled, 2)):
        assert [w["severity"] for w in result["warnings"]] == ([severity] * sections if severity else [])
        assert result["review_required"] is (severity == "review")


def _line(line_id, location, spec):
    return {"id": line_id, "location": location, "spec": spec}


def test_option_moves_collection_and_keeps_windows_the_collection_does_not_make() -> None:
    from services.customer_estimates import apply_tier_checked, kept_note

    windows = [
        _line("u1", "Living room", unit(72, 60, {"split": "cols", "sizes": ["*", "*", "*"], "children": [
            leaf("casement", "left"), leaf("fixed"), leaf("casement", "right")]})),
        _line("u2", "Kitchen", unit(48, 36, leaf("single_slider", "left"))),
        _line("w1", "Bath", {"type": "window", "style": "WC-100", "width": 24, "height": 36, "qty": 1,
                              "colour_ext": "white", "glazing": DOUBLE, "accessories": ACCESSORIES}),
    ]
    tier = {"window_overrides": {"series": "heritage", "colour_ext": "black", "glazing": {"triple": True}}}
    out, report = apply_tier_checked(windows, tier)

    assert out[0]["spec"]["series"] == "heritage"
    assert out[0]["spec"]["colour_ext"] == "black" and out[0]["spec"]["glazing"]["triple"] is True
    assert out[2]["spec"]["style"] == "HC-101"
    # Sliders aren't made in Heritage: the kitchen stays Classic but still takes the colour and glass.
    assert out[1]["spec"]["series"] == "classic"
    assert out[1]["spec"]["colour_ext"] == "black" and out[1]["spec"]["glazing"]["triple"] is True
    assert report["applied_lines"] == 3
    assert [(row["line_id"], row["change"]) for row in report["kept"]] == [("u2", "collection")]
    assert "not offered in the Heritage" in report["kept"][0]["reason"]
    assert kept_note(report["kept"]).startswith("Kitchen stays in the original collection")
    assert windows[0]["spec"]["series"] == "classic"  # the quoted lines are untouched


def test_option_colour_a_style_is_not_made_in_stays_as_quoted() -> None:
    from services.customer_estimates import apply_tier_checked

    windows = [
        _line("s1", "Basement", unit(48, 36, leaf("double_slider"))),
        _line("c1", "Den", unit(30, 48, leaf("casement", "left"))),
    ]
    out, report = apply_tier_checked(windows, {"window_overrides": {"colour_ext": "dark bronze"}})
    assert out[0]["spec"]["colour_ext"] == "white"
    assert out[1]["spec"]["colour_ext"] == "dark bronze"
    assert [(row["line_id"], row["change"]) for row in report["kept"]] == [("s1", "colour")]


def test_option_black_interior_forces_matching_exterior() -> None:
    from services.customer_estimates import apply_tier_checked

    windows = [_line("c1", "Den", unit(30, 48, leaf("casement", "left")))]
    out, report = apply_tier_checked(windows, {"window_overrides": {"colour_int": "black"}})
    assert out[0]["spec"]["colour_ext"] == "black" and out[0]["spec"]["colour_int"] == "black"
    assert not report["kept"]

    black = [_line("c1", "Den", {**unit(30, 48, leaf("casement", "left")), "colour_ext": "black", "colour_int": "black"})]
    out, _ = apply_tier_checked(black, {"window_overrides": {"colour_ext": "sandstone"}})
    assert out[0]["spec"]["colour_ext"] == "sandstone" and out[0]["spec"]["colour_int"] == "white"


def test_option_moves_a_layout_bow_without_touching_its_shape() -> None:
    from services.customer_estimates import apply_tier_checked

    bow = {**unit(120, 60, {"split": "cols", "sizes": ["*"] * 5, "children": [
        leaf("casement", "left"), leaf("fixed"), leaf("fixed"), leaf("fixed"), leaf("casement", "right")]}),
        "type": "bay_bow", "style": "bow", "head_seat": "8ft to 10ft wide", "accessories": []}
    out, report = apply_tier_checked([_line("b1", "Family room", bow)], {"window_overrides": {"series": "heritage"}})
    assert out[0]["spec"]["series"] == "heritage" and out[0]["spec"]["style"] == "bow"
    assert not report["kept"]


def test_black_in_out_moves_collection_with_a_white_interior() -> None:
    from services.customer_estimates import apply_tier_checked, kept_note

    black = {**unit(30, 48, leaf("casement", "left")), "colour_ext": "black", "colour_int": "black"}
    out, report = apply_tier_checked([_line("c1", "Den", black)], {"window_overrides": {"series": "heritage"}})
    assert out[0]["spec"]["series"] == "heritage"
    assert out[0]["spec"]["colour_ext"] == "black" and out[0]["spec"]["colour_int"] == "white"
    assert [row["line_id"] for row in report["adjusted"]] == ["c1"] and not report["kept"]
    assert "Den has a white interior" in kept_note(report["kept"], report["adjusted"])

    # Classic 400 isn't made in black at all: the window stays, and the reason says so.
    out, report = apply_tier_checked([_line("c1", "Den", black)], {"window_overrides": {"series": "classic_400"}})
    assert out[0]["spec"]["series"] == "classic"
    assert report["kept"][0]["reason"].startswith("Black isn't made on the WC-400 Casement")


def test_option_groups_send_picked_windows_one_way_and_the_rest_another() -> None:
    from services.customer_estimates import apply_tier_checked

    windows = [
        _line("f1", "Front", unit(30, 48, leaf("casement", "left"))),
        _line("f2", "Front", unit(36, 24, leaf("awning", "top"))),
        _line("r1", "Rear", unit(30, 48, leaf("casement", "left"))),
    ]
    tier = {
        "window_overrides": {"glazing": {"triple": True}},
        "line_groups": [{"line_ids": ["f1", "f2"], "overrides": {"series": "heritage", "colour_ext": "black"}}],
    }
    out, report = apply_tier_checked(windows, tier)
    front, rear = out[0]["spec"], out[2]["spec"]
    assert front["series"] == "heritage" and front["colour_ext"] == "black" and not front["glazing"].get("triple")
    assert out[1]["spec"]["series"] == "heritage"
    assert rear["series"] == "classic" and rear["colour_ext"] == "white" and rear["glazing"]["triple"] is True
    assert report["applied_lines"] == 3

    # Only picked windows change when the rest are left as quoted.
    only = {"window_overrides": {}, "line_groups": [{"line_ids": ["r1"], "overrides": {"colour_ext": "sandstone"}}]}
    out, report = apply_tier_checked(windows, only)
    assert [line["spec"]["colour_ext"] for line in out] == ["white", "white", "sandstone"]
    assert report["applied_lines"] == 1

    # Cantor takes a Heritage awning to 54" x 48" (past the printed 40" height) and asks
    # past that: a 48" high one moves, a 50" high one stays Classic with a readable reason.
    tall = [_line("a1", "Stair", unit(30, 48, leaf("awning", "top")))]
    out, report = apply_tier_checked(tall, {"window_overrides": {"series": "heritage"}})
    assert out[0]["spec"]["series"] == "heritage" and not report["kept"]
    taller = [_line("a1", "Stair", unit(30, 50, leaf("awning", "top")))]
    _, report = apply_tier_checked(taller, {"window_overrides": {"series": "heritage"}})
    assert report["kept"][0]["reason"] == (
        "The HC-126 Awning at 30\" × 50\" is over the factory's usual limit of 54\" × 48\" and needs the factory's OK")


def test_option_window_groups_save_price_and_bake_through_the_api(tmp_path, monkeypatch) -> None:
    from tests.test_customer_estimates import _client, _draft, _window_line

    client = _client(tmp_path, monkeypatch)
    draft = _draft(mixed=False)
    draft["windows"] = [_window_line("w1"), {**_window_line("w2"), "location": "Kitchen"}]
    draft["tiers"] = [{
        "id": "split", "name": "Front in Heritage",
        "window_overrides": {"colour_ext": "black"},
        "line_groups": [{"id": "g1", "line_ids": ["w2"], "overrides": {"series": "heritage"}}],
    }]
    created = client.post("/api/customer-estimates", json=draft).json()
    assert created["tiers"][0]["line_groups"][0]["line_ids"] == ["w2"]
    priced = client.post(f"/api/customer-estimates/{created['id']}/price").json()["pricing"]
    assert priced["tiers"][0]["applied_lines"] == 2 and not priced["tiers"][0].get("error")

    body = client.post(f"/api/customer-estimates/{created['id']}/apply-variation", json={"tier_id": "split"}).json()
    specs = {line["id"]: line["spec"] for line in body["estimate"]["windows"]}
    assert specs["w1"]["style"] == "WC-100" and specs["w1"]["colour_ext"] == "black"
    assert specs["w2"]["style"] == "HC-101" and specs["w2"]["colour_ext"] == "white"


def test_tempered_glass_is_priced_per_square_foot() -> None:
    """Cantor, December 2026: $8/sqft a side, six square feet minimum."""
    cfg = load_config()

    def tempered(width, height, sides, tree=None):
        glazing = {**DOUBLE, "tempered": sides}
        comps = price_unit({**unit(width, height, tree or leaf("fixed"), glazing), "accessories": []}, cfg, [])
        return [c for c in comps if "Tempered" in c.label]

    assert tempered(30, 60, 0) == []
    assert [(c.label, c.amount, c.dealer(cfg)) for c in tempered(30, 60, 1)] == [("Tempered glass (1 side)", 100.0, 49.38)]
    assert [(c.label, c.amount, c.dealer(cfg)) for c in tempered(30, 60, "2")] == [("Tempered glass (2 sides)", 200.0, 98.75)]
    assert tempered(20, 24, 1)[0].amount == 48.0  # under the 6 sqft minimum
    assert tempered(30, 41, 1)[0].amount == 72.0  # 8.5 sqft bills as 9
    # Nothing else on the window moves, and its energy rating stands.
    assert energy_rating("WC-100", {**DOUBLE, "tempered": 2}) == energy_rating("WC-100", DOUBLE)
    for wrong in (True, "yes", 3):
        with pytest.raises(CatalogError, match="1 or 2 sides"):
            tempered(30, 60, wrong)


def test_tempered_glass_on_one_section_charges_that_section_only() -> None:
    from services.customer_estimates import apply_tier
    from services.descriptions import window_description

    tree = {"split": "rows", "sizes": [40, 20], "children": [
        leaf("casement", "left"), {"op": "fixed", "glazing": {"tempered": 2}}]}
    spec = unit(60, 60, tree)
    comps = [c for c in price_unit(spec, load_config(), []) if "Tempered" in c.label]
    assert [c.label for c in comps] == ["S2 Fixed: Tempered glass (2 sides)"]
    text = window_description(spec)
    assert "Casement (left) 60 x 40, Fixed 60 x 20 tempered glass (both sides)" in text
    # A glass upgrade across the estimate keeps the safety glass.
    fits = {**spec, "layout": {**tree, "children": [leaf("fixed"), tree["children"][1]]}}
    upgraded = apply_tier([{"spec": fits}], {"window_overrides": {"glazing": {"triple": True}}})[0]["spec"]
    assert upgraded["layout"]["children"][1]["glazing"] == {"tempered": 2, "triple": True}
    whole = window_description(unit(60, 60, tree, {**DOUBLE, "tempered": 2}))
    assert whole.count("empered") == 1 and "Tempered glass (both sides)" in whole
    alone = window_description(unit(30, 60, {"op": "fixed", "glazing": {"tempered": 1}}))
    assert "Tempered glass (one side)" in alone
    # Patio door glass is tempered already.
    assert "Tempered" not in window_description({"type": "patio_sliding", "nominal_ft": 6, "glazing": {"tempered": 2}})


def test_a_tempered_triple_is_tempered_on_all_three_panes() -> None:
    """Window City tempers every pane of a tempered triple (order BVS0418 item 10, quote 63278 item 2)."""
    from services.customer_estimates import apply_tier
    from services.descriptions import window_description

    triple = {**DOUBLE, "triple": True, "gas": "90/5", "tempered": 3}
    comps = [c for c in price_unit({**unit(30, 60, leaf("fixed"), triple), "accessories": []}, load_config(), [])
             if "Tempered" in c.label]
    assert [(c.label, c.amount) for c in comps] == [("Tempered glass (3 sides)", 300.0)]
    assert "Tempered glass (all three panes)" in window_description(unit(30, 60, leaf("fixed"), triple))
    # An option that makes it double glass keeps the safety glass on both sides, as double glass can have it.
    tree = {"split": "cols", "sizes": ["*", "*"], "children": [leaf("fixed"), {"op": "fixed", "glazing": {"tempered": 3}}]}
    made = apply_tier([{"spec": unit(60, 60, tree, triple)}],
                      {"window_overrides": {"glazing": {"triple": False, "gas": "argon"}}})[0]["spec"]
    assert made["glazing"]["tempered"] == 2 and made["layout"]["children"][1]["glazing"]["tempered"] == 2
    assert price_unit({**made, "accessories": []}, load_config(), [])


def test_size_reasons_name_no_maker() -> None:
    """The window walkthrough shows these to the customer (services/window_compare.py)."""
    from services.customer_estimates import friendly_reason

    reasons = [
        "WC-175 96x70: Window City's maximum is 72\" wide and 72\" tall — divide the opening",
        "HC-476 94x70: 45.7 sqft exceeds the 35 sqft triple-pane glass limit — confirm with Window City",
        "WC-201 41x60: outside the printed double range (12-40\" wide x 12-72\" tall, book p.95). Cantor takes it, "
        "but Window City gives no warranty past the recommended size",
        "WC-125 60x42: over Cantor's maximum of 54\" wide x 48\" tall. Cantor asks before accepting it",
    ]
    said = [friendly_reason(reason) for reason in reasons]
    assert not [text for text in said if "Window City" in text or "Cantor" in text]
    assert said[0].endswith("isn't made 96\" × 70\" in one frame (up to 72\" × 72\"); divide the opening")
    assert said[1].endswith("is over 35 sq ft of triple glass and needs the factory's OK")
    assert said[2].endswith("at 41\" × 60\" is past the factory's recommended size and has no warranty")
    assert said[3].endswith("at 60\" × 42\" is over the factory's usual limit of 54\" × 48\" and needs the factory's OK")
    # WC-175 past 72" x 72": a custom quote up to the largest single frame Window City has made (96x70), past it
    # divide the opening; the printed 84" x 90" range doesn't apply inside a custom quote.
    unit80 = {"type": "unit", "series": "classic", "width": 80, "height": 60, "colour_ext": "white",
              "glazing": {"loe180": True, "gas": "argon"}, "layout": {"op": "fixed"}}
    held = price_quote({"lines": [{**unit80, "width": 96, "height": 70}]})["warnings"]
    assert [(m["severity"], m["code"]) for m in held] == [("review", "custom_quote")]
    assert friendly_reason(held[0]["message"]).endswith(
        "at 96\" × 70\" is a custom size: the factory prices it on request, so the price shown is an estimate and the "
        "final price follows")
    past = price_quote({"lines": [{**unit80, "width": 100, "height": 60}]})["warnings"]
    assert friendly_reason(past[0]["message"]).endswith("isn't made 100\" × 60\" in one frame (up to 96\" × 70\"); "
                                                         "divide the opening")
    assert price_quote({"lines": [{**unit80, "width": 72, "height": 72}]})["warnings"] == []
    hung = friendly_reason("WC-201 44x60: over Cantor's maximum of 42\" wide. Cantor asks before accepting it; "
                           "Window City gives no warranty on a single hung past its recommended size")
    assert hung.endswith("at 44\" × 60\" is over the factory's usual limit of 42\" wide, needs the factory's OK "
                         "and has no warranty")


def test_a_laminated_i89_pane_is_one_charge_with_the_i89_included() -> None:
    """As Cantor's price report names them (2026-12-18): clear laminated (L30) 10.00/sqft list, 3.50 net;
    laminated i89 (L89) one line at 13.00 list, 4.50 net, with no separate i89 charge."""
    cfg = load_config()

    def glass(glazing):
        comps = price_unit({**unit(36, 48, leaf("fixed"), glazing), "accessories": []}, cfg, [])
        return [(c.label, round(c.dealer(cfg), 2)) for c in comps if "aminated" in c.label or "i89" in c.label]

    assert glass({**DOUBLE, "laminated": True}) == [("Laminated inside pane", 42.0)]                # 12 sqft x 3.50
    assert glass({**DOUBLE, "laminated": True, "i89": True}) == [("Laminated i89 inside pane", 54.0)]  # x 4.50
    assert glass({**DOUBLE, "i89": True}) == [("i89 inside pane", 21.0)]                          # 12 sqft x 1.75
    assert glass(DOUBLE) == []


WC175 = {"type": "unit", "series": "classic", "width": 96, "height": 70, "colour_ext": "white",
         "glazing": {"loe180": True, "gas": "argon"}, "layout": {"op": "fixed"}}


@pytest.mark.parametrize(("width", "height", "held"), [
    (72, 72, None),            # Cantor takes it
    (80, 60, "custom_quote"),  # BVS0518
    (96, 60, "custom_quote"),  # BVS0516
    (96, 70, "custom_quote"),  # 125401163, the largest made
    (96, 72, "catalog_warning"), (100, 60, "catalog_warning"), (60, 80, "catalog_warning"),  # never made: divide
])
def test_a_big_wc175_is_a_custom_quote_up_to_the_largest_window_city_has_made(width, height, held) -> None:
    result = price_quote({"lines": [{**WC175, "width": width, "height": height}]})
    assert [m["code"] for m in result["warnings"]] == ([held] if held else [])
    assert result["review_required"] is bool(held)
    assert bool(result["lines"][0].get("custom_quote")) is (held == "custom_quote")
    if held == "catalog_warning":
        assert result["warnings"][0]["message"].endswith('divide the opening: the largest Window City has made is 96" x 70"')


def test_window_citys_price_settles_a_custom_quote_for_that_window_only() -> None:
    asked = price_quote({"lines": [WC175]})["lines"][0]["custom_quote"]
    assert asked["needed"] and not asked.get("priced") and asked["book_dealer_each"] > 0
    entry = {"dealer": 1457.82, "ref": "63999", "key": asked["key"]}

    # Quantity and room don't change which window it is.
    priced = price_quote({"lines": [{**WC175, "qty": 2, "location": "Den", "custom_quote": entry}]})
    line = priced["lines"][0]
    assert priced["review_required"] is False
    assert [m["severity"] for m in priced["warnings"]] == ["warning"]
    assert "priced from Window City's custom quote 63999: 1,457.82 dealer each" in priced["warnings"][0]["message"]
    assert (line["dealer_each"], line["dealer_total"]) == (1457.82, 2915.64)
    assert line["custom_quote"]["priced"] and line["custom_quote"]["dealer_each"] == 1457.82

    # Another colour is another window: held again, and the rep is told to ask again.
    black = price_quote({"lines": [{**WC175, "colour_ext": "black", "custom_quote": entry}]})
    assert black["review_required"] is True and black["lines"][0]["custom_quote"]["stale"]
    assert black["warnings"][0]["message"].endswith("so ask again")

    # A size Cantor prices itself ignores a price put on it.
    plain = price_quote({"lines": [{**WC175, "width": 70, "custom_quote": {**entry, "dealer": 1.0}}]})
    assert "custom_quote" not in plain["lines"][0] and plain["lines"][0]["dealer_each"] > 1.0


def test_the_estimate_says_a_custom_sizes_price_follows_until_window_city_prices_it() -> None:
    from services.customer_estimates import CUSTOM_SIZE_NOTE, price_customer_estimate
    from services.windowcity.insights import line_insights

    def estimate(spec):
        return price_customer_estimate(windows=[{"id": "w1", "location": "Living room", "spec": spec}], doors=[],
                                       commercial={"preset_id": "standard", "negotiated_discount_percent": 0})

    held = estimate({**WC175, "qty": 1})
    assert held["review_required"] is True  # can't be finalized on the book price
    assert held["sections"]["windows"]["lines"][0]["price_note"] == CUSTOM_SIZE_NOTE
    key = held["window_quote"]["lines"][0]["custom_quote"]["key"]
    priced = estimate({**WC175, "qty": 1, "custom_quote": {"dealer": 1457.82, "ref": "63999", "key": key}})
    assert priced["review_required"] is False
    assert "price_note" not in priced["sections"]["windows"]["lines"][0]
    # The rep's price check compares every glass at the book price, not against Window City's price.
    checked = line_insights({**WC175, "custom_quote": {"dealer": 1457.82, "ref": "63999", "key": key}})
    assert checked["dealer_each"] == held["window_quote"]["lines"][0]["custom_quote"]["book_dealer_each"]
