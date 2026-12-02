"""Customer-safe presentation helpers for Palma door quotes."""

from __future__ import annotations

from typing import Any

from services.descriptions import door_description
from services.doors.handles import door_handle
from services.doors.pipeline import door_drawing, pipeline_scope, pipeline_spec_lines, pipeline_summary


def _money(value: Any) -> float:
    return round(float(value or 0), 2)


def _allocate(total: float, weights: list[float]) -> list[float]:
    """Split ``total`` by ``weights`` to the cent; the last share takes the rounding."""
    whole = sum(weights)
    shares: list[float] = []
    remaining = _money(total)
    for index, weight in enumerate(weights):
        share = remaining if index == len(weights) - 1 else _money(total * weight / whole) if whole > 0 else 0.0
        shares.append(share)
        remaining = _money(remaining - share)
    return shares


def _lock_line_totals(opening: dict[str, Any], merchandise: float, bases: list[float]) -> list[float] | None:
    """Component totals with the multipoint handle at exactly what it adds to the job.

    The other components share the rest by cost, so they read as they would with
    double-bore prep and the handle matches the optional add-on price. None when
    the door has no priced multipoint handle.
    """
    items = opening.get("line_items") or []
    options = opening.get("lock_options") or {}
    flags = [bool(item.get("lock_upgrade")) for item in items]
    if not any(flags) or options.get("base_sell") is None:
        return None
    lock_add = _money(_money(opening.get("sell")) - _money(options["base_sell"]))
    rest = _money(merchandise - lock_add)
    if lock_add <= 0 or rest <= 0:
        return None
    lock_shares = iter(_allocate(lock_add, [base for base, flag in zip(bases, flags) if flag]))
    other_shares = iter(_allocate(rest, [base for base, flag in zip(bases, flags) if not flag]))
    return [next(lock_shares) if flag else next(other_shares) for flag in flags]


def _builder_description(text: str, pipe: dict[str, Any]) -> bool:
    """The door builder saves its own summary as the description ("Opening 1 - Fiberglass -
    42" x 6'8" - ..."); the breakdown already says all of it. One the rep wrote stays."""
    head = " - ".join(pipeline_summary(pipe)[:3])
    return bool(head) and head.casefold() in text.casefold()


def customer_door_openings(
    project_openings: list[dict[str, Any]],
    quote_openings: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Customer lines for each door: components at their price before the offer
    discount, so they add up to the original subtotal, and installation at its
    own price (it is never discounted)."""

    customer_openings: list[dict[str, Any]] = []
    for index, opening in enumerate(quote_openings):
        project_opening = project_openings[index] if index < len(project_openings) else {}
        sell = _money(opening.get("sell"))
        base_sell = _money(opening.get("base_sell") or sell)
        discount = float(opening.get("discount") or 0)
        bases = [_money(item.get("list")) * discount for item in (opening.get("line_items") or [])]
        descriptions = [
            str(item.get("customer_description") or item.get("description") or "Door component")
            for item in (opening.get("line_items") or [])
        ]
        descriptions.append("Professional installation")
        quantities = [int(item.get("qty") or 1) for item in (opening.get("line_items") or [])] + [1]
        if opening.get("install_sell") is not None:
            install = _money(opening["install_sell"])
            totals = _allocate(base_sell - install, bases) + [install] if bases else [base_sell]
            lock_totals = _lock_line_totals(opening, base_sell - install, bases)
            if lock_totals:
                totals = lock_totals + [install]
        else:
            # Quotes priced before the installation price was kept: spread the sell by cost.
            totals = _allocate(base_sell, bases + [_money(opening.get("install"))])

        customer_items: list[dict[str, Any]] = []
        for line_total, description, qty in zip(totals, descriptions, quantities):
            customer_items.append(
                {
                    "description": description,
                    "qty": qty,
                    "unit_price": _money(line_total / qty),
                    "line_total": line_total,
                }
            )

        pipe = (project_opening.get("spec") or {}).get("pipeline")
        details = pipeline_spec_lines(pipe)
        custom = str(project_opening.get("description") or "").strip()
        if details and custom and not _builder_description(custom, pipe):
            details.insert(0, custom)
        customer_openings.append(
            {
                "id": str(project_opening.get("id") or index + 1),
                "location": project_opening.get("location") or "",
                "label": door_description(project_opening, opening) or "Door opening",
                # "To supply and install: ..." and the labelled spec lines, as on the QuickBooks door estimates.
                "scope": pipeline_scope(pipe),
                "details": details,
                "drawing": door_drawing(project_opening.get("spec")),
                # The multipoint handle chosen, shown with Palma's photo (services/doors/handles.py).
                "handle": door_handle(pipe),
                "material": opening.get("material"),
                "finish_label": opening.get("finish_label"),
                "items": customer_items,
                "subtotal": sell,
                # What the items add up to, before the offer discount.
                "base_subtotal": base_sell,
                "hst": _money(opening.get("hst")),
                "total": _money(opening.get("customer_total")),
            }
        )
    return customer_openings


def customer_door_presentation(quote: dict[str, Any], specs: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Return only customer-safe fields from a raw Palma project quote."""

    specs = specs or []
    openings = customer_door_openings(
        [
            {"id": str(index + 1), "spec": specs[index] if index < len(specs) else None}
            for index, _ in enumerate(quote.get("openings") or [])
        ],
        quote.get("openings") or [],
    )
    totals = quote.get("totals") or {}
    return {
        "openings": openings,
        "subtotal": _money(totals.get("sell")),
        "hst": _money(totals.get("hst")),
        "total": _money(totals.get("customer_total")),
        "currency": "CAD",
    }
