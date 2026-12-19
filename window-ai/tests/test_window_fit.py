"""The shared "does it fit" check: one answer, from pricing, for every window screen."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import app
from services.window_fit import fit, fit_many
from services.windowcity.engine import line_messages

LOE = {"loe180": True, "gas": "argon"}
I89 = {"loe180": True, "i89": True, "gas": "argon"}
TRIPLE = {"loe180": True, "triple": True, "gas": "90/5"}


def _unit(op: str, width: float, height: float, *, series: str = "classic", glazing: dict | None = None,
          hinge: str | None = None) -> dict:
    return {"type": "unit", "series": series, "width": width, "height": height, "colour_ext": "white",
            "colour_int": "white", "glazing": glazing or LOE, "accessories": [],
            "layout": {"op": op, **({"hinge": hinge} if hinge else {})}}


def _option(answer: dict, op: str) -> dict:
    return next(item for item in answer["options"] if item["op"] == op)


def test_a_casement_taller_than_72_is_refused_with_divisions_that_price():
    answer = fit(_unit("casement", 36, 84))
    assert answer["status"] == "no"
    assert "isn't made taller than 72\"" in answer["reasons"][0]
    labels = [f["label"] for f in answer["fixes"]]
    assert labels[0] == 'A 72" casement with a fixed window above'
    for fix in answer["fixes"]:
        # Every fix is a real line that prices clean: applying it can't fail.
        error, messages = line_messages(fix["spec"])
        assert error is None and not [m for m in messages if type(m) is str], (fix["label"], messages)
    above = answer["fixes"][0]["spec"]["layout"]
    assert above["split"] == "rows" and above["sizes"] == ["*", 72.0]
    assert [c["op"] for c in above["children"]] == ["fixed", "casement"]


def test_a_picture_window_over_72_is_a_custom_quote_up_to_the_largest_made():
    custom = fit(_unit("fixed", 80, 60))
    assert custom["status"] == "custom"
    assert "custom size" in custom["reasons"][0] and "Window City" not in custom["reasons"][0]
    assert custom["fixes"][0]["label"] == "Two fixed windows side by side"
    too_big = fit(_unit("fixed", 110, 60))
    assert too_big["status"] == "no" and "divide the opening" in too_big["reasons"][0]
    assert fit(_unit("fixed", 72, 72))["status"] == "fits"


def test_triple_casements_32_to_36_wide_fit_with_a_note():
    answer = fit(_unit("casement", 34, 50, glazing=TRIPLE))
    assert answer["status"] == "note"
    assert answer["notes"] == ['The WC-100 Casement at 34" × 50" with triple glass is wider than the printed 32"; '
                               'the factory builds it to 36" with a warranty, wider has none']
    assert fit(_unit("casement", 32, 50, glazing=TRIPLE))["status"] == "fits"
    assert fit(_unit("casement", 38, 50, glazing=TRIPLE))["status"] == "no"


def test_awnings_follow_what_cantor_takes_not_the_printed_range():
    # Printed to 48 x 40; Cantor takes 54 x 48 without asking (config cantor_prompt_size_in).
    assert fit(_unit("awning", 52, 46), detail="status")["status"] == "note"
    assert fit(_unit("awning", 60, 46), detail="status")["status"] == "no"


def test_a_wide_single_hung_offers_two_side_by_side_and_the_nearest_size():
    answer = fit(_unit("single_hung", 41, 60))
    assert answer["status"] == "no" and "no warranty" in answer["reasons"][0]
    labels = [f["label"] for f in answer["fixes"]]
    assert labels[0] == "Two single hung windows side by side"
    assert labels[-1] == 'Make it 40" × 60"'


def test_the_nearest_size_is_only_offered_close_to_the_opening():
    labels = [f["label"] for f in fit(_unit("fixed", 110, 60))["fixes"]]
    assert not any(label.startswith("Make it") for label in labels)


def test_every_other_window_type_is_graded_for_the_same_opening():
    answer = fit(_unit("casement", 30, 50))
    assert answer["status"] == "fits" and answer["op"] == "casement"
    assert _option(answer, "casement")["current"] is True
    assert _option(answer, "awning")["status"] == "no"
    assert _option(answer, "single_hung")["status"] == "fits"
    # Sliders and hungs are Classic only, even from a Heritage window.
    heritage = fit(_unit("casement", 30, 50, series="heritage_maximum"))
    assert _option(heritage, "single_hung")["series"] == "classic"
    assert _option(heritage, "casement")["series"] == "heritage_maximum"


def test_energy_star_is_flagged_on_every_glass_and_package():
    answer = fit(_unit("casement", 30, 50))
    glass = {g["key"]: g for g in answer["glass"]}
    assert glass["double"]["energy"]["energy_star"] is False  # ER 33 on the Classic casement
    assert glass["double_i89"]["energy"]["energy_star"] is True
    assert glass["triple"]["energy"]["energy_star"] is True
    assert answer["energy"]["er"] == glass["double"]["energy"]["er"]
    packages = {p["key"]: p for p in answer["packages"]}
    assert set(packages) == {"heritage_triple", "classic_triple", "classic_i89"}
    assert all(p["energy"]["energy_star"] for p in packages.values())
    assert packages["heritage_triple"]["energy"]["most_efficient"] is True


def test_the_old_window_line_format_is_checked_too():
    line = {"type": "window", "style": "WC-100", "width": 36, "height": 84, "colour_ext": "white",
            "colour_int": "white", "glazing": LOE}
    answer = fit(line)
    assert answer["op"] == "casement" and answer["status"] == "no"
    assert answer["fixes"][0]["spec"]["type"] == "unit"


def test_many_lines_at_once_answer_in_order():
    rows = fit_many([_unit("casement", 36, 84), _unit("casement", 30, 50), _unit("fixed", 80, 60)])
    assert [r["status"] for r in rows] == ["no", "fits", "custom"]
    assert "options" not in rows[1]


def test_the_fit_endpoint():
    client = TestClient(app)
    one = client.post("/api/quotes/fit", json={"spec": _unit("casement", 36, 84)})
    assert one.status_code == 200 and one.json()["status"] == "no" and one.json()["options"]
    many = client.post("/api/quotes/fit", json={"lines": [_unit("casement", 36, 84), _unit("fixed", 40, 40)]})
    assert [line["status"] for line in many.json()["lines"]] == ["no", "fits"]
    assert client.post("/api/quotes/fit", json={}).status_code == 422


# ----------------------------------------------------------------------------- the browser's copy of the rules

FIT_FIXTURE = Path(__file__).resolve().parents[1] / "frontend/lib/__tests__/windowFit.fixture.json"
# Every style in a frame line, at sizes around each rule: printed edges, Cantor's prompts, the casement
# and WC-175 caps, the triple casement band and the triple glass area.
FIT_WIDTHS = (11, 12.5, 15.9, 16, 22, 32, 34, 36, 37, 41, 42, 44, 52, 54, 56, 72, 80, 96, 100)
FIT_HEIGHTS = (11, 12, 13, 40, 44, 46, 48, 50, 66, 70, 72, 74, 84, 90)


def _fixture() -> dict:
    """Each style's printed sizes and limits as the catalog sends them, and pricing's answer at each size."""
    from services.window_fit import _Grader
    from services.windowcity import layout
    from services.windowcity.engine import catalog_payload

    codes = sorted({code for row in layout.SERIES.values() for code in row["styles"].values()})
    payload = catalog_payload()
    styles = [row for row in payload["styles"] if row["code"] in codes]
    grade = _Grader()
    cases = []
    for row in styles:
        for triple in (False, True):
            glazing = TRIPLE if triple else LOE
            for w in FIT_WIDTHS:
                for h in FIT_HEIGHTS:
                    line = {"type": "window", "style": row["code"], "width": w, "height": h, "colour_ext": "white",
                            "colour_int": "white", "glazing": glazing}
                    status = grade(line)["status"]
                    cases.append([row["code"], w, h, triple, status])
    packages = [{k: row[k] for k in ("id", "name", "tier", "series", "glazing")} for row in payload["house_packages"]]
    return {"styles": styles, "layout": payload["layout"], "house_packages": packages, "cases": cases}


def test_the_browser_fit_fixture_is_current():
    want = json.loads(json.dumps(_fixture()))
    assert json.loads(FIT_FIXTURE.read_text(encoding="utf-8")) == want, (
        "Regenerate windowFit.fixture.json: FIT_FIXTURE.write_text(json.dumps(_fixture(), sort_keys=True))")


def test_fit_answers_never_name_the_maker_or_the_book():
    """Reasons and notes reach rep and customer pages: the factory, never a maker, Cantor or a book page."""
    cases = [_unit("casement", 34, 50, glazing=TRIPLE), _unit("casement", 36, 84), _unit("awning", 52, 46),
             _unit("awning", 60, 46), _unit("fixed", 80, 60), _unit("fixed", 110, 60), _unit("single_hung", 41, 60)]
    for spec in cases:
        answer = fit(spec)
        texts = answer["reasons"] + answer["notes"] + [n for f in answer["fixes"] for n in f.get("notes", [])]
        for text in texts:
            assert not any(word in text for word in ("Window City", "Cantor", "book p.")), text
