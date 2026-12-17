"""Catalog and quote endpoints for Palma Door pricing."""

from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException

from api.schemas.doors import CompareDoorsRequest, CompareDoorsResponse, DoorProjectQuote, DoorQuoteRequest
from api.security import manager_authorized, manager_token_configured
from services.doors.catalog import catalog_payload
from services.doors.presentation import customer_door_presentation
from services.doors.pricing import DoorLookupError, DoorValidationError, load_config, project_cost, quote_project
from services.windowcity.sales import NegotiationLimitError, SalesPricingError


router = APIRouter(prefix="/api/doors", tags=["doors"])


@router.get("/catalog")
def door_catalog() -> dict:
    return catalog_payload(load_config())


@router.post("/quote", response_model=DoorProjectQuote)
def door_quote(
    body: DoorQuoteRequest,
    pricing_admin_token: str | None = Header(default=None, alias="X-Pricing-Admin-Token"),
) -> DoorProjectQuote:
    specs = [opening.model_dump() for opening in body.openings]
    commercial = body.commercial.model_dump()
    # A discount over the limit prices only with a manager approval reason,
    # the same rule as window quotes (the token is needed only while it is on).
    override_reason = commercial.get("manager_override_reason")
    if override_reason is not None and not str(override_reason).strip():
        raise HTTPException(status_code=422, detail="Manager override reason is required when supplied.")
    has_manager_override = bool(str(override_reason).strip()) if override_reason is not None else False
    if has_manager_override and not manager_authorized(pricing_admin_token):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "manager_authorization_required",
                "message": "A manager/admin token is required for a floor override.",
            },
        )
    try:
        cost_basis = None
        other_lock_cost = 0.0
        if body.cost_context is not None:
            from api.routes.quote import project_context_cost, project_context_lock_cost

            cost_basis = project_cost(specs) + project_context_cost(body.cost_context)
            other_lock_cost = project_context_lock_cost(body.cost_context)
        result = quote_project(
            specs, commercial=commercial, allow_manager_override=has_manager_override, cost_basis=cost_basis,
            other_lock_cost=other_lock_cost,
        )
    except NegotiationLimitError as exc:
        # The page needs the real limit to ask for (or auto-send) an approval reason.
        raise HTTPException(
            status_code=422,
            detail={"code": "negotiation_limit", "message": str(exc), **exc.details},
        ) from exc
    except (DoorLookupError, DoorValidationError, SalesPricingError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    result["customer_presentation"] = customer_door_presentation(result, specs)
    return DoorProjectQuote(**result)


@router.post("/compare", response_model=CompareDoorsResponse)
def compare_door_choices(
    body: CompareDoorsRequest,
    pricing_admin_token: str | None = Header(default=None, alias="X-Pricing-Admin-Token"),
) -> CompareDoorsResponse:
    """Price the door being designed and what each other choice would cost: the door designer's live prices.

    Never recorded, and never any cost or margin: the customer is looking at this screen.
    """
    from services.door_compare import compare_doors

    commercial = body.commercial.model_dump()
    reason = str(commercial.get("manager_override_reason") or "").strip()
    project = None
    if body.project_id:
        from api.routes.quote import _context_products
        from api.schemas.quote import CostContext

        project = _context_products(CostContext(project_id=body.project_id))
        if body.without_door_id:
            project["doors"] = [door for door in project["doors"] if str(door.get("id")) != body.without_door_id]
    return CompareDoorsResponse(**compare_doors(
        body.door.model_dump(),
        [{"id": option.id, "spec": option.spec.model_dump()} for option in body.options],
        commercial=commercial,
        project=project,
        with_door_ids=body.with_door_ids,
        # As the estimate allows it (customer_estimates._require_manager_override), but never asking for a token here.
        allow_manager_override=not manager_token_configured() or (bool(reason) and manager_authorized(pricing_admin_token)),
    ))
