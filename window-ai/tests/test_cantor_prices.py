"""Prices Window City's own Cantor software printed, reproduced line by line.

Doors were read from Cantor price reports on 2026-12-17 (test order 125401135
and order 125401090); the fixture holds lines from 2025-2026 orders with the
dealer price printed on the order.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.windowcity.quote import load_config, price_quote

PRINTED = json.loads((Path(__file__).parent / "fixtures" / "cantor_printed_prices.json").read_text(encoding="utf-8"))

LOE = {"loe180": True, "gas": "argon"}
TRIPLE = {**LOE, "triple": True}
LAMINATED = {**LOE, "laminated": True}


def _dealer(spec: dict) -> float:
    return price_quote({"lines": [spec]})["totals"]["dealer_cost"]


def _door(width, height, ext="white", inside="white", glazing=LOE, **extra) -> dict:
    return {"type": "patio_sliding", "operation": "OX", "assembled": False, "width": width, "height": height,
            "colour_ext": ext, "colour_int": inside, "glazing": glazing, **extra}


@pytest.mark.parametrize(("spec", "expected"), [
    (_door(58, 82), 1300.86),
    (_door(70, 82), 1441.80),
    (_door(94, 82), 1692.90),
    (_door(72, 94), 2178.90),       # 72" wide prices as the next size up, 8'
    (_door(58, 90.5), 1705.86),
    (_door(58, 82, glazing=TRIPLE), 2240.46),
    (_door(70, 82, glazing=TRIPLE), 2446.20),
    (_door(94, 82, glazing=TRIPLE), 2813.12),
    (_door(58, 82, glazing=LAMINATED), 1675.08),
    (_door(70, 82, glazing=LAMINATED), 1895.40),
    (_door(94, 82, glazing=LAMINATED), 2293.92),
    (_door(94, 95.5, glazing=LAMINATED), 2779.92),
    (_door(70, 82, "black", "black", LAMINATED), 2570.13),
    (_door(116, 97, operation="OXXO"), 4464.72),
    # Order 125401090 item 1: jet black, i89, kick lock, assembled, 4 1/2" jamb.
    (_door(72, 98, "jet black", glazing={**LOE, "i89": True}, assembled=True, kick_lock=True,
           accessories=[{"kind": "wood_jamb", "depth_in": 4.5}]), 3557.65),
], ids=lambda v: f"{v['width']}x{v['height']}" if isinstance(v, dict) else str(v))
def test_custom_patio_doors_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


@pytest.mark.parametrize("row", PRINTED, ids=lambda r: f"{r['order']}-{r['item']}")
def test_printed_order_lines_match_cantor(row) -> None:
    assert _dealer(row["spec"]) == pytest.approx(row["dealer"], abs=0.06)


# Second pass, 2026-12-17: order 125401186 rows changed in Cantor's Detail screen,
# priced, and cancelled. Brickmould, 4 1/2" jamb, kick lock, assembled.
TRIM = [{"kind": "brickmould", "name": "Brickmould EP326 installed"}, {"kind": "wood_jamb", "depth_in": 4.5}]
I89 = {**LOE, "i89": True}


def _trimmed(width, height, ext="jet black", inside="white", glazing=I89, **extra) -> dict:
    return _door(width, height, ext, inside, glazing, operation="XO", assembled=True, kick_lock=True,
                 accessories=TRIM, **extra)


@pytest.mark.parametrize(("spec", "expected"), [
    (_trimmed(96, 82), 3653.51),
    (_trimmed(95.75, 82), 3653.51),                     # anything over 95 5/8" wide is the over-8' price
    (_trimmed(96, 82, "black", "black"), 4120.07),      # black/black 1272 + black hardware 140
    (_trimmed(96, 82, glazing=LAMINATED), 3763.67),     # laminated 231 a panel over 8', not 371
    (_trimmed(96, 82, glazing=TRIPLE), 4620.65),        # 2x LoE 126 + triple 234 + custom 400 a panel
    (_trimmed(68, 95.75), 3164.27),                     # over 95 5/8" tall: the top height band
    (_trimmed(68, 82, "dark bronze"), 2255.66),
    (_trimmed(68, 82, "charcoal"), 2255.66),
    (_trimmed(68, 82, "sandstone"), 2252.60),           # brickmould colour 15%, not 20%
    (_trimmed(68, 82, "sandalwood"), 2252.60),
], ids=lambda v: f"{v['width']}x{v['height']}-{v['colour_ext']}" if isinstance(v, dict) else str(v))
def test_door_options_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


def test_eight_foot_door_blinds_match_cantor() -> None:
    door = {"type": "patio_sliding", "nominal_ft": 8, "operation": "XO", "colour_ext": "jet black",
            "kick_lock": True, "assembled": True, "accessories": TRIM, "glazing": {**LOE, "blinds": True}}
    assert _dealer(door) == pytest.approx(2805.35, abs=0.02)


def test_loe_272_is_refused_on_sliding_doors() -> None:
    from services.windowcity.catalog import CatalogError

    with pytest.raises(CatalogError, match="not offered on sliding doors"):
        _dealer({"type": "patio_sliding", "nominal_ft": 6, "operation": "XO", "colour_ext": "white",
                 "glazing": {**LOE, "coating": "loe272"}})


# Third pass, 2026-12-17: one window of each slider and hung style added to
# order 125401186 (white, LoE 180, argon), priced in Cantor and cancelled.
def _unit(op, width, height, series="classic", ext="white", glazing=LOE, accessories=(), **node) -> dict:
    return {"type": "unit", "series": series, "width": width, "height": height, "colour_ext": ext,
            "glazing": glazing, "layout": {"op": op, **node}, "accessories": list(accessories)}


BM = {"kind": "brickmould", "name": '1" brickmould (classic)'}


@pytest.mark.parametrize(("spec", "expected"), [
    (_unit("single_slider", 60, 36, hinge="left"), 277.20),                    # WC-200 XO
    (_unit("single_slider", 60, 36, hinge="left", accessories=[BM]), 353.69),  # BM grows the billed area
    (_unit("single_hung", 36, 60), 290.83),                                    # WC-201
    (_unit("double_hung", 36, 60), 307.23),                                    # WC-251
    (_unit("double_slider", 60, 36), 295.68),                                  # WC-250
    (_unit("single_slider", 60, 36, hinge="left", style="WC-300"), 277.20),    # lift-out, same rate over 12 sqft
    # WC-200 end vents (XOX), jet black, i89, BM: the 18 sqft minimum covers the
    # base and every glass option. Cantor 543.84 with a 4 1/2" jamb, which it
    # billed at 6.00/ft on this window (5.00 on every other one): 543.84 - 77.00.
    (_unit("single_slider", 60, 36, ext="jet black", glazing={**LOE, "i89": True},
           accessories=[BM], end_vent=True), 466.84),
], ids=lambda v: f"{v['layout']['op']}-{v['width']}x{v['height']}" if isinstance(v, dict) else str(v))
def test_slider_and_hung_windows_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


def test_end_vents_are_a_single_slider_option() -> None:
    from services.windowcity.catalog import CatalogError

    with pytest.raises(CatalogError, match="end vents"):
        _dealer(_unit("double_slider", 60, 36, end_vent=True))


# Bays from Cantor's price reports: an assembled bay with no head & seat bills
# 'mulled elements assembled' 350, brickmould and jamb by the foot round the
# frame, couplers at 3.00/ft on (lites + 1) lengths of the billed height, and
# lites grown by an equal share of the brickmould.
def _bay(series, angle, width, height, sizes, glazing, jamb_in, fixed_glazing=None) -> dict:
    return {"type": "bay_bow", "style": "bay", "series": series, "angle": angle, "width": width,
            "height": height, "colour_ext": "white", "glazing": glazing, "welded_brickmould_lites": 3,
            "layout": {"split": "cols", "sizes": [*sizes, "*"], "children": [
                {"op": "casement", "hinge": "right"},
                {"op": "fixed", **({"glazing": fixed_glazing} if fixed_glazing else {})},
                {"op": "casement", "hinge": "left"}]},
            "accessories": [{"kind": "wood_jamb", "depth_in": jamb_in, "finish": "primed"}]}


@pytest.mark.parametrize(("spec", "expected"), [
    # 125401186 item 8: Classic, 28 : 38 1/4 : 28, 30 degrees, 5 1/2" jamb.
    (_bay("classic", 30, 94.2526, 60, [28, 38.2526], LOE, 5.5), 1424.13),
    # 125401188 item 1: Heritage Max triple, 90/5 gas, 4 mm centre glass, 45 degrees.
    (_bay("heritage_maximum", 45, 114.7748, 64.3658, [24.6215, 65.5318],
          {"loe180": True, "gas": "90/5", "triple": True}, 2.25, {"thickness_mm": 4}), 2163.34),
], ids=["classic-bay3", "heritage-max-bay3"])
def test_bays_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


# Bays and bows read in Cantor on 2026-12-17 (price reports, or the price an
# order stored where the report was not opened). Cantor prices an order by the
# rules of its date; orders entered before about 20 May 2025 still net Neat on
# a triple at 1.99/sqft, so those are priced with that rate.
NEAT_TRIPLE = {"coating": "neat", "loe180": True, "triple": True, "gas": "90/5"}
NEAT_DOUBLE = {"coating": "neat", "loe180": True, "gas": "argon"}
NEAT_I89 = {"coating": "neat", "loe180": True, "i89": True, "gas": "argon"}
LOE_TRIPLE_9005 = {"loe180": True, "triple": True, "gas": "90/5"}
JAMB_625 = {"kind": "wood_jamb", "depth_in": 6.25, "finish": "primed"}
BEFORE_MAY_2025 = {"item_discounts": {"neat_triple": 0.646104}}
C_R, C_L, F = ("casement", "right"), ("casement", "left"), ("fixed",)


def _baybow(style, angle, series, width, height, sizes, ops, glazing, ext="white", inside="white", **extra) -> dict:
    return {"type": "bay_bow", "style": style, "angle": angle, "series": series, "width": width,
            "height": height, "colour_ext": ext, "colour_int": inside, "glazing": glazing,
            "layout": {"split": "cols", "sizes": [*sizes, "*"], "children": [
                {"op": op[0], **({"hinge": op[1]} if len(op) > 1 else {})} for op in ops]}, **extra}


def _priced(spec: dict, overrides: dict | None = None) -> dict:
    return price_quote({"lines": [spec]}, load_config(overrides))["lines"][0]


@pytest.mark.parametrize(("spec", "overrides", "expected"), [
    # 125400816 item 1: Heritage Max bow, plywood head & seat 8-10 ft, insulated, black in/out.
    (_baybow("bow", 10, "heritage_maximum", 107.9314, 62.5, [21.5613, 21.5363, 21.5363, 21.5363],
             [C_L, F, F, F, C_R], NEAT_TRIPLE, "black", "black", head_seat="8ft to 10ft wide", insulated=True),
     BEFORE_MAY_2025, 2863.29),
    # 125400811 item 8: Classic bow, welded brickmould, 6 1/4" jamb.
    (_baybow("bow", 10, "classic", 91.6022, 63.0024, [22.9005, 22.9006, 22.9005], [C_R, F, F, C_L],
             NEAT_TRIPLE, welded_brickmould_lites=4, accessories=[JAMB_625]), BEFORE_MAY_2025, 1748.72),
    # 125400811 item 14: 30-degree bay; the 41 1/8" centre lite bills 42 wide.
    (_baybow("bay", 30, "classic", 89.1832, 63.0024, [24, 41.1832], [C_R, F, C_L],
             NEAT_TRIPLE, welded_brickmould_lites=3, accessories=[JAMB_625]), BEFORE_MAY_2025, 1651.41),
    # 125400741 item 1: 5-lite bow, Neat double glass.
    (_baybow("bow", 10, "classic", 127.9777, 60.0024, [25.5955] * 4, [C_L, F, F, F, C_R],
             NEAT_DOUBLE, welded_brickmould_lites=5, accessories=[JAMB_625]), None, 1865.71),
    # 125400895 item 5: bow assembled with a jamb and no brickmould, charcoal outside.
    (_baybow("bow", 10, "classic", 98.1771, 44, [24.5443, 24.5443, 24.5442], [C_R, F, F, C_L],
             NEAT_TRIPLE, "charcoal", assembled=True, accessories=[JAMB_625]), BEFORE_MAY_2025, 1519.17),
    # 125401103 item 1 (stored, April 2026): loose bay, no assembly, no trim.
    (_baybow("bay", 45, "classic", 113.9013, 65, [24.7487, 64.4039], [C_R, F, F], LOE_TRIPLE_9005),
     None, 1343.55),
    # 125401028 item 3 (stored, September 2025): assembled with a jamb only, black outside.
    (_baybow("bay", 45, "classic", 92.6386, 67, [26.0074, 40.6238], [C_R, F, C_L], LOE_TRIPLE_9005,
             "black", assembled=True, accessories=[JAMB_625]), None, 1841.55),
    # 125401173 item 3: Heritage Max bay, heritage brickmould, black in/out (couplers x1.2).
    (_baybow("bay", 30, "heritage_maximum", 107.0026, 67, [28, 51.0026], [C_R, F, C_L], NEAT_I89,
             "black", "black", welded_brickmould_lites=3, accessories=[JAMB_625]), None, 2569.39),
], ids=["bow5-head-seat-insulated-black", "bow4-brickmould", "bay3-brickmould-30", "bow5-neat-double",
        "bow4-assembled-jamb-only", "bay3-loose", "bay3-assembled-jamb-only", "bay3-heritage-brickmould-black"])
def test_bays_and_bows_match_cantor(spec, overrides, expected) -> None:
    assert _priced(spec, overrides)["dealer_each"] == pytest.approx(expected, abs=0.02)


def test_argon_on_a_triple_bay_is_free() -> None:
    # 125401103 item 8: loose 5-lite bay, LoE/LoE triple with argon. Cantor
    # lists the argon (12.00 a lite) and discounts all of it.
    line = _priced(_baybow("bay", 45, "classic", 113.9013, 65, [24.7487, 21.4596, 21.4846, 21.4597],
                           [C_R, F, F, F, C_L], {**LOE_TRIPLE_9005, "gas": "argon"}))
    argon = [c for c in line["components"] if "Argon (free on triple)" in c["label"]]
    assert len(argon) == 5 and all(c["dealer"] == 0 for c in argon)
    assert line["dealer_each"] == pytest.approx(1486.94, abs=0.02)
    assert any("couplers 33 lf" in c["label"] for c in line["components"])
    assert not any("assembled" in c["label"] for c in line["components"])


@pytest.mark.parametrize(("spec", "expected"), [
    # 125400770 items 8 and 11: head & seat up to 8 ft, steel ordered in both joints.
    (_baybow("bay", 45, "classic", 99.6439, 69.5, [26, 47.6439], [C_R, F, C_L], NEAT_TRIPLE, "black",
             head_seat="up to 8ft wide", steel=True), 528.74),
    (_baybow("bay", 45, "classic", 98.8155, 63, [26, 46.8155], [C_R, F, C_L], NEAT_TRIPLE, "black",
             head_seat="up to 8ft wide", steel=True), 507.18),
    # 125400817 item 1: insulated head & seat at full list, black in/out couplers x1.2.
    (_baybow("bow", 10, "classic", 109.5864, 62.5, [21.9173] * 4, [C_L, F, F, F, C_R], NEAT_TRIPLE,
             "black", "black", head_seat="8ft to 10ft wide", insulated=True), 805.20),
], ids=["head-seat-steel-70in", "head-seat-steel-64in", "insulated-black-bow"])
def test_bay_assembly_charges_match_cantor(spec, expected) -> None:
    line = _priced(spec)
    assembly = sum(c["dealer"] for c in line["components"] if not c["label"].startswith("lite"))
    assert assembly == pytest.approx(expected, abs=0.02)


# Order 125401099 (Cantor price reports, 2026-12-17): white doors, brickmould,
# 3/4" drywall return, kick lock, assembled, the Classic-10 key-lock handle.
# The key lock is 40 a handle set (its dummy set too); the drywall return runs
# round all four sides of the brickmould size (30 ft on the 8', 34 ft on the 10').
def _colacci(nominal, operation, glazing) -> dict:
    return {"type": "patio_sliding", "nominal_ft": nominal, "operation": operation, "colour_ext": "white",
            "colour_int": "white", "glazing": glazing, "assembled": True, "kick_lock": True,
            "handle": "classic-10 key lock",
            "accessories": [{"kind": "brickmould", "name": "Brickmould EP326 installed"},
                            {"kind": "misc", "name": "Drywall or Wood Return"}]}


@pytest.mark.parametrize(("spec", "expected"), [
    (_colacci(10, "OXXO", LOE), 2257.68),
    (_colacci(10, "OXXO", TRIPLE), 2840.88),
    (_colacci(8, "OX", LOE), 1287.94),
    (_colacci(8, "OX", {**LOE, "i89": True}), 1552.00),
], ids=["10ft", "10ft-triple", "8ft", "8ft-i89"])
def test_key_lock_doors_with_drywall_return_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


# Order 125401128 as Cantor holds it (items 5 and 6 became casements after the
# drawings were printed): jet black, triple LoE 180, 90/5 gas.
@pytest.mark.parametrize(("op", "width", "height", "hinge", "expected"), [
    ("casement", 21.5, 53.5, "left", 319.40),
    ("fixed", 26.625, 53.5, None, 279.20),
    ("casement", 27.25, 72, "left", 491.52),      # sash reinforcement
    ("casement", 34.25, 52.25, "left", 421.99),   # wider than the printed 32" triple casement
    ("casement", 29.25, 62.25, "right", 470.70),
])
def test_order_125401128_triple_windows_match_cantor(op, width, height, hinge, expected) -> None:
    spec = _unit(op, width, height, ext="jet black", glazing={"loe180": True, "triple": True, "gas": "90/5"},
                 **({"hinge": hinge} if hinge else {}))
    assert _dealer({**spec, "colour_int": "white"}) == pytest.approx(expected, abs=0.04)


# Order 125401063 (Cantor price report, 2026-12-17): white WC-201 single hungs,
# LoE 180, argon, 1" brickmould and 6 1/4" primed jamb. Cantor prices frost per
# sash, so one frosted sash is half the tint charge (12.00 of 24.00 list).
JAMB_625 = {"kind": "wood_jamb", "name": '6 1/4"', "depth_in": 6.25, "finish": "primed"}


@pytest.mark.parametrize(("width", "height", "glazing", "expected"), [
    (20, 36, {**LOE, "frost_tint": True, "tint": "frosted", "tint_one_sash": True}, 283.36),
    (42, 54, LOE, 472.93),
], ids=["one-frosted-sash", "clear"])
def test_single_hungs_with_one_frosted_sash_match_cantor(width, height, glazing, expected) -> None:
    assert _dealer(_unit("single_hung", width, height, glazing=glazing, accessories=[BM, JAMB_625])) \
        == pytest.approx(expected, abs=0.02)


def test_one_sash_tint_on_a_casement_is_charged_whole_with_a_warning() -> None:
    frosted = {**LOE, "frost_tint": True, "tint": "frosted"}
    quote = price_quote({"lines": [_unit("casement", 24, 36, glazing={**frosted, "tint_one_sash": True}, hinge="left")]})
    whole = price_quote({"lines": [_unit("casement", 24, 36, glazing=frosted, hinge="left")]})
    assert quote["totals"]["dealer_cost"] == whole["totals"]["dealer_cost"]
    assert any("one sash" in str(w) for w in quote["lines"][0].get("warnings") or quote.get("warnings") or [])


# Lift-outs and the 4 1/2" WC-400 series, read from Cantor on 2026-12-17
# (orders 125400937, 125401167, 125401176 and 125401168; price reports at
# today's prices, every order left unsaved).
G4 = {**LOE, "thickness_mm": 4}
G6 = {**LOE, "thickness_mm": 6}
LOE_I89 = {**LOE, "i89": True}
JAMB_45 = {"kind": "wood_jamb", "name": '4 1/2"', "depth_in": 4.5, "finish": "primed"}
JAMB_55 = {"kind": "wood_jamb", "name": '5 1/2"', "depth_in": 5.5, "finish": "primed"}
FLANGE = {"kind": "misc", "name": "Nailing Flange"}


def _mulled(series, width, height, split, sizes, children, glazing, accessories, ext="white", **extra) -> dict:
    return {"type": "unit", "series": series, "width": width, "height": height, "colour_ext": ext,
            "colour_int": "white", "glazing": glazing, "accessories": accessories,
            "layout": {"split": split, "sizes": sizes, "children": children}, **extra}


@pytest.mark.parametrize(("spec", "expected"), [
    # WC-325 single lift-out, 4 mm, 6 1/4" jamb: base 254.28, jamb 100.33, LoE 25.56, 4 mm 2 x 19.17, gas 12.78
    (_unit("single_slider", 45, 39, glazing=G4, accessories=[JAMB_625], style="WC-325"), 332.09),
    # Small and tempered both sides: 6 sqft minimum, tempered 48.00 a side
    (_unit("single_slider", 31.5, 18.5, glazing={**G4, "tempered": 2}, accessories=[JAMB_625], style="WC-325"),
     251.20),
    # WC-350 double lift-out with a set of vent latches (2.00 list)
    (_unit("double_slider", 39, 39, glazing=LOE_I89, accessories=[BM, JAMB_45], style="WC-350",
           vent_latches=True), 344.49),
], ids=["wc325", "wc325-small-tempered", "wc350-vent-latches"])
def test_lift_out_sliders_match_cantor(spec, expected) -> None:
    assert _dealer(spec) == pytest.approx(expected, abs=0.02)


def test_vent_latches_are_a_double_slider_and_double_hung_option() -> None:
    plain = _dealer(_unit("double_slider", 39, 39, glazing=LOE_I89, style="WC-350"))
    assert _dealer(_unit("double_slider", 39, 39, glazing=LOE_I89, style="WC-350", vent_latches=True)) \
        == pytest.approx(plain + 1.54, abs=0.01)
    quote = price_quote({"lines": [_unit("casement", 24, 36, hinge="left", vent_latches=True)]})
    assert quote["totals"]["dealer_cost"] == _dealer(_unit("casement", 24, 36, hinge="left"))
    assert any("vent latches" in str(w) for w in quote["lines"][0].get("warnings") or quote.get("warnings") or [])


def test_fixed_over_lift_out_without_steel_matches_cantor() -> None:
    # 125400937 item 7: a 71" horizontal joint Window City left without steel.
    # Sections 7.1 585.47 + 7.2 361.93, assembly (jamb) 127.57.
    tempered = {"tempered": 2}
    spec = _mulled("classic", 71, 70, "rows", [45.5, "*"],
                   [{"op": "slim_fixed", "glazing": tempered},
                    {"op": "single_slider", "style": "WC-325", "glazing": tempered}],
                   G4, [JAMB_625], steel=False)
    assert _dealer(spec) == pytest.approx(1074.97, abs=0.06)
    # By the rule a 71" horizontal joint takes steel, which also narrows the slider
    assert _dealer({**spec, "steel": None}) > 1074.97 + 60


@pytest.mark.parametrize(("spec", "expected"), [
    # WC-400 casement, LoE+i89, 1" BM, 5 1/2" jamb (125401176 item 2)
    (_unit("casement", 33, 50, series="classic_400", glazing=LOE_I89, accessories=[BM, JAMB_55], hinge="left"),
     446.00),
    # WC-400 casement + WC-475 fixed, 67" vertical joint without steel (item 3)
    (_mulled("classic_400", 68, 67, "cols", [34, "*"], [{"op": "casement", "hinge": "left"}, {"op": "fixed"}],
             LOE_I89, [BM, JAMB_55], steel=False), 996.86),
    # Charcoal, 6 mm, nailing flange; tempered on 10.33 sqft bills 11 (125401168 item 7)
    (_unit("fixed", 61.5, 24, series="classic_400", ext="charcoal", glazing={**G6, "tempered": 1},
           accessories=[FLANGE]), 334.17),
    # Casement on 10.89 sqft: tempered bills 11 (item 12)
    (_unit("casement", 27, 54.5, series="classic_400", ext="charcoal", glazing={**G6, "tempered": 1},
           accessories=[FLANGE], hinge="left"), 411.58),
    # Sections on 11.67 sqft: tempered bills the exact size, 93.33 (item 11)
    (_mulled("classic_400", 57, 54.5, "cols", [28.5, "*"],
             [{"op": "casement", "hinge": "left", "glazing": {"tempered": 1}}, {"op": "fixed", "glazing": {"tempered": 1}}],
             G6, [FLANGE], ext="charcoal", steel=False), 770.68),
], ids=["casement", "casement+fixed-no-steel", "fixed-tempered-10.33", "casement-tempered-10.89",
        "mulled-tempered-11.67"])
def test_wc400_series_matches_cantor(spec, expected) -> None:
    assert _dealer({**spec, "colour_int": "white"}) == pytest.approx(expected, abs=0.03)


def test_steel_can_be_limited_to_one_direction() -> None:
    # A 72" x 82" pair: the 82" vertical joint takes steel by the rule.
    spec = _mulled("classic_400", 72, 82, "cols", [36, "*"], [{"op": "fixed"}, {"op": "fixed"}], LOE, [])
    by_rule, vertical, none = (_dealer({**spec, "steel": s}) for s in (None, ["v"], False))
    assert by_rule == vertical > none
    assert _dealer({**spec, "steel": ["h"]}) == none
    with pytest.raises(Exception):
        _dealer({**spec, "steel": "yes"})


def _four_panel(width, height, top, left, **extra) -> dict:
    row = {"split": "cols", "sizes": [left, "*"], "children": [{"op": "fixed"}, {"op": "fixed"}]}
    return _mulled("classic", width, height, "rows", [top, "*"], [row, row], LOE, [], **extra)


@pytest.mark.parametrize(("width", "height", "top", "left", "steel"), [
    (96, 78, 24, 48, False),    # 125401150 item 11: no steel
    (94, 79, 30, 47, False),    # 125401116 items 1-2: no steel
    (60, 108, 54, 30, False),   # 125401055 item 18: no steel
    (100, 74, 24, 50, True),    # 125401116 item 13: steel
    (68, 120, 60, 34, True),    # 125401117 item 16: steel
])
def test_four_panel_vertical_steel_from_100_wide_or_120_tall(width, height, top, left, steel) -> None:
    quote = price_quote({"lines": [_four_panel(width, height, top, left)]})
    labels = [c["label"] for c in quote["lines"][0]["components"]]
    assert any("vertical reinforcement mullion" in label for label in labels) is steel
    assert any("four-panel unit" in w for w in quote["warnings"]) is not steel
    # An order that lists the steel is billed it whatever the size.
    listed = price_quote({"lines": [_four_panel(width, height, top, left, steel=["v"])]})
    assert any("vertical reinforcement mullion" in c["label"] for c in listed["lines"][0]["components"])


def test_steel_an_order_lists_is_billed_on_short_joints_too() -> None:
    # Casement + fixed + casement, 101" x 65": the 65" joints carry under 40" of
    # window, so the rule leaves them plain, but an order that lists vertical
    # steel has it in both (one EP-155 piece per joint).
    spec = _mulled("classic", 101, 65, "cols", [33.5, 34, "*"],
                   [{"op": "casement", "hinge": "left"}, {"op": "fixed"}, {"op": "casement", "hinge": "right"}],
                   LOE, [])
    by_rule, listed = _priced(spec), _priced({**spec, "steel": ["v"]})
    assert not any("reinforcement mullion" in c["label"] for c in by_rule["components"])
    steel = [c for c in listed["components"] if "vertical reinforcement mullion" in c["label"]]
    assert len(steel) == 1 and "11.00 lf" in steel[0]["label"]  # 2 x 66" billed
    assert listed["dealer_each"] - by_rule["dealer_each"] >= steel[0]["dealer"] - 0.01


def test_black_in_out_on_a_shaped_slim_fixed_is_priced_with_a_warning() -> None:
    """Cantor 125401006 item 8.4: an HC-151 extended half round, black in /
    black out (not in the book, billed at 35% with a restriction flag), black
    glass with no dummy-window line: 646.80."""
    spec = {"type": "window", "style": "HC-151", "width": 75, "height": 21.975,
            "shape": {"family": "architectural", "name": "extended half round"},
            "colour_ext": "jet black", "colour_int": "jet black",
            "glazing": {**LOE, "frost_tint": True, "tint": "black_painted", "black_glass_only": True}}
    quote = price_quote({"lines": [spec]})
    assert quote["totals"]["dealer_cost"] == pytest.approx(646.80, abs=0.01)
    assert any("black in / black out is not in the price book" in w for w in quote["warnings"])
    # Other styles without black in / black out still refuse it.
    with pytest.raises(Exception, match="interior is not offered"):
        price_quote({"lines": [{**spec, "style": "WC-150", "shape": None}]})


@pytest.mark.parametrize(("width", "height", "operation", "base"), [
    (190, 107.5, "OXXO", 6460), (190, 107.625, "OXXO", 8260), (190, 108, "OXXO", 8260),
    (142, 90, "OXXO", 4540), (142, 100, "OXXO", 5540), (142, 108, "OXXO", 6740),
    (118, 100, "OXXO", 5260), (118, 108, "OXXO", 6460),
    (119.5, 100, "OXXO", 5540), (143.5, 100, "OXXO", 6460),
    (58, 108, "OX", 3080), (70, 107.5, "OX", 2720), (70, 108, "OX", 3220),
    (94, 107.5, "OX", 3080), (94, 107.625, "OX", 3980), (94, 108, "OX", 3980), (96, 108, "OX", 5970),
])
def test_custom_sliding_door_bases_up_to_108_tall(width, height, operation, base) -> None:
    """Base prices read in Cantor's test order (2026-12-17): a fourth height
    band starts at 107 5/8 (107 1/2 is still the third), and a width past a
    standard size prices as the next size up. 125401072 item 13 (190x108 OXXO)
    was billed 8,260."""
    line = price_quote({"lines": [_door(width, height, operation=operation)]})["lines"][0]
    assert line["components"][0]["list"] == pytest.approx(base)


@pytest.mark.parametrize(("width", "height", "operation", "limit"), [
    (193, 100, "OXXO", "192\""), (102.125, 100, "OX", "96\""), (70, 108.125, "OX", "108\""),
])
def test_custom_sliding_doors_past_window_city_limits_are_refused(width, height, operation, limit) -> None:
    with pytest.raises(Exception, match=f"maximum is {limit}"):
        price_quote({"lines": [_door(width, height, operation=operation)]})


@pytest.mark.parametrize(("width", "net"), [
    (189, 3628.80),      # still a custom 16': 4060 + LoE 105 x 4, at 0.81
    (190.375, 2332.80),  # the standard 16' door
    (190.5, 4957.20),    # 1/8" past the standard frame: the over-16' tier, 5400 + LoE 180 x 4
    (191, 4957.20),
    (192, 4957.20),
])
def test_a_four_panel_door_past_the_16ft_frame_bills_the_over_16ft_tier(width, net) -> None:
    """Read 2026-12-18 in Cantor's test order: OXXO 79 1/2" tall, white, LoE 180, not assembled."""
    assert _dealer(_door(width, 79.5, operation="OXXO")) == pytest.approx(net, abs=0.01)


