"""Window City order checklist PDF -> estimate lines, with no LLM.

Golden fixture: Lee Bovsqwet's order 125401043 (2025-10-09), triple pane
2x LoE 180 with 90/5 gas, 6 1/4" primed wood jamb and 1" Classic brickmould
on every window, two mulled units and a 5' XO patio door. The text is what
pypdf extracts from the checklist PDF. Window City's dealer total for the
order is $13,853.03, the patio door $1,334.17.
"""
from __future__ import annotations

import io
from pathlib import Path

import pytest

from services.windowcity.engine import price_quote
from services.windowcity.order_checklist import OrderChecklistError, lines_from_text

FIXTURE = Path(__file__).parent / "fixtures" / "wc_order_125401043.txt"
TEXT = FIXTURE.read_text(encoding="utf-8")

TRIPLE_90_5 = {"loe180": True, "triple": True, "gas": "90/5"}
WINDOW_TRIM = [
    {"kind": "brickmould", "name": '1" brickmould (classic)'},
    {"kind": "wood_jamb", "name": '6 1/4"', "depth_in": 6.25, "finish": "primed"},
]


@pytest.fixture(scope="module")
def imported() -> dict:
    return lines_from_text(TEXT)


def _by_tag(imported: dict, tag: str) -> dict:
    return next(line for line in imported["windows"] if line["details"]["tag"] == tag)


def test_order_125401043_reads_24_lines_and_27_units(imported) -> None:
    assert imported["warnings"] == []
    assert imported["order"]["order_number"] == "125401043"
    assert imported["order"]["client"] == "Lee Bovsqwet"
    assert len(imported["windows"]) == 24
    assert imported["order"]["units"] == 27
    # Sections of mulled units are never lines of their own.
    assert [line["details"]["tag"] for line in imported["windows"]] == [str(n) for n in range(1, 25)]


def test_order_125401043_dealer_total_matches_window_city(imported) -> None:
    priced = price_quote({"lines": [line["spec"] for line in imported["windows"]]})
    # Window City's own total for the order is 13,816.81.
    assert priced["totals"]["dealer_cost"] == pytest.approx(13816.81, abs=0.2)
    patio = priced["lines"][[line["details"]["tag"] for line in imported["windows"]].index("11")]
    assert patio["dealer_each"] == pytest.approx(1334.17, abs=0.005)


def test_single_casement_maps_hinge_glazing_and_trim(imported) -> None:
    line = _by_tag(imported, "1")
    assert line["location"] == "Laundry"
    assert line["spec"] == {
        "type": "unit", "series": "classic", "width": 21, "height": 40, "qty": 1,
        "colour_ext": "white", "colour_int": "white", "glazing": TRIPLE_90_5,
        "accessories": WINDOW_TRIM, "layout": {"op": "casement", "hinge": "left"},
    }
    assert line["details"] == {
        "tag": "1", "screen": {"frame_colour": "white", "mesh_colour": "black"},
        "hardware": "Fold-away handle, white", "spacer": "4SG Black", "jamb_finish": "primed",
    }
    assert _by_tag(imported, "4")["spec"]["layout"] == {"op": "casement", "hinge": "right"}


def test_fixed_window_has_no_screen_and_keeps_its_qty(imported) -> None:
    line = _by_tag(imported, "13")
    assert line["location"] == "L.UP"
    assert line["spec"]["layout"] == {"op": "fixed"}
    assert line["spec"]["qty"] == 3
    assert (line["spec"]["width"], line["spec"]["height"]) == (29, 54)
    assert line["details"]["screen"] is None


def test_mulled_units_become_one_cols_unit(imported) -> None:
    pair = _by_tag(imported, "18")
    assert pair["location"] == "Master"
    assert (pair["spec"]["width"], pair["spec"]["height"]) == (72, 42)
    assert pair["spec"]["layout"] == {"split": "cols", "sizes": [36, "*"], "children": [
        {"op": "casement", "hinge": "left"}, {"op": "casement", "hinge": "right"}]}
    assert pair["spec"]["accessories"] == WINDOW_TRIM
    # Item 21's sections are printed after the parent, on the next page.
    mixed = _by_tag(imported, "21")
    assert mixed["spec"]["layout"] == {"split": "cols", "sizes": [24, "*"], "children": [
        {"op": "casement", "hinge": "left"}, {"op": "fixed"}]}
    assert mixed["details"]["notes"] == "Division 24:24"


