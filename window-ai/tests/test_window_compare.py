"""The window designer's live prices: the same numbers the estimate gets, and no costs."""
from __future__ import annotations

import pytest

from services.customer_estimates import apply_tier_checked
from services.descriptions import line_energy, window_description
from services.windowcity.catalog import CatalogError
from services.windowcity.quote import price_quote
from tests.test_customer_estimates import _client, _draft

COMMERCIAL = {"preset_id": "standard", "negotiated_discount_percent": 0, "presentation_mode": "internal"}
DOUBLE = {"loe180": True, "i89": False, "gas": "argon", "triple": False}
TRIPLE = {"loe180": True, "i89": False, "gas": "90/5", "triple": True}


def _unit(op="casement", width=30, height=48, **changes):
    layout = {"op": op}
    if op in ("casement", "single_slider"):
        layout["hinge"] = "right"
    return {
        "type": "unit", "series": "classic", "width": width, "height": height, "qty": 1, "colour_ext": "white",
        "glazing": dict(DOUBLE), "layout": layout,
        "accessories": [], **changes,
    }


def _windows(*specs):
    return [{"id": f"w{i}", "location": f"Room {i}", "spec": spec} for i, spec in enumerate(specs, 1)]


def _tier(key, overrides, **extra):
    return {"id": key, "name": key, "description": "", "window_overrides": {"glazing": {}, **overrides}, **extra}


def _price(line):
    return price_quote({"defaults": {}, "lines": [line]})["lines"][0]


def test_coating_and_tint_name_the_glass_and_price_it():
    plain = _price(_unit())
    sun = _price(_unit(glazing={**DOUBLE, "coating": "loe272"}))
    assert sun["list_each"] == plain["list_each"]
    assert any(item["label"].startswith("LoE 272") for item in sun["components"])

    unnamed = _price(_unit(glazing={**DOUBLE, "frost_tint": True}))
    for tint, label in (("grey", "Grey tint"), ("bronze", "Bronze tint"), ("frosted", "Frosted glass")):
        named = _price(_unit(glazing={**DOUBLE, "frost_tint": True, "tint": tint}))
        # Grey and frosted are the stock rate; bronze is a special order (Cantor).
        assert (named["list_each"] > unnamed["list_each"]) is (tint == "bronze")
        assert named["list_each"] >= unnamed["list_each"]
        assert any(item["label"] == label for item in named["components"])
        text = window_description({"spec": _unit(glazing={**DOUBLE, "frost_tint": True, "tint": tint})})
        assert label in text
    assert "LoE 272 (sun control)" in window_description({"spec": _unit(glazing={**DOUBLE, "coating": "loe272"})})

    with pytest.raises(CatalogError):
        _price(_unit(glazing={**DOUBLE, "coating": "loe999"}))
    with pytest.raises(CatalogError):
        _price(_unit(glazing={**DOUBLE, "i89": True, "coating": "loe272"}))
    with pytest.raises(CatalogError):
        _price(_unit(glazing={**DOUBLE, "frost_tint": True, "tint": "pink"}))


def test_the_certified_rating_is_for_loe_180_only():
    assert line_energy(_unit())
    assert line_energy(_unit(glazing={**DOUBLE, "coating": "loe272"})) == ""


def test_an_option_can_bring_its_own_grilles_or_take_them_off():
    colonial = {"style": "colonial", "squares": 4, "colour": "white"}
    windows = _windows(_unit(), _unit(op="fixed", width=48))
    added, report = apply_tier_checked(windows, _tier("g", {"grilles": colonial}))
    assert [line["spec"]["grilles"] for line in added] == [colonial, colonial]
    assert report["kept"] == []
    removed, _ = apply_tier_checked(added, _tier("n", {"grilles": {}}))
    assert all("grilles" not in line["spec"] for line in removed)
    untouched, _ = apply_tier_checked(added, _tier("same", {"glazing": TRIPLE}))
    assert [line["spec"]["grilles"] for line in untouched] == [colonial, colonial]


def test_changes_that_only_fit_together_are_made_together():
    """Sandalwood is Classic only, so Heritage in sandstone has to change both at once."""
    windows = _windows(_unit(colour_ext="sandalwood"))
    changed, report = apply_tier_checked(windows, _tier("h", {"series": "heritage", "colour_ext": "sandstone"}))
    assert (changed[0]["spec"]["series"], changed[0]["spec"]["colour_ext"]) == ("heritage", "sandstone")
    assert report["kept"] == []


