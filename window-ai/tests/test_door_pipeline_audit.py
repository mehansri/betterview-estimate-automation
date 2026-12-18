"""Door configurator rules added by the 2026-09-30 Palma price-book audit.

IDs (P1, M5, C1, R1...) refer to docs/palma-price-book-reconciliation.md.
"""

from __future__ import annotations

import pytest

from services.doors import catalog
from services.doors.pipeline import pipeline_catalog
from services.doors.pricing import DoorValidationError, load_config, quote


CFG = load_config()
CATALOG = pipeline_catalog(CFG)
BERKELEY = "Berkeley Gripset (Black, Satin Nickel, Dark Bronze, Pewter)"
EMTEK = "Prep for EMTEK Multi Point Lock Trim"
LARGE_LEVER = "Large Lever Handle: Verona, Miliano, Country, Ribbon and Miami Large (Active)"


def _sel(material: str, **overrides) -> dict:
    painted = {"type": "painted", "colour": "Black"}
    selection = {
        "material": material,
        "width": 36,
        "height": '6\'8"',
        "configuration": "single",
        "frame_depth": "4.625",
        "model": "flush" if material == "steel" else "oak-flush",
        "colours": {"exterior": painted, "interior": painted if material == "fiberglass" else {"type": "white"}},
        "glass": {"door": {"glazed": False}},
        "standard": {"lock": "multipoint", "handle": BERKELEY},
    }
    selection.update(overrides)
    return selection


def _quote(selection: dict) -> dict:
    return quote({"label": "Front entry", "material": selection["material"], "opening_type": "single_door", "pipeline": selection}, CFG)


def _lines(result: dict, text: str) -> list[dict]:
    return [item for item in result["line_items"] if text in item["description"]]


def _glazed(size: str, family: str, series: str | None = None, **extra) -> dict:
    return {"door": {"glazed": True, "size": size, "family": family, **({"series": series} if series else {}), **extra}}


# -- Pricing fixes ------------------------------------------------------------


def test_p1_fiberglass_solid_tall_bases_already_include_the_system():
    tall = _quote(_sel("fiberglass", height='8\'0"'))
    assert not _lines(tall, "System")
    assert tall["line_items"][0]["unit_list"] + _lines(tall, "Panel style")[0]["unit_list"] == 3323  # 3113 + OAK00 210
    seven = _quote(_sel("fiberglass", height='7\'0"', model="flush-wg00"))
    assert seven["line_items"][0]["unit_list"] == 3013 and not _lines(seven, "System")
    # Glazed 8' rows and steel 6'8" bases don't include it.
    glazed = _quote(_sel("fiberglass", height='8\'0"', glass=_glazed("22x80", "clear", "clear_lowe")))
    assert _lines(glazed, "8' System")[0]["qty"] == 1
    steel = _quote(_sel("steel", height='8\'0"', model="tao", width=34))
    assert _lines(steel, "8' System")[0]["unit_list"] == 375