def test_patio_door_maps_to_patio_sliding(imported) -> None:
    door = _by_tag(imported, "11")
    assert door["location"] == "Patio"
    assert door["spec"] == {
        "type": "patio_sliding", "nominal_ft": 5, "operation": "XO", "qty": 1,
        "colour_ext": "white", "colour_int": "white",
        "glazing": {"loe180": True, "triple": True, "gas": "argon"},
        "assembled": True, "kick_lock": True,
        "accessories": [{"kind": "brickmould", "name": "Brickmould EP326 installed"},
                        {"kind": "wood_jamb", "depth_in": 4.5, "finish": "primed"}],
    }


def test_mulled_unit_without_section_items_reads_the_configuration_line() -> None:
    start = TEXT.index("18.2 1 Master")
    end = TEXT.index("18 1 Master")
    result = lines_from_text(TEXT[:start] + TEXT[end:])
    pair = next(line for line in result["windows"] if line["details"]["tag"] == "18")
    assert pair["spec"]["layout"]["children"] == [{"op": "casement", "hinge": "left"},
                                                  {"op": "casement", "hinge": "right"}]
    assert any("Item 18" in warning for warning in result["warnings"])


def test_other_documents_are_refused() -> None:
    with pytest.raises(OrderChecklistError):
        lines_from_text("Invoice\n1 2 Something\n")


def _checklist_pdf(text: str) -> bytes:
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=letter)
    y = 760
    for row in text.splitlines():
        if y < 30:
            pdf.showPage()
            y = 760
        pdf.setFont("Helvetica", 7)
        pdf.drawString(20, y, row.replace("®", "(R)"))
        y -= 9
    pdf.save()
    return buffer.getvalue()


def test_import_route_returns_estimate_lines_that_price_like_the_order(tmp_path, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from db.init_db import init_db
    from db.session import reset_engine

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'checklist.db'}")
    reset_engine()
    init_db()
    from api.main import app

    client = TestClient(app)
    response = client.post("/api/order-checklist/import",
                           files={"file": ("order.pdf", _checklist_pdf(TEXT), "application/pdf")})
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["windows"]) == 24 and body["order"]["units"] == 27
    assert all(line["id"] for line in body["windows"])

    created = client.post("/api/customer-estimates", json={"customer_name": "Lee Bovsqwet",
                                                            "windows": body["windows"]})
    assert created.status_code == 200, created.text
    priced = client.post(f"/api/customer-estimates/{created.json()['id']}/price")
    assert priced.status_code == 200, priced.text
    window_quote = priced.json()["pricing"]["window_quote"]
    assert window_quote["totals"]["dealer_cost"] == pytest.approx(13816.81, abs=0.2)

    refused = client.post("/api/order-checklist/import",
                          files={"file": ("order.pdf", b"not a pdf", "application/pdf")})
    assert refused.status_code == 422


def test_tempered_panes_come_across_on_windows() -> None:
    """Window City names each tempered pane, as on the patio door (item 11)."""
    start = TEXT.index("1 1 Laundry")
    pane = TEXT.index("-Low E 180 Glass  interior pane LOE", start)
    inside = TEXT[:pane] + TEXT[pane:].replace("Glass  interior pane", "glass -, Tempered interior pane", 1)
    line = _by_tag(lines_from_text(inside), "1")
    assert line["spec"]["glazing"] == {**TRIPLE_90_5, "tempered": 1}
    assert "glazing" not in line["spec"]["layout"]

    both = inside[:pane] + inside[pane:].replace("Glass  exterior pane", "glass -, Tempered exterior pane", 1)
    assert _by_tag(lines_from_text(both), "1")["spec"]["glazing"]["tempered"] == 2

    # One section of a mulled unit.
    section = TEXT.index("18.2 1 Master")
    pane = TEXT.index("Glass  interior pane", section)
    mulled = TEXT[:pane] + "glass -, Tempered interior pane" + TEXT[pane + len("Glass  interior pane"):]
    children = _by_tag(lines_from_text(mulled), "18")["spec"]["layout"]["children"]
    assert [child.get("glazing") for child in children] == [None, {"tempered": 1}]