def test_a_four_panel_door_past_the_16ft_frame_is_flagged() -> None:
    """Cantor accepts a 4-panel door up to 192" wide; past 190 3/8 only the first height band,
    white and LoE 180 have been read, so anything else is called out."""
    def warnings(w, h=79.5, **extra):
        return [x for x in price_quote({"lines": [_door(w, h, operation="OXXO", **extra)]})["warnings"]
                if "wider than the standard 16' frame" in x]

    assert warnings(190) == [] and len(warnings(192)) == 1
    assert "Not yet read" not in warnings(192)[0]
    assert "over 84\" tall, the colour, i89" in warnings(192, 100, ext="black",
                                                         glazing={**LOE, "i89": True})[0]
    flagged = lambda w: any("wider than the standard 16' frame" in x  # noqa: E731
                            for x in price_quote({"lines": [_door(w, 100, operation="OXXO")]})["warnings"])
    assert flagged(192) and not flagged(190)


# Awnings, read 2026-12-17 on unsaved rows in Cantor's test order: Cantor asks
# "continue anyway?" past 54" wide or 48" tall (and under 16" x 12" on the
# Classic); between the printed range and those sizes it takes them as is.
def _awning(series, width, height, **extra) -> dict:
    return {"type": "unit", "series": series, "width": width, "height": height, "colour_ext": "white",
            "glazing": {**TRIPLE}, "layout": {"op": "awning"}, **extra}


