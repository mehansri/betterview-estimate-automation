"""Golden and fail-closed tests for the Window City deterministic engine."""
from __future__ import annotations

import pytest

from services.windowcity.engine import (
    BOOK_VERSION,
    PriceBookReviewRequired,
    catalog_payload,
    price_quote,
)


def test_catalog_payload_is_populated() -> None:
    payload = catalog_payload()
    assert payload["price_book_version"] == BOOK_VERSION
    assert len(payload["styles"]) == 23
    wc100 = next(style for style in payload["styles"] if style["code"] == "WC-100")
    assert wc100["size_ranges"]
    assert any(row["ranges"][0]["max"] == 32.0 for row in wc100["size_ranges"])
    assert "brickmould" in payload["accessories"]
    assert payload["patio_sliding_sizes"] == [5, 6, 8, 10, 12, 16]


@pytest.mark.usefixtures("no_profit_floor")
def test_window_golden_quote_has_traceable_components() -> None:
    result = price_quote(
        {
            "lines": [
                {
                    "type": "window",
                    "style": "WC-100",
                    "width": 30,
                    "height": 60,
                    "qty": 1,
                    "colour_ext": "white",
                    "glazing": {"loe180": True, "gas": "argon"},
                }
            ]
        }
    )

    assert result["status"] == "priced"
    assert result["review_required"] is False
    assert result["totals"]["customer_total"] == pytest.approx(846.51)
    assert result["lines"][0]["components"]
    assert result["lines"][0]["source_pages"]
    assert result["lines"][0]["components"][0]["source_refs"]


@pytest.mark.parametrize(
    ("style", "colour"),
    [("WC-150", "charcoal"), ("WC-175", "dark bronze")],
)
def test_brochure_classic_colours_are_offered(style: str, colour: str) -> None:
    result = price_quote(
        {
            "lines": [
                {
                    "type": "window",
                    "style": style,
                    "width": 30,
                    "height": 60,
                    "qty": 1,
                    "colour_ext": colour,
                    "colour_int": "white",
                }
            ]
        }
    )

    assert result["status"] == "priced"
    assert result["review_required"] is False


@pytest.mark.parametrize(
    ("style", "colour"),
    [("HC-151", "sandalwood"), ("WC-300", "sandstone"), ("WC-400", "black")],
)
def test_brochure_excluded_colours_are_rejected(style: str, colour: str) -> None:
    with pytest.raises(PriceBookReviewRequired, match="not offered"):
        price_quote(
            {
                "lines": [
                    {
                        "type": "window",
                        "style": style,
                        "width": 30,
                        "height": 60,
                        "qty": 1,
                        "colour_ext": colour,
                        "colour_int": "white",
                    }
                ]
            }
        )


def test_sample_quote_totals_remain_stable() -> None:
    result = price_quote(
        {
            "defaults": {"colour_ext": "black", "glazing": {"loe180": True, "i89": True, "gas": "argon"}},
            "lines": [
                {
                    "type": "window",
                    "style": "WC-100",
                    "width": 30,
                    "height": 60,
                    "qty": 2,
                    "accessories": [
                        {"kind": "brickmould", "name": "(classic)"},
                        {"kind": "wood_jamb", "name": "6 1/4"},
                    ],
                },
                {
                    "type": "window",
                    "style": "casement fixed heritage maximum",
                    "width": 40,
                    "height": 50,
                    "glazing": {"loe180": True, "i89": True, "triple": True, "gas": "90/5"},
                },
                {"type": "patio_sliding", "nominal_ft": 6},
                {
                    "type": "combination",
                    "layout": {"cols": 2, "rows": 1},
                    "lites": [
                        {"type": "window", "style": "WC-100", "width": 38, "height": 70, "glazing": {"loe180": True}},
                        {"type": "window", "style": "WC-175", "width": 38, "height": 70, "glazing": {"loe180": True}},
                    ],
                },
            ],
        }
    )

    # 9489.71 before WC-500 doors moved to their calibrated 0.81 dealer factor
    # (+1860 list x 0.04 x 1.30 markup x 1.13 HST = +109.29), 9599.00 before the
    # colour, trim, thickness and mullion rates read from Cantor in December 2026.
    assert result["totals"]["customer_total"] == pytest.approx(9482.52)
    assert result["review_required"] is True
    assert any("outside printed" in warning["message"] for warning in result["warnings"])


def test_unsupported_options_are_review_required_not_silently_priced() -> None:
    result = price_quote(
        {
            "lines": [
                {
                    "type": "window",
                    "style": "WC-100",
                    "width": 30,
                    "height": 60,
                    "grid": "colonial",
                }
            ]
        }
    )

    assert result["status"] == "review_required"
    assert result["review_required"] is True
    assert any("Grid pricing" in warning["message"] for warning in result["warnings"])