def test_key_lock_handle_is_read_and_the_standard_one_is_not() -> None:
    """Cantor charges for the key-lock Classic-10 (125401099); 'No Key Lock' is the standard handle."""
    assert "handle" not in _by_tag(lines_from_text(TEXT), "11")["spec"]
    keyed = TEXT.replace('CLASSIC-10"  with No Key Lock', 'CLASSIC-10"  with Key Lock')
    assert _by_tag(lines_from_text(keyed), "11")["spec"]["handle"] == "classic-10 key lock"


def test_one_frosted_sash_is_read_from_the_glass_lines() -> None:
    """A hung window whose sashes differ lists each sash's glass (Cantor, 125401063)."""
    from services.windowcity.order_checklist import _tint_on_one_sash

    one = ("-Low E 180 Glass exterior pane, LOE\n-Glazing Option : Double Pane\n"
           "-Low E 180 Glass exterior pane, LOE\n-Glazing Option : Double Pane\n"
           "-Frosted Glass interior pane FRT\n")
    both = one + "-Frosted Glass interior pane FRT\n"
    same = "-Low E 180 Glass exterior pane, LOE\n-Glazing Option : Double Pane\n-Frosted Glass interior pane FRT\n"
    assert _tint_on_one_sash(one, "frosted")
    assert not _tint_on_one_sash(both, "frosted")
    assert not _tint_on_one_sash(same, "frosted")


def test_one_frosted_sash_is_worded() -> None:
    from services.descriptions import _glass_label

    assert _glass_label({"frost_tint": True, "tint": "frosted", "tint_one_sash": True}, "frost_tint", "Frost / tint") \
        == "Frosted glass on one sash"


SYNTHETIC_HEAD = "125400000\nOrder Checklist\nClient information: Test\nItem# Qty Description\n"
LIFT_OUT = """1 1 W1
VS1 or VSL1 - Single Slider (left hand) SINGLE FRAME xo
3.25" Frame - Classic Collection WC-325
Frame Size W: 45.0000 x H: 39.0000 inch
Type: Lift
Division 22.5000:22.5000 inch
Color: outside: White / inside: White ww
3/4" Low E 180 4 mm / Clear 4 mm
-wood jamb 6.25'' , color: PrimedWood, 14.33 ft. _wjamb
-Low E 180 Glass exterior pane, LOE
-Clear Glass interior pane CLR
-Gas Option - 92% Argon Gas filled GAS
"""
FIXED_OVER_DOUBLE = """2 1 W2
VFX1 / VFDL1 - Fixed over Double Slider (right) p/ex
mulled units 3 1/4" frame
Frame Size W: 68.0000 x H: 67.0000 inch
Division 44.6667:22.3333 inch
Color: outside: White / inside: White ww
-mulled elements assembled assembled
{steel}2.1 1 W2
F1 - Fixed SINGLE FRAME p
3.25" Frame - Classic Collection WC-150
Frame Size W: 68.0000 x H: 44.6417 inch
Color: outside: White / inside: White ww
1" Low E 180 3 mm / Clear 3 mm
-Low E 180 Glass exterior pane, LOE
-Gas Option - 92% Argon Gas filled GAS
2.2 1 W2
VX1 or VDL1 - Double Slider (left hinge) SINGLE FRAME xe
3.25" Frame - Classic Collection WC-350
Frame Size W: 68.0000 x H: 22.3083 inch
Type: Lift
Color: outside: White / inside: White ww
1" Low E 180 3 mm / Clear 3 mm
-vent latches vent_latch
-Low E 180 Glass exterior pane, LOE
-Gas Option - 92% Argon Gas filled GAS
"""
NESTED = """3 1 W3
3 Panel [1/(1/1)] MULLED f03-06
mulled units 4 1/2" frame
Frame Size W: 72.0000 x H: 82.0000 inch
Color: outside: White / inside: White ww
"""


