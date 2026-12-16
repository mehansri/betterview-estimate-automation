"""Contracts for saved, combined customer estimates."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal, Optional
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_serializer

from api.schemas.doors import DoorOpeningSpec
from api.schemas.quote import CommercialSettings, CostContext, QuoteLineInput
from services.payment_schedule import normalize as normalize_payment_schedule


class PaymentMilestone(BaseModel):
    """One payment: when it is due and its share of the estimate total."""

    trigger: Literal["deposit", "delivery", "completion"]
    percentage: float = Field(gt=0, le=100)


EstimateStatus = Literal["draft", "priced", "finalized", "sent", "viewed", "accepted", "lost"]
# Once finalized, an estimate is a customer document: edits go into a revision.
LOCKED_STATUSES = {"finalized", "sent", "viewed", "accepted", "lost"}


def _today() -> date:
    return date.today()


def _valid_until() -> date:
    return date.today() + timedelta(days=30)


WindowOperation = Literal[
    "fixed", "casement", "awning", "single_slider", "double_slider", "single_hung", "double_hung"
]
WindowHanding = Literal["left", "right", "top"]
WindowElevation = Literal["front", "right", "left", "back", "other"]


class WindowSection(BaseModel):
    """One lite of a window, left to right as viewed from outside."""

    operation: WindowOperation
    # casement: hinge side; awning: "top"; single slider: operating sash side.
    handing: Optional[WindowHanding] = None


class WindowScreen(BaseModel):
    frame_colour: Optional[str] = None
    mesh_colour: Optional[str] = None


class WindowDetails(BaseModel):
    """Order-checklist details that do not affect the price.

    Kept outside ``spec`` on purpose: the pricing engine turns screen/hardware
    keys inside a spec into review items, and the pricing hash only covers
    ``id`` + ``spec``.
    """

    model_config = ConfigDict(extra="allow")

    tag: Optional[str] = None
    elevation: Optional[WindowElevation] = None
    # One entry per lite, in the same order as spec.lites (one entry for a
    # single window).
    sections: Optional[list[WindowSection]] = None
    # None means no screen.
    screen: Optional[WindowScreen] = None
    hardware: Optional[str] = None
    spacer: Optional[str] = None
    jamb_finish: Optional[str] = None
    notes: Optional[str] = None


class CustomerWindowLine(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    location: str = ""
    description: str = ""
    spec: QuoteLineInput
    # Presentation-only order details; never sent to the pricing engine.
    details: Optional[WindowDetails] = None


class CustomerDoorOpening(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    location: str = ""
    description: str = ""
    spec: DoorOpeningSpec


class EstimateAdder(BaseModel):
    """A job item on an estimate: a catalog adder or a one-off custom item."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    adder_id: Optional[str] = None
    custom: bool = False
    name: str = ""
    cost: float = Field(default=0.0, ge=0)
    price: float = Field(default=0.0, ge=0)
    # None = automatic quantity from the adder's unit (per window, per job...)
    qty: Optional[float] = Field(default=None, ge=0)
    note: str = ""


class TierOverrides(BaseModel):
    # Collection (layout series): classic, classic_400, heritage, heritage_maximum.
    series: Optional[str] = None
    glazing: dict[str, Any] = Field(default_factory=dict)
    colour_ext: Optional[str] = None
    colour_int: Optional[str] = None
    # Grilles for every section (services/windowcity/grilles.py with_grilles): {"style", "colour", "fit": true} fits the
    # squares to each one, {} takes them off, None leaves them as quoted.
    grilles: Optional[dict[str, Any]] = None

    @model_serializer(mode="wrap")
    def _without_unset_grilles(self, handler):
        """Options saved before grilles could change keep the same stored form (and pricing hash)."""
        data = handler(self)
        if data.get("grilles") is None:
            data.pop("grilles", None)
        return data


