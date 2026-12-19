"""Phase 1 quote + similarity endpoints."""
from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from api.schemas.customer_estimates import CompareWindowsRequest, CompareWindowsResponse
from api.security import manager_authorized, manager_token_configured
from api.schemas.quote import (
    CostContext,
    DeterministicQuoteRequest,
    DeterministicQuoteResponse,
    QuoteLineInput,
    QuoteOutcomeRequest,
    QuoteOutcomeResponse,
    WindowSpec,
)
from db.models import CustomerEstimate, QuoteOutcome, QuoteRecord
from db.session import get_session
from services.similarity import find_similar
from services.windowcity.engine import (
    PriceBookReviewRequired,
    catalog_cost,
    catalog_payload,
    price_quote as price_windowcity_quote,
)
from services.windowcity.sales import (
    NegotiationLimitError,
    SalesPricingError,
    default_preset_id,
    list_presets,
    load_sales_config,
    profit_floor,
    sales_config_version,
)

router = APIRouter(prefix="/api", tags=["quote"])


@router.get("/quotes")
def list_deterministic_quotes(
    review_required: bool | None = None,
    limit: int = 50,
) -> list[dict]:
    """List immutable quote records for the manual-review queue."""
    limit = max(1, min(limit, 500))
    with get_session() as session:
        query = session.query(QuoteRecord).order_by(QuoteRecord.created_at.desc())
        if review_required is not None:
            query = query.filter(QuoteRecord.review_required == review_required)
        rows = query.limit(limit).all()
        return [
            {
                "id": str(row.id),
                "status": row.status,
                "price_book_version": row.price_book_version,
                "config_version": row.config_version,
                "currency": row.currency,
                "review_required": row.review_required,
                "warnings": row.result_json.get("warnings", []),
                "customer_total": row.result_json.get("totals", {}).get("customer_total"),
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "has_outcome": row.outcome is not None,
            }
            for row in rows
        ]


@router.get("/quotes/catalog")
def quote_catalog() -> dict:
    """Catalog metadata used by the guided deterministic quote builder."""
    return catalog_payload()


@router.get("/quotes/sales-presets")
def quote_sales_presets() -> dict:
    """Return active, manager-configured sales strategies for the quote form."""
    config = load_sales_config()
    return {
        "sales_config_version": sales_config_version(),
        "default_preset_id": default_preset_id(config),
        "project_profit_floor": profit_floor(config),
        "presets": list_presets(),
    }


def _customer_view(result: dict) -> dict:
    """Remove protected cost and profitability fields before customer delivery."""
    safe = copy.deepcopy(result)
    safe["presentation_mode"] = "customer"
    safe["internal_presentation"] = None
    if isinstance(safe.get("customer_presentation"), dict):
        safe["customer_presentation"]["preset_name"] = None

    totals = safe.get("totals", {})
    for key in (
        "list",
        "dealer_cost",
        "install",
        "markup",
        "base_sell_before_discount",
        "merchandise_sell_before_discount",
        "protected_install_sell",
        "minimum_floor_sell",
        "price_increase",
    ):
        totals[key] = None

    sales = safe.get("sales_pricing", {})
    # A negative discount is a price increase, which the customer never sees.
    if float(sales.get("negotiated_discount_percent") or 0) < 0:
        sales["negotiated_discount_percent"] = 0.0
    for key in (
        "preset_id",
        "preset_name",
        "preset_description",
        "strategy",
        "cost_basis",
        "profit_floor",
        "floor_applied",
        "sliding",
        "markup_percent",
        "minimum_markup_percent",
        "configured_max_discount_percent",
        "floor_derived_max_discount_percent",
        "maximum_allowed_discount_percent",
        "remaining_discount_percent",
        "dealer_cost",
        "install_cost",
        "base_merchandise_sell",
        "protected_install_sell",
        "minimum_floor_sell",
        "effective_markup_percent",
        "gross_margin_percent",
        "floor_status",
        "manager_override_reason",
        "override_applied",
        "price_increase_amount",
    ):
        sales[key] = None

    for line in safe.get("lines", []):
        line["components"] = []
        for key in (
            "list_each",
            "dealer_each",
            "install_each",
            "markup_each",
            "list_total",
            "dealer_total",
            "install_total",
            "base_sell_each",
            "merchandise_discount_each",
            "protected_install_sell_each",
        ):
            line[key] = None
    return safe