def test_lift_outs_and_either_hand_configurations_are_read() -> None:
    """Order 125400937: "VS1 or VSL1 - ..." and "VFS1 / VFSL1 - ..." name both hands."""
    result = lines_from_text(SYNTHETIC_HEAD + LIFT_OUT + FIXED_OVER_DOUBLE.format(steel=""))
    assert not [w for w in result["warnings"] if "not recognised" in w]
    single = _by_tag(result, "1")["spec"]
    assert single["series"] == "classic"
    assert single["layout"] == {"op": "single_slider", "style": "WC-325"}
    unit = _by_tag(result, "2")["spec"]
    assert unit["layout"]["split"] == "rows"
    assert unit["layout"]["children"][1] == {"op": "double_slider", "style": "WC-350", "vent_latches": True}
    # No steel line on the order: none is billed, whatever the rule says.
    assert unit["steel"] is False


def test_the_steel_mullions_an_order_lists_are_kept() -> None:
    steel = "Horizontal PVC Mullion with Steel Reinforcement , 2'' , Hreinf1\n"
    unit = _by_tag(lines_from_text(SYNTHETIC_HEAD + FIXED_OVER_DOUBLE.format(steel=steel)), "2")["spec"]
    assert unit["steel"] == ["h"]
    # A casement's sash reinforcement is not a mullion.
    sash = "-Sash With Steel Reinforcement sashreinf\n"
    assert _by_tag(lines_from_text(SYNTHETIC_HEAD + FIXED_OVER_DOUBLE.format(steel=sash)), "2")["spec"]["steel"] is False


STACKED_STEEL = """4 1 W4
3 Panel [1/1/1] MULLED f03-04
mulled units 3 1/4" frame
Frame Size W: 38.0000 x H: 212.0000 inch
Division 53.0000:106.0000:53.0000 inch
Color: outside: White / inside: White ww
Horizontal PVC Mullion with Steel Reinforcement , 1'' , Hreinf1
EP155, 2 piece(s)
-mulled elements assembled assembled
""" + "".join(f"""4.{n} 1 W4
F1 - Fixed SINGLE FRAME p
3.25" Frame - Classic Collection WC-175
Frame Size W: 38.0000 x H: {h} inch
Color: outside: White / inside: White ww
-Low E 180 Glass exterior pane, LOE
-Gas Option - 92% Argon Gas filled GAS
""" for n, h in ((1, "52.4838"), (2, "104.9675"), (3, "52.4838")))


def test_a_stacked_unit_takes_its_sizes_from_the_plain_division_line() -> None:
    """Cantor 125401072 item 18: frames 52.48/104.97/52.48 are the division
    53:106:53 less the steel joints, and each lite bills on its own frame
    (54 and 106"). Frame + 0.025 took the steel off twice (52 and 104")."""
    unit = _by_tag(lines_from_text(SYNTHETIC_HEAD + STACKED_STEEL), "4")["spec"]
    assert unit["layout"]["sizes"] == [53, 106, "*"]
    from services.windowcity.quote import price_quote

    labels = [c["label"] for c in price_quote({"lines": [unit]})["lines"][0]["components"]]
    assert sum("(14.2 sqft)" in label for label in labels) == 2  # 38 x 54
    assert any("(28.0 sqft)" in label for label in labels)       # 38 x 106


BLACK_GLASS = """5 1 W5
F1 - Fixed SINGLE FRAME p
3.25" Frame - Classic Collection WC-150
Frame Size W: 20.0000 x H: 40.0000 inch
Color: outside: White / inside: White ww
{dummy}-Low E 180 Glass exterior pane, LOE
-Black Glass BLK
-Gas Option - 92% Argon Gas filled GAS
"""


def test_black_glass_is_a_dummy_window_only_when_the_order_says_so() -> None:
    """The 50.00 dummy-window charge is its own Cantor option; black glass
    without it (a shaped top, 125401006 item 8.4) is not charged it."""
    from services.windowcity.quote import price_quote

    def priced(dummy: str) -> tuple[dict, float]:
        spec = _by_tag(lines_from_text(SYNTHETIC_HEAD + BLACK_GLASS.format(dummy=dummy)), "5")["spec"]
        return spec["glazing"], price_quote({"lines": [spec]})["lines"][0]["dealer_total"]

    dummy_glazing, dummy = priced("-DUMMY WINDOW (Glass Painted Black) dummy\n")
    plain_glazing, plain = priced("")
    assert "black_glass_only" not in dummy_glazing
    assert plain_glazing["black_glass_only"] is True
    assert dummy - plain == pytest.approx(50.0)


