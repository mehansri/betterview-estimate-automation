"""Multipoint lock pricing: handle tiers, the default handle, the upgrade sold at
cost + the door markup on top of the project profit floor, and the optional
add-on price each door carries ("Optional: multipoint lock +$X").

Check door from the Palma multipoint spec (Dec 1, 2026): a 36" steel flush
door, 6'8", painted black both sides, 4-5/8" jamb.
"""

from __future__ import annotations

import pytest

from services.doors.pipeline import (
    DEFAULT_HANDLE,
    SMALL_LEVER_ROW,
    STANDARD_TIER_ROW,
    handle_options,
    pipeline_catalog,
    pipeline_spec_lines,
)
from services.doors.presentation import customer_door_openings
from services.doors.pricing import load_config, quote, quote_project


CFG = load_config()
BERLIN_GRIPSET = "[NEW] Berlin - Large Thumb-Push Gripset (Black, Satin Nickel, Dark Bronze, Pewter)"
BERKELEY = "Berkeley Gripset (Black, Satin Nickel, Dark Bronze, Pewter)"


@pytest.fixture(autouse=True)
def floor_1800(monkeypatch):
    """Pin the $1,800 project profit floor so these figures don't follow a saved setting."""
    from services.windowcity import sales

    bundled = sales._bundled_config
    monkeypatch.setattr(sales, "_bundled_config", lambda: {**bundled(), "project_profit_floor": 1800.0})
    original_read = sales._read_config
    monkeypatch.setattr(sales, "_read_config", lambda: {**original_read(), "project_profit_floor": 1800.0})


def _door(standard: dict, configuration: str = "single", material: str = "steel") -> dict:
    opening_type = "double_door" if configuration == "double" else "single_door"
    return {
        "label": "Front entry",
        "material": material,
        "opening_type": opening_type,
        "pipeline": {
            "material": material,
            "width": 36,
            "height": '6\'8"',
            "configuration": configuration,
            "frame_depth": "4.625",
            "model": "flush",
            "colours": {"exterior": {"type": "painted", "colour": "Black"}, "interior": {"type": "painted", "colour": "Black"}},
            "glass": {"door": {"glazed": False}},
            "standard": standard,
        },
    }


def _multipoint(handle: str | None = None, **extra) -> dict:
    standard = {"lock": "multipoint", **extra}
    if handle:
        standard["handle"] = handle
    return standard


def _sell(spec: dict, **kwargs) -> float:
    return quote_project([spec], CFG, **kwargs)["openings"][0]["sell"]


# -- the spec's check table ---------------------------------------------------


def test_check_door_double_bore_is_unchanged():
    assert _sell(_door({"lock": "double_bore"})) == 3493.20


def test_small_lever_adds_cost_plus_thirty_percent():
    # Capri $1,400 list x 0.40 = $560 cost, x 1.30 = $728.
    assert _sell(_door(_multipoint(SMALL_LEVER_ROW))) == pytest.approx(3493.20 + 728.00)


def test_standard_tier_adds_cost_plus_thirty_percent():
    # Miami Large (the $1,770 row): $708 cost, x 1.30 = $920.40.
    assert _sell(_door(_multipoint(STANDARD_TIER_ROW))) == pytest.approx(3493.20 + 920.40)


def test_berlin_gripset_keeps_its_book_price():
    # The price book prints the Berlin gripset at $1,845 (FG p46, ST p41); kept by decision.
    assert _sell(_door(_multipoint(BERLIN_GRIPSET))) == pytest.approx(3493.20 + 1845 * 0.40 * 1.30)


def test_discount_is_one_sixty_percent_setting():
    assert CFG["discount"] == pytest.approx(0.40)
    assert pipeline_catalog(CFG)["discount"] == pytest.approx(0.40)
    result = quote(_door(_multipoint(SMALL_LEVER_ROW)), CFG)
    assert result["lock_upgrade"]["cost"] == pytest.approx(1400 * 0.40)


# -- the floor and the markup -------------------------------------------------


def test_floor_extra_is_reported_and_noted():
    result = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)
    assert result["totals"]["lock_upgrade_extra"] == pytest.approx(560 * 0.30)
    assert result["sales_pricing"]["profit_floor_extra"] == pytest.approx(560 * 0.30)
    assert any("cost + 30%" in note for note in result["openings"][0]["notes"])
    assert result["totals"]["sell"] == pytest.approx(3493.20 + 728.00)