def test_compare_prices_what_the_estimate_prices(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    windows = _windows(_unit(), _unit(op="fixed", width=60), _unit(op="single_slider", width=48, height=36))
    options = [
        _tier("triple", {"glazing": TRIPLE}),
        _tier("heritage", {"series": "heritage_maximum", "glazing": TRIPLE}),
        _tier("black", {"colour_ext": "black"}),
    ]
    # On a project that already has a window and a door, as a saved estimate would hold them.
    project = client.post("/api/customer-estimates", json=_draft()).json()
    compared = client.post("/api/quotes/compare-windows", json={
        "windows": windows, "options": options, "commercial": COMMERCIAL,
        "cost_context": {"project_id": project["id"], "scope": "append"},
    })
    assert compared.status_code == 200, compared.text
    body = compared.json()
    assert [line["error"] for line in body["lines"]] == [None, None, None]
    assert body["total"] == round(body["subtotal"] + body["hst"], 2)
    assert "cost" not in compared.text and "margin" not in compared.text and "dealer" not in compared.text
    # The slider isn't made in Heritage Maximum: it stays as designed, and says so.
    heritage = next(item for item in body["options"] if item["id"] == "heritage")
    assert {row["line_id"] for row in heritage["kept"]} == {"w3"}

    # Alone on an estimate, the designer's price and every option's price are the estimate's own.
    alone = client.post("/api/quotes/compare-windows", json={"windows": windows, "options": options, "commercial": COMMERCIAL}).json()
    lines = [{**line, "description": "", "spec": line["spec"]} for line in windows]
    saved = client.post("/api/customer-estimates", json={**_draft(mixed=False), "windows": lines, "tiers": options}).json()
    priced = client.post(f"/api/customer-estimates/{saved['id']}/price")
    assert priced.status_code == 200, priced.text
    pricing = priced.json()["pricing"]
    assert alone["total"] == pytest.approx(pricing["totals"]["total"], abs=0.011)
    for option in alone["options"]:
        tier = next(item for item in pricing["tiers"] if item["id"] == option["id"])
        assert option["total"] == pytest.approx(tier["total"], abs=0.011), option["id"]


def test_windows_designed_for_a_project_with_a_door_cost_what_they_do_on_its_estimate(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    windows = _windows(_unit(), _unit(op="fixed", width=60), _unit(colour_ext="black", glazing=dict(TRIPLE)))
    project = client.post("/api/customer-estimates", json={**_draft(), "windows": []}).json()
    designed = client.post("/api/quotes/compare-windows", json={
        "windows": windows, "options": [], "commercial": COMMERCIAL,
        "cost_context": {"project_id": project["id"], "scope": "append"},
    }).json()
    lines = [{**line, "description": ""} for line in windows]
    client.post(f"/api/customer-estimates/{project['id']}/lines", json={"windows": lines, "doors": []})
    pricing = client.post(f"/api/customer-estimates/{project['id']}/price").json()["pricing"]
    assert designed["subtotal"] == pytest.approx(pricing["sections"]["windows"]["subtotal"], abs=0.011)


def test_what_a_choice_adds_is_the_change_in_the_whole_projects_total(tmp_path, monkeypatch):
    """The margin is the project's: cheaper windows make the rest cost a little more, so only the two totals tell."""
    client = _client(tmp_path, monkeypatch)
    sliding = {**COMMERCIAL, "preset_id": "sliding"}
    windows = [{**line, "id": f"new-{line['id']}"} for line in _windows(_unit(), _unit(op="fixed", width=60), _unit(colour_ext="black"))]
    group = {"id": "g", "line_ids": [line["id"] for line in windows], "overrides": {"glazing": dict(TRIPLE)}}
    options = [_tier("triple", {}, line_groups=[group])]
    # The project already has a window and a door.
    project = client.post("/api/customer-estimates", json={**_draft(), "commercial": sliding}).json()
    assert project["windows"] and project["doors"]
    designed = client.post("/api/quotes/compare-windows", json={
        "windows": windows, "options": options, "commercial": sliding,
        "cost_context": {"project_id": project["id"], "scope": "append"},
    }).json()
    lines = [{**line, "description": ""} for line in windows]
    added = client.post(f"/api/customer-estimates/{project['id']}/lines", json={"windows": lines, "doors": []}).json()
    client.put(f"/api/customer-estimates/{project['id']}", json={**added, "tiers": options})
    pricing = client.post(f"/api/customer-estimates/{project['id']}/price").json()["pricing"]
    assert designed["project_total"] == pytest.approx(pricing["totals"]["total"], abs=0.011)
    assert designed["options"][0]["project_total"] == pytest.approx(pricing["tiers"][0]["total"], abs=0.011)
    assert designed["options"][0]["project_total"] > designed["project_total"]

    # On an empty project the windows are the whole estimate: one price says it all.
    empty = client.post("/api/customer-estimates", json={**_draft(), "windows": [], "doors": []}).json()
    alone = client.post("/api/quotes/compare-windows", json={
        "windows": windows, "options": options, "commercial": sliding,
        "cost_context": {"project_id": empty["id"], "scope": "append"},
    }).json()
    assert alone["project_total"] is None and alone["total"]


def test_windows_reopened_from_an_estimate_are_priced_once(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    stays, *reopened = [{**line, "description": ""} for line in _windows(_unit(), _unit("fixed", 60, 48), _unit(width=24, height=36))]
    project = client.post("/api/customer-estimates", json={**_draft(), "windows": [stays, *reopened]}).json()
    assert project["doors"]
    saved = client.post(f"/api/customer-estimates/{project['id']}/price").json()["pricing"]["totals"]["total"]
    ask = {
        "windows": [{key: line[key] for key in ("id", "location", "spec")} for line in reopened], "options": [_tier("B", {"colour_ext": "black"})],
        "commercial": project["commercial"], "cost_context": {"project_id": project["id"], "scope": "append", "without_windows": ["w2", "w3"]},
    }
    before = client.post("/api/quotes/compare-windows", json=ask).json()
    assert before["project_total"] == pytest.approx(saved, abs=0.011)

    # Saved in black, the estimate costs what the designer said it would.
    black = [{**line, "spec": {**line["spec"], "colour_ext": "black"}} for line in reopened]
    client.put(f"/api/customer-estimates/{project['id']}", json={**project, "windows": [stays, *black]})
    after = client.post(f"/api/customer-estimates/{project['id']}/price").json()["pricing"]["totals"]["total"]
    assert before["options"][0]["project_total"] == pytest.approx(after, abs=0.011)
    assert after > saved


def test_one_window_made_another_way_costs_what_the_estimate_says(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    project = client.post("/api/customer-estimates", json=_draft()).json()
    windows = _windows(_unit(), _unit(width=24, height=36))
    slider = _unit("single_slider", 48, 36)
    body = client.post("/api/quotes/compare-windows", json={
        "windows": windows, "options": [], "commercial": COMMERCIAL, "cost_context": {"project_id": project["id"], "scope": "append"},
        "swaps": [{"id": "type:slider", "line_id": "w1", "spec": slider}, {"id": "type:same", "line_id": "w1", "spec": _unit()}, {"id": "type:huge", "line_id": "w1", "spec": _unit(width=300)}],
    }).json()
    swaps = {option["id"]: option for option in body["options"]}

    # A swap is the house with that window in it, priced the same way as if it had been designed like that.
    alone = client.post("/api/quotes/compare-windows", json={
        "windows": [{**windows[0], "spec": slider}, windows[1]], "commercial": COMMERCIAL, "cost_context": {"project_id": project["id"], "scope": "append"},
    }).json()
    assert swaps["type:slider"]["total"] == alone["total"] != body["total"]
    assert swaps["type:slider"]["project_total"] == alone["project_total"]
    assert swaps["type:same"]["total"] == body["total"]
    assert swaps["type:huge"]["total"] is None and swaps["type:huge"]["error"]


def test_a_window_that_cant_be_made_says_why(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    windows = _windows(_unit(), _unit(op="single_slider", width=48, height=36, series="heritage"))
    body = client.post("/api/quotes/compare-windows", json={"windows": windows, "options": [], "commercial": COMMERCIAL}).json()
    assert body["lines"][0]["error"] is None
    assert body["lines"][1]["error"]
    assert body["total"] is None and body["error"]


def test_options_saved_before_grilles_keep_their_stored_form():
    from api.schemas.customer_estimates import TierOverrides

    assert "grilles" not in TierOverrides(colour_ext="black").model_dump(mode="json")
    assert TierOverrides(grilles={}).model_dump(mode="json")["grilles"] == {}
