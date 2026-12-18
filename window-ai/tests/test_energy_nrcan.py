"""ENERGY STAR ratings confirmed against Natural Resources Canada's listings.

data/energy_nrcan.json is NRCan's searchable product list for Window City as
read on 2026-12-18; data/energy.json is what Window City prints on its orders.
"""
from datetime import date

import pytest

from services.windowcity import catalog, nrcan
from services.windowcity.catalog import energy_rating
from services.windowcity.insights import energy as line_energy
from services.windowcity.insights import nrcan_check

DOUBLE = {"loe180": True, "gas": "argon"}
I89 = {"loe180": True, "i89": True, "gas": "argon"}
TRIPLE = {"loe180": True, "triple": True, "gas": "90/5"}
GRILLES = {"style": "colonial", "across": 2, "down": 2}


def test_the_snapshot_holds_every_window_city_listing_once() -> None:
    doc = nrcan.data()
    rows = doc["listings"]
    assert doc["checked"] == "2026-12-18"
    assert len(rows) == 259
    assert sum(r["brand"] == "Window City" for r in rows) == 226
    assert sum(r["brand"] == "Window City Industries Inc." for r in rows) == 33
    for field in ("model", "nrcan_ref", "id"):
        assert len({r[field] for r in rows}) == len(rows), field


def test_every_listing_meets_the_criteria_nrcan_states() -> None:
    criteria = nrcan.data()["criteria"]
    star, best = criteria["energy_star"], criteria["most_efficient"]
    for r in nrcan.data()["listings"]:
        assert r["er"] >= star["er_min"] or r["u_si"] <= star["u_si_max"], r["model"]
        assert r["most_efficient"] == (r["er"] >= best["er_min"] or r["u_si"] <= best["u_si_max"]), r["model"]


def test_every_model_number_decodes_to_one_style_and_glass() -> None:
    seen: dict[tuple, str] = {}
    for r in nrcan.data()["listings"]:
        style, package, grilles = nrcan.parse_model(r["model"], r["verification_ref"])
        if r["model"] in nrcan.UNDECODED:
            assert package is None
            continue
        assert style and package, r["model"]
        key = (style, package, grilles)
        assert key not in seen, f"{r['model']} and {seen.get(key)} decode alike"
        seen[key] = r["model"]
    # Names without the usual prefix take the style of their Keystone product line.
    assert nrcan.parse_model("HC76-FC-180-ARGKRY-i89-LAMI, ks", "KCPL-00126-0019-0012.0") == (
        "HC-476", "double_loe180_lami_i89_90_5", False)
    assert nrcan.parse_model("WC325-SSLO-180ESC-ARG97-i89-SSLO-GRL", "KCPL-00126-0024-0002.1") == (
        "WC-325", "double_loe180_i89_argon", True)


def test_window_city_printed_ratings_agree_with_nrcan() -> None:
    """Each energy.json rating equals its NRCan listing; one claiming ENERGY STAR must have one."""
    for row in catalog.load("energy")["ratings"]:
        for grilles, values in ((False, row), (True, row.get("with_grilles"))):
            if values is None:
                continue
            listed = nrcan.listing(row["style"], row["package"], grilles)
            where = f"{row['style']} {row['package']}{' with grilles' if grilles else ''}"
            if listed is None:
                assert values.get("energy_star") is None, where
            else:
                assert (values["er"], values["u_si"], values["energy_star"]) == (
                    listed["er"], listed["u_si"], nrcan.level(listed)), where


def test_a_rating_cites_its_nrcan_listing() -> None:
    rating = energy_rating("WC-100", I89)
    assert (rating["er"], rating["u_si"], rating["u_ip"], rating["energy_star"]) == (36, 1.27, 0.22, "qualified")
    cited = rating["nrcan"]
    assert cited["ref"] == "NR5930-50004564-ES5"
    assert cited["model"] == "WC-100-180ESC-ARG-I89"
    assert cited["listed_until"] == "2030-04-07"
    assert cited["url"] == "https://spl-lpi.nrcan-rncan.gc.ca/en-US/details/?product=windows&id=790241"
    assert energy_rating("WC-175", I89)["energy_star"] == "most_efficient"