def test_a_54x48_classic_awning_matches_cantor_with_its_sash_steel() -> None:
    """Cantor 927.00 list / 652.05 net: base 486, sash steel 70, LoE 36 x2, triple 162,
    argon 18 (free), 6 1/4" jamb 17 ft at 7.00 (the test order's W955 jamb)."""
    spec = _awning("classic", 54, 48, accessories=[{"kind": "wood_jamb", "depth_in": 6.25}])
    line = price_quote({"lines": [spec]})["lines"][0]
    assert line["list_each"] == pytest.approx(927.00)
    assert line["dealer_each"] == pytest.approx(652.05, abs=0.02)
    assert any(c["label"] == "Sash Reinforcement" for c in line["components"])


@pytest.mark.parametrize(("series", "width", "height", "expected"), [
    ("classic", 40, 30, None),
    ("classic", 44, 44, "advisory"),            # past the printed 40" height; Cantor takes it
    ("classic", 54, 48, "advisory"),
    ("heritage_maximum", 54, 48, "advisory"),
    ("heritage", 54, 48, "advisory"),           # HC-126, read 2026-12-17
    ("heritage", 55, 48, "review"),
    ("heritage", 54, 49, "review"),
    ("classic", 60, 48, "review"),              # Cantor asks before accepting it
    ("classic", 48, 54, "review"),
    ("heritage_maximum", 60, 30, "review"),
    ("classic", 15.75, 20, "review"),           # under Cantor's 16" minimum width
])
def test_awning_sizes_follow_cantor(series, width, height, expected) -> None:
    from services.windowcity.quote import Advisory, _check_limits
    from services.windowcity import catalog, layout

    style = catalog.style(layout.SERIES[series]["styles"]["awning"])
    warnings: list = []
    _check_limits(style, width, height, TRIPLE, warnings, load_config())
    kinds = ["advisory" if isinstance(w, Advisory) else "review" for w in warnings]
    assert kinds == ([expected] if expected else [])


