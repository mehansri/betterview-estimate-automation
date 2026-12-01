"""Regression coverage for the deterministic Palma Door quoting flow."""

from __future__ import annotations

import pytest

from fastapi.testclient import TestClient

from api.main import app
from services.doors import catalog
from services.doors.pricing import load_config, quote, quote_project


def _live_opening() -> dict:
    return {
        "label": "Front entry",
        "material": "fiberglass",
        "finish": "stain 2 sides 1 colour",
        "opening_type": "single_1_sidelite",
        "door": {
            "glass": "Chinchilla",
            "glass_size": "22x36",
            "panel": "Oak 6-Panel",
        },
        "sidelites": [
            {"glass": "Chinchilla", "glass_size": "8x36"},
        ],
        "options": [
            {
                "category": "sills",
                "item": "Hight Performance Fixed Sill - Black Anodized / box (included with painted doors)",
            }
        ],
    }


def test_door_catalog_integrity():
    assert len(catalog.slabs("fiberglass")) == 588
    assert len(catalog.slabs("steel")) == 671
    assert len(catalog.data("glass_groups.json")) == 73
    for material in ("fiberglass", "steel"):
        expected = set(catalog.FINISHES[material])
        assert all(set(row["prices"]) == expected for row in catalog.slabs(material))
        assert all(
            all(value > 0 for value in row["prices"].values())
            for row in catalog.slabs(material)
            if row["kind"] == "slab"
        )


def test_reference_live_lookup_and_pricing_chain():
    result = quote(_live_opening(), load_config())
    # 4402 + 3453 + 60 hinges + 450 brickmould; the black anodized sill is
    # "included with painted doors" (FG p44), so $0 on a finished door.
    assert result["list_total"] == 8365.0
    assert result["material_cost"] == 3346.0  # 60% off list
    assert result["install"] == 750.0
    assert result["sell"] == 5324.8
    assert result["customer_total"] == 6017.02
    assert result["line_items"][0]["source"] == "fiberglass p5"


def test_transom_minimum_and_pull_bar_are_priced_once():
    spec = {
        "material": "fiberglass",
        "finish": "paint_2s_1c",
        "opening_type": "single_door",
        "door": {"series": "solid_panel", "panel": "Oak Flush"},
        "transom": {
            "shape": "rectangle",
            "glass": "decorative_glass",
            "sq_ft": 1,
        },
        "pull_bars": [
            {
                "style": "straight",
                "block": "with_multipoint_lock_and_t_bar_handle",
                "length_in": 36,
                "finish": "satin",
                "shape": "round",
            }
        ],
    }
    result = quote(spec, load_config())
    assert any(item["unit_list"] == 2415 for item in result["line_items"])
    assert any(item["unit_list"] == 1750 for item in result["line_items"])
    assert any("10 sq.ft. minimum" in note for note in result["notes"])
    assert result["install"] == 750.0  # 550 + 200 transom adder


def test_project_rollup_sums_openings():
    result = quote_project([_live_opening(), _live_opening()], load_config())
    assert len(result["openings"]) == 2
    assert result["totals"]["customer_total"] == 12034.04


@pytest.mark.usefixtures("no_profit_floor")
def test_door_sales_strategy_uses_shared_presets_and_protects_install():
    standard = quote_project([_live_opening()], load_config())
    competitive = quote_project(
        [_live_opening()],
        load_config(),
        commercial={"preset_id": "competitive", "negotiated_discount_percent": 4.5},
    )
    sales = competitive["sales_pricing"]
    assert sales["preset_id"] == "competitive"
    assert sales["markup_percent"] == 25
    assert sales["negotiated_discount_percent"] == 4.5
    assert sales["protected_install_sell"] == 937.5
    assert competitive["totals"]["customer_total"] < standard["totals"]["customer_total"]
    assert competitive["totals"]["customer_total"] == sum(
        opening["customer_total"] for opening in competitive["openings"]
    )


@pytest.mark.usefixtures("no_profit_floor")
def test_door_api_catalog_and_validation():
    client = TestClient(app)
    catalog_response = client.get("/api/doors/catalog")
    assert catalog_response.status_code == 200
    catalog_body = catalog_response.json()
    assert {entry["key"] for entry in catalog_body["materials"]} == {"fiberglass", "steel"}
    assert len(catalog_body["glass_groups"]) == 73

    valid = client.post("/api/doors/quote", json={"openings": [_live_opening()]})
    assert valid.status_code == 200, valid.text
    body = valid.json()
    assert body["totals"]["customer_total"] == 6017.02
    customer = body["customer_presentation"]
    assert customer["total"] == 6017.02
    assert customer["openings"][0]["items"]
    assert customer["openings"][0]["items"][-1]["description"] == "Professional installation"
    assert "material_cost" not in customer
    assert "markup" not in customer
    assert "list_total" not in customer["openings"][0]

    invalid = client.post(
        "/api/doors/quote",
        json={
            "openings": [
                {
                    **_live_opening(),
                    "opening_type": "single_door",
                }
            ]
        },
    )
    assert invalid.status_code == 422
    assert "sidelite count" in invalid.json()["detail"].lower()