def test_m5_vented_units_price_their_own_sub_table():
    # 22x64 Elevation Clear/LowE in a flush slab: FG p36 $3,988, ST p34 $3,668 (was $5,144 / $4,824).
    fg = _quote(_sel("fiberglass", glass=_glazed("22x64", "vented", "elevation_clear")))
    assert fg["line_items"][0]["unit_list"] == 3988
    assert "Elevation, Clear/LowE" in fg["line_items"][0]["description"]
    steel = _quote(_sel("steel", colours={"exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "painted", "colour": "Black"}},
                        glass=_glazed("22x64", "vented", "elevation_clear")))
    assert steel["line_items"][0]["unit_list"] == 3668
    # A selection saved with the old series key still prices, at the old (dearest) figure, with a note.
    legacy = _quote(_sel("fiberglass", glass=_glazed("22x64", "vented", "venting_elevation")))
    assert legacy["line_items"][0]["unit_list"] == 5144
    assert any("Re-pick the exact unit" in note for note in legacy["notes"])
    families = {row["key"]: row for row in CATALOG["glass_families"]}
    assert "peak470_blackout_clear" in {series["key"] for series in families["vented"]["series"]}


def test_c18_sdl_squares_are_charged_per_square():
    selection = _sel("steel", model="london", glass=_glazed("22x36", "sdl", "sdl_clear", squares=6))
    result = _quote(selection)
    [squares] = _lines(result, "SDL squares")
    assert squares["unit_list"] == 6 * 90  # painted 1 side: $90/square (ST p28)
    missing = _quote(_sel("steel", model="london", glass=_glazed("22x36", "sdl", "sdl_clear")))
    assert not _lines(missing, "SDL squares")
    assert any("SDL square count not entered" in note for note in missing["notes"])


def test_a4_black_anodized_sill_is_included_on_finished_doors():
    painted = _quote(_sel("fiberglass"))
    assert _lines(painted, "Black Anodized")[0]["unit_list"] == 0
    white = _quote(_sel("steel", colours={"exterior": {"type": "white"}, "interior": {"type": "white"}}))
    assert _lines(white, "Black Anodized")[0]["unit_list"] == 20


def test_x3_phantom_models_are_folded_into_the_real_slab():
    models = {model["key"]: model for model in CATALOG["materials"]["steel"]["models"]}
    assert "camber-4-panel-bt" not in models and "oval-flush" not in models
    assert any("22x10 Camber" in offer.get("glass", {}) for offer in models["4-panel-bt"]["offers"])
    # A saved selection on the old key prices exactly as before.
    old = _quote(_sel("steel", model="camber-4-panel-bt", glass=_glazed("22x10", "decorative")))
    new = _quote(_sel("steel", model="4-panel-bt", glass=_glazed("22x10 Camber", "decorative")))
    assert old["line_items"][0]["unit_list"] == new["line_items"][0]["unit_list"] > 0


# -- Availability -------------------------------------------------------------


def test_c15_seven_foot_doors():
    steel = _quote(_sel("steel", height='7\'0"', model="soho", glass=_glazed("22x48", "clear", "clear_lowe")))
    six_eight = _quote(_sel("steel", model="soho", glass=_glazed("22x48", "clear", "clear_lowe")))
    assert steel["line_items"][0]["unit_list"] == six_eight["line_items"][0]["unit_list"]
    assert _lines(steel, "7' System")[0]["unit_list"] == 275
    assert any("confirm with Palma" in note for note in steel["notes"])
    wg25 = _quote(_sel("fiberglass", height='7\'0"', model="2-panel-3-4-wg25", glass=_glazed("22x48", "clear", "clear_lowe")))
    assert _lines(wg25, "7' System")[0]["qty"] == 1
    with pytest.raises(DoorValidationError):  # no fiberglass sidelites at 7'0"
        _quote(_sel("fiberglass", height='7\'0"', model="flush-wg00", configuration="single_1sl",
                    glass={"door": {"glazed": False}, "sidelites": [{"model": "oak-flush", "glazed": True, "size": "7x64", "family": "clear"}]}))


def test_x10_direct_set_sidelites_come_at_every_height():
    """Direct-set sidelites are made to width, and their glass pages print the 8' system (X10/A12)."""
    direct = {"model": "direct-glazed-full-lite", "glazed": True, "size": '5.5"-13.5"', "family": "sandblast", "series": "sandblast"}
    model = CATALOG["materials"]["fiberglass"]["sidelite_models"]
    offers = next(item for item in model if item["key"] == "direct-glazed-full-lite")["offers"]
    assert {offer["height"] for offer in offers} == {'6\'8"', '8\'0"'}
    tall = _quote(_sel("fiberglass", height='8\'0"', width=42, model="1-panel-true-plank-dratp80", configuration="single_2sl", sidelite_width_in=9.75,
                       glass={"door": {"glazed": False}, "sidelites": [direct, direct]}))
    short = _quote(_sel("fiberglass", configuration="single_2sl", sidelite_width_in=9.75,
                        glass={"door": {"glazed": False}, "sidelites": [direct, direct]}))
    assert [line["unit_list"] for line in _lines(tall, "Direct-glazed")] == [line["unit_list"] for line in _lines(short, "Direct-glazed")]
    assert _lines(tall, "8' System")[0]["qty"] == 2  # the two sidelites; the solid fiberglass 8' base includes the door's
    assert any("Direct-set sidelite at 8'0\"" in note for note in tall["notes"])
    assert not any("Direct-set sidelite at" in note for note in short["notes"])


def test_sidelite_width_picks_the_direct_set_size_and_cuts_panel_sidelites():
    from services.doors.pipeline import direct_set_size_for, door_drawing

    sizes = ['5.5"-13.5"', 'up to 15.5"', 'up to 17.5"', 'up to 27.5"']
    assert [direct_set_size_for(width, sizes) for width in (5.5, 9.375, 13.5, 13.6, 15.5, 27.5)] == [
        '5.5"-13.5"', '5.5"-13.5"', '5.5"-13.5"', 'up to 15.5"', 'up to 15.5"', 'up to 27.5"',
    ]
    assert direct_set_size_for(5, sizes) is None and direct_set_size_for(28, sizes) is None

    # Palma order 27990: a 42" slab with two 9.375" direct-set sidelites.
    direct = {"model": "direct-glazed-full-lite", "glazed": True, "size": '5.5"-13.5"', "family": "sandblast", "series": "sandblast"}
    phil = _sel("fiberglass", height='8\'0"', width=42, model="1-panel-true-plank-dratp80", configuration="single_2sl", sidelite_width_in=9.375,
                glass={"door": {"glazed": False}, "sidelites": [direct, direct]})
    assert not _lines(_quote(phil), "Cut-Down")
    with pytest.raises(DoorValidationError, match=r'9.375" wide, which is the 5.5"-13.5" direct-set size, not up to 15.5"'):
        _quote({**phil, "glass": {"door": {"glazed": False}, "sidelites": [{**direct, "size": 'up to 15.5"'}] * 2}})
    with pytest.raises(DoorValidationError, match=r'made 5.5" to 27.5" wide, not 30"'):
        _quote({**phil, "sidelite_width_in": 30})
    drawn = door_drawing({"material": "fiberglass", "opening_type": "single_2_sidelites", "pipeline": phil})
    assert drawn["sidelite_width"] == 9.375 and drawn["width"] == 60.75
    assert [section["width"] for section in drawn["sections"]] == [9.375, 42.0, 9.375]
    # Without a width, a direct-set sidelite is drawn at its size's top; a panel one at 14".
    assert door_drawing({"material": "fiberglass", "opening_type": "single_2_sidelites", "pipeline": {**phil, "sidelite_width_in": None}})["sidelite_width"] == 13.5

    # Panel sidelites come 12" or 14"; narrower is a cut-down per sidelite, wider needs direct-set.
    panel = {"model": "oak-flush", "glazed": True, "size": "7x64", "family": "clear"}
    flush = _sel("fiberglass", configuration="single_2sl", glass={"door": {"glazed": False}, "sidelites": [panel, panel]})
    assert not _lines(_quote({**flush, "sidelite_width_in": 12}), "Cut-Down")
    cut = _quote({**flush, "sidelite_width_in": 10})
    assert _lines(cut, "Cut-Down")[0]["qty"] == 2
    assert any('10" panel sidelites cut down' in note for note in cut["notes"])
    with pytest.raises(DoorValidationError, match=r'come 12" or 14" wide; use a direct-set sidelite for 16"'):
        _quote({**flush, "sidelite_width_in": 16})
    assert door_drawing({"material": "fiberglass", "opening_type": "single_2_sidelites", "pipeline": flush})["sidelite_width"] == 14.0


def test_transom_is_drawn_at_its_glass_height():
    from services.doors.pipeline import door_drawing

    direct = {"model": "direct-glazed-full-lite", "glazed": True, "size": '5.5"-13.5"', "family": "sandblast", "series": "sandblast"}
    sel = _sel("steel", height='8\'0"', configuration="single_1sl_transom", sidelite_width_in=10.5,
               glass={"door": {"glazed": False}, "sidelites": [direct], "transom": {"shape": "rectangle", "glass": "clear_lowe_glass", "height_in": 23, "tempered": True}})
    drawn = door_drawing({"material": "steel", "opening_type": "single_1_sidelite", "pipeline": sel})
    assert drawn["transom_height"] == 23.0 and drawn["height"] == 96.0 + 23.0
    assert drawn["sections"][0] == {"x": 0.0, "y": 0.0, "width": 46.5, "height": 23.0, "op": "fixed", "hinge": None, "panel": "glass"}
    assert drawn["sections"][1]["y"] == 23.0
    no_height = {**sel, "glass": {**sel["glass"], "transom": {"shape": "rectangle", "glass": "clear_lowe_glass", "tempered": True}}}
    assert door_drawing({"material": "steel", "opening_type": "single_1_sidelite", "pipeline": no_height})["transom_height"] == 14.0



def test_the_estimate_drawing_labels_only_the_sizes_the_rep_set():
    """Door cards on the estimate draw the slab width and height, and the sidelite width / transom
    height only when the rep typed them: an assumed 14" never reaches the customer as a size."""
    from reportlab.graphics.shapes import Group, String

    from services.doors.pipeline import door_drawing
    from services.estimate_documents import _inch_label, door_drawing_flowable

    def labels(drawing) -> list[str]:
        found, stack = [], list(drawing.contents)
        while stack:
            shape = stack.pop()
            if isinstance(shape, String):
                found.append(shape.text)
            elif isinstance(shape, Group):
                stack.extend(shape.contents)
        return sorted(found)

    direct = {"model": "direct-glazed-full-lite", "glazed": True, "size": '5.5"-13.5"', "family": "sandblast", "series": "sandblast"}
    sel = _sel("steel", height='8\'0"', configuration="single_1sl_transom", sidelite_width_in=10.5,
               glass={"door": {"glazed": False}, "sidelites": [direct], "transom": {"shape": "rectangle", "glass": "clear_lowe_glass", "height_in": 23, "tempered": True}})
    drawn = door_drawing({"material": "steel", "opening_type": "single_1_sidelite", "pipeline": sel})
    assert (drawn["sidelite_width_in"], drawn["transom_height_in"]) == (10.5, 23.0)
    assert labels(door_drawing_flowable(drawn, 180, 250, dimensions=True)) == ['10-1/2"', '23"', '36"', "8'0\""]

    assumed = {**sel, "sidelite_width_in": None, "glass": {**sel["glass"], "transom": {"shape": "rectangle", "glass": "clear_lowe_glass", "tempered": True}}}
    drawn = door_drawing({"material": "steel", "opening_type": "single_1_sidelite", "pipeline": assumed})
    assert (drawn["sidelite_width"], drawn["transom_height"]) == (13.5, 14.0)  # still drawn at a size
    assert (drawn["sidelite_width_in"], drawn["transom_height_in"]) == (None, None)
    assert labels(door_drawing_flowable(drawn, 180, 250, dimensions=True)) == ['36"', "8'0\""]
    assert labels(door_drawing_flowable(drawn, 180, 250)) == []  # the CRM / thumbnail drawing has none
    assert [_inch_label(v) for v in (36, 9.375, 10.5)] == ['36"', '9-3/8"', '10-1/2"']

def test_w2_panel_selector_widths_steer_but_still_price():
    tao = next(model for model in CATALOG["materials"]["steel"]["models"] if model["key"] == "tao")
    assert all(offer["widths"] == [34, 36] for offer in tao["offers"])
    result = _quote(_sel("steel", model="tao", width=30))
    assert result["line_items"][0]["unit_list"] > 0
    assert any("Panel Selector lists the Tao slab" in note for note in result["notes"])


def test_c14_non_standard_steel_widths_are_flush_only_plus_375():
    result = _quote(_sel("steel", width=26))
    [adder] = _lines(result, "Non-Standard")
    assert adder["unit_list"] == 375 and '26"' in adder["description"]
    with pytest.raises(DoorValidationError):
        _quote(_sel("steel", width=26, model="orleans"))


def test_c12_steel_jambs_and_r1_retractable_screen_rule():
    depths = {row["key"]: row for row in CATALOG["materials"]["steel"]["frame_depths"]}
    assert depths["5.25"]["frame_types"] == ["smooth"] and "7.25" in depths
    seven_quarter = _quote(_sel("steel", frame_depth="7.25", extras={"screen": "white"}))
    assert _lines(seven_quarter, "7-1/4 Jamb")[0]["unit_list"] == 135
    assert _lines(seven_quarter, "RETRACTABLE")
    with pytest.raises(DoorValidationError):
        _quote(_sel("steel", frame_depth="4.625", extras={"screen": "white"}))
    sliding = _quote(_sel("steel", extras={"screen": "sliding_painted_2s"}))
    assert _lines(sliding, "SLIDING")[0]["unit_list"] == 700


def test_c16_executive_panels_are_offered_as_printed():
    result = _quote(_sel("steel", glass=_glazed("22x17 (x3)", "executive", "executive_panels")))
    assert result["line_items"][0]["unit_list"] == 4858  # ST p37, painted 1 side
    assert any("Executive panel priced as printed" in note for note in result["notes"])


# -- Extras -------------------------------------------------------------------


def test_c1_accents_are_steel_only_on_their_own_slab_and_per_side():
    result = _quote(_sel("steel", extras={"accent": {"design": "uno_1", "finish": "black", "sides": "both"}}))
    [accent] = _lines(result, "Uno 1 decorative accent")
    assert (accent["unit_list"], accent["qty"]) == (810, 2)
    for bad in (
        _sel("steel", extras={"accent": {"design": "vog_1"}}),  # Vogue accent on the Uno flush slab
        _sel("steel", extras={"accent": {"design": "uno_3", "finish": "matte_gold"}}),  # not made in matte gold
        _sel("fiberglass", extras={"accent": {"design": "uno_1"}}),  # steel only (A2)
        _sel("steel", extras={"vertical_accent": "ss"}),  # needs the 7x64 lite
    ):
        with pytest.raises(DoorValidationError):
            _quote(bad)
    vertical = _quote(_sel("steel", glass=_glazed("07x64", "clear", "clear_lowe"), extras={"vertical_accent": "black"}))
    assert _lines(vertical, "Vertical accent")[0]["unit_list"] == 1890
    assert not CATALOG["materials"]["fiberglass"]["extras"]["accents"]


def test_c7_pull_bars_replace_the_handle():
    pull = {"style": "offset", "block": "with_multipoint_lock", "length_in": 48, "finish": "black", "shape": "square"}
    double = _quote(_sel("fiberglass", configuration="double", standard={"lock": "pull_bar", "pull_bar": pull}))
    bars = _lines(double, "pull bar")
    assert [item["qty"] for item in bars] == [1, 1]
    assert "inactive leaf" in bars[1]["description"] and "DUMMY" in bars[1]["description"]
    assert bars[1]["customer_description"] == 'Offset 48" Black square dummy pull bar — inactive leaf'
    with pytest.raises(DoorValidationError):  # offset bars are fiberglass only
        _quote(_sel("steel", standard={"lock": "pull_bar", "pull_bar": pull}))
    with pytest.raises(DoorValidationError):  # 84" bars are for 8' doors
        _quote(_sel("fiberglass", standard={"lock": "pull_bar", "pull_bar": {**pull, "length_in": 84}}))
    assert _quote(_sel("fiberglass", height='8\'0"', standard={"lock": "pull_bar", "pull_bar": {**pull, "length_in": 84}}))


def test_r3_tedee_compatibility():
    with pytest.raises(DoorValidationError):
        _quote(_sel("steel", standard={"lock": "multipoint", "handle": EMTEK}, extras={"tedee": True}))
    lever = _quote(_sel("steel", standard={"lock": "multipoint", "handle": LARGE_LEVER}, extras={"tedee": True, "tedee_knob": True}))
    assert any("only with the Miami handle" in note for note in lever["notes"])
    assert _lines(lever, "Temporary Knob")[0]["unit_list"] == 40


def test_r4_special_order_doorlites_and_sidelites_go_together():
    base = _sel(
        "fiberglass",
        model="oak-6-panel",
        configuration="single_1sl",
        glass={
            "door": {"glazed": True, "size": "22x36", "family": "specialty", "series": "special_order"},
            "sidelites": [{"model": "oak-6-panel", "glazed": True, "size": "8x36", "family": "decorative"}],
        },
    )
    with pytest.raises(DoorValidationError):
        _quote(base)
    base["glass"]["sidelites"][0].update(family="specialty", series="special_order")
    assert _quote(base)["list_total"] > 0


def test_c11_custom_colours_add_the_colour_match():
    standard = _quote(_sel("fiberglass", colours={"exterior": {"type": "painted", "colour": "G-5P6"}, "interior": {"type": "painted", "colour": "Iron Ore"}}))
    assert not _lines(standard, "Custom colour match")
    custom = _quote(_sel("fiberglass", colours={"exterior": {"type": "stained", "colour": "Honey"}, "interior": {"type": "painted", "colour": "Barn Red"}}))
    matches = _lines(custom, "Custom colour match")
    assert sorted(item["unit_list"] for item in matches) == [750, 750]
    assert {item["source"] for item in matches} == {"fiberglass p51"}


def test_c3_c4_casing_backband_and_glass_frames():
    result = _quote(_sel("steel", extras={"casing": True, "casing_backband": True}))
    assert _lines(result, "Casing trim")[0]["unit_list"] == 400
    assert _lines(result, "backband")[0]["unit_list"] == 200
    # Victoria's ** lite includes the contemporary frame; an aluminum frame is charged.
    victoria = _sel("steel", model="victoria", glass=_glazed("22x14-7/16", "clear", "clear_lowe"))
    included = _quote({**victoria, "extras": {"glass_frame": "contemporary"}})
    assert not _lines(included, "Contemporary")
    urban = _quote({**victoria, "extras": {"glass_frame": "urban_smooth"}})
    assert _lines(urban, "urban smooth")[0]["unit_list"] == 250


def test_other_book_extras():
    result = _quote(
        _sel(
            "steel",
            configuration="single_2sl",
            glass={"door": {"glazed": False}, "sidelites": [{"model": "solid-panel", "glazed": False, "panel": "Flush"}] * 2},
            standard={"lock": "multipoint", "handle": BERKELEY, "hinges": "satin_nickel", "brickmould": "custom_pvc"},
            extras={"operating_sidelite": 1, "key_alike": True, "dentil_shelf": True, "kick_panel": True},
        )
    )
    assert _lines(result, "Hinged Sidelite")[0]["unit_list"] == 250
    assert _lines(result, "Key Alike")[0]["unit_list"] == 80
    assert _lines(result, "Dentil Shelf for Steel door - Painted")[0]["unit_list"] == 470
    assert _lines(result, "Kick Panel")[0]["unit_list"] == 250
    assert _lines(result, "Satin Nickel")[0]["unit_list"] == 60
    brickmould = [item for item in result["line_items"] if item["row"] == "Brickmould"]
    assert [item["unit_list"] for item in brickmould] == [685]  # replaces the standing brickmould
    triple = _quote(_sel("steel", glass=_glazed("22x64", "clear", "clear_lowe"), extras={"triple_glazing": "lowe_2x"}))
    assert _lines(triple, "Triple glazing")[0]["unit_list"] == 316


def test_website_rules_add_notes_not_errors():
    # W1: multipoint on fiberglass and 8' doors; A20: no stain on smooth skins.
    double_bore = _quote(_sel("fiberglass", standard={"lock": "double_bore"}))
    assert any("Multipoint locks are necessary" in note for note in double_bore["notes"])
    smooth = next(model for model in CATALOG["materials"]["fiberglass"]["models"] if model["smooth"])
    offer = next(offer for offer in smooth["offers"] if offer["kind"] == "solid")
    stained = _quote(_sel("fiberglass", model=smooth["key"], height=offer["height"], width=offer["widths"][0],
                          colours={"exterior": {"type": "stained", "colour": "Teak"}, "interior": {"type": "stained", "colour": "Teak"}}))
    assert any("smooth skin" in note for note in stained["notes"])
    assert CATALOG["multipoint_required"] == {"materials": ["fiberglass"], "heights": ['8\'0"']}
    assert "Mistlite" in CATALOG["glass_patterns"]["solution_sandblast"]
    assert len(CATALOG["paint_colours"]) == 51 and len(CATALOG["stain_colours"]) == 16


def test_new_option_records_are_in_the_book_data():
    rating = catalog.find_option("steel", "fire_rating", "20 min. Fire Rating")
    assert (rating["price"], rating["source_page"]) == (230, 38)
    for material, page in (("fiberglass", 29), ("steel", 27)):
        grills = catalog.find_option(material, "glass_options", "Custom Grills")
        assert (grills["price"], grills["source_page"]) == (40, page)
    assert not any("companion_column" in row for row in catalog.options()["pull_bars"])


@pytest.mark.usefixtures("no_profit_floor")
def test_api_keeps_the_new_selection_fields():
    # The request schema must carry every field the pricer reads, or Pydantic drops it silently.
    from fastapi.testclient import TestClient

    from api.main import app

    selection = _sel(
        "steel",
        model="london",
        configuration="double",
        glass=_glazed("22x36", "sdl", "sdl_clear", squares=4),
        standard={"lock": "pull_bar", "pull_bar": {"style": "straight", "block": "with_multipoint_lock", "length_in": 48, "finish": "black", "shape": "square"}, "hinges": "satin_nickel", "brickmould": "custom_textured"},
        extras={"accent": None, "casing": True, "casing_backband": True, "glass_frame": "urban_textured", "triple_glazing": None, "key_alike": True, "dentil_shelf": True, "kick_panel": True, "screen": "sliding_white"},
    )
    body = {"openings": [{"label": "Front entry", "material": "steel", "opening_type": "double_door", "pipeline": selection}]}
    response = TestClient(app).post("/api/doors/quote", json=body)
    assert response.status_code == 200, response.text
    texts = " | ".join(item["description"] for item in response.json()["openings"][0]["line_items"])
    for expected in ("SDL squares", "pull bar", "Satin Nickel", "Custom Textured Brickmould", "backband", "urban textured", "Key Alike", "Dentil Shelf", "Kick Panel", "SLIDING"):
        assert expected in texts, expected


def test_pull_bars_are_drawn_to_length():
    from services.doors.pipeline import door_drawing
    from services.estimate_documents import door_drawing_flowable

    pull = {"style": "straight", "block": "with_multipoint_lock", "length_in": 72, "finish": "satin", "shape": "round"}
    selection = _sel("fiberglass", configuration="double", standard={"lock": "pull_bar", "pull_bar": pull})
    geometry = door_drawing({"material": "fiberglass", "opening_type": "double_door", "pipeline": selection})
    assert (geometry["lock"], geometry["pull_bar_in"]) == ("pull_bar", 72.0)
    assert door_drawing_flowable(geometry, 90, 80) is not None
    classic = {"material": "steel", "finish": "factory_white", "opening_type": "single_door",
               "door": {"series": "solid_panel", "panel": "Flush"}, "pull_bars": [{**pull, "length_in": 48}]}
    assert (door_drawing(classic)["lock"], door_drawing(classic)["pull_bar_in"]) == ("pull_bar", 48.0)
    handle = door_drawing({"material": "fiberglass", "opening_type": "single_door", "pipeline": _sel("fiberglass")})
    assert (handle["lock"], handle["pull_bar_in"]) == ("multipoint", None)


def test_pdf_door_drawing_matches_the_preview():
    """The PDF sketch draws what DoorDrawing.tsx draws: a handle set on both leaves of a double, and no hinges
    (our entry doors swing in, so the outside view never shows them)."""
    from reportlab.graphics.shapes import Rect

    from services.estimate_documents import HANDLE_PLATE, door_drawing_flowable

    geometry = {"doors": 2, "sidelites": 0, "transom": False, "width": 32, "height": 80, "model": "Craftsman 3DP",
                "door_glass": {"size": "22x17", "family": "sdl"}, "slab_colour": "#8b5a2b", "frame_colour": "#8b5a2b", "lock": "multipoint"}
    drawing = door_drawing_flowable(geometry, 300, 300)
    scale = drawing.width / (2 * 32 + 4 + 3)
    # Each plate is a shadow and an outline, both 11" tall (HANDLE_PLATE).
    plates = [shape for shape in drawing.contents if isinstance(shape, Rect) and abs(shape.height - HANDLE_PLATE[1] * scale) < 1e-6]
    hinges = [shape for shape in drawing.contents if isinstance(shape, Rect) and abs(shape.height - 4 * scale) < 1e-6 and abs(shape.width - scale) < 1e-6]
    assert len(plates) == 4  # active handle and the inactive leaf's dummy
    assert hinges == []


def test_a_price_book_published_before_the_audit_still_quotes(monkeypatch):
    """A door import published in the app replaces the file whole, without the audit's new fields."""
    import copy

    from services import price_books

    def old_book(dataset):
        data = copy.deepcopy(price_books.file_data(dataset))
        if dataset in ("doors/fiberglass", "doors/steel"):
            for row in data:
                row.pop("variant", None)
                row.pop("variant_label", None)
        if dataset == "doors/options":
            data["options"] = [row for row in data["options"] if row["category"] != "fire_rating"]
        return data

    monkeypatch.setattr(price_books, "load_override", old_book)
    vented = _quote(_sel("fiberglass", glass=_glazed("22x64", "vented", "venting_elevation")))
    assert vented["line_items"][0]["unit_list"] == 5144  # the dearest Elevation row, as before the audit
    assert any("doesn't name the sub-type" in note for note in vented["notes"])
    families = next(
        offer["glass"]["22x64"] for model in pipeline_catalog(CFG)["materials"]["fiberglass"]["models"]
        if model["key"] == "oak-flush" for offer in model["offers"] if offer["kind"] == "glazed" and "22x64" in offer["glass"]
    )
    assert "venting_elevation" in families["vented"]
    with pytest.raises(DoorValidationError, match="re-import"):
        _quote(_sel("steel", model="orleans", extras={"fire_rated": True}))


def test_palma_quote_53326_is_recreated_exactly():
    """Palma quote 53326, door 1 (2026-09-29): list $9,371, $3,373.56 at 64% off."""
    selection = _sel(
        "steel",
        width=42,
        configuration="single_1sl",
        frame_depth="6.625",
        colours={"exterior": {"type": "painted", "colour": "525 Black"}, "interior": {"type": "white"}},
        glass={"door": {"glazed": False}, "sidelites": [
            {"model": "direct-glazed-full-lite", "glazed": True, "size": 'up to 27.5"', "family": "sandblast", "series": "sandblast_6mm_lami"},
        ]},
        standard={"lock": "multipoint", "handle": LARGE_LEVER},
        extras={"accent": {"design": "uno_1", "finish": "ss", "sides": "both"}},
    )
    result = quote({"label": "Door 1", "material": "steel", "opening_type": "single_1_sidelite", "pipeline": selection}, CFG)
    assert result["list_total"] == 9371
    assert round(result["list_total"] * 0.36, 2) == 3373.56
    [frame] = _lines(result, "frame and brickmould painted")
    assert (frame["qty"], frame["unit_list"]) == (1, 230)  # the direct-set sidelite includes its frame
    assert any("overall width" in note for note in result["notes"])


def test_steel_frame_paint_follows_the_frame():
    white = _quote(_sel("steel", colours={"exterior": {"type": "white"}, "interior": {"type": "white"}}))
    assert not _lines(white, "frame and brickmould")
    painted = _quote(_sel("steel", configuration="single_1sl",
                          glass={"door": {"glazed": False}, "sidelites": [{"model": "solid-panel", "glazed": False, "panel": "Flush"}]}))
    [frame] = _lines(painted, "frame and brickmould")
    assert frame["qty"] == 2  # door + panel sidelite
    assert any("Check panel sidelites with Palma" in note for note in painted["notes"])
    # A split frame: a white slab with a painted frame is charged; a painted slab with a white frame isn't.
    split_painted = _quote(_sel("steel", colours={"exterior": {"type": "white"}, "interior": {"type": "white"},
                                                  "frame": {"mode": "split", "exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "white"}}}))
    assert _lines(split_painted, "frame and brickmould")[0]["qty"] == 1
    split_white = _quote(_sel("steel", colours={"exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "white"},
                                                "frame": {"mode": "split", "exterior": {"type": "white"}, "interior": {"type": "white"}}}))
    assert not _lines(split_white, "frame and brickmould")
    # Fiberglass is unchanged until Palma confirms how its frames are charged.
    assert not _lines(_quote(_sel("fiberglass")), "frame and brickmould")


def _brickmould(result: dict) -> tuple[str, int, float]:
    [line] = [item for item in result["line_items"] if item["row"] == "Brickmould"]
    return line["description"], line["qty"], line["unit_list"]


def test_brickmould_takes_the_frames_outside_finish():
    stain = {"type": "stained", "colour": "Early American"}
    black = {"type": "painted", "colour": "Black"}
    # Palma 53834 (2026-11-19): a stained slab in a frame painted black gets painted brickmould.
    split = _quote(_sel("fiberglass", colours={"exterior": stain, "interior": stain,
                                                "frame": {"mode": "split", "exterior": black, "interior": black}}))
    assert _brickmould(split) == ('84" Regular 2" or Flat 1-1/2" Painted Brickmould (ea.)', 3, 100)
    # A frame that matches the slab follows it, as before.
    assert "Stained" in _brickmould(_quote(_sel("fiberglass", colours={"exterior": stain, "interior": stain})))[0]
    assert "Painted" in _brickmould(_quote(_sel("fiberglass")))[0]
    # Brickmould sits outside: stained outside / painted inside is stained, a stained frame on a painted slab too.
    assert "Stained" in _brickmould(_quote(_sel("fiberglass", colours={"exterior": stain, "interior": black})))[0]
    assert "Stained" in _brickmould(_quote(_sel("fiberglass", colours={"exterior": black, "interior": black,
                                                                       "frame": {"mode": "split", "exterior": stain, "interior": stain}})))[0]
    # Steel white outside, painted inside: the brickmould is white, which the book doesn't charge for.
    white_out = _quote(_sel("steel", colours={"exterior": {"type": "white"}, "interior": black}))
    assert not [item for item in white_out["line_items"] if item["row"] == "Brickmould"]
    assert any("white brickmould is included at no charge" in note for note in white_out["notes"])
    assert "Painted" in _brickmould(_quote(_sel("steel")))[0]


def _transom_frame(result: dict) -> tuple[str, float]:
    [line] = [item for item in result["line_items"] if item["row"] == "Transom" and "transom frame" in item["description"]]
    return line["description"], line["unit_list"]


def test_a_single_door_takes_a_transom_and_its_frame_follows_the_frame_colour():
    from services.doors.pipeline import door_drawing, pipeline_scope

    black = {"type": "painted", "colour": "Black"}
    white = {"type": "white"}
    above = {"shape": "rectangle", "glass": "clear_lowe_glass", "height_in": 11.375, "tempered": False}
    # Palma orders 30708/30770 (BVS0529): a steel door painted black outside, white inside, in a
    # factory white frame, under a clear transom. The transom frame is white ($175), not paint 1 side.
    sel = _sel("steel", configuration="single_transom", glass={"door": {"glazed": False}, "transom": above},
               colours={"exterior": black, "interior": white, "frame": {"mode": "split", "exterior": white, "interior": white}})
    result = _quote(sel)
    assert _transom_frame(result) == ("Rectangular transom frame, Factory White", 175)
    [glass] = [item for item in result["line_items"] if item["row"] == "Transom" and "sq.ft." in item["description"]]
    assert glass["description"].startswith("Clear") and glass["unit_list"] == 600  # the 10 sq.ft. minimum @ $60
    assert pipeline_scope(sel) == "To supply and install: Single door with transom"
    drawn = door_drawing({"material": "steel", "opening_type": "single_door", "pipeline": sel})
    assert (drawn["doors"], drawn["sidelites"], drawn["transom_height"]) == (1, 0, 11.375)

    # A frame that matches the slab follows the slab, as before.
    matching = _quote({**sel, "colours": {"exterior": black, "interior": white}})
    assert _transom_frame(matching) == ("Rectangular transom frame, Paint 1 Side", 405)
    # Fiberglass: a stained slab in a frame painted black has a painted transom frame.
    stain = {"type": "stained", "colour": "Early American"}
    fiberglass = _quote(_sel("fiberglass", configuration="single_transom", glass={"door": {"glazed": False}, "transom": above},
                             colours={"exterior": stain, "interior": stain, "frame": {"mode": "split", "exterior": black, "interior": black}}))
    assert _transom_frame(fiberglass) == ("Rectangular transom frame, Paint 2 Sides, 1 Colour", 500)
