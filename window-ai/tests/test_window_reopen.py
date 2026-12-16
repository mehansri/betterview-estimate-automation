"""Windows opened from an estimate in the window designer (frontend/lib/windowReopen.ts): the engine agrees with it.

The fixture is written by its vitest suite: the mix of lines a real estimate has (sections of their own widths, a patio
door, a line from before layouts), the same lines in other looks, and the option that makes each look.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.customer_estimates import apply_tier_checked
from services.windowcity.engine import line_messages
from services.windowcity.quote import Advisory, price_quote

CASES = json.loads((Path(__file__).parent / "fixtures" / "window_reopen.json").read_text(encoding="utf-8"))


def _price(spec: dict) -> float:
    return price_quote({"defaults": {}, "lines": [spec]})["lines"][0]["list_each"]


@pytest.mark.parametrize("case", CASES["options"], ids=lambda case: case["name"])
def test_reopened_windows_can_be_ordered_and_an_option_makes_the_same_ones(case):
    made, report = apply_tier_checked(CASES["lines"], case["tier"])
    assert report["kept"] == [] and report["adjusted"] == []
    for line, shown in zip(made, case["shown"]):
        error, messages = line_messages(shown["spec"])
        assert error is None, (line["id"], error)
        assert [m for m in messages if not isinstance(m, Advisory)] == [], line["id"]
        assert _price(line["spec"]) == _price(shown["spec"]), line["id"]


def test_an_older_line_costs_the_same_once_it_is_a_layout():
    before = {line["id"]: line for line in CASES["lines"]}["old"]
    white = next(case for case in CASES["options"] if case["name"] == "white")
    after = {line["id"]: line for line in white["shown"]}["old"]
    assert (before["spec"]["type"], after["spec"]["type"]) == ("window", "unit")
    assert _price({**before["spec"], "colour_ext": "white"}) == _price(after["spec"])


def test_a_description_saved_in_an_earlier_wording_is_said_once():
    """Estimates from before the jamb's wording changed printed every window's specs twice once they were priced again."""
    from services.descriptions import refresh_window_description, window_description

    spec = {"type": "unit", "series": "classic", "width": 30, "height": 60, "qty": 1, "colour_ext": "black",
            "glazing": {"loe180": True, "i89": False, "gas": "90/5", "triple": True, "tri_pane_lami": False},
            "accessories": [{"kind": "wood_jamb", "name": '1 1/4" wood jamb 1 1/4" x 3/4"'}],
            "layout": {"op": "casement", "hinge": "left"}}
    now = window_description({"spec": spec})
    jamb = '1 1/4" primed wood jamb'
    assert jamb in now
    earlier = now.replace(jamb, '1 1/4" wood jamb 1 1/4" x 3/4"')
    assert window_description({"spec": spec, "description": earlier}) == now
    assert window_description({"spec": spec, "description": f"{earlier} - For the nursery window"}) == f"{now} - For the nursery window"
    # Words of the rep's own still come first, with the window's after them.
    assert window_description({"spec": spec, "description": "Nursery window"}) == f"Nursery window - {now}"

    white = {**spec, "colour_ext": "white"}
    assert refresh_window_description(f"{earlier} - Right hinge", spec, white) == f"{window_description({'spec': white})} - Right hinge"
    assert refresh_window_description("Nursery window", spec, white) == "Nursery window"


def test_every_part_of_a_generated_description_is_known_as_one():
    from services.descriptions import _SPEC_PART, window_description

    specs = [line["spec"] for line in CASES["lines"]] + [line["spec"] for option in CASES["options"] for line in option["shown"]]
    for spec in specs:
        first, *parts = window_description({"spec": spec}).split(" - ")
        # A patio door's own parts ("6 ft", "OX") aren't in a window's; its first part is the same before and after.
        unknown = [part for part in parts if not _SPEC_PART.search(part) and spec["type"] != "patio_sliding"]
        assert unknown == [], first