def test_nrcan_overrides_window_city_where_they_differ() -> None:
    # Window City prints ER 40 (Most Efficient) on a plain double Heritage Max fixed; NRCan certifies ER 39.
    rating = energy_rating("HC-476", DOUBLE)
    assert (rating["er"], rating["energy_star"]) == (39, "qualified")
    assert "window_city_prints" not in rating
    assert energy_rating("HC-476", {**DOUBLE, "triple": True}, GRILLES)["er"] == 40


def test_grilles_use_the_grilles_listing_or_have_no_rating() -> None:
    assert energy_rating("HC-451", DOUBLE, GRILLES)["er"] == 37
    assert energy_rating("HC-451", DOUBLE)["er"] == 41
    # NRCan lists no grilled version of these, so they are not ENERGY STAR with grilles.
    assert energy_rating("WC-175", DOUBLE, GRILLES) is None
    assert energy_rating("WC-100", I89, GRILLES) is None
    # Unlisted, a Keystone rating Window City prints still gives the ER, never ENERGY STAR.
    plain = energy_rating("WC-100", DOUBLE)
    assert (plain["er"], plain["energy_star"], plain["nrcan"]) == (33, None, None)


def test_glass_packages_nrcan_lists_beyond_window_city_orders() -> None:
    assert (energy_rating("WC-100", {**TRIPLE, "coating": "loe272"})["er"],
            energy_rating("WC-100", {**TRIPLE, "coating": "loe272"})["energy_star"]) == (31, "most_efficient")
    assert energy_rating("HC-401", {**I89, "gas": "90/5"})["er"] == 39
    assert energy_rating("WC-425", TRIPLE)["nrcan"]["model"] == "WC-425-180-ARG90/KRY5-CCL-ARG90/KRY5-180-KS"
    assert energy_rating("WC-175", {**I89, "gas": "90/5", "laminated": True})["er"] == 40
    # Cantor's triple + i89 has LoE on one pane: NRCan lists that make-up for Heritage fixed windows only.
    assert energy_rating("HC-476", {**I89, "triple": True})["package"] == "triple_loe180_clear_i89_argon"
    assert energy_rating("WC-100", {**I89, "triple": True}) is None
    # A clear laminated pane and a laminated triple have no listing.
    assert energy_rating("WC-175", {**DOUBLE, "laminated": True}) is None
    assert energy_rating("WC-175", {**TRIPLE, "laminated": True, "i89": True}) is None


def test_a_listing_near_or_past_its_end_is_flagged(monkeypatch: pytest.MonkeyPatch) -> None:
    row = nrcan.listing("WC-100", "double_loe180_i89_argon")
    assert nrcan.confirmation(row, today=date(2026, 12, 18))["status"] == "listed"
    assert nrcan.confirmation(row, today=date(2029, 6, 1))["status"] == "expiring"
    assert nrcan.confirmation(row, today=date(2030, 4, 8))["status"] == "delisted"
    monkeypatch.setattr(nrcan, "_today", lambda: date(2030, 4, 8))
    rating = energy_rating("WC-100", I89)
    assert rating["er"] == 36 and rating["energy_star"] is None
    assert nrcan_check([rating])["note"].startswith("Natural Resources Canada's listing ended 2030-04-07")


def test_the_price_check_tells_the_rep_what_nrcan_confirms() -> None:
    casement = {"type": "window", "style": "WC-100", "width": 34, "height": 38, "glazing": I89}
    check = line_energy(casement)["nrcan"]
    assert check["confirmed"] is True and check["status"] == "listed"
    assert check["listings"][0]["ref"] == "NR5930-50004564-ES5"
    assert check["note"] == "Confirmed on Natural Resources Canada's ENERGY STAR list, listed until 2030-04-07."
    # A unit with one listed and one unlisted section is not confirmed as a whole.
    unit = {"type": "unit", "series": "classic", "width": 60, "height": 48, "glazing": DOUBLE,
            "layout": {"split": "cols", "sizes": [30, 30],
                       "children": [{"op": "fixed"}, {"op": "casement", "hinge": "left"}]}}
    partial = line_energy(unit)["nrcan"]
    assert partial["confirmed"] is False and partial["status"] == "not_listed"
    assert partial["note"].startswith("Only part of this window")
    unlisted = nrcan_check([energy_rating("WC-100", DOUBLE)])
    assert unlisted["note"].startswith("Not on Natural Resources Canada's ENERGY STAR list")