def test_the_locks_markup_is_part_of_the_floor_so_no_discount_gives_it_away():
    # The walk-away price is the floor plus the lock's 30%, not the old $4,053.20.
    sales = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)["sales_pricing"]
    assert sales["minimum_floor_sell"] == pytest.approx(3493.20 + 728.00)
    assert sales["maximum_allowed_discount_percent"] == 0.0


def test_windows_and_doors_on_one_estimate_carry_the_same_raised_floor():
    from services.customer_estimates import price_customer_estimate

    window = {"id": "w1", "location": "Living room", "spec": {
        "type": "window", "style": "WC-100", "width": 30, "height": 60, "qty": 1, "colour_ext": "white",
        "glazing": {"loe180": True, "gas": "argon"}, "accessories": []}}

    def totals(standard):
        return price_customer_estimate(
            windows=[window], doors=[{"id": "d1", "location": "Front", "spec": _door(standard)}],
            commercial={"preset_id": "standard", "negotiated_discount_percent": 0},
        )["totals"]

    bore, lock = totals({"lock": "double_bore"}), totals(_multipoint(SMALL_LEVER_ROW))
    assert lock["subtotal"] - bore["subtotal"] == pytest.approx(728.00, abs=0.02)
    assert lock["minimum_floor_total"] - bore["minimum_floor_total"] == pytest.approx(728.00 * 1.13, abs=0.02)


def test_above_the_floor_the_lock_follows_the_job_markup_and_nothing_is_added():
    # On a big project the 30% standard markup already earns more than the floor.
    big = 20000.0
    base = quote_project([_door({"lock": "double_bore"})], CFG, cost_basis=big)
    lock = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG, cost_basis=big + 560)
    assert lock["totals"]["lock_upgrade_extra"] == 0.0
    assert lock["totals"]["sell"] - base["totals"]["sell"] == pytest.approx(728.00, abs=0.02)


def test_a_bigger_job_never_quotes_cheaper():
    # Sweep the project cost across where the markup overtakes the floor (+ the lock's 30%).
    door = _door(_multipoint(SMALL_LEVER_ROW))
    own = quote(door, CFG)
    own_cost = own["material_cost"] + own["install"]
    previous = 0.0
    for extra_cost in range(0, 8001, 250):
        result = quote_project([door], CFG, cost_basis=own_cost + extra_cost)
        markup = result["sales_pricing"]["markup_percent"] / 100.0
        job = result["totals"]["sell"] + extra_cost * (1 + markup)  # the rest of the project at the same markup
        assert job >= previous - 0.02, extra_cost
        previous = job


def test_with_windows_on_the_floor_the_job_earns_the_floor_plus_the_locks_markup():
    # Doors priced as part of a project whose windows cost $1,000 more (one markup for all).
    door = _door(_multipoint(SMALL_LEVER_ROW))
    own = quote(door, CFG)
    door_cost = own["material_cost"] + own["install"]
    result = quote_project([door], CFG, cost_basis=door_cost + 1000)
    markup = result["sales_pricing"]["markup_percent"] / 100.0
    job = result["totals"]["sell"] + 1000 * (1 + markup)
    assert job == pytest.approx(door_cost + 1000 + 1800 + 560 * 0.30, abs=0.02)


def test_no_floor_no_extra(no_profit_floor):
    result = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)
    assert result["totals"]["lock_upgrade_extra"] == 0.0


# -- optional add-on prices ---------------------------------------------------


@pytest.mark.parametrize("configuration", ["single", "double"])
def test_add_on_prices_match_choosing_the_tier(configuration):
    base = quote_project([_door({"lock": "double_bore"}, configuration)], CFG)["openings"][0]
    options = base["lock_options"]
    assert options["base_sell"] == pytest.approx(base["sell"])
    for upgrade in options["upgrades"]:
        chosen = _sell(_door(_multipoint(upgrade["handle"]), configuration))
        assert options["base_sell"] + upgrade["sell"] == pytest.approx(chosen, abs=0.02), upgrade["tier"]
        assert upgrade["selected"] is False
    assert [upgrade["tier"] for upgrade in options["upgrades"]] == ["small", "standard"]