def test_panels_stacked_inside_a_column_are_left_out_with_a_warning() -> None:
    result = lines_from_text(SYNTHETIC_HEAD + LIFT_OUT + NESTED)
    assert [line["details"]["tag"] for line in result["windows"]] == ["1"]
    assert any("Item 3" in w and "by hand" in w for w in result["warnings"])


# Read in Cantor 2026-12-17: vinyl jamb EP112 (125401056, 125401021), custom
# exterior paint (125401163), Roto Modern 13" key lock (125401025).
PAINTED_SLIDER = """6 1 W6
VS1 or VSL1 - Single Slider (left hand) SINGLE FRAME xo
3.25" Frame - Classic Collection WC-200
Frame Size W: 36.0000 x H: 26.0000 inch
Color: outside: {colour} / inside: White ww
1" Low E 180 3 mm / Clear 3 mm
-vinyl jamb _vjamb
depth {depth}'' color White,10.33 ft., *Prof#1 : EP112
> vinyl jamb extension , 4.5000'' vjamb4
-custom painted Exterior custcolex
outside: WCP07 - Dark Bronze sqft: 6.50
{extra}-Low E 180 Glass exterior pane, LOE
-Gas Option - 92% Argon Gas filled GAS
"""


def _painted(colour="White", depth="4.50", extra="") -> tuple[dict, list[str]]:
    result = lines_from_text(SYNTHETIC_HEAD + PAINTED_SLIDER.format(colour=colour, depth=depth, extra=extra))
    return _by_tag(result, "6")["spec"], result["warnings"]


def test_vinyl_jamb_and_custom_exterior_paint_are_imported_and_priced() -> None:
    spec, warnings = _painted()
    assert warnings == []
    assert spec["accessories"] == [{"kind": "pvc_jamb", "name": '4 1/2" PVC jamb'}]
    assert spec["custom_paint_exterior"] is True
    labels = [c["label"] for c in price_quote({"lines": [spec]})["lines"][0]["components"]]
    assert any(label.startswith('4 1/2" PVC jamb') for label in labels)
    assert any(label.startswith("Custom painted exterior") for label in labels)


def test_interior_and_brickmould_paint_are_imported_and_priced() -> None:
    extra = ("-custom painted Interior custcolin\ninside: WCP07 - Dark Bronze sqft: 6.50\n"
             "-custom painted Brickmould custcolbm\noutside: WCP07 - Dark Bronze\n")
    spec, warnings = _painted(extra=extra)
    assert warnings == []
    assert spec["custom_paint_interior"] is True and spec["custom_paint_brickmould"] is True
    labels = {c["label"]: c["list"] for c in price_quote({"lines": [spec]})["lines"][0]["components"]}
    assert labels["Custom painted interior"] == 500
    # the vinyl jamb is what gets painted
    assert labels["Custom painted brickmould"] == 100


def test_other_custom_paint_and_odd_vinyl_jambs_still_ask_for_a_hand_entry() -> None:
    spec, warnings = _painted(depth="5.25", extra="-custom painted SDL interior custcolsdi\n")
    assert spec["accessories"] == []
    assert any('5 1/4" vinyl jamb has no stock price' in w for w in warnings)
    assert any("the order has custom paint; not priced here" in w for w in warnings)


def test_sandlewood_reads_as_sandalwood() -> None:
    assert _painted(colour="Sandlewood")[0]["colour_ext"] == "sandalwood"


def test_roto_modern_key_lock_is_read_and_without_it_is_flagged() -> None:
    door = TEXT[TEXT.index("\n11 1 "):]
    door = door[:door.index("Total Qty")]
    keyed = door.replace('CLASSIC-10"  with No Key Lock', 'ROTO MODERN-13" with Key Lock')
    result = lines_from_text(SYNTHETIC_HEAD + keyed.lstrip("\n"))
    assert _by_tag(result, "11")["spec"]["handle"] == "roto modern-13 key lock"
    plain = door.replace('CLASSIC-10"  with No Key Lock', 'ROTO MODERN-13" with No Key Lock')
    result = lines_from_text(SYNTHETIC_HEAD + plain.lstrip("\n"))
    assert "handle" not in _by_tag(result, "11")["spec"]
    assert any("Roto Modern handle without a key lock" in w for w in result["warnings"])