# Single hung WC-201, read 2026-12-17: past 42" wide Cantor says "exceeds maximum
# width (42)"; at 42x72 it takes it but says NO WARRANTY (the book prints 40").
@pytest.mark.parametrize(("width", "height", "expected"), [
    (40, 72, None),
    (42, 72, "no warranty past the recommended size"),   # Cantor takes it
    (42.125, 60, "over Cantor's maximum of 42\" wide"),
    (48, 48, "over Cantor's maximum of 42\" wide"),
])
def test_a_single_hung_past_42_inches_wide_is_flagged(width, height, expected) -> None:
    quote = price_quote({"lines": [{"type": "window", "style": "WC-201", "width": width, "height": height,
                                    "glazing": LOE}]})
    messages = [str(w) for w in quote["warnings"]]
    if expected is None:
        assert messages == []
    else:
        assert len(messages) == 1 and expected in messages[0]
    if width > 42:
        assert "two single hungs side by side or a slider" in messages[0]


def test_a_wide_single_hung_section_in_a_unit_is_flagged_and_worded_for_the_rep() -> None:
    from services.customer_estimates import friendly_reason

    unit = {"type": "unit", "series": "classic", "width": 80, "height": 60, "glazing": LOE,
            "layout": {"split": "cols", "sizes": [44, "*"], "children": [{"op": "single_hung"}, {"op": "fixed"}]}}
    warnings = [str(w) for w in price_quote({"lines": [unit]})["warnings"]]
    flagged = [w for w in warnings if "over Cantor's maximum of 42\" wide" in w]
    assert len(flagged) == 1
    assert friendly_reason(flagged[0]).endswith("is over the factory's usual limit of 42\" wide, needs the factory's OK and has no warranty")
    assert "Window City" not in friendly_reason(flagged[0])