def test_check_door_add_ons():
    options = quote_project([_door({"lock": "double_bore"})], CFG)["openings"][0]["lock_options"]
    small, standard = options["upgrades"]
    assert (options["base_sell"], small["sell"], standard["sell"]) == (3493.20, 728.00, 920.40)
    assert small["total"] == pytest.approx(728.00 * 1.13, abs=0.01)
    assert "Capri / Venice / Torino / Allegro" in small["label"]


def test_a_multipoint_door_reports_its_double_bore_price_and_which_tier_it_has():
    options = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)["openings"][0]["lock_options"]
    assert options["base_sell"] == pytest.approx(3493.20)
    assert [upgrade["selected"] for upgrade in options["upgrades"]] == [True, False]


def test_add_ons_on_a_sliding_margin_job_match_choosing_the_tier():
    commercial = {"preset_id": "sliding", "negotiated_discount_percent": 0}
    for cost_basis in (None, 3000.0, 6000.0, 15000.0):
        kwargs = {"commercial": commercial, "cost_basis": cost_basis}
        base = quote_project([_door({"lock": "double_bore"})], CFG, **kwargs)
        own = base["openings"][0]
        small = own["lock_options"]["upgrades"][0]
        chosen_basis = cost_basis + small["cost"] if cost_basis else None
        chosen = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG, commercial=commercial, cost_basis=chosen_basis)
        if cost_basis is None:
            assert own["lock_options"]["base_sell"] + small["sell"] == pytest.approx(chosen["totals"]["sell"], abs=0.02)
        else:
            # With other products in the project, the add-on is what the whole job goes up by.
            def job(result, basis):
                markup = result["sales_pricing"]["markup_percent"] / 100.0
                door_cost = result["totals"]["material_cost"] + result["totals"]["install"]
                return result["totals"]["sell"] + (basis - door_cost) * (1 + markup)

            assert job(chosen, chosen_basis) - job(base, cost_basis) == pytest.approx(small["sell"], abs=0.05), cost_basis


def test_pull_bar_doors_get_no_multipoint_add_on():
    pull = {"lock": "pull_bar", "pull_bar": {"block": "with_multipoint_lock_and_t_bar_handle"}}
    opening = quote_project([_door(pull)], CFG)["openings"][0]
    assert opening.get("lock_options") is None


def test_customer_lines_price_the_handle_at_its_add_on():
    result = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)
    [door] = customer_door_openings([{"spec": _door(_multipoint(SMALL_LEVER_ROW))}], result["openings"])
    [lock] = [item for item in door["items"] if item["description"].startswith("Multipoint lock")]
    assert lock["line_total"] == pytest.approx(728.00)
    assert sum(item["line_total"] for item in door["items"]) == pytest.approx(door["subtotal"])


# -- tiers, menu and default handle -------------------------------------------


def test_handle_tiers_and_menu_labels():
    handles = handle_options("steel")
    assert handles[0]["item"] == SMALL_LEVER_ROW
    assert handles[0]["tier"] == "small"
    assert handles[0]["label"] == "Small multipoint lever (Capri / Venice / Torino / Allegro)"
    assert {"Venice Lever 30 mm", "Venice Lever 45 mm", "Torino Lever 30 mm", "Torino Lever 45 mm"} <= set(handles[0]["models"])
    tiers = {row["item"]: row["tier"] for row in handles}
    assert tiers[BERLIN_GRIPSET] == tiers[BERKELEY] == tiers[STANDARD_TIER_ROW] == "standard"
    assert tiers["Prep for EMTEK Multi Point Lock Trim"] == "prep"
    assert all(row["tier_label"] == "Higher tier" for row in handles if row["tier"] == "standard")


def test_catalog_shows_each_handles_upgrade_price():
    rows = {row["item"]: row for row in pipeline_catalog(CFG)["materials"]["steel"]["handles"]}
    assert rows[SMALL_LEVER_ROW]["upgrade"] == {"single": 728.0, "double": pytest.approx((1400 + 440) * 0.52)}
    assert rows[STANDARD_TIER_ROW]["upgrade"]["single"] == 920.40
    assert pipeline_catalog(CFG)["materials"]["fiberglass"]["default_handle"] == DEFAULT_HANDLE


