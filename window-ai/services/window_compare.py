"""One price for a house of windows, and what each other look would cost instead.

The window designer (frontend/components/WindowWalkthrough.tsx) shows the exact price of the windows being designed and,
beside every frame, colour and glass choice, what switching the whole house to it would cost. Each alternative is an
estimate option (an EstimateTier), applied and priced by the same rules the estimate uses, so the figure shown while
designing is the one the option gets on the estimate.

On a project that already has windows, doors or job items, the windows share its margin: cheaper windows make the rest
cost a little more. `project_total` is then the whole estimate with these windows on it, so what a choice really adds is
the difference between two project totals.
"""
from __future__ import annotations

from typing import Any

from services import business_settings
from services.customer_estimates import (
    CustomerEstimatePricingError,
    _LineChecker,
    _price_scope,
    apply_tier_checked,
    friendly_reason,
    quoted_tier,
    tier_doors,
)
from services.descriptions import line_energy
from services.windowcity.engine import PriceBookReviewRequired, catalog_cost, line_messages, price_quote
from services.windowcity.quote import Advisory
from services.windowcity.sales import SalesPricingError


def _line_report(line: dict[str, Any]) -> dict[str, Any]:
    """What the price book says about one window on its own, in plain words."""
    spec = line.get("spec") or {}
    error, messages = line_messages(spec)
    return {
        "id": line.get("id"),
        "error": friendly_reason(error) if error else None,
        "review": [friendly_reason(str(m)) for m in messages if not isinstance(m, Advisory)],
        "advice": [str(m) for m in messages if isinstance(m, Advisory)],
        "energy": line_energy(spec),
    }


def _price(
    windows: list[dict[str, Any]],
    *,
    commercial: dict[str, Any],
    project_cost: float,
    floor_extra: float,
    province: str | None,
    allow_manager_override: bool,
) -> dict[str, Any]:
    spec = {"defaults": {}, "lines": [line.get("spec") or {} for line in windows]}
    try:
        result = price_quote(
            spec,
            commercial=commercial,
            allow_manager_override=allow_manager_override,
            cost_basis=catalog_cost(spec) + project_cost,
            floor_extra=floor_extra,
        )
    except PriceBookReviewRequired as exc:
        return {"error": "; ".join(friendly_reason(reason) for reason in exc.reasons), "subtotal": None, "hst": None, "total": None}
    except (CustomerEstimatePricingError, SalesPricingError) as exc:
        return {"error": str(exc), "subtotal": None, "hst": None, "total": None}
    subtotal = round(float(result["totals"]["sell_before_tax"]), 2)
    tax = round(sum(float(item["amount"]) for item in business_settings.tax_lines(province, subtotal)), 2)
    return {"error": None, "subtotal": subtotal, "hst": tax, "total": round(subtotal + tax, 2)}


def _project_total(project: dict[str, Any], windows: list[dict[str, Any]], *, commercial: dict[str, Any], allow_manager_override: bool) -> float | None:
    """The saved project's estimate total with these windows added, or None when it can't be priced."""
    try:
        priced = _price_scope(
            windows=[*project["windows"], *windows],
            doors=project["doors"],
            commercial=commercial,
            adders=project["adders"],
            province=project["province"],
            allow_manager_override=allow_manager_override,
        )
    except (CustomerEstimatePricingError, SalesPricingError):
        return None
    return round(float(priced["totals"]["total"]), 2)


def compare_windows(
    windows: list[dict[str, Any]],
    options: list[dict[str, Any]],
    *,
    swaps: list[dict[str, Any]] | None = None,
    commercial: dict[str, Any],
    project_cost: float = 0.0,
    floor_extra: float = 0.0,
    province: str | None = None,
    allow_manager_override: bool = False,
    project: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Price the windows as designed, then with each option applied (never any cost or margin in the answer).

    `swaps`: one window made another way (`line_id` with a new `spec`), which an option can't say. Priced the same way
    and answered among the options.
    `project`: what the saved project already has (windows, doors, adders, tiers, selected_tier, province).
    """
    terms = {
        "commercial": commercial, "project_cost": project_cost, "floor_extra": floor_extra,
        "province": province, "allow_manager_override": allow_manager_override,
    }
    checker = _LineChecker()
    others = None
    if project and (project["windows"] or project["doors"] or project["adders"]) and commercial.get("agreed_customer_total") is None:
        quoted = quoted_tier(project["tiers"], project["selected_tier"])
        others = {
            **project,
            "windows": apply_tier_checked(project["windows"], quoted, checker)[0],
            "doors": tier_doors(project["doors"], quoted, project["tiers"], project["selected_tier"]),
        }

    def whole(lines: list[dict[str, Any]]) -> float | None:
        return _project_total(others, lines, commercial=commercial, allow_manager_override=allow_manager_override) if others else None

    priced_options = []
    for option in options:
        changed, report = apply_tier_checked(windows, option, checker)
        priced_options.append({
            "id": option.get("id"),
            **_price(changed, **terms),
            "project_total": whole(changed),
            # Windows that can't take part of it, or take it with a white interior, and why.
            "kept": report["kept"],
            "adjusted": report["adjusted"],
            "changed_line_ids": report["changed"],
            "energy": {str(line.get("id")): line_energy(line.get("spec") or {}) for line in changed},
        })
    for swap in swaps or []:
        report = _line_report(swap)
        if report["error"] or report["review"]:  # the book can't make it, or won't until someone checks it
            priced_options.append({"id": swap["id"], "error": report["error"] or " ".join(report["review"])})
            continue
        changed = [{**line, "spec": swap["spec"]} if line.get("id") == swap["line_id"] else line for line in windows]
        priced_options.append({"id": swap["id"], **_price(changed, **terms), "project_total": whole(changed), "changed_line_ids": [swap["line_id"]]})
    return {**_price(windows, **terms), "project_total": whole(windows), "lines": [_line_report(line) for line in windows], "options": priced_options}