def test_house_packages_are_served_with_their_energy_ratings() -> None:
    from services.windowcity.engine import catalog_payload

    packages = {p["id"]: p for p in catalog_payload()["house_packages"]}
    assert list(packages) == ["heritage_triple", "classic_triple", "classic_i89"]
    assert packages["heritage_triple"]["series"] == "heritage_maximum"
    assert packages["heritage_triple"]["energy"]["fixed"]["er"] == 48
    assert {r["energy_star"] for r in packages["classic_triple"]["energy"].values()} == {"most_efficient"}
    assert packages["classic_i89"]["energy"]["casement"]["energy_star"] == "qualified"
    assert all(p["includes"] for p in packages.values())
    # Every package prices: a casement in its series with its glass and trim.
    for p in packages.values():
        style = layout_style(p["series"], "casement")
        brickmould = '1" brickmould (heritage)' if style.startswith("HC") else '1" brickmould (classic)'
        spec = {"type": "unit", "series": p["series"], "width": 30, "height": 48, "colour_ext": "white",
                "glazing": p["glazing"], "layout": {"op": "casement", "hinge": "left"},
                "accessories": [{"kind": "brickmould", "name": brickmould}, {"kind": "wood_jamb", "depth_in": 5.5}]}
        assert price_quote({"lines": [spec]})["totals"]["dealer_cost"] > 0