def test_multipoint_without_a_handle_defaults_to_a_black_capri():
    bare = quote_project([_door(_multipoint())], CFG)["openings"][0]
    capri = quote_project([_door(_multipoint(SMALL_LEVER_ROW))], CFG)["openings"][0]
    assert bare["sell"] == capri["sell"]
    assert any("black Capri" in note for note in bare["notes"])
    [lock] = [item for item in bare["line_items"] if item.get("lock_upgrade")]
    assert lock["customer_description"] == "Multipoint lock Capri Lever - Black — active leaf"
    assert "Locking system: Multipoint lock Capri Lever - Black" in pipeline_spec_lines(_door(_multipoint())["pipeline"])


def test_a_named_model_is_kept_when_only_the_row_is_missing():
    named = _door(_multipoint(handle_model="Torino Lever 45 mm"))
    assert "Locking system: Multipoint lock Torino Lever 45 mm" in pipeline_spec_lines(named["pipeline"])


def test_an_unnamed_small_lever_reads_as_the_small_lever_on_the_quote():
    result = quote(_door(_multipoint(SMALL_LEVER_ROW)), CFG)
    [lock] = [item for item in result["line_items"] if item.get("lock_upgrade")]
    assert lock["customer_description"] == "Multipoint lock, small lever (Capri / Venice / Torino / Allegro) — active leaf"
    assert "Small multipoint lever (Capri / Venice / Torino / Allegro)" in pipeline_spec_lines(
        _door(_multipoint(SMALL_LEVER_ROW))["pipeline"]
    )[-1]


def test_the_api_returns_the_add_on_prices():
    from fastapi.testclient import TestClient

    from api.main import app

    response = TestClient(app).post(
        "/api/doors/quote",
        json={"openings": [_door({"lock": "double_bore"})], "commercial": {"preset_id": "standard", "negotiated_discount_percent": 0}},
    )
    assert response.status_code == 200, response.text
    opening = response.json()["openings"][0]
    assert [row["sell"] for row in opening["lock_options"]["upgrades"]] == [728.0, 920.4]
    assert opening["lock_upgrade"]["tiers"][0]["handle"] == SMALL_LEVER_ROW


def test_live_previews_on_a_saved_project_match_its_saved_price(tmp_path, monkeypatch):
    """Window and door previews add the project's other products, and its doors' lock markup."""
    from fastapi.testclient import TestClient

    from db.init_db import init_db
    from db.session import reset_engine

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'multipoint.db'}")
    reset_engine()
    init_db()
    from api.main import app

    client = TestClient(app)
    window = {"id": "w1", "location": "Living room", "spec": {
        "type": "window", "style": "WC-100", "width": 30, "height": 60, "qty": 1, "colour_ext": "white",
        "glazing": {"loe180": True, "gas": "argon"}, "accessories": []}}
    door = {"id": "d1", "location": "Front", "spec": _door(_multipoint(SMALL_LEVER_ROW))}
    commercial = {"preset_id": "standard", "negotiated_discount_percent": 0, "presentation_mode": "internal"}
    created = client.post("/api/customer-estimates", json={
        "customer_name": "Test Customer", "project_name": "Front", "windows": [window], "doors": [door],
        "commercial": commercial,
    }).json()
    saved = client.post(f"/api/customer-estimates/{created['id']}/price")
    assert saved.status_code == 200, saved.text
    sections = saved.json()["pricing"]["sections"]

    windows = client.post("/api/quotes/price?record=false", json={
        "lines": [window["spec"]], "commercial": commercial,
        "cost_context": {"project_id": created["id"], "scope": "replace_windows"},
    })
    assert windows.status_code == 200, windows.text
    assert windows.json()["customer_presentation"]["subtotal"] == pytest.approx(sections["windows"]["subtotal"])
    assert windows.json()["sales_pricing"]["profit_floor_extra"] == pytest.approx(560 * 0.30)

    doors = client.post("/api/doors/quote", json={
        "openings": [door["spec"]], "commercial": commercial,
        "cost_context": {"project_id": created["id"], "scope": "replace_doors"},
    })
    assert doors.status_code == 200, doors.text
    assert doors.json()["totals"]["sell"] == pytest.approx(sections["doors"]["subtotal"])