def _context_products(context: CostContext) -> dict:
    """The saved project's other products for a live preview (see CostContext)."""
    try:
        estimate_id = UUID(context.project_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid project id") from exc
    with get_session() as session:
        row = session.get(CustomerEstimate, estimate_id)
        if row is None or row.deleted_at is not None:
            raise HTTPException(status_code=404, detail="Customer estimate not found")
        carried = set(context.without_windows)
        windows = [line for line in row.windows or [] if str(line.get("id")) not in carried]
        return {
            "windows": [] if context.scope == "replace_windows" else windows,
            "doors": [] if context.scope == "replace_doors" else list(row.doors or []),
            "tiers": list(row.tiers or []),
            "selected_tier": row.selected_tier,
            "province": row.province,
            "adders": list(row.adders or []),
        }


def _context_scope(context: CostContext) -> dict:
    """Those products, as services/customer_estimates.py product_cost takes them."""
    return {key: value for key, value in _context_products(context).items() if key not in ("province", "adders")}


def project_context_cost(context: CostContext) -> float:
    """Cost of the saved project's other products, for a project-level margin."""
    from services.customer_estimates import CustomerEstimatePricingError, product_cost

    products = _context_scope(context)
    try:
        return product_cost(**products)
    except CustomerEstimatePricingError:
        # A saved line that needs review has no reliable cost; the preview
        # then prices on its own lines, as it does without a project.
        return 0.0


def project_context_lock_cost(context: CostContext) -> float:
    """Multipoint lock cost of the saved project's other doors (it raises the project floor)."""
    from services.customer_estimates import CustomerEstimatePricingError, product_lock_cost

    products = _context_products(context)
    try:
        return product_lock_cost(doors=products["doors"], tiers=products["tiers"], selected_tier=products["selected_tier"])
    except CustomerEstimatePricingError:
        return 0.0


@router.post("/quotes/price", response_model=DeterministicQuoteResponse)
def price_quote(
    body: DeterministicQuoteRequest,
    pricing_admin_token: str | None = Header(default=None, alias="X-Pricing-Admin-Token"),
    record: bool = True,
) -> DeterministicQuoteResponse:
    """Price a canonical Window City quote from the v18 price book.

    ``record=false`` is for live previews while a salesperson edits: the price
    is returned but no audit record is written for every keystroke.
    """
    if body.config_overrides:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "protected_price_book",
                "message": "Catalog, dealer-cost, and configuration overrides are not accepted from quote users.",
            },
        )

    commercial = body.commercial.model_dump()
    override_reason = commercial.get("manager_override_reason")
    if override_reason is not None and not str(override_reason).strip():
        raise HTTPException(status_code=422, detail="Manager override reason is required when supplied.")
    has_manager_override = bool(str(override_reason).strip()) if override_reason is not None else False
    if has_manager_override:
        if not manager_authorized(pricing_admin_token):
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "manager_authorization_required",
                    "message": "A manager/admin token is required for a floor override.",
                },
            )

    try:
        spec = {"defaults": body.defaults, "lines": [line.model_dump() for line in body.lines]}
        cost_basis = None
        floor_extra = 0.0
        if body.cost_context is not None:
            from services.doors.pricing import lock_floor_extra

            cost_basis = catalog_cost(spec) + project_context_cost(body.cost_context)
            floor_extra = lock_floor_extra(project_context_lock_cost(body.cost_context))
        result = price_windowcity_quote(
            spec,
            commercial=commercial,
            allow_manager_override=has_manager_override,
            cost_basis=cost_basis,
            floor_extra=floor_extra,
        )
    except PriceBookReviewRequired as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "review_required", "review_required": True, "reasons": exc.reasons},
        ) from exc
    except NegotiationLimitError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "negotiation_limit", "message": str(exc), **exc.details},
        ) from exc
    except SalesPricingError as exc:
        raise HTTPException(status_code=422, detail={"code": "sales_pricing", "message": str(exc)}) from exc

    quote_id = uuid4()
    result["quote_id"] = str(quote_id) if record else None
    if not record:
        public_result = _customer_view(result) if body.commercial.presentation_mode == "customer" else result
        return DeterministicQuoteResponse(**public_result)
    with get_session() as session:
        session.add(
            QuoteRecord(
                id=quote_id,
                status=result["status"],
                price_book_version=result["price_book_version"],
                config_version=result["config_version"],
                currency=result["currency"],
                review_required=result["review_required"],
                input_spec=body.model_dump(),
                result_json=result,
            )
        )
    public_result = _customer_view(result) if body.commercial.presentation_mode == "customer" else result
    return DeterministicQuoteResponse(**public_result)


@router.post("/quotes/insights")
def quote_line_insights(body: QuoteLineInput) -> dict:
    """One window or door on the dealer cost: price breaks just below its size, what
    every other glass and colour would cost, and its energy rating.

    Internal only (dealer cost): the quote builder's price check, never a customer screen.
    """
    from services.windowcity.insights import line_insights

    return line_insights(body.model_dump(mode="json"))


@router.get("/quotes/usual-setup")
def quote_usual_setup() -> dict:
    """What a new window starts as: the frame line, colours, glass and trim quoted most on past estimates
    (services/usual_setup.py), or the Good house package when there are too few on file. No prices."""
    from services.usual_setup import usual_setup

    try:
        with get_session() as session:
            return usual_setup(session)
    except Exception:  # no database here: start from the house default
        return usual_setup(None)


class FitRequest(BaseModel):
    """One window to steer (``spec``), or many to check at once (``lines``, e.g. every measure-sheet row)."""

    spec: Optional[QuoteLineInput] = None
    lines: Optional[list[QuoteLineInput]] = Field(default=None, max_length=200)
    detail: Literal["full", "status"] = "full"


