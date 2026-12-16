"""One price for the door being designed, and what each other choice would cost instead.

The door designer (frontend/components/DoorWalkthrough.tsx) shows the exact price of the door on screen and, beside every
material, size, style, colour, glass and handle, what picking it would change. Each alternative is a whole door, priced
on the saved project by the estimate's own pricing (customer_estimates._price_scope), so the figure shown while
designing is the one the estimate gets.

A door shares the project's margin with everything else on it, so a dearer door can make the rest a little cheaper.
`project_total` is the whole estimate with this door on it: what a choice really adds is the difference between two
project totals.
"""
from __future__ import annotations

from typing import Any

from services import business_settings
from services.customer_estimates import (
    CustomerEstimatePricingError,
    _LineChecker,
    _money,
    _price_scope,
    apply_tier_checked,
    quoted_tier,
    tier_doors,
)
from services.doors.pricing import DoorLookupError, DoorValidationError, quote_project
from services.windowcity.sales import SalesPricingError

DOOR_ID = "designed-door"
EMPTY_PROJECT: dict[str, Any] = {"windows": [], "doors": [], "adders": [], "tiers": [], "selected_tier": None, "province": None}


def _others(project: dict[str, Any], with_door_ids: list[str] | None) -> dict[str, Any]:
    """The project's other products beside this door.

    One design is bought with the rest, so it is priced with the estimate as quoted. Designs that will be options name
    the saved doors every option keeps (`with_door_ids`): those doors and the windows as quoted without an option.
    """
    if with_door_ids is not None:
        wanted = {str(door_id) for door_id in with_door_ids}
        return {"windows": project["windows"], "doors": [door for door in project["doors"] if str(door.get("id")) in wanted]}
    quoted = quoted_tier(project["tiers"], project["selected_tier"])
    return {
        "windows": apply_tier_checked(project["windows"], quoted, _LineChecker())[0] if project["windows"] else [],
        "doors": tier_doors(project["doors"], quoted, project["tiers"], project["selected_tier"]),
    }


def _alone(spec: dict[str, Any], *, commercial: dict[str, Any], province: str | None, allow_manager_override: bool) -> dict[str, Any]:
    """The door priced by itself: when something else on the project can't be priced, or why the door can't be."""
    try:
        quote = quote_project([spec], commercial=commercial, allow_manager_override=allow_manager_override)
    except (DoorLookupError, DoorValidationError, SalesPricingError) as exc:
        return {"error": str(exc), "subtotal": None, "hst": None, "total": None, "project_total": None}
    subtotal = _money(quote["totals"]["sell"])
    tax = _money(sum(float(line["amount"]) for line in business_settings.tax_lines(province, subtotal)))
    return {"error": None, "subtotal": subtotal, "hst": tax, "total": _money(subtotal + tax), "project_total": None}


def compare_doors(
    door: dict[str, Any],
    options: list[dict[str, Any]],
    *,
    commercial: dict[str, Any],
    project: dict[str, Any] | None = None,
    with_door_ids: list[str] | None = None,
    allow_manager_override: bool = False,
) -> dict[str, Any]:
    """Price the door as designed, then each option (`{"id", "spec"}`, a whole door). Never any cost or margin.

    `project`: what the saved project already has (windows, doors, adders, tiers, selected_tier, province).
    """
    project = project or EMPTY_PROJECT
    others = _others(project, with_door_ids)
    # With an agreed price for the whole job, a door's change is absorbed elsewhere: only its own price is shown.
    agreed = commercial.get("agreed_customer_total") is not None

    def price(spec: dict[str, Any]) -> dict[str, Any]:
        try:
            priced = _price_scope(
                windows=others["windows"],
                doors=[*others["doors"], {"id": DOOR_ID, "spec": spec}],
                commercial=commercial,
                adders=project["adders"],
                province=project["province"],
                allow_manager_override=allow_manager_override,
            )
        except CustomerEstimatePricingError:
            return _alone(spec, commercial=commercial, province=project["province"], allow_manager_override=allow_manager_override)
        opening = next(item for item in priced["sections"]["doors"]["openings"] if item["id"] == DOOR_ID)
        return {
            "error": None,
            "subtotal": _money(opening["subtotal"]),
            "hst": _money(opening["hst"]),
            "total": _money(opening["total"]),
            "project_total": None if agreed else _money(priced["totals"]["total"]),
        }

    return {**price(door), "options": [{"id": option["id"], **price(option["spec"])} for option in options]}