class TierLineGroup(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    line_ids: list[str] = Field(default_factory=list)
    overrides: TierOverrides = Field(default_factory=TierOverrides)


class EstimateTier(BaseModel):
    """A Good / Better / Best option: the same scope with product upgrades."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    name: str = "Option"
    description: str = ""
    window_overrides: TierOverrides = Field(default_factory=TierOverrides)
    # Windows picked out of the option: each group's lines take its overrides
    # instead of window_overrides (e.g. Heritage at the front, Classic elsewhere).
    line_groups: list[TierLineGroup] = Field(default_factory=list)
    # Doors offered as options: the door openings this option includes (the
    # customer picks one option). None = every door on the estimate, or the main
    # price's door when other options name theirs.
    door_ids: Optional[list[str]] = None


class CompareWindow(BaseModel):
    """One window being designed: its line as the estimate would hold it."""

    id: str
    location: str = ""
    spec: QuoteLineInput


class CompareSwap(BaseModel):
    """One of the windows made another way (a slider where the casement is), the rest as designed."""

    id: str
    line_id: str
    spec: QuoteLineInput


class CompareWindowsRequest(BaseModel):
    """The windows as designed, and the whole-house looks to price beside them (see services/window_compare.py)."""

    windows: list[CompareWindow] = Field(min_length=1, max_length=60)
    options: list[EstimateTier] = Field(default_factory=list, max_length=40)
    swaps: list[CompareSwap] = Field(default_factory=list, max_length=20)
    commercial: CommercialSettings = Field(default_factory=CommercialSettings)
    cost_context: Optional[CostContext] = None


class CompareLine(BaseModel):
    id: str
    # Why the price book can't make it, what needs review before finalizing, and what is only advice.
    error: Optional[str] = None
    review: list[str] = Field(default_factory=list)
    advice: list[str] = Field(default_factory=list)
    energy: str = ""


class ComparePrice(BaseModel):
    subtotal: Optional[float] = None
    hst: Optional[float] = None
    total: Optional[float] = None
    # The whole estimate's total with these windows on it, when the project already has other products.
    project_total: Optional[float] = None
    error: Optional[str] = None


class CompareOption(ComparePrice):
    id: str
    kept: list[dict[str, Any]] = Field(default_factory=list)
    adjusted: list[dict[str, Any]] = Field(default_factory=list)
    changed_line_ids: list[str] = Field(default_factory=list)
    energy: dict[str, str] = Field(default_factory=dict)


class CompareWindowsResponse(ComparePrice):
    lines: list[CompareLine]
    options: list[CompareOption] = Field(default_factory=list)


class CustomerEstimateDraft(BaseModel):
    customer_name: str = ""
    company_name: str = ""
    email: str = ""
    phone: str = ""
    project_name: str = ""
    project_address: str = ""
    salesperson: str = ""
    estimate_date: date = Field(default_factory=_today)
    valid_until: date = Field(default_factory=_valid_until)
    description: str = ""
    # Printed on the customer estimate.
    notes: str = ""
    # Staff only: never on the customer document or portal. An update that
    # leaves it out keeps the existing memo.
    internal_memo: str = Field(default="", max_length=5000)
    terms: str = (
        "This estimate is based on the information available at the time of quoting. "
        "Final measurements, site conditions, product availability, and installation details "
        "will be confirmed before ordering."
    )
    # Terms of payment for this estimate only, one item per line; empty uses the
    # company default. An update that leaves it out keeps the existing terms.
    payment_terms: str = Field(default="", max_length=2000)
    # This estimate's payment schedule; null uses the company default. An update
    # that leaves it out keeps the existing schedule.
    payment_schedule: Optional[list[PaymentMilestone]] = None

    @field_validator("payment_schedule")
    @classmethod
    def _complete_schedule(cls, value: Optional[list[PaymentMilestone]]) -> Optional[list[PaymentMilestone]]:
        if value is not None:
            normalize_payment_schedule([entry.model_dump() for entry in value])
        return value
    windows: list[CustomerWindowLine] = Field(default_factory=list)
    doors: list[CustomerDoorOpening] = Field(default_factory=list)
    commercial: CommercialSettings = Field(default_factory=CommercialSettings)
    province: str = "ON"
    adders: list[EstimateAdder] = Field(default_factory=list)
    tiers: list[EstimateTier] = Field(default_factory=list)
    selected_tier: Optional[str] = None
    follow_up_on: Optional[date] = None
    # Set by the CRM when it starts a project from an opportunity. An update
    # that leaves them out keeps the existing link.
    crm_opportunity_id: Optional[str] = Field(default=None, max_length=64)
    crm_contact_id: Optional[str] = Field(default=None, max_length=64)
    # Openings copied from a same-model home (services/home_models.py) and
    # not yet confirmed by a site measure. An update that leaves them out
    # keeps the existing values.
    is_preliminary: bool = False
    home_model_id: Optional[str] = Field(default=None, max_length=64)


class CustomerEstimateLineAppend(BaseModel):
    """Product lines generated by a quote builder and assigned to a project."""

    windows: list[CustomerWindowLine] = Field(default_factory=list)
    doors: list[CustomerDoorOpening] = Field(default_factory=list)
    commercial: Optional[CommercialSettings] = None


class CustomerEstimateResponse(CustomerEstimateDraft):
    id: str
    estimate_number: Optional[str] = None
    status: EstimateStatus
    pricing: Optional[dict[str, Any]] = None
    pricing_hash: Optional[str] = None
    created_at: str
    updated_at: str
    finalized_at: Optional[str] = None
    sent_at: Optional[str] = None
    viewed_at: Optional[str] = None
    accepted_at: Optional[str] = None
    acceptance: Optional[dict[str, Any]] = None
    lost_at: Optional[str] = None
    lost_reason: Optional[str] = None
    public_token: Optional[str] = None
    revision_of: Optional[str] = None
    revision_number: int = 1
    deleted_at: Optional[str] = None
    # Standing customer-document copy: GST/HST number, general notes, payment
    # terms and product features (services/estimate_documents.document_copy).
    document: Optional[dict[str, Any]] = None


class CustomerEstimateSummary(BaseModel):
    id: str
    estimate_number: Optional[str] = None
    status: EstimateStatus
    customer_name: str = ""
    company_name: str = ""
    project_name: str = ""
    salesperson: str = ""
    total: Optional[float] = None
    margin_percent: Optional[float] = None
    updated_at: str
    finalized_at: Optional[str] = None
    sent_at: Optional[str] = None
    follow_up_on: Optional[date] = None
    revision_number: int = 1
    deleted_at: Optional[str] = None
    crm_opportunity_id: Optional[str] = None
    is_preliminary: bool = False


class CrmLinkRequest(BaseModel):
    """The CRM opportunity/contact a project belongs to, set when the CRM adds its customer."""

    crm_opportunity_id: str = Field(min_length=1, max_length=64)
    crm_contact_id: Optional[str] = Field(default=None, max_length=64)


class SendEstimateRequest(BaseModel):
    to: str = ""
    cc: str = ""
    message: str = ""
    # The app's public origin, used to build the customer's link.
    portal_base_url: str = ""


class LostRequest(BaseModel):
    reason: str = Field(min_length=1)


class ApplyVariationRequest(BaseModel):
    tier_id: str = Field(min_length=1)


class KeptChange(BaseModel):
    line_id: Optional[str] = None
    location: str = ""
    change: str
    reason: str


class ApplyVariationResponse(BaseModel):
    """The estimate with a variation written into its window lines."""

    estimate: "CustomerEstimateResponse"
    applied_lines: int
    kept_as_quoted: list[KeptChange] = Field(default_factory=list)
    # Changed with an adjustment so the window could take it (white interior).
    adjusted: list[KeptChange] = Field(default_factory=list)


class FollowUpRequest(BaseModel):
    follow_up_on: Optional[date] = None
    note: str = ""


class AcceptEstimateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    signature: str = Field(min_length=20, max_length=400_000)
    tier_id: Optional[str] = None
    accepted_terms: bool