def layout_style(series: str, op: str) -> str:
    from services.windowcity import layout

    return layout.SERIES[series]["styles"][op]


# Plain Heritage (3 1/4", HC-1xx) and shapes, read on unsaved TEST rows 2026-12-17
# (captures heritage_shapes_2026_12_17). White, no trim.
DOUBLE = {"loe180": True, "gas": "argon"}


@pytest.mark.parametrize(("style", "width", "height", "glazing", "shape", "list_", "net"), [
    ("HC-101", 30, 60, DOUBLE, None, 387.50, 298.37),
    ("HC-101", 30, 60, {**DOUBLE, "triple": True}, None, 525.00, 361.37),   # 1" triple in this frame
    ("HC-126", 54, 48, {**DOUBLE, "triple": True}, None, 826.00, 574.28),   # with sash steel
    ("HC-151", 48, 24, DOUBLE, ("polygon", "trapezoid"), 457.00, 351.89),  # 15_H
    ("HC-151", 36, 36, DOUBLE, ("polygon", "octagon"), 503.00, 387.31),    # 09
    ("HC-151", 36, 36, DOUBLE, ("polygon", "90˚ triangle"), 453.00, 348.81),  # 11
])
def test_plain_heritage_and_shapes_match_cantor(style, width, height, glazing, shape, list_, net) -> None:
    spec = {"type": "window", "style": style, "width": width, "height": height,
            "colour_ext": "white", "glazing": glazing}
    if shape:
        spec["shape"] = {"family": shape[0], "name": shape[1]}
    line = price_quote({"lines": [spec]})["lines"][0]
    assert line["list_each"] == pytest.approx(list_)
    assert line["dealer_each"] == pytest.approx(net, abs=0.02)


@pytest.mark.parametrize(("charge_no", "frame_charge"), [(9, 300.0), (11, 250.0), (15, 275.0), (19, 250.0)])
def test_order_shape_charge_numbers_price_as_cantor_does(charge_no, frame_charge) -> None:
    from services.windowcity import catalog
    from services.windowcity.order_checklist import _shape

    warnings: list[str] = []
    shape = _shape(f"Shape: {charge_no:02d}\n-shape charge # {charge_no} shape\n", warnings, "1")
    assert shape and not warnings
    assert catalog.shape_charge(shape["family"], shape["name"])["charges"]["vinyl_frame"] == frame_charge


# A bedroom quote rebuilt to a past customer's spec, read 2026-12-18 on unsaved
# TEST rows: Classic white, Neat outside (3NET_1_316 + 3LOE triple, 3NET_1 +
# 3I89 double; Neat nets the same as LoE 180), 5 1/2" primed wood jamb, no
# brickmould. The HC-151 takes 3NET_1 + 3LOE and Cantor bills it as a triple.
NEAT_TRIPLE_90_5 = {"loe180": True, "triple": True, "gas": "90/5", "coating": "neat"}
NEAT_I89 = {"loe180": True, "i89": True, "gas": "argon", "coating": "neat"}
PRIMED_JAMB = {"kind": "wood_jamb", "name": '5 1/2"', "depth_in": 5.5, "finish": "primed"}
CLASSIC_BM = {"kind": "brickmould", "name": '1" brickmould (classic)'}


def _classic(op, width, height, glazing, squares=0):
    layout = {"op": op, **({"hinge": "left"} if op == "casement" else {})}
    if squares:
        layout["grilles"] = {"style": "colonial", "colour": "white", "squares": squares}
    return {"type": "unit", "series": "classic", "width": width, "height": height, "colour_ext": "white",
            "colour_int": "white", "glazing": glazing, "accessories": [PRIMED_JAMB], "layout": layout}


def _arch(name, height, glazing, accessories=(PRIMED_JAMB,)):
    return {"type": "window", "style": "HC-151", "width": 29, "height": height,
            "shape": {"family": "architectural", "name": name}, "colour_ext": "white",
            "colour_int": "white", "glazing": glazing, "accessories": list(accessories)}


@pytest.mark.parametrize(("spec", "net"), [
    (_classic("fixed", 23.25, 38.25, NEAT_TRIPLE_90_5), 227.78),
    (_classic("fixed", 23.25, 38.25, NEAT_TRIPLE_90_5, squares=6), 255.50),
    (_classic("fixed", 23.25, 38.25, NEAT_I89, squares=6), 232.47),
    (_classic("casement", 31.75, 39, NEAT_TRIPLE_90_5), 341.81),
    (_classic("casement", 31.75, 39, NEAT_TRIPLE_90_5, squares=9), 383.39),
    (_classic("casement", 31.75, 39, NEAT_I89, squares=9), 353.78),
    (_arch("half round", 14.5, NEAT_TRIPLE_90_5), 524.58),
    (_arch("half round", 14.5, NEAT_I89), 504.84),
    # 07_H SEGMENTAL with H1 = 0: Cantor bills the frame 400 and the shaped
    # brickmould 200 (the book prints 350 / 250, the same total with brickmould).
    (_arch("eyebrow", 13, NEAT_TRIPLE_90_5), 600.04),
    (_arch("eyebrow", 13, NEAT_TRIPLE_90_5, (CLASSIC_BM, PRIMED_JAMB)), 781.76),
])
def test_neat_glass_and_jamb_only_windows_match_cantor(spec, net) -> None:
    assert price_quote({"lines": [spec]})["lines"][0]["dealer_each"] == pytest.approx(net, abs=0.01)


def test_a_plain_heritage_casement_in_double_is_not_energy_star() -> None:
    from services.windowcity import catalog

    rating = catalog.energy_rating("HC-101", DOUBLE)
    assert rating["er"] == 32 and rating["energy_star"] is None
    assert "source" not in rating


# Custom paint (Cantor class 897), read 2026-12-17 on unsaved TEST rows and
# order 125401163: exterior is a per-style rate x frame sqft / 6 rounded up,
# 2 to 4 times; interior the same on casements, awnings and fixed windows, and
# one flat price on sliders and hungs.
@pytest.mark.parametrize(("style", "width", "height", "paint"), [
    ("WC-200", 36, 26, 250), ("WC-200", 36, 16, 250), ("WC-200", 48, 36, 250), ("WC-200", 48, 40, 375),
    ("WC-200", 48, 48, 375), ("WC-200", 60, 48, 500), ("WC-200", 72, 48, 500),
    ("WC-175", 36, 26, 100), ("WC-175", 48, 48, 150), ("WC-175", 60, 60, 200), ("WC-175", 72, 72, 200),
    ("WC-100", 36, 60, 180), ("WC-125", 48, 48, 180),
    ("WC-250", 60, 40, 450), ("WC-250", 48, 36, 300), ("WC-251", 36, 60, 450),
    ("WC-201", 36, 60, 375), ("WC-201", 36, 40, 250), ("WC-201", 42, 72, 500),
])
def test_custom_exterior_paint_matches_cantor(style, width, height, paint) -> None:
    spec = {"type": "window", "style": style, "width": width, "height": height, "glazing": LOE,
            "custom_paint_exterior": True}
    line = price_quote({"lines": [spec]})["lines"][0]
    charged = [c for c in line["components"] if c["label"].startswith("Custom painted exterior")]
    assert [c["list"] for c in charged] == [paint]
    assert charged[0]["dealer"] == pytest.approx(paint * 0.77)