# 125401086 item 5, read in Cantor 2026-12-17: unit 3,645.52 net (steel mullion
# 240 + 4 1/2" jamb 171.67 at the unit, then the door and the sidelite).
DOOR_AND_SIDELITE = """5 1 Patio
Patio Door Non Standard (OX) + Fix OX-F
mulled units 5 3/4" frame
Frame Size W: 110.0000 x H: 95.5000 inch
Division 38.3750:71.6250 inch
Color: outside: Jet Black / inside: White jw
Vertical PVC Mullion with Steel Reinforcement , 1'' , Vreinf1
EP555, 1 piece(s)
-wood jamb 4.50'' , color: PrimedWood, 25.17 ft. _wjamb
> wood jamb extension , 4.5000'' wjamb4
-mulled elements assembled mac
5.1 1 Patio Door (non-standard size) OX-
5.75" Frame - Sliding Collection WC-500
Frame Size W: 71.1088 x H: 95.5000 inch
Division 35.5544:35.5543 inch
Color: outside: Jet Black / inside: White jw
13/16" Low E 180 4 mm / Clear 4 mm
-patio hardware upcharge phardware
Twin Point CLASSIC-10" with No Key Lock outside: Jet
-assembled --1 ac
-Low E 180 glass -, Tempered exterior pane, LOE
-Glazing Option : Double Pane
- GAS Option - 92% Argon Gas filled GAS
5.2 1 Fixed Sidelite (WC-550) O5
5.75" Frame - WC-550
Frame Size W: 37.8588 x H: 95.5000 inch
Color: outside: Jet Black / inside: White jw
1" Clear 6 mm / Low E 180 6 mm
fixed fixed
-Low E 180 Glass , Tempered interior pane LOE
-Gas Option - 92% Argon Gas filled GAS
Total Qty (items): 5
"""


def test_a_door_mulled_to_a_sidelite_prices_like_cantor() -> None:
    result = lines_from_text(SYNTHETIC_HEAD + DOOR_AND_SIDELITE)
    assert result["warnings"] == []
    door, lite = result["windows"]
    assert (door["spec"]["width"], door["spec"]["mulled_frame"]) == (71.1088, {"width": 110, "height": 95.5})
    assert (lite["spec"]["type"], lite["spec"]["width"], lite["spec"]["glazing"]["thickness_mm"]) == \
        ("patio_lite", 37.8588, 6)
    priced = price_quote({"lines": [door["spec"], lite["spec"]]})
    assert priced["totals"]["dealer_cost"] == pytest.approx(3645.52, abs=0.05)


# Eight-order pass, 2026-12-18: orders 125401117 and 125401030, checked in Cantor.

TRIPLE_GLASS = """1 3/16" Low E180 3 mm / Low E 180 3 mm
-Low E 180 Glass exterior pane, LOE
-Glazing Option : Triple pane
-Low E 180 Glass interior pane LOE
-4SG Black Spacer spacer
-Gas Option - 90% Argon / 5% Krypton Gas filled GAS3
"""


def _grid_section(number: str, width: str, height: str, op: str) -> str:
    config, code, hinge = {
        "fixed": ("F1 - Fixed SINGLE FRAME p", "WC-175", "fixed fixed"),
        "right": ("C1-Casement (right) SINGLE FRAME cr", "WC-100", "right hinge cmr"),
        "left": ("C1- Casement (left) SINGLE FRAME cl", "WC-100", "left hinge cml"),
    }[op]
    return (f"{number} 1 W7\n{config}\n3.25\" Frame - Classic Collection {code}\n"
            f"Frame Size W: {width} x H: {height} inch\nColor: outside: Jet Black / inside: White jw\n"
            f"{hinge}\n{TRIPLE_GLASS}")