def test_standing_defaults_ride_on_every_opening():
    """Sill, HD hinges and brickmould go on unless overridden (order 29372 lesson)."""
    config = load_config()
    bare = {
        "material": "steel",
        "finish": "paint 1 side",
        "opening_type": "single_door",
        "door": {"series": "solid_panel", "panel": "Orleans"},
    }
    result = quote(bare, config)
    rows = {item["row"]: item for item in result["line_items"]}
    assert rows["Sill"]["list"] == 0.0  # black anodized is included with painted doors
    assert rows["Hinges"]["list"] == 60.0
    assert rows["Brickmould"]["list"] == 300.0  # 84" painted x3

    # Factory white: standard brickmould is included, noted rather than priced.
    white = quote({**bare, "finish": "factory white"}, config)
    assert not any(item["row"] == "Brickmould" for item in white["line_items"])
    assert next(item for item in white["line_items"] if item["row"] == "Sill")["list"] == 20.0  # black on a white door
    assert any("included at no charge" in note for note in white["notes"])

    # An explicit line overrides; skip_defaults silences.
    overridden = quote(
        {
            **bare,
            "finish": "factory white",
            "options": [{"category": "sills", "item": "Wheelchair"}],
            "skip_defaults": ["hinges", "brickmould"],
        },
        config,
    )
    rows = {item["row"] for item in overridden["line_items"]}
    assert "Hinges" not in rows
    assert any(
        item["row"] == "Sill" and item["list"] == 0.0
        for item in overridden["line_items"]
    )

    # Double door doubles the hinges; a transom selects 101" brickmould.
    double = quote(
        {
            **bare,
            "opening_type": "double_door",
            "door2": {"series": "solid_panel", "panel": "Orleans"},
            "transom": {"shape": "rectangle"},
        },
        config,
    )
    hinges = next(item for item in double["line_items"] if item["row"] == "Hinges")
    brickmould = next(item for item in double["line_items"] if item["row"] == "Brickmould")
    assert hinges["list"] == 120.0
    assert '101"' in brickmould["description"]
    # The customer line leaves the length off: 'Regular 2" or Flat 1-1/2" ... Brickmould'.
    assert brickmould["customer_description"].startswith('Regular 2" or Flat 1-1/2"')


def test_a_7_or_8_foot_system_option_selects_101_inch_brickmould():
    """A classic opening with Palma's 7'/8' System option needs 101" brickmould, not 84"."""
    config = load_config()
    bare = {
        "material": "steel",
        "finish": "paint 1 side",
        "opening_type": "single_door",
        "door": {"series": "solid_panel", "panel": "Orleans"},
    }
    for system in ("7' System - 84\" Slab (per Door or Sidelite)", "8' System - 95\" Slab (per Door or Sidelite)"):
        result = quote({**bare, "options": [{"category": "custom_sizing", "item": system}]}, config)
        brickmould = next(item for item in result["line_items"] if item["row"] == "Brickmould")
        assert brickmould["description"].startswith('101"'), system
        assert brickmould["list"] == 345.0  # 101" painted x3 (84" is $300)
    plain = quote(bare, config)
    assert next(item for item in plain["line_items"] if item["row"] == "Brickmould")["description"].startswith('84"')


def test_design_names_the_pattern_without_moving_the_price():
    config = load_config()
    base = {
        "material": "fiberglass",
        "finish": "stain 2 sides 1 colour",
        "opening_type": "single_door",
        "door": {"series": "group_b", "glass_size": "22x36", "panel": "Oak 6-Panel"},
    }
    undecided = quote(base, config)
    assert any("design to be selected" in note for note in undecided["notes"])

    chosen = quote(
        {**base, "door": {**base["door"], "design": "Allure"}}, config
    )
    assert chosen["list_total"] == undecided["list_total"]
    assert "design: Allure" in chosen["line_items"][0]["description"]


def test_door_quote_over_the_discount_limit_needs_manager_approval(monkeypatch):
    """$ off past the preset cap: priced with an approval reason, like windows (not silently capped)."""
    client = TestClient(app)
    body = {"openings": [_live_opening()], "commercial": {"preset_id": "sliding", "negotiated_discount_percent": 7.5}}

    monkeypatch.delenv("PRICING_ADMIN_TOKEN", raising=False)
    refused = client.post("/api/doors/quote", json=body)
    assert refused.status_code == 422, refused.text
    # The refusal carries the limit, so the page can send the approval reason.
    limit = refused.json()["detail"]
    assert limit["code"] == "negotiation_limit"
    assert limit["maximum_allowed_discount_percent"] < 7.5

    approved = {**body, "commercial": {**body["commercial"], "manager_override_reason": "Over the discount limit (manager token off)"}}
    priced = client.post("/api/doors/quote", json=approved)
    assert priced.status_code == 200, priced.text
    sales = priced.json()["sales_pricing"]
    assert sales["negotiated_discount_percent"] == 7.5
    assert sales["override_applied"] is True
    assert sales["merchandise_discount_amount"] == pytest.approx(sales["base_merchandise_sell"] * 0.075, abs=0.01)

    monkeypatch.setenv("PRICING_ADMIN_TOKEN", "manager-secret")
    assert client.post("/api/doors/quote", json=approved).status_code == 403
    with_token = client.post("/api/doors/quote", json=approved, headers={"X-Pricing-Admin-Token": "manager-secret"})
    assert with_token.status_code == 200, with_token.text
