"""The customer door walkthrough's data: the website's style groups and the catalog the browser tests use.

frontend/lib/doorWalkthrough.ts turns the customer's choices into a door from the catalog's pipeline section;
frontend/lib/__tests__/doorWalkthrough.test.ts checks it against the real catalog, kept here as a fixture.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from services.doors.pipeline import build_index, pipeline_catalog
from services.doors.pricing import load_config
from utils.sync_door_looks import DEFAULT_SOURCE, OUT, looks_data

ROOT = Path(__file__).resolve().parents[1]
CATALOG_FIXTURE = ROOT / "frontend/lib/__tests__/doorCatalog.fixture.json"


def _catalog() -> dict:
    return json.loads(json.dumps(pipeline_catalog(load_config())))


def test_the_browser_catalog_fixture_is_current():
    assert json.loads(CATALOG_FIXTURE.read_text(encoding="utf-8")) == _catalog(), (
        "Regenerate doorCatalog.fixture.json: CATALOG_FIXTURE.write_text(json.dumps(_catalog(), sort_keys=True))"
    )


def test_every_walkthrough_style_is_a_catalog_model():
    looks = json.loads(OUT.read_text(encoding="utf-8"))
    assert {look["key"] for look in looks["looks"]} == {"modern", "farmhouse", "craftsman", "classic"}
    for style in looks["styles"]:
        assert style["model"] in build_index(style["material"])["doors"], style
        assert style["look"] in {"modern", "farmhouse", "craftsman", "classic"}
        assert all(1 <= sign <= 4 for signs in style["tiers"].values() for sign in signs), style
    names = {design["name"] for material in ("steel", "fiberglass") for design in _catalog()["materials"][material]["designs"]}
    for design in looks["designs"]:
        assert design["name"] in names, design
        assert 0 <= design["privacy"] <= 10


@pytest.mark.skipif(not DEFAULT_SOURCE.exists(), reason="the website repo isn't checked out next to this one")
def test_the_walkthrough_styles_match_the_website_builder():
    source = json.loads(DEFAULT_SOURCE.read_text(encoding="utf-8"))
    assert json.loads(OUT.read_text(encoding="utf-8")) == looks_data(source), "Run python -m utils.sync_door_looks"