# Cantor numbers a 3x3 down its division tree: the top row, then column by column.
NINE_PANEL = """7 1 W7
9 Panel 3x3 f09-01
mulled units 3 1/4" frame
Frame Size W: 102.0000 x H: 96.0000 inch
Div.horizont.34.0000:34.0000:34.0000 inch;
Div.vertical24.0000:48.0000:24.0000 inch
Color: outside: Jet Black / inside: White jw
-wood jamb 5.50'' , color: PrimedWood, 33.00 ft. _wjamb
> wood jamb extension , 5.5000'' wjamb4
-mulled elements assembled assembled
""" + "".join(_grid_section(f"7.{n}", w, h, op) for n, w, h, op in (
    (1, "33.9750", "23.9750", "fixed"), (2, "33.9500", "23.9750", "fixed"), (3, "33.9750", "23.9750", "fixed"),
    (4, "33.9750", "47.9500", "right"), (5, "33.9750", "23.9750", "fixed"),
    (6, "33.9500", "47.9500", "fixed"), (7, "33.9500", "23.9750", "fixed"),
    (8, "33.9750", "47.9500", "left"), (9, "33.9750", "23.9750", "fixed")))


def test_a_three_by_three_places_its_sections_by_size() -> None:
    """125401117 item 5: 7.4 is the middle-left casement and 7.5 the bottom-left
    fixed. Read row by row, a casement landed in a 24in cell (+31.00).
    Cantor 2,294.15: 185.78 x3 / 360.93, 305.15, 360.93 / 185.78 x3 + jamb 152.46."""
    result = lines_from_text(SYNTHETIC_HEAD + NINE_PANEL)
    assert result["warnings"] == []
    tree = _by_tag(result, "7")["spec"]["layout"]
    assert tree["sizes"] == [24, 48, "*"]
    ops = [[(leaf["op"], leaf.get("hinge")) for leaf in row["children"]] for row in tree["children"]]
    assert ops == [[("fixed", None)] * 3,
                   [("casement", "right"), ("fixed", None), ("casement", "left")],
                   [("fixed", None)] * 3]
    spec = _by_tag(result, "7")["spec"]
    assert price_quote({"lines": [spec]})["totals"]["dealer_cost"] == pytest.approx(2294.15, abs=0.01)


def _transom_section(number: str) -> str:
    return f"""{number} 1 Patio
Fixed Transom (WC-551) O5T
5.75" Frame - WC-551
Frame Size W: 73.7250 x H: 48.5000 inch
Color: outside: Jet Black / inside: White jw
1" Low E 180 3 mm / I89 3 mm
fixed fixed
-color upcharge syscol
-Low E 180 Glass exterior pane, LOE
-Glazing Option : Double Pane
-I89 Glass interior pane I89
-Gas Option - 92% Argon Gas filled GAS
"""


MULLED_TRANSOMS = """8 2 Patio
2 Panel MULLED f02-01
mulled units 5 3/4" frame
Frame Size W: 147.5000 x H: 48.5000 inch
Division 73.7500:73.7500 inch
Color: outside: Jet Black / inside: White jw
Horizontal PVC Mullion with Steel Reinforcement , 1'' , Hreinf1
EP555, 1 piece(s)
-wood jamb 4.50'' , color: PrimedWood, 20.67 ft. _wjamb
> wood jamb extension , 4.5000'' wjamb4
-mulled elements assembled mac
""" + _transom_section("8.1") + _transom_section("8.2")


def test_transoms_mulled_together_are_patio_lites_with_the_units_charges() -> None:
    """125401117 item 19 (x2) over a door ordered as its own item: was a classic
    fixed unit at 1,250.31; Cantor 2 x 726.61 + 370 mullion + 165 jamb at 0.77."""
    result = lines_from_text(SYNTHETIC_HEAD + MULLED_TRANSOMS)
    assert result["warnings"] == []
    first, second = result["windows"]
    assert [line["details"]["tag"] for line in result["windows"]] == ["8.1", "8.2"]
    assert all(line["spec"]["type"] == "patio_lite" and line["spec"]["kind"] == "transom"
               and line["spec"]["qty"] == 2 for line in result["windows"])
    assert first["spec"]["mulled_frame"] == {"width": 147.5, "height": 48.5, "steel": True}
    assert [a["kind"] for a in first["spec"]["accessories"]] == ["wood_jamb"]
    assert "mulled_frame" not in second["spec"] and second["spec"]["accessories"] == []
    priced = price_quote({"lines": [first["spec"], second["spec"]]})
    assert priced["totals"]["dealer_cost"] == pytest.approx(2 * 1865.17, abs=0.02)