@router.post("/quotes/fit")
def quote_fit(body: FitRequest) -> dict:
    """Does it fit? For one window: whether it is made as it is, every other window type, glass and
    house package for the same opening, fixes for what doesn't fit, and ENERGY STAR on each.

    Graded by pricing each choice, so the screens can't offer what the quote then refuses. No costs:
    the customer walkthrough uses it too.
    """
    from services.window_fit import fit, fit_many

    if body.spec is not None:
        return fit(body.spec.model_dump(mode="json"), detail=body.detail)
    if body.lines:
        return {"lines": fit_many([line.model_dump(mode="json") for line in body.lines],
                                  detail="status" if body.detail == "full" and len(body.lines) > 1 else body.detail)}
    raise HTTPException(status_code=422, detail="Send a window as spec, or windows as lines.")


@router.post("/quotes/compare-windows", response_model=CompareWindowsResponse)
def compare_window_looks(
    body: CompareWindowsRequest,
    pricing_admin_token: str | None = Header(default=None, alias="X-Pricing-Admin-Token"),
) -> CompareWindowsResponse:
    """Price a house of windows and what each other look would cost: the window designer's live prices.

    Never recorded, and never any cost or margin: the customer is looking at this screen.
    """
    from services.window_compare import compare_windows

    commercial = body.commercial.model_dump()
    reason = str(commercial.get("manager_override_reason") or "").strip()
    project_cost = floor_extra = 0.0
    project = None
    if body.cost_context is not None:
        from services.doors.pricing import lock_floor_extra

        project_cost = project_context_cost(body.cost_context)
        floor_extra = lock_floor_extra(project_context_lock_cost(body.cost_context))
        project = _context_products(body.cost_context)
    return CompareWindowsResponse(**compare_windows(
        [window.model_dump(mode="json") for window in body.windows],
        [option.model_dump(mode="json") for option in body.options],
        swaps=[swap.model_dump(mode="json") for swap in body.swaps],
        commercial=commercial,
        project_cost=project_cost,
        floor_extra=floor_extra,
        province=project["province"] if project else None,
        project=project,
        # As the estimate allows it (customer_estimates._require_manager_override), but never asking for a token here.
        allow_manager_override=not manager_token_configured() or (bool(reason) and manager_authorized(pricing_admin_token)),
    ))


@router.post("/quotes/{quote_id}/outcome", response_model=QuoteOutcomeResponse)
def record_quote_outcome(quote_id: str, body: QuoteOutcomeRequest) -> QuoteOutcomeResponse:
    """Record the approved/actual amounts without altering the original quote."""
    try:
        qid = UUID(quote_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid quote id") from exc

    source_estimate_id = None
    if body.source_estimate_id:
        try:
            source_estimate_id = UUID(body.source_estimate_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid source estimate id") from exc

    recorded_at = datetime.now(timezone.utc)
    outcome_id = uuid4()
    with get_session() as session:
        quote_record = session.get(QuoteRecord, qid)
        if quote_record is None:
            raise HTTPException(status_code=404, detail="Quote not found")
        if quote_record.outcome is not None:
            raise HTTPException(status_code=409, detail="Quote already has an outcome")
        session.add(
            QuoteOutcome(
                id=outcome_id,
                quote_id=qid,
                actual_total=body.actual_total,
                actual_material=body.actual_material,
                actual_install=body.actual_install,
                actual_sell=body.actual_sell,
                actual_hst=body.actual_hst,
                source_estimate_id=source_estimate_id,
                notes=body.notes,
                recorded_at=recorded_at,
            )
        )
    return QuoteOutcomeResponse(
        quote_id=quote_id,
        outcome_id=str(outcome_id),
        actual_total=body.actual_total,
        recorded_at=recorded_at.isoformat(),
    )


@router.get("/quotes/{quote_id}")
def get_deterministic_quote(quote_id: str) -> dict:
    """Retrieve the original input/result audit record."""
    try:
        qid = UUID(quote_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid quote id") from exc
    with get_session() as session:
        row = session.get(QuoteRecord, qid)
        if row is None:
            raise HTTPException(status_code=404, detail="Quote not found")
        return {
            "id": str(row.id),
            "input_spec": row.input_spec,
            "result": row.result_json,
            "created_at": row.created_at.isoformat() if row.created_at else None,
            "outcome": (
                {
                    "id": str(row.outcome.id),
                    "actual_total": float(row.outcome.actual_total),
                    "actual_material": float(row.outcome.actual_material) if row.outcome.actual_material is not None else None,
                    "actual_install": float(row.outcome.actual_install) if row.outcome.actual_install is not None else None,
                    "actual_sell": float(row.outcome.actual_sell) if row.outcome.actual_sell is not None else None,
                    "actual_hst": float(row.outcome.actual_hst) if row.outcome.actual_hst is not None else None,
                    "notes": row.outcome.notes,
                    "recorded_at": row.outcome.recorded_at.isoformat() if row.outcome.recorded_at else None,
                }
                if row.outcome
                else None
            ),
        }


@router.post("/similar")
def similar_windows(spec: WindowSpec, top_k: int = 12) -> dict:
    with get_session() as session:
        return find_similar(session, spec.model_dump(), top_k=top_k)