def test_wc100_two_lite_combination_allows_triple_pane_per_lite() -> None:
    result = price_quote(
        {
            "lines": [
                {
                    "type": "combination",
                    "layout": {"cols": 2, "rows": 1},
                    "lites": [
                        {"type": "window", "style": "WC-100", "width": 32, "height": 62,
                         "glazing": {"triple": True}},
                        {"type": "window", "style": "WC-100", "width": 32, "height": 62,
                         "glazing": {"triple": True}},
                    ],
                }
            ]
        }
    )

    assert result["status"] == "priced"
    assert result["review_required"] is False
    assert result["lines"][0]["components"][0]["label"].startswith("Combination 2x1 overall 64x62")
    assert sum("Triple pane upcharge" in component["label"] for component in result["lines"][0]["components"]) == 2


def test_invalid_catalog_input_fails_closed() -> None:
    with pytest.raises(PriceBookReviewRequired):
        price_quote(
            {
                "lines": [
                    {
                        "type": "window",
                        "style": "not-a-real-style",
                        "width": 30,
                        "height": 60,
                    }
                ]
            }
        )


def test_cantor_125401135_calibration_values_are_present() -> None:
    from services.windowcity.quote import load_config

    config = load_config()
    assert config["discount"] == pytest.approx(0.77)
    assert config["price_multiplier"] == pytest.approx(1.0)
    assert config["install"]["rate_per_sqft"] == pytest.approx(23.0)
    assert config["engine"]["brickmould_override"]["rate_white_lf"] == pytest.approx(4.0)
    assert config["engine"]["brickmould_override"]["rate_colour_lf"] == pytest.approx(4.6)
    assert config["engine"]["large_unit"]["threshold_sqft"] == 35


def test_cantor_125401159_triple_calibration_values_are_present() -> None:
    from services.windowcity.quote import load_config

    config = load_config()
    assert config["item_discounts"]["argon_krypton_5050"] == pytest.approx(0.0)
    assert config["item_discounts"]["triple_pane_upcharge"] == pytest.approx(0.61616)
    assert config["engine"]["triple_loe_panes"] == 2


def _estimator_lite(style: str, width: float, *, reinforced: bool, accessories: list[dict]) -> dict:
    """A lite shaped exactly as the estimator's QuoteBuilder builds it."""
    return {
        "type": "window",
        "style": style,
        "width": width,
        "height": 66,
        "qty": 1,
        "colour_ext": "Jet Black",
        "colour_int": "White",
        "glazing": {"loe180": True, "i89": False, "gas": "90/5", "triple": True, "tri_pane_lami": False, "frost_tint": False},
        "adders": ["Sash Reinforcement"] if reinforced else [],
        "accessories": accessories,
    }


def test_estimator_combination_trim_on_first_lite_matches_window_city() -> None:
    # Window City order 125401151 opening 1: fixed + casement 72x66, trim
    # billed once around the whole assembly (carried by lite 1).
    trim = [
        {"kind": "wood_jamb", "name": '5 1/2" wood jamb', "lineal_ft": 23},
        {"kind": "misc", "name": "Nailing Flange", "lineal_ft": 23},
    ]
    line = {
        "type": "combination",
        "qty": 1,
        "layout": {"cols": 2, "rows": 1},
        "lites": [
            _estimator_lite("WC-175", 47.975, reinforced=False, accessories=trim),
            _estimator_lite("WC-100", 23.975, reinforced=True, accessories=[]),
        ],
    }
    result = price_quote({"lines": [line]})
    assert result["review_required"] is False, result["warnings"]
    assert result["lines"][0]["dealer_each"] == pytest.approx(1097.11, abs=1.0)


def test_accessory_exact_row_name_resolves_when_it_is_a_substring_of_another_row() -> None:
    from services.windowcity import catalog

    row = catalog.accessory("brickmould", '2" brickmould (heritage)')
    assert row["name"] == '2" brickmould (heritage)'


def test_casement_taller_than_72_is_flagged_for_a_division() -> None:
    def warnings_for(height: float) -> list[str]:
        result = price_quote({"lines": [{"type": "window", "style": "WC-100", "width": 30,
                                         "height": height, "glazing": {"loe180": True}}]})
        return [w["message"] for w in result["warnings"]]

    assert not any("max out" in m for m in warnings_for(72))
    assert any("max out at 72\"" in m for m in warnings_for(76))


def test_catalog_serves_casement_heights_capped_at_72() -> None:
    from services.windowcity.engine import catalog_payload

    wc100 = next(s for s in catalog_payload()["styles"] if s["code"] == "WC-100")
    heights = [r["max"] for row in wc100["size_ranges"] for r in row["ranges"][1::2]]
    assert heights and max(heights) == 72
