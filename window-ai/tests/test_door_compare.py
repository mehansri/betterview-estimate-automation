"""The door designer's live prices: the same numbers the estimate gets, for steel and fiberglass, and no costs."""
from __future__ import annotations

import json

import pytest

from tests.test_customer_estimates import _client, _draft
from tests.test_door_pipeline import _fiberglass_selection, _spec, _steel_selection

COMMERCIAL = {"preset_id": "standard", "negotiated_discount_percent": 0, "presentation_mode": "internal"}
STEEL = _spec(_steel_selection())
FIBERGLASS = _spec(_fiberglass_selection())
OPTIONS = [{"id": "steel", "spec": STEEL}, {"id": "fiberglass", "spec": FIBERGLASS}]


def _compare(client, door, options=(), **extra):
    response = client.post("/api/doors/compare", json={"door": door, "options": list(options), "commercial": COMMERCIAL, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def _by_id(answer):
    return {option["id"]: option for option in answer["options"]}


def _estimate(client, **changes):
    created = client.post("/api/customer-estimates", json={**_draft(mixed=False), **changes})
    assert created.status_code == 200, created.text
    return created.json()


def _priced(client, estimate_id):
    response = client.post(f"/api/customer-estimates/{estimate_id}/price")
    assert response.status_code == 200, response.text
    return response.json()["pricing"]


def _add(client, estimate_id, *specs):
    doors = [{"id": f"new{index}", "location": "Front entry", "description": "", "spec": spec} for index, spec in enumerate(specs, 1)]
    response = client.post(f"/api/customer-estimates/{estimate_id}/lines", json={"windows": [], "doors": doors})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_door_on_its_own_costs_what_its_quote_says(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    for spec in (STEEL, FIBERGLASS):
        quote = client.post("/api/doors/quote", json={"openings": [spec], "commercial": COMMERCIAL}).json()["openings"][0]
        answer = _compare(client, spec, OPTIONS)
        assert (answer["subtotal"], answer["hst"], answer["total"]) == (quote["sell"], quote["hst"], quote["customer_total"])
        assert answer["project_total"] == answer["total"]
    assert _by_id(answer)["fiberglass"]["total"] == answer["total"]
    assert _by_id(answer)["steel"]["total"] != answer["total"]


@pytest.mark.parametrize("picked", ["steel", "fiberglass"])
def test_a_choice_moves_the_estimate_by_the_difference_shown(tmp_path, monkeypatch, picked):
    """The door shares the project's margin: what it adds is the change in the whole estimate."""
    client = _client(tmp_path, monkeypatch)
    estimate_id = _estimate(client)["id"]
    answer = _compare(client, FIBERGLASS, OPTIONS, project_id=estimate_id)
    shown = _by_id(answer)[picked]

    _add(client, estimate_id, STEEL if picked == "steel" else FIBERGLASS)
    pricing = _priced(client, estimate_id)
    assert shown["project_total"] == pricing["totals"]["total"]
    assert shown["total"] == pricing["sections"]["doors"]["openings"][0]["total"]


def test_designs_that_will_be_options_match_the_options_on_the_estimate(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    back = {"id": "back", "location": "Back door", "description": "", "spec": STEEL}
    estimate_id = _estimate(client, doors=[back])["id"]
    answer = _by_id(_compare(client, FIBERGLASS, OPTIONS, project_id=estimate_id, with_door_ids=["back"]))

    added = _add(client, estimate_id, STEEL, FIBERGLASS)
    tiers = [
        {"id": key, "name": key, "description": "", "window_overrides": {}, "line_groups": [], "door_ids": [door_id, "back"]}
        for key, door_id in (("steel", "new1"), ("fiberglass", "new2"))
    ]
    keep = {key: added[key] for key in ("customer_name", "windows", "doors", "commercial")}
    assert client.put(f"/api/customer-estimates/{estimate_id}", json={**keep, "tiers": tiers}).status_code == 200
    totals = {tier["id"]: tier["total"] for tier in _priced(client, estimate_id)["tiers"]}
    assert totals == {key: answer[key]["project_total"] for key in ("steel", "fiberglass")}
    # The saved doors stay on every option, not the other design.
    assert answer["steel"]["project_total"] < answer["fiberglass"]["project_total"]


def test_a_door_opened_again_takes_its_own_place(tmp_path, monkeypatch):
    """Changing a saved door: it isn't counted beside itself, and the price shown is the estimate's once it's saved."""
    client = _client(tmp_path, monkeypatch)
    estimate_id = _estimate(client)["id"]
    added = _add(client, estimate_id, STEEL)
    was = _priced(client, estimate_id)["totals"]["total"]
    answer = _by_id(_compare(client, FIBERGLASS, OPTIONS, project_id=estimate_id, without_door_id="new1"))
    assert answer["steel"]["project_total"] == was

    keep = {key: added[key] for key in ("customer_name", "windows", "commercial")}
    doors = [{**added["doors"][0], "spec": FIBERGLASS}]
    assert client.put(f"/api/customer-estimates/{estimate_id}", json={**keep, "doors": doors}).status_code == 200
    assert _priced(client, estimate_id)["totals"]["total"] == answer["fiberglass"]["project_total"]


def test_a_door_that_cannot_be_made_says_why_and_the_rest_are_priced(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    wrong = json.loads(json.dumps(STEEL))
    wrong["pipeline"]["model"] = "no-such-door"
    answer = _compare(client, STEEL, [{"id": "wrong", "spec": wrong}, *OPTIONS])
    assert answer["total"] and answer["error"] is None
    options = _by_id(answer)
    assert options["wrong"]["error"] and options["wrong"]["total"] is None
    assert options["fiberglass"]["total"]


def test_an_agreed_price_shows_the_door_alone(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    estimate_id = _estimate(client)["id"]
    answer = _compare(client, STEEL, OPTIONS, project_id=estimate_id, commercial={**COMMERCIAL, "agreed_customer_total": 9000})
    assert answer["total"] and answer["project_total"] is None


def test_the_answer_never_carries_a_cost_or_a_margin(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    answer = _compare(client, STEEL, OPTIONS, project_id=_estimate(client)["id"])
    assert set(answer) == {"subtotal", "hst", "total", "project_total", "error", "options"}
    assert all(set(option) == {"id", "subtotal", "hst", "total", "project_total", "error"} for option in answer["options"])


def test_an_unknown_project_is_refused(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    body = {"door": STEEL, "project_id": "5b6a3c27-4dcc-4a03-82d7-e53a8d2aa34e", "commercial": COMMERCIAL}
    assert client.post("/api/doors/compare", json=body).status_code == 404