@pytest.mark.parametrize(("style", "width", "height", "paint"), [
    ("WC-125", 48, 48, 270), ("WC-201", 36, 40, 500), ("WC-201", 36, 60, 500), ("WC-201", 42, 72, 500),
    ("WC-250", 48, 36, 600), ("WC-251", 36, 60, 600),
    ("WC-100", 30, 40, 180), ("WC-175", 72, 72, 200),  # the book's casement and fixed rows
])
def test_custom_interior_paint_matches_cantor(style, width, height, paint) -> None:
    spec = {"type": "window", "style": style, "width": width, "height": height, "glazing": LOE,
            "custom_paint_interior": True}
    line = price_quote({"lines": [spec]})["lines"][0]
    assert [c["list"] for c in line["components"] if c["label"].startswith("Custom painted interior")] == [paint]


@pytest.mark.parametrize(("style", "width", "height", "net"), [
    # Whole Cantor price reports, TEST rows painted inside and out (LoE, argon).
    ("WC-250", 48, 36, 933.24),   # base 276, LoE 24, gas 12, paint 300 + 600
    ("WC-201", 42, 72, 1177.16),  # base 465.78, LoE 42, gas 21, paint 500 + 500
    ("WC-251", 36, 60, 1115.73),  # base 354, LoE 30, gas 15, paint 450 + 600
])
def test_painted_sliders_and_hungs_match_the_whole_cantor_report(style, width, height, net) -> None:
    spec = {"type": "window", "style": style, "width": width, "height": height, "glazing": LOE,
            "custom_paint_exterior": True, "custom_paint_interior": True}
    assert _dealer(spec) == pytest.approx(net, abs=0.01)


def test_painted_brickmould_is_one_charge_and_needs_a_brickmould() -> None:
    bm = {"kind": "brickmould", "name": '1" brickmould (classic)'}
    painted = {"type": "window", "style": "WC-125", "width": 48, "height": 48, "glazing": LOE,
               "accessories": [bm], "custom_paint_brickmould": True}
    quote = price_quote({"lines": [painted]})
    assert [c["list"] for c in quote["lines"][0]["components"] if c["label"] == "Custom painted brickmould"] == [100]
    bare = price_quote({"lines": [{**painted, "accessories": []}]})
    assert not any(c["label"] == "Custom painted brickmould" for c in bare["lines"][0]["components"])
    assert any("no brickmould or vinyl jamb to paint" in w for w in bare["warnings"])


def test_paint_on_a_mulled_unit_is_priced_section_by_section() -> None:
    bm = {"kind": "brickmould", "name": '1" brickmould (classic)'}
    unit = {"type": "unit", "series": "classic", "width": 72, "height": 60, "glazing": LOE, "accessories": [bm],
            "layout": {"split": "cols", "sizes": [24, "*"], "children": [{"op": "casement", "hinge": "left"},
                                                                         {"op": "fixed"}]},
            "custom_paint_exterior": True, "custom_paint_brickmould": True}
    quote = price_quote({"lines": [unit]})
    labels = {c["label"]: c["list"] for c in quote["lines"][0]["components"]}
    # 24x60 casement (10 sqft: 2 x 60) and 48x60 fixed (20 sqft: 4 x 50); the brickmould once.
    assert sorted(v for k, v in labels.items() if "Custom painted exterior" in k) == [120, 200]
    assert [v for k, v in labels.items() if k == "Custom painted brickmould"] == [100]
    assert any("priced section by section" in w for w in quote["warnings"])
    one = {**unit, "layout": {"split": "cols", "sizes": [24, "*"],
                              "children": [{"op": "casement", "hinge": "left", "custom_paint_exterior": True},
                                           {"op": "fixed"}]}}
    one.pop("custom_paint_exterior")
    labels = [c["label"] for c in price_quote({"lines": [one]})["lines"][0]["components"]]
    assert sum("Custom painted exterior" in label for label in labels) == 1


def test_paint_on_a_lift_out_is_flagged() -> None:
    spec = {"type": "window", "style": "WC-300", "width": 48, "height": 36, "glazing": LOE,
            "custom_paint_exterior": True}
    quote = price_quote({"lines": [spec]})
    assert [c["list"] for c in quote["lines"][0]["components"] if "Custom painted" in c["label"]] == [250]
    assert any("lift-out has not been checked" in w for w in quote["warnings"])


@pytest.mark.parametrize(("door", "paint"), [
    ({"nominal_ft": 5}, 600), ({"nominal_ft": 6}, 640), ({"nominal_ft": 8}, 700),
    ({"width": 70, "height": 80}, 640), ({"nominal_ft": 12, "operation": "OXXO"}, 1280),
])
def test_patio_door_paint_is_the_book_table_with_a_warning(door, paint) -> None:
    spec = {"type": "patio_sliding", "operation": "XO", "glazing": LOE, "assembled": False, **door,
            "custom_paint_exterior": True, "custom_paint_interior": True}
    quote = price_quote({"lines": [spec]})
    charged = [c for c in quote["lines"][0]["components"] if c["label"].startswith("Custom painted exterior")]
    assert [c["list"] for c in charged] == [paint]
    assert charged[0]["dealer"] == pytest.approx(paint * 0.81)
    assert any("confirm the price with Window City" in w for w in quote["warnings"])
    assert any("outside only; interior paint left off" in w for w in quote["warnings"])


JAMB_55 = {"kind": "wood_jamb", "name": '5 1/2"', "depth_in": 5.5, "finish": "primed"}
DOOR_JAMB_45 = {"kind": "wood_jamb", "depth_in": 4.5, "finish": "primed"}


@pytest.mark.parametrize(("spec", "net"), [
    # 125401163 items 15/16: WC-200 sliders painted WCP07 Dark Bronze, triple, 5 1/2" jamb.
    ({"type": "unit", "series": "classic", "width": 36, "height": 26, "glazing": TRIPLE,
      "accessories": [JAMB_55], "layout": {"op": "single_slider"}, "custom_paint_exterior": True}, 453.39),
    ({"type": "unit", "series": "classic", "width": 36, "height": 16, "glazing": TRIPLE,
      "accessories": [JAMB_55], "layout": {"op": "single_slider"}, "custom_paint_exterior": True}, 433.72),
    # 125401173 item 15: a 101" OX door, black/black, i89 (192 a panel past 8'), trim.
    (_door(101, 82, "black", "black", {**LOE, "i89": True}, assembled=True, kick_lock=True,
           accessories=[{"kind": "brickmould", "name": "Brickmould EP326 installed"}, DOOR_JAMB_45]), 4170.82),
    # 125401025 item 1: 5' XO sandstone, laminated, Roto Modern 13" with key lock (380).
    ({"type": "patio_sliding", "nominal_ft": 5, "operation": "XO", "colour_ext": "sandstone",
      "colour_int": "white", "glazing": LAMINATED, "assembled": True, "kick_lock": True,
      "accessories": [DOOR_JAMB_45], "handle": "roto modern-13 key lock"}, 2008.11),
])
def test_last_cantor_pass_orders_match(spec, net) -> None:
    assert _dealer(spec) == pytest.approx(net, abs=0.01)