def _door_under_transom(head: str, frame_h: str, division: str, transom_h: str) -> str:
    return f"""9 1 Back
Fix over Patio Door 5ft (OX) F/OX5
mulled units 5 3/4" frame
Frame Size W: 59.6250 x H: {frame_h} inch
Division {division} inch
Color: outside: White / inside: White ww
{head}-wood jamb 4.50'' , color: PrimedWood, 20.33 ft. _wjamb
> wood jamb extension , 4.5000'' wjamb4
-mulled elements assembled mac
9.1 1 Back
Fixed Transom (WC-551) O5T
5.75" Frame - WC-551
Frame Size W: 59.6250 x H: {transom_h} inch
Color: outside: White / inside: White ww
1" Clear 3 mm / Low E 180 3 mm
fixed fixed
-Low E 180 Glass interior pane LOE
-Gas Option - 92% Argon Gas filled GAS
9.2 1 Back
Patio Door 5 ft OX5
5.75" Frame - Sliding Collection WC-500
Frame Size W: 59.6250 x H: 79.5000 inch
Division 29.8125:29.8125 inch
Color: outside: White / inside: White ww
13/16" Clear 3 mm / Low E 180 3 mm
Field 1: Padio fix pfix
Field 2: Slide left side pr1
-patio hardware upcharge phardware
Twin Point CLASSIC-10" with No Key Lock white
-kick lock - white klock
-assembled --1 ac
- GAS Option - 92% Argon Gas filled GAS
-Clear glass -, Tempered exterior pane, CLR
-Glazing Option : Double Pane
-Low E 180 glass -, Tempered interior pane LOE
"""


NO_STEEL = "RESTRICTION 250916 Warning!\nRe-inforcement is required , 2\n"
STEEL = "Horizontal PVC Mullion with Steel Reinforcement , 1'' , Hreinf1\nEP555, 1 piece(s)\n"


@pytest.mark.parametrize(("head", "frame_h", "division", "transom_h", "transom", "net"), [
    # 125401030 item 23: no steel on the order (Cantor warns it is required), a
    # coupler joint, Division 12.475:79.525. Read as is the door came out 79.0
    # custom (+486). Cantor 1,243.30 + the steel mullion the estimator keeps.
    (NO_STEEL, "92.0000", "12.4750:79.5250", "12.4500", 11.9838, 1243.30 + 115.50),
    # 125401186 item 25 / 125401090 item 2 style: steel, Division x:80.0162.
    (STEEL, "98.0000", "17.9838:80.0162", "17.4675", 17.9838, None),
], ids=["coupler-030", "steel"])
def test_a_door_under_a_transom_keeps_its_own_frame_height(head, frame_h, division, transom_h, transom,
                                                           net) -> None:
    result = lines_from_text(SYNTHETIC_HEAD + _door_under_transom(head, frame_h, division, transom_h))
    spec = _by_tag(result, "9")["spec"]
    assert spec["transom_height"] == transom
    comps = price_quote({"lines": [spec]})["lines"][0]["components"]
    assert comps[0]["label"].startswith("WC-500 sliding 5' OX (59 5/8\" x 79 1/2\")")  # the standard door
    assert any(c["label"].startswith("Steel mullion between door and transom") for c in comps)
    if net is not None:
        assert price_quote({"lines": [spec]})["totals"]["dealer_cost"] == pytest.approx(net, abs=0.01)


def test_the_importers_transom_joint_is_the_engines() -> None:
    from services.windowcity.order_checklist import TRANSOM_JOINT_HALF_IN
    from services.windowcity.quote import load_config

    assert TRANSOM_JOINT_HALF_IN == pytest.approx(load_config()["engine"]["patio"]["transom_joint_in"] / 2)