def test_a_two_panel_door_past_96_is_priced_with_a_warning() -> None:
    quote = price_quote({"lines": [_door(101, 82)]})
    assert quote["lines"][0]["components"][0]["list"] == 2770
    assert any("wider than Window City's 96\" maximum" in w for w in quote["warnings"])


def test_a_vinyl_jamb_bills_the_book_rate() -> None:
    # 125401056 item 1: 35 x 69.7, EP112 4 1/2" vinyl jamb, 17.67 ft -> 106.00 list.
    spec = {"type": "window", "style": "WC-175", "width": 35, "height": 69.7, "glazing": LOE,
            "accessories": [{"kind": "pvc_jamb", "name": '4 1/2" PVC jamb'}]}
    jamb = [c for c in price_quote({"lines": [spec]})["lines"][0]["components"] if "PVC jamb" in c["label"]]
    assert [c["list"] for c in jamb] == [pytest.approx(106.0, abs=0.01)]


# Eight-order pass, 2026-12-18 (verify_2026-12-18.md in the Cantor data folder).

def _jj(op, width, height, **node) -> dict:
    """125401122: jet black in and out, triple LoE 180, 1" classic BM, 5 1/2" jamb."""
    return {"type": "unit", "series": "classic", "width": width, "height": height, "colour_ext": "jet black",
            "colour_int": "jet black", "glazing": TRIPLE, "accessories": [BM, JAMB_55],
            "layout": {"op": op, **node}}


@pytest.mark.parametrize(("spec", "net"), [
    (_jj("fixed", 17.5874, 58.0874), 364.16),
    (_jj("awning", 23.5874, 22.0874, hinge="top"), 380.30),
    (_jj("fixed", 38.0874, 41.0874), 459.47),
    # Printed 'Total outer dimension 60 x 40': billed on 60 x 40, BM and jamb 16.67 lf.
    (_jj("awning", 58.0874, 38.0874, hinge="top"), 780.20),
], ids=["122-2", "122-3", "122-4", "122-5"])
def test_classic_brickmould_on_a_single_frame_is_0_9563_a_side(spec, net) -> None:
    # Within a few cents: Cantor rounds some options differently (459.48, 780.23 here).
    assert _dealer(spec) == pytest.approx(net, abs=0.05)
    labels = [c["label"] for c in price_quote({"lines": [spec]})["lines"][0]["components"]]
    if spec["width"] == 58.0874:
        assert any("(16.7 sqft)" in label for label in labels)
        assert any("brickmould (classic) 16.67 lf" in label for label in labels)


def test_brickmould_width_depends_on_the_frame() -> None:
    from services.windowcity.quote import _brickmould_width

    heritage = {"kind": "brickmould", "name": '1" brickmould (heritage)'}
    assert _brickmould_width([BM], single=True) == 0.9563
    assert _brickmould_width([BM]) == 0.9988             # a mulled assembly
    assert _brickmould_width([heritage], single=True) == _brickmould_width([heritage]) == 0.9421
    assert _brickmould_width([{**BM, "width_in": 0.0}], single=True) == 0.0  # EP326-0


def _six_panel(width, height) -> dict:
    return _mulled("classic", width, height, "rows", ["*", "*"],
                   [{"split": "cols", "sizes": ["*", "*", "*"], "children": [{"op": "fixed"}] * 3}] * 2,
                   LOE, [])


@pytest.mark.parametrize(("width", "height", "charge"), [
    (136, 120, 340.0),   # 125401117 item 1, 113.3 sqft
    (120, 108, 270.0),   # 125401072 item 7, 90 sqft
    (102, 120, None),    # 125401117 item 6, 85.0 sqft: listed, not charged
    (140, 82, None),     # 125401072 item 10, 79.7 sqft
    (102, 96, None),     # 125401117 item 5, 68 sqft
    # Cantor's test order, 2026-12-18, a 6-panel f06-01 assembled:
    (120, 103, None),    # 85.83 sqft
    (120, 106, None),    # 88.33 sqft
    (140, 88, None),     # 85.56 sqft: same W + H as 120x108, so the cut-off is by area
    (140, 91.5, None),   # 88.96 sqft
    (120, 107.5, 270.0),  # 89.58 sqft: 268.75 rounded up to the next $5
    (120, 109, 275.0),   # 90.83 sqft: 272.50 rounded up
])
def test_mulled_elements_assembled_is_charged_on_large_units(width, height, charge) -> None:
    comps = price_quote({"lines": [_six_panel(width, height)]})["lines"][0]["components"]
    found = [c for c in comps if c["label"].startswith("Mulled elements assembled")]
    if charge is None:
        assert found == []
    else:
        # 3.00 a sqft at full list: the dealer price is the list price.
        assert [(c["list"], c["dealer"]) for c in found] == [(charge, charge)]


def test_mulled_elements_assembled_is_not_charged_on_a_single_frame_or_a_bay() -> None:
    single = _unit("fixed", 72, 180, accessories=[])
    labels = [c["label"] for c in price_quote({"lines": [single]})["lines"][0]["components"]]
    assert not any("Mulled elements assembled" in label for label in labels)
    cfg = load_config()
    assert cfg["engine"]["mulled_assembly"] == {"rate_sqft_list": 3.0, "over_sqft": 89.0, "round_up_to": 5.0}


TRANSOM_GLASS = {"loe180": True, "i89": True, "gas": "argon"}


def _transom(**extra) -> dict:
    return {"type": "patio_lite", "kind": "transom", "width": 73.725, "height": 48.5, "colour_ext": "jet black",
            "colour_int": "white", "glazing": TRANSOM_GLASS, **extra}


def test_transoms_mulled_over_a_door_match_cantor() -> None:
    """125401117 item 19: two WC-551s mulled side by side, 147.5 x 48.5, over a
    door ordered on its own. Each transom 726.61; the unit's steel mullion
    (148in -> 370 list) and 4 1/2" jamb round the frame (33 lf, 165 list),
    both at 0.77: 1,865.17 a unit (Cantor 1,865.19)."""
    first = _transom(mulled_frame={"width": 147.5, "height": 48.5, "steel": True}, accessories=[DOOR_JAMB_45])
    quote = price_quote({"lines": [first, _transom()]})
    assert [line["dealer_each"] for line in quote["lines"]] == [pytest.approx(1138.56), pytest.approx(726.61)]
    assert quote["totals"]["dealer_cost"] == pytest.approx(1865.19, abs=0.05)
    charges = {c["label"]: c["list"] for c in quote["lines"][0]["components"]}
    assert charges["Steel mullion between door and transoms 12.33 lf"] == 370.0
    assert charges['4.5" primed wood jamb 33.00 lf @ 5.00'] == 165.0


@pytest.mark.parametrize(("glazing", "net"), [
    (LOE, 284.59),                                        # no laminated pane: list 369.60
    ({**LOE, "laminated": True}, 340.59),                 # 6L30 "Laminated Clear Glass": 160 list, 56.00 net
    ({**LOE, "laminated": True, "i89": True}, 356.60),    # 6L89 "Laminated I89 Glass": one line, 208 list, 72.01 net
])
def test_laminated_inside_panes_match_cantor(glazing, net) -> None:
    """A WC-175 48x48 in white, LoE 180 and argon, read 2026-12-18 in Cantor's test order."""
    assert _dealer(_unit("fixed", 48, 48, glazing=glazing)) == pytest.approx(net, abs=0.015)
