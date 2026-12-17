"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CustomerEstimate,
  CustomerEstimateDraft,
  CommercialSettings,
  EstimateAdder,
  EstimateTier,
  MAX_PRICE_INCREASE_PERCENT,
  SavedTemplate,
  TaxRateEntry,
  createCustomerEstimate,
  applyEstimateVariation,
  createTemplate,
  duplicateCustomerEstimate,
  estimatePdfUrl,
  fetchBusinessSettings,
  fetchCustomerEstimate,
  fetchTemplates,
  finalizeCustomerEstimate,
  isLockedStatus,
  priceCustomerEstimate,
  reviseCustomerEstimate,
  updateCustomerEstimate,
} from "@/lib/api";
import EstimateDocument from "@/components/EstimateDocument";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import EstimateLifecycle from "@/components/estimate/EstimateLifecycle";
import JobItemsCard from "@/components/estimate/JobItemsCard";
import OptionTiersCard from "@/components/estimate/OptionTiersCard";
import PhotosCard from "@/components/estimate/PhotosCard";
import SameModelCard from "@/components/estimate/SameModelCard";
import PaymentSchedulePicker from "@/components/estimate/PaymentSchedulePicker";
import { PAYMENT_SCHEDULE_PRESETS, scheduleProblem } from "@/lib/paymentSchedule";
import OrderChecklistImport from "@/components/estimate/OrderChecklistImport";
import ProfitPanel from "@/components/estimate/ProfitPanel";
import {
  LivePreview,
  PROJECT_STEPS,
  ProductCard,
  ReadyChecklist,
  StepTabs,
  doorThumbs,
  quietAction,
  stepFromHash,
  windowThumbs,
  type CheckItem,
  type ProjectStep,
} from "@/components/estimate/ProjectSteps";
import { estimateToDraft, newEstimateLineId } from "@/lib/quoteHandoff";
import { overrideReasonFor, useViewMode } from "@/lib/viewMode";

/** Better View CRM origin; "Send to CRM" is hidden when unset. */
const CRM_URL = (process.env.NEXT_PUBLIC_CRM_URL || "").trim().replace(/\/+$/, "");

/** The date here, not in UTC: an estimate written in the evening is still today's. */
function isoDate(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

function today() {
  return isoDate(new Date());
}

function plusDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

function money(value: number | undefined | null, currency = "CAD") {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(value || 0);
}

function blankEstimate(): CustomerEstimate {
  return {
    id: "",
    estimate_number: null,
    status: "draft",
    customer_name: "",
    company_name: "",
    email: "",
    phone: "",
    project_name: "",
    project_address: "",
    salesperson: "",
    estimate_date: today(),
    valid_until: plusDays(30),
    description: "",
    notes: "",
    internal_memo: "",
    payment_terms: "",
    terms: "This estimate is based on the information available at the time of quoting. Final measurements, site conditions, product availability, and installation details will be confirmed before ordering.",
    windows: [],
    doors: [],
    // New projects start on the sliding-margin preset (sales_config default).
    commercial: { preset_id: "sliding", negotiated_discount_percent: 0, agreed_customer_total: null, presentation_mode: "internal" },
    province: "ON",
    adders: [],
    tiers: [],
    selected_tier: null,
    follow_up_on: null,
    is_preliminary: false,
    home_model_id: null,
    pricing: null,
    pricing_hash: null,
    created_at: "",
    updated_at: "",
    finalized_at: null,
  };
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={`project-field ${className}`}><span>{label}</span>{children}</label>;
}

type EstimatePackage = Pick<CustomerEstimateDraft, "windows" | "doors" | "adders" | "tiers"> & { preset_id?: string };

function numberValue(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

type AgreedTotalBasis = {
  baseTotal: number;
  minimumFloorTotal: number;
  minimumAuthorizedTotal: number;
  minimumNonDiscountableTotal: number;
  baseMerchandise: number;
  protectedInstall: number;
  fixedTotal: number;
  hstRate: number;
  maxDiscountPercent: number;
};

type AgreedTotalOffer = AgreedTotalBasis & {
  target: number;
  /** Off the window product; below zero the agreed total raises it. */
  discountPercent: number;
  discountAmount: number;
  increaseAmount: number;
  aboveBase: boolean;
  aboveIncreaseLimit: boolean;
  belowHardMinimum: boolean;
  underAuthorizedFloor: boolean;
  error?: string;
};

function getAgreedTotalBasis(pricing: CustomerEstimate["pricing"]): AgreedTotalBasis | null {
  if (!pricing) return null;

  const windowQuote = pricing.window_quote as unknown as Record<string, unknown> | null | undefined;
  const salesPricing = windowQuote && typeof windowQuote.sales_pricing === "object" && windowQuote.sales_pricing ? windowQuote.sales_pricing as Record<string, unknown> : {};
  const doorQuote = pricing.door_quote && typeof pricing.door_quote === "object" ? pricing.door_quote : {};
  const doorTotals = typeof doorQuote.totals === "object" && doorQuote.totals ? doorQuote.totals as Record<string, unknown> : {};
  const doorSales = typeof doorQuote.sales_pricing === "object" && doorQuote.sales_pricing ? doorQuote.sales_pricing as Record<string, unknown> : {};
  const hstRate = numberValue(pricing.tax_rate, 0.13);
  // An agreed total never discounts doors or job items: the server prices them
  // at their undiscounted amount, so the preview adds back any door discount.
  // The same goes for a door price increase, taken back off.
  const doorDiscount = numberValue(doorSales.negotiated_discount_percent) > 0 ? numberValue(doorSales.merchandise_discount_amount) : 0;
  const doorIncrease = numberValue(doorSales.price_increase_amount);
  const fixedSubtotal = numberValue(doorTotals.sell) + doorDiscount - doorIncrease + numberValue(pricing.sections.adders?.subtotal);
  const fixedTotal = fixedSubtotal * (1 + hstRate);
  const baseMerchandise = numberValue(salesPricing.base_merchandise_sell);
  const protectedInstall = numberValue(salesPricing.protected_install_sell);
  // The estimate's base total includes any price increase already applied; the
  // offer is measured from the preset price, before any increase or discount.
  const increased = numberValue(salesPricing.price_increase_amount) + doorIncrease > 0.005;
  const presetTotal = (baseMerchandise + protectedInstall + fixedSubtotal) * (1 + hstRate);
  const baseTotal = increased ? presetTotal : numberValue(pricing.totals.base_total, presetTotal);
  const floorWindowSubtotal = numberValue(salesPricing.minimum_floor_sell, baseMerchandise + protectedInstall);
  const minimumFloorTotal = numberValue(pricing.totals.minimum_floor_total, (floorWindowSubtotal + fixedSubtotal) * (1 + hstRate));
  const maxDiscountPercent = numberValue(salesPricing.maximum_allowed_discount_percent);
  const authorizedWindowSubtotal = baseMerchandise * Math.max(0, 1 - maxDiscountPercent / 100) + protectedInstall;
  const minimumAuthorizedTotal = (authorizedWindowSubtotal + fixedSubtotal) * (1 + hstRate);
  const minimumNonDiscountableTotal = (protectedInstall + fixedSubtotal) * (1 + hstRate);

  if (baseMerchandise <= 0) return null;
  return { baseTotal, minimumFloorTotal, minimumAuthorizedTotal, minimumNonDiscountableTotal, baseMerchandise, protectedInstall, fixedTotal, hstRate, maxDiscountPercent };
}

export default function ProjectEstimateBuilder({ estimateId }: { estimateId?: string }) {
  const [estimate, setEstimate] = useState<CustomerEstimate>(blankEstimate);
  const [loading, setLoading] = useState(Boolean(estimateId));
  const [busy, setBusy] = useState(false);
  const [autoPricing, setAutoPricing] = useState(false);
  const [needsReprice, setNeedsReprice] = useState(false);
  const [agreedTotalText, setAgreedTotalText] = useState("");
  const [managerReason, setManagerReason] = useState("");
  const [managerToken, setManagerToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [taxRates, setTaxRates] = useState<Record<string, TaxRateEntry>>({});
  const [packages, setPackages] = useState<SavedTemplate<EstimatePackage>[]>([]);
  // Where the page opens is decided once, when the estimate loads: typing a name must not move it on.
  const [current, setStep] = useState<ProjectStep>("customer");
  /** The draft as the server has it, to know when there is something to save; null until it is saved once. */
  const [savedDraft, setSavedDraft] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const top = useRef<HTMLDivElement | null>(null);

  /** The estimate as the server answered: what is on screen is what is saved. */
  const showSaved = useCallback((next: CustomerEstimate, justNow = true) => {
    setEstimate(next);
    setSavedDraft(JSON.stringify(estimateToDraft(next)));
    setSaveProblem(null);
    if (justNow) setSavedAt(new Date().toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }));
  }, []);
  // Internal cost and margin follow the app-wide internal / customer view.
  const { internal: showInternal, managerTokenRequired } = useViewMode();
  const pricingFingerprint = useMemo(
    () => JSON.stringify({
      windows: estimate.windows,
      doors: estimate.doors,
      commercial: estimate.commercial,
      adders: estimate.adders,
      tiers: estimate.tiers,
      selected_tier: estimate.selected_tier,
      province: estimate.province,
    }),
    [estimate.windows, estimate.doors, estimate.commercial, estimate.adders, estimate.tiers, estimate.selected_tier, estimate.province],
  );
  const pricingFingerprintRef = useRef(pricingFingerprint);
  pricingFingerprintRef.current = pricingFingerprint;

  useEffect(() => {
    if (!estimateId) return;
    fetchCustomerEstimate(estimateId)
      .then((loaded) => {
        showSaved(loaded, false);
        setStep(stepFromHash() ?? (isLockedStatus(loaded.status) ? "send" : loaded.windows.length || loaded.doors.length || loaded.customer_name.trim() ? "products" : "customer"));
        // Saved without a price (say the door builder's pricing call failed after saving):
        // price it now, as after an edit, so the totals and Draft PDF come back on their own.
        setNeedsReprice(!loaded.pricing);
        setAgreedTotalText(loaded.commercial.agreed_customer_total == null ? "" : String(loaded.commercial.agreed_customer_total));
        setManagerReason(loaded.commercial.manager_override_reason || "");
        setManagerToken("");
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load this estimate."))
      .finally(() => setLoading(false));
  }, [estimateId, showSaved]);

  useEffect(() => {
    fetchBusinessSettings()
      .then((settings) => {
        setTaxRates(settings.tax.rates);
        if (!estimateId) setEstimate((current) => ({ ...current, province: settings.tax.default_province }));
      })
      .catch(() => setTaxRates({}));
    fetchTemplates<EstimatePackage>("estimate").then(setPackages).catch(() => setPackages([]));
  }, [estimateId]);

  const editable = !isLockedStatus(estimate.status);
  const missingLocationLabels = editable
    ? [
        ...estimate.windows.map((line, index) => (line.location.trim() ? null : `window item ${index + 1}`)),
        ...estimate.doors.map((opening, index) => (opening.location.trim() ? null : `door item ${index + 1}`)),
      ].filter((label): label is string => label !== null)
    : [];
  const agreedBasis = useMemo(() => getAgreedTotalBasis(estimate.pricing), [estimate.pricing]);
  const agreedOffer = useMemo<AgreedTotalOffer | null>(() => {
    if (!agreedBasis || !agreedTotalText.trim()) return null;
    const target = Number(agreedTotalText);
    const none = { discountPercent: 0, discountAmount: 0, increaseAmount: 0, aboveBase: false, aboveIncreaseLimit: false, belowHardMinimum: false, underAuthorizedFloor: false };
    if (!Number.isFinite(target)) return { ...agreedBasis, ...none, target: 0, error: "Enter a valid customer total." };
    if (target <= 0) return { ...agreedBasis, ...none, target, error: "Enter a customer total above $0." };
    const targetWindowTotal = target - agreedBasis.fixedTotal;
    const targetWindowSubtotal = targetWindowTotal / (1 + agreedBasis.hstRate);
    const targetMerchandise = targetWindowSubtotal - agreedBasis.protectedInstall;
    const discountPercent = ((agreedBasis.baseMerchandise - targetMerchandise) / agreedBasis.baseMerchandise) * 100;
    const aboveBase = target > agreedBasis.baseTotal + 0.01;
    const belowHardMinimum = target < agreedBasis.minimumNonDiscountableTotal - 0.01;
    const underAuthorizedFloor = target < agreedBasis.minimumAuthorizedTotal - 0.01;
    return {
      ...agreedBasis,
      target,
      discountPercent,
      discountAmount: Math.max(0, agreedBasis.baseTotal - target),
      increaseAmount: Math.max(0, target - agreedBasis.baseTotal),
      aboveBase,
      aboveIncreaseLimit: discountPercent < -MAX_PRICE_INCREASE_PERCENT - 1e-6,
      belowHardMinimum,
      underAuthorizedFloor,
    };
  }, [agreedBasis, agreedTotalText]);
  function updateMetadata(patch: Partial<CustomerEstimate>) {
    if (!editable) return;
    setEstimate((current) => ({ ...current, ...patch }));
    setMessage(null);
  }

  function productChanged(update: (current: CustomerEstimate) => CustomerEstimate) {
    if (!editable) return;
    setEstimate((current) => {
      const next = update(current);
      return {
        ...next,
        commercial: {
          ...next.commercial,
          agreed_customer_total: null,
          negotiated_discount_percent: 0,
          manager_override_reason: null,
        },
      };
    });
    setNeedsReprice(true);
    setManagerReason("");
    setManagerToken("");
    setMessage(null);
  }

  function asDraft(value: CustomerEstimate): CustomerEstimateDraft {
    const problem = value.payment_schedule?.length ? scheduleProblem(value.payment_schedule) : null;
    if (problem) throw new Error(`Terms of payment: ${problem}`);
    return estimateToDraft(value);
  }

  /** Make a variation the quoted product; pending edits are saved first so nothing is lost. */
  async function bakeVariation(tierId: string) {
    if (!estimate.id) return null;
    setBusy(true);
    setError(null);
    try {
      await updateCustomerEstimate(estimate.id, asDraft(estimate));
      const result = await applyEstimateVariation(estimate.id, tierId);
      productChanged(() => result.estimate);
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not apply the variation.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** Scope changes that affect price (job items, tiers, province) also reprice. */
  function scopeChanged(patch: Partial<CustomerEstimate>) {
    productChanged((current) => ({ ...current, ...patch }));
  }

  async function saveAsPackage() {
    const name = window.prompt("Name this package (e.g. Whole-house casement package)");
    if (!name?.trim()) return;
    try {
      const saved = await createTemplate<EstimatePackage>(name.trim(), "estimate", {
        windows: estimate.windows,
        doors: estimate.doors,
        adders: estimate.adders,
        tiers: estimate.tiers,
        preset_id: estimate.commercial.preset_id,
      });
      setPackages((current) => [...current, saved].sort((a, b) => a.name.localeCompare(b.name)));
      setMessage(`Saved package "${saved.name}".`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the package.");
    }
  }

  function startFromPackage(packageId: string) {
    const chosen = packages.find((item) => item.id === packageId);
    if (!chosen) return;
    const { windows = [], doors = [], adders = [], tiers = [], preset_id } = chosen.payload;
    productChanged((current) => ({
      ...current,
      windows: windows.map((line) => ({ ...line, id: newEstimateLineId("window") })),
      doors: doors.map((opening) => ({ ...opening, id: newEstimateLineId("door") })),
      adders: adders.map((adder) => ({ ...adder, id: newEstimateLineId("adder") })),
      tiers,
      selected_tier: null,
      commercial: { ...current.commercial, preset_id: preset_id || current.commercial.preset_id },
    }));
    setMessage(`Started from "${chosen.name}". Review the locations and sizes for this home.`);
  }

  /** Opens the CRM's import page, where the customer is added (or matched) and the estimate imported. */
  async function sendToCrm() {
    if (!CRM_URL || !estimate.id) return;
    if (!estimate.customer_name.trim()) {
      setError("Add the customer's name before sending this estimate to the CRM.");
      return;
    }
    // Open the tab inside the click so popup blockers allow it.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setBusy(true); setError(null); setMessage(null);
    try {
      const saved = editable ? await saveCurrent() : estimate;
      const url = `${CRM_URL}/estimates/import?source=estimator&project=${encodeURIComponent(saved.id)}`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (reason) {
      tab?.close();
      setError(reason instanceof Error ? reason.message : "Could not save the estimate before sending it.");
    } finally { setBusy(false); }
  }

  async function reviseProject() {
    if (!estimate.id) return;
    setBusy(true); setError(null);
    try {
      const revision = await reviseCustomerEstimate(estimate.id);
      window.location.href = `/projects/${revision.id}`;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create a revision.");
      setBusy(false);
    }
  }

  async function saveCurrent(): Promise<CustomerEstimate> {
    const saved = estimate.id ? await updateCustomerEstimate(estimate.id, asDraft(estimate)) : await createCustomerEstimate(asDraft(estimate));
    showSaved(saved);
    setNeedsReprice(false);
    return saved;
  }

  async function saveDraft() {
    setBusy(true); setError(null); setMessage(null);
    try {
      await saveCurrent();
      setMessage("Draft saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the draft.");
    } finally { setBusy(false); }
  }

  async function openWindowWorkspace(mode: "add" | "edit" | "design" = "edit") {
    if (!editable) {
      window.location.href = `/?projectId=${estimate.id}&editWindows=1`;
      return;
    }
    setBusy(true); setError(null); setMessage(null);
    try {
      const saved = await saveCurrent();
      window.location.href = mode === "edit"
        ? `/?projectId=${saved.id}&editWindows=1`
        : mode === "design"
          ? `/windows/walkthrough?projectId=${saved.id}`
          : `/?projectId=${saved.id}`;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the project before opening the window quote.");
    } finally { setBusy(false); }
  }

  async function openDoorWorkspace(mode: "add" | "edit" | "design" | "change" = "edit", doorId?: string) {
    const focus = doorId ? `&editDoorId=${encodeURIComponent(doorId)}` : "";
    if (!editable) {
      window.location.href = `/doors?projectId=${estimate.id}&editDoors=1${focus}`;
      return;
    }
    setBusy(true); setError(null); setMessage(null);
    try {
      const saved = await saveCurrent();
      window.location.href = mode === "edit"
        ? `/doors?projectId=${saved.id}&editDoors=1${focus}`
        : mode === "design" || mode === "change"
          ? `/doors/walkthrough?projectId=${saved.id}${mode === "change" ? "&change=1" : ""}`
          : `/doors?projectId=${saved.id}`;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the project before opening the door quote.");
    } finally { setBusy(false); }
  }

  async function priceProjectWithCommercial(commercial: CommercialSettings, successMessage = "Project priced successfully.") {
    setBusy(true); setError(null); setMessage(null);
    try {
      const draft = { ...asDraft(estimate), commercial };
      const saved = estimate.id ? await updateCustomerEstimate(estimate.id, draft) : await createCustomerEstimate(draft);
      const priced = await priceCustomerEstimate(saved.id, managerToken.trim() || undefined);
      showSaved(priced);
      setNeedsReprice(false);
      setMessage(priced.pricing?.review_required ? "Priced with review items. Resolve them before finalization." : successMessage);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not price the project.");
    } finally { setBusy(false); }
  }

  async function priceProject() {
    await priceProjectWithCommercial(estimate.commercial);
  }

  // Product edits are persisted and repriced through FastAPI automatically.
  // Metadata fields remain ordinary draft edits and do not cause unnecessary
  // pricing requests.
  useEffect(() => {
    if (!editable || !needsReprice || (!estimate.windows.length && !estimate.doors.length)) return;
    const expectedFingerprint = pricingFingerprint;
    const snapshot = estimate;
    const timer = window.setTimeout(async () => {
      setAutoPricing(true);
      setError(null);
      try {
        const draft = asDraft(snapshot);
        const saved = snapshot.id
          ? await updateCustomerEstimate(snapshot.id, draft)
          : await createCustomerEstimate(draft);
        const priced = await priceCustomerEstimate(saved.id);
        if (pricingFingerprintRef.current !== expectedFingerprint) return;
        showSaved(priced);
        setNeedsReprice(false);
        setMessage(priced.pricing?.review_required ? "Live price updated with review items." : "Live price updated.");
      } catch (reason) {
        if (pricingFingerprintRef.current === expectedFingerprint) {
          setError(reason instanceof Error ? reason.message : "Could not update the live project price.");
        }
      } finally {
        if (pricingFingerprintRef.current === expectedFingerprint) setAutoPricing(false);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [editable, estimate, needsReprice, pricingFingerprint, showSaved]);

  // Everything else on the estimate (names, dates, notes, terms) saves itself a moment after the typing stops.
  // The answer isn't put on screen: only what was sent is marked saved, so typing on is never overwritten.
  const draftNow = useMemo(() => JSON.stringify(estimateToDraft(estimate)), [estimate]);
  const unsaved = editable && draftNow !== savedDraft;
  useEffect(() => {
    if (!unsaved || !estimate.id || needsReprice || busy || autoPricing) return;
    const sent = draftNow;
    const snapshot = estimate;
    const timer = window.setTimeout(async () => {
      try {
        const saved = await updateCustomerEstimate(snapshot.id, asDraft(snapshot));
        setSavedDraft(sent);
        setSavedAt(new Date().toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }));
        setSaveProblem(null);
        setEstimate((current) => ({ ...current, updated_at: saved.updated_at, document: saved.document }));
      } catch (reason) {
        setSaveProblem(reason instanceof Error ? reason.message : "Could not save the last change.");
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [unsaved, draftNow, estimate, needsReprice, busy, autoPricing]);

  const goTo = useCallback((next: ProjectStep) => {
    setStep(next);
    window.history.replaceState(window.history.state, "", `#${next}`);
    top.current?.scrollIntoView({ block: "start" });
  }, []);

  async function applyAgreedTotal() {
    if (!editable || !estimate.pricing || !agreedOffer) return;
    if (agreedOffer.error) {
      setError(agreedOffer.error);
      return;
    }
    if (agreedOffer.aboveIncreaseLimit) {
      setError(`This total would raise the window product price by more than ${MAX_PRICE_INCREASE_PERCENT}%. Check the amount or change the scope.`);
      return;
    }
    if (agreedOffer.belowHardMinimum) {
      setError(`This total is below the protected installation, door, and job-item amount of ${money(agreedOffer.minimumNonDiscountableTotal)}. Increase the customer total or change the scope.`);
      return;
    }
    const reason = overrideReasonFor(managerReason, managerTokenRequired);
    if (agreedOffer.underAuthorizedFloor && (!reason || (managerTokenRequired && !managerToken.trim()))) {
      // Nothing is saved until a manager approves; saving the offer now would
      // leave the estimate with settings the server refuses to price.
      setMessage(null);
      setError(`This offer is below the authorized minimum of ${money(agreedOffer.minimumAuthorizedTotal)}. Enter a manager reason${managerTokenRequired ? " and authorization token" : ""}, then apply it again.`);
      return;
    }
    const commercial: CommercialSettings = {
      ...estimate.commercial,
      agreed_customer_total: agreedOffer.target,
      negotiated_discount_percent: agreedOffer.discountPercent,
      manager_override_reason: agreedOffer.underAuthorizedFloor ? reason : null,
      presentation_mode: "internal",
    };
    await priceProjectWithCommercial(commercial, "Estimate priced at the agreed customer total.");
  }

  /** The next step; a new estimate is saved first, so it has somewhere to put the products. */
  async function next() {
    const following = PROJECT_STEPS[PROJECT_STEPS.findIndex((item) => item.id === current) + 1];
    if (!following) return;
    if (!estimate.id) {
      setBusy(true); setError(null); setMessage(null);
      try {
        const saved = await saveCurrent();
        window.location.href = `/projects/${saved.id}#${following.id}`;
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not create the project.");
        setBusy(false);
      }
      return;
    }
    goTo(following.id);
  }

  async function finalizeProject() {
    if (!estimate.id) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const finalized = await finalizeCustomerEstimate(estimate.id);
      showSaved(finalized);
      goTo("send");
      setMessage("Estimate finalized. It is now read-only: send it to the customer below.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not finalize the estimate.");
    } finally { setBusy(false); }
  }

  async function duplicateProject() {
    if (!estimate.id) return;
    setBusy(true); setError(null);
    try {
      const duplicate = await duplicateCustomerEstimate(estimate.id);
      window.location.href = `/projects/${duplicate.id}`;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not duplicate the estimate.");
      setBusy(false);
    }
  }

  // The CRM imports the saved pricing snapshot, so only offer it once the
  // project is priced (or finalized) and has no unsaved product changes.

  const locked = !editable;
  const hasProducts = estimate.windows.length > 0 || estimate.doors.length > 0;
  const following = PROJECT_STEPS[PROJECT_STEPS.findIndex((item) => item.id === current) + 1];
  const working = busy || autoPricing;
  const reviewRequired = Boolean(estimate.pricing?.review_required);
  const pricedNow = Boolean(estimate.pricing) && !needsReprice;
  const canFinalize = Boolean(estimate.id) && !working && estimate.status === "priced" && !needsReprice && !reviewRequired && missingLocationLabels.length === 0;
  const sections = estimate.pricing?.sections;
  const totals = estimate.pricing?.totals;
  const optionCount = (estimate.tiers || []).length;
  const doorOptions = estimate.pricing?.door_options;
  const mainOption = estimate.pricing?.tiers?.find((tier) => tier.id === estimate.pricing?.quoted_tier)?.name;
  const show = (id: ProjectStep) => (current === id ? "grid gap-4" : "hidden");

  const readyItems: CheckItem[] = [
    { id: "name", label: estimate.customer_name.trim() ? `For ${estimate.customer_name.trim()}` : "Customer's name", state: estimate.customer_name.trim() ? "ok" : "todo", fix: { label: "Add it", onClick: () => goTo("customer") } },
    { id: "email", label: estimate.email.trim() ? estimate.email.trim() : "No email yet", state: estimate.email.trim() ? "ok" : "note", detail: estimate.email.trim() ? undefined : "Needed to email the estimate; the link can be shared without one.", fix: { label: "Add it", onClick: () => goTo("customer") } },
    { id: "products", label: hasProducts ? [estimate.windows.length ? `${estimate.windows.length} window line${estimate.windows.length === 1 ? "" : "s"}` : "", estimate.doors.length ? `${estimate.doors.length} door${estimate.doors.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ") : "Windows or doors", state: hasProducts ? "ok" : "todo", fix: { label: "Add them", onClick: () => goTo("products") } },
    ...(hasProducts ? [{
      id: "locations", label: missingLocationLabels.length ? "A location for every window and door" : "Every window and door has a location", state: missingLocationLabels.length ? "todo" as const : "ok" as const,
      detail: missingLocationLabels.length ? `Missing: ${missingLocationLabels.join(", ")}.` : undefined,
      fix: { label: "Add them", onClick: () => (missingLocationLabels.some((label) => label.startsWith("window")) ? openWindowWorkspace("edit") : openDoorWorkspace("edit")) },
    }] : []),
    { id: "price", label: reviewRequired ? "The price needs a review" : pricedNow ? `Priced at ${money(totals?.total)}` : "Priced", state: pricedNow && !reviewRequired ? "ok" : "todo", detail: reviewRequired ? "See what to check below." : undefined, fix: { label: "See it", onClick: () => goTo("price") } },
  ];

  if (loading) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading estimate…</p>;

  return (
    <div className="project-estimate-shell xl:-mx-12" ref={top}>
      <div className="project-toolbar no-print">
        <div><p className="eyebrow">Project estimate</p><h2>{estimate.estimate_number || (estimate.customer_name.trim() ? `${estimate.customer_name.trim()}’s estimate` : "New Better View estimate")}{(estimate.revision_number || 1) > 1 ? <span className="status-pill ml-2 align-middle">Rev {estimate.revision_number}</span> : null}{estimate.deleted_at ? <span className="status-pill status-lost ml-2 align-middle">In trash</span> : null}{estimate.crm_opportunity_id ? <span className="status-pill ml-2 align-middle" title="Started from a CRM opportunity; it imports back to the same opportunity">Linked to CRM</span> : null}{estimate.is_preliminary ? <span className="status-pill status-sent ml-2 align-middle" title={estimate.home_model_id ? "Openings copied from a same-model home; confirm with a site measure" : "Sizes not measured on site yet; confirm with a site measure"}>Preliminary</span> : null}</h2><p className="text-muted">{[estimate.estimate_number ? estimate.customer_name.trim() : "", estimate.project_name.trim() || (estimate.estimate_number ? "" : (estimate.project_address || "").trim())].filter(Boolean).join(" · ") || "Prices update by themselves as you choose."}{locked ? " · Finalized: create a revision to change it" : ""}</p></div>
        <div className="project-actions">
          {locked
            ? <><a className="button secondary" href={estimatePdfUrl(estimate.id)} target="_blank" rel="noreferrer">Download PDF</a><button className="button secondary" type="button" onClick={() => window.print()}>Print</button></>
            : <>{estimate.id && pricedNow ? <a className="button secondary" href={estimatePdfUrl(estimate.id)} target="_blank" rel="noreferrer" title="Draft PDF of the last saved pricing, including sizes; available even while review warnings are open">Draft PDF</a> : null}{error && needsReprice ? <button className="button secondary" type="button" onClick={priceProject} disabled={working || !hasProducts}>{autoPricing ? "Updating…" : "Retry pricing"}</button> : null}</>}
          {CRM_URL && estimate.id ? <button className="button secondary" type="button" title={!estimate.pricing || needsReprice ? "Price the estimate before sending it to the CRM" : estimate.crm_opportunity_id ? "Import this estimate into the linked CRM opportunity" : "Add this customer to the CRM with this estimate"} onClick={sendToCrm} disabled={busy || autoPricing || !estimate.pricing || needsReprice}>Send to CRM</button> : null}
        </div>
      </div>

      <StepTabs
        current={current}
        done={{ customer: Boolean(estimate.customer_name.trim()), products: hasProducts, options: optionCount > 0, price: pricedNow && !reviewRequired, send: ["sent", "viewed", "accepted"].includes(estimate.status) }}
        attention={locked ? {} : { send: hasProducts && (reviewRequired || missingLocationLabels.length > 0) }}
        onGo={(id) => (estimate.id || id === "customer" ? goTo(id) : next())}
      />

      <div className="mt-4">
        {message ? <p className="project-message no-print" role="status">{message}</p> : null}
        {error ? <p className="project-error no-print" role="alert">{error}</p> : null}
      </div>

      <div className="project-workspace">
        <section className="project-editor no-print">
          <div className={show("customer")}>
            <div className="editor-card"><div className="card-heading"><h3>Who is this estimate for?</h3><span className={`status-pill status-${estimate.status}`}>{estimate.status}</span></div><div className="editor-grid">
            <Field label="Customer name *"><input className="project-input" value={estimate.customer_name} onChange={(event) => updateMetadata({ customer_name: event.target.value })} disabled={!editable} /></Field>
            <Field label="Company (optional)"><input className="project-input" value={estimate.company_name} onChange={(event) => updateMetadata({ company_name: event.target.value })} disabled={!editable} placeholder="Business or organization name" /></Field>
            <Field label="Email"><input className="project-input" type="email" value={estimate.email} onChange={(event) => updateMetadata({ email: event.target.value })} disabled={!editable} /></Field>
            <Field label="Phone"><input className="project-input" value={estimate.phone} onChange={(event) => updateMetadata({ phone: event.target.value })} disabled={!editable} /></Field>
            <Field label="Project name"><input className="project-input" value={estimate.project_name} onChange={(event) => updateMetadata({ project_name: event.target.value })} disabled={!editable} /></Field>
            <Field label="Salesperson"><input className="project-input" value={estimate.salesperson} onChange={(event) => updateMetadata({ salesperson: event.target.value })} disabled={!editable} /></Field>
            <Field label="Estimate date"><input className="project-input" type="date" value={estimate.estimate_date} onChange={(event) => updateMetadata({ estimate_date: event.target.value })} disabled={!editable} /></Field>
            <Field label="Valid until"><input className="project-input" type="date" value={estimate.valid_until} onChange={(event) => updateMetadata({ valid_until: event.target.value })} disabled={!editable} /></Field>
            <Field label="Province (sales tax)"><select className="project-input" value={estimate.province || "ON"} onChange={(event) => scopeChanged({ province: event.target.value })} disabled={!editable}>
              {Object.keys(taxRates).length ? Object.entries(taxRates).map(([code, entry]) => <option key={code} value={code}>{entry.name} — {entry.components.map((component) => `${component.label} ${component.rate}%`).join(" + ")}</option>) : <option value={estimate.province || "ON"}>{estimate.province || "ON"}</option>}
            </select></Field>
            <Field label="Project address" className="field-span-2"><AddressAutocomplete className="project-input" multiline rows={2} value={estimate.project_address} onChange={(value) => updateMetadata({ project_address: value })} disabled={!editable} placeholder="Start typing a Canadian address" /></Field>
            <Field label="Description" className="field-span-2"><textarea className="project-input" rows={3} value={estimate.description} onChange={(event) => updateMetadata({ description: event.target.value })} disabled={!editable} placeholder="Describe the work included in the estimate." /></Field>
            <Field label="Notes" className="field-span-2"><textarea className="project-input" rows={2} value={estimate.notes} onChange={(event) => updateMetadata({ notes: event.target.value })} disabled={!editable} /></Field>
            <Field label="Internal memo (staff only: goes to the CRM, never on the estimate)" className="field-span-2"><textarea className="project-input" rows={2} maxLength={5000} value={estimate.internal_memo ?? ""} onChange={(event) => updateMetadata({ internal_memo: event.target.value })} disabled={!editable} placeholder="e.g. Collect balance by cheque on install day" /></Field>
            <Field label="Terms" className="field-span-2"><textarea className="project-input" rows={3} value={estimate.terms} onChange={(event) => updateMetadata({ terms: event.target.value })} disabled={!editable} /></Field>
          </div></div>
          </div>

          <div className={show("products")}>
            <ProductCard
              title="Windows and patio doors"
              count={estimate.windows.length ? `${estimate.windows.length} line${estimate.windows.length === 1 ? "" : "s"}` : null}
              price={sections && estimate.windows.length ? money(sections.windows.total) : null}
              empty="None yet. Design them with the customer and see the price of each choice, or enter styles and sizes yourself."
              thumbs={windowThumbs(estimate)}
              primary={<button type="button" className="button primary" onClick={() => openWindowWorkspace("design")} disabled={working || locked} title={estimate.windows.length ? "Open these windows in 3D with the customer: change them, see the new price and save it back" : "Design the house's windows with the customer in 3D, see what each choice costs and save options"}>{estimate.windows.length ? "Change with the customer" : "Design with the customer"}</button>}
              links={<>
                {estimate.windows.length ? <button type="button" className={quietAction} onClick={() => openWindowWorkspace("edit")} disabled={working || locked}>Edit</button> : null}
                <button type="button" className={quietAction} onClick={() => openWindowWorkspace("add")} disabled={working || locked}>{estimate.windows.length ? "Add another" : "Enter them yourself"}</button>
                {estimate.id && editable ? <Link className={quietAction} href={`/projects/${estimate.id}/measure`}>Measure sheet</Link> : null}
                {editable ? <OrderChecklistImport editable={editable} busy={busy || autoPricing} existingCount={estimate.windows.length} onApply={(windows, mode) => productChanged((current) => ({ ...current, windows: mode === "append" ? [...current.windows, ...windows] : windows }))} /> : null}
              </>}
            />
            <ProductCard
              title={estimate.doors.length === 1 && /front|entry|main/i.test(estimate.doors[0].location) ? "Front door" : "Entry doors"}
              count={estimate.doors.length ? (doorOptions ? `${estimate.doors.length} to choose from` : `${estimate.doors.length} door${estimate.doors.length === 1 ? "" : "s"}`) : null}
              price={sections && estimate.doors.length ? money(sections.doors.total) : null}
              priceNote={doorOptions && mainOption ? `${mainOption}, tax included` : undefined}
              empty="None yet. Design one with the customer in steel or fiberglass, or enter it yourself."
              thumbs={doorThumbs(estimate)}
              primary={<button type="button" className="button primary" onClick={() => openDoorWorkspace(estimate.doors.length ? "change" : "design")} disabled={working || locked} title={estimate.doors.length ? "Open the door again with the customer: change it, see the new price and save it back" : "Design a door with the customer step by step, price it and save options"}>{estimate.doors.length ? "Change with the customer" : "Design with the customer"}</button>}
              links={<>
                {estimate.doors.length ? <button type="button" className={quietAction} onClick={() => openDoorWorkspace("edit")} disabled={working || locked}>Edit</button> : null}
                {estimate.doors.length ? <button type="button" className={quietAction} onClick={() => openDoorWorkspace("design")} disabled={working || locked} title="Design another door with the customer, for another opening or to choose between">Design another</button> : null}
                <button type="button" className={quietAction} onClick={() => openDoorWorkspace("add")} disabled={working || locked}>{estimate.doors.length ? "Enter another yourself" : "Enter it yourself"}</button>
              </>}
            />
            {estimate.pricing?.review_required ? <div className="review-box"><strong>Review required before finalization</strong>{estimate.pricing.warnings.map((warning, index) => <p key={`${warning.code}-${index}`}>{warning.message}</p>)}</div> : estimate.pricing?.warnings.length ? <div className="review-box"><strong>Warnings (finalizing is allowed)</strong>{estimate.pricing.warnings.map((warning, index) => <p key={`${warning.code}-${index}`}>{warning.message}</p>)}</div> : null}
            {editable && !estimate.windows.length && !estimate.doors.length && packages.length ? (
              <div className="editor-card">
                <div className="card-heading"><div><p className="eyebrow">Packages</p><h3>Start from a saved package</h3></div></div>
                <select className="project-input" defaultValue="" onChange={(event) => { if (event.target.value) startFromPackage(event.target.value); }}>
                  <option value="">Choose a package…</option>
                  {packages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </div>
            ) : null}
            <JobItemsCard estimate={estimate} editable={editable} onChange={(adders: EstimateAdder[]) => scopeChanged({ adders })} />
            <SameModelCard
              estimate={estimate}
              editable={editable}
              busy={busy || autoPricing}
              ensureSaved={saveCurrent}
              onApply={(openings, model) => {
                productChanged((current) => ({ ...current, windows: openings.windows, doors: openings.doors, is_preliminary: true, home_model_id: model.id }));
              }}
              onPreliminaryChange={(value) => updateMetadata({ is_preliminary: value })}
            />
            {estimate.id ? <PhotosCard estimate={estimate} /> : null}
            {hasProducts ? (
              <div className="project-actions"><button type="button" className="button secondary" onClick={saveAsPackage} disabled={busy}>Save products as a reusable package</button></div>
            ) : null}
          </div>

          <div className={show("options")}>
            <OptionTiersCard estimate={estimate} editable={editable} internal={showInternal} updating={needsReprice || working} onBake={estimate.id ? bakeVariation : undefined} onChange={(tiers: EstimateTier[], selected_tier: string | null) => scopeChanged({ tiers, selected_tier })} />
          </div>

          <div className={show("price")}>
            <div className="editor-card">
              <div className="card-heading"><h3>The price</h3>{mainOption ? <span className="rounded-full bg-[#e3eef6] px-2.5 py-1 text-xs font-semibold text-[#0a5f96]">Main price: {mainOption}</span> : null}</div>
              {totals && sections ? (
                <dl className="space-y-2 text-sm text-[#24435a]">
                  {estimate.windows.length ? <div className="flex justify-between gap-4"><dt>Windows and patio doors</dt><dd className="tabular-nums">{money(sections.windows.base_subtotal ?? sections.windows.subtotal)}</dd></div> : null}
                  {estimate.doors.length ? <div className="flex justify-between gap-4"><dt>Entry doors</dt><dd className="tabular-nums">{money(sections.doors.base_subtotal ?? sections.doors.subtotal)}</dd></div> : null}
                  {sections.adders?.lines.length ? <div className="flex justify-between gap-4"><dt>Additional work</dt><dd className="tabular-nums">{money(sections.adders.subtotal)}</dd></div> : null}
                  {(totals.discount || 0) > 0 ? <div className="flex justify-between gap-4 text-emerald-700"><dt>Offer discount</dt><dd className="tabular-nums">−{money(totals.discount)}</dd></div> : null}
                  <div className="flex justify-between gap-4 border-t border-[#e3ebf2] pt-2"><dt>Subtotal</dt><dd className="tabular-nums">{money(totals.subtotal)}</dd></div>
                  {(totals.tax_lines?.length ? totals.tax_lines : [{ label: totals.tax_label || "HST", amount: totals.hst }]).map((line) => <div key={line.label} className="flex justify-between gap-4"><dt>{line.label}</dt><dd className="tabular-nums">{money(line.amount)}</dd></div>)}
                  <div className="flex items-baseline justify-between gap-4 border-t border-[#c3d6e4] pt-3"><dt className="text-base font-semibold text-[#08243a]">Total</dt><dd className="text-2xl font-bold tabular-nums text-[#08243a]">{money(totals.total)}</dd></div>
                </dl>
              ) : <p className="project-help">Add windows or doors and the price appears here.</p>}
            </div>
            <div className="editor-card">
              <div className="card-heading"><div><p className="eyebrow">Sales price</p><h3>Agreed customer total</h3></div><span className="status-pill">{estimate.commercial.agreed_customer_total != null ? "Offer set" : "List / preset"}</span></div>
              <p className="project-help">Enter the customer’s total including tax. A lower total becomes a window merchandise discount; a higher one raises the window product price. Installation, doors, and job items keep their price either way.</p>
              {!estimate.pricing ? <p className="review-box">Price the estimate first. Once the current estimate is priced, enter the total the customer agreed to and apply it.</p> : null}
              {estimate.pricing && !agreedBasis ? <p className="review-box">An agreed total can be converted into a discount when the estimate contains windows. Door-only estimates keep their catalog price.</p> : null}
              <div className="editor-grid">
                <Field label="Customer agreed total (incl. tax)"><input className="project-input" type="number" min={0} step={0.01} value={agreedTotalText} onChange={(event) => setAgreedTotalText(event.target.value)} disabled={!editable || !estimate.pricing || busy} placeholder="e.g. 12500.00" /></Field>
                <div className="project-actions"><button type="button" className="button primary" onClick={applyAgreedTotal} disabled={!editable || busy || !estimate.pricing || !agreedOffer}>{busy ? "Working…" : "Apply agreed total & price"}</button></div>
              </div>
              {agreedBasis && agreedOffer && !agreedOffer.error ? <div className="offer-summary">
                <div><span>Preset total</span><strong>{money(agreedOffer.baseTotal)}</strong></div>
                {agreedOffer.aboveBase
                  ? <div><span>Price increase</span><strong>+{money(agreedOffer.increaseAmount)}</strong></div>
                  : <div><span>Offer discount</span><strong>−{money(agreedOffer.discountAmount)}</strong></div>}
                <div><span>Authorized minimum</span><strong>{money(agreedOffer.minimumAuthorizedTotal)}</strong></div>
                <div><span>Price-book floor</span><strong>{money(agreedOffer.minimumFloorTotal)}</strong></div>
                {agreedOffer.aboveBase
                  ? <div><span>Merchandise increase rate</span><strong>+{(-agreedOffer.discountPercent).toFixed(2)}%</strong></div>
                  : <div><span>Merchandise discount rate</span><strong>{agreedOffer.discountPercent.toFixed(2)}%</strong></div>}
              </div> : null}
              {agreedOffer?.aboveBase && !agreedOffer.aboveIncreaseLimit ? <p className="project-help">The window product price is raised to meet this total. The customer sees only the higher prices — no increase line is shown.</p> : null}
              {agreedOffer?.aboveIncreaseLimit ? <div className="review-box"><strong>The agreed total is too far above the estimate.</strong><p>It would raise the window product price by more than {MAX_PRICE_INCREASE_PERCENT}%. Check the amount, or change the scope.</p></div> : null}
              {agreedOffer?.belowHardMinimum ? <div className="review-box"><strong>The agreed total is too low to price safely.</strong><p>It would reduce the merchandise below zero after protecting installation, doors, and job items.</p></div> : null}
              {agreedOffer?.underAuthorizedFloor ? <div className="review-box"><strong>Manager approval required</strong><p>This offer is below the authorized minimum of {money(agreedOffer.minimumAuthorizedTotal)}. Add the reason{managerTokenRequired ? " and authorization token" : ""} before applying it.</p><div className="editor-grid">
                <Field label="Manager reason"><input className="project-input" value={managerReason} onChange={(event) => setManagerReason(event.target.value)} disabled={!editable || busy} placeholder="Approved promotional offer" /></Field>
                {managerTokenRequired ? <Field label="Manager authorization token"><input className="project-input" type="password" value={managerToken} onChange={(event) => setManagerToken(event.target.value)} disabled={!editable || busy} placeholder="Required for override" /></Field> : null}
              </div></div> : null}
            </div>
            <div className="editor-card">
              <div className="card-heading"><h3>Terms of payment</h3></div>
              <p className="project-help">Printed on the estimate, and what the CRM bills against.</p>
              <PaymentSchedulePicker
                value={estimate.payment_schedule}
                typedTerms={estimate.payment_terms}
                defaultSchedule={estimate.document?.default_payment_schedule ?? PAYMENT_SCHEDULE_PRESETS[0].schedule}
                total={estimate.pricing?.totals?.total}
                disabled={!editable}
                onChange={(schedule) => updateMetadata({ payment_schedule: schedule, payment_terms: "" })}
              />
            </div>
            {estimate.pricing?.profitability && showInternal ? <ProfitPanel pricing={estimate.pricing} /> : null}
          </div>

          <div className={show("send")}>
            {editable ? (
              <div className="editor-card">
                <div className="card-heading"><h3>{canFinalize ? "Ready to finalize" : "Before it goes to the customer"}</h3></div>
                <ReadyChecklist items={readyItems} />
                <p className="mt-3 max-w-prose text-[0.82rem] leading-snug text-[#4d6577]">Finalize locks the estimate and makes the customer&apos;s link and PDF. You can still make a revision later.</p>
              </div>
            ) : null}
            {estimate.pricing?.review_required ? <div className="review-box"><strong>Review required before finalization</strong>{estimate.pricing.warnings.map((warning, index) => <p key={`${warning.code}-${index}`}>{warning.message}</p>)}</div> : estimate.pricing?.warnings.length ? <div className="review-box"><strong>Warnings (finalizing is allowed)</strong>{estimate.pricing.warnings.map((warning, index) => <p key={`${warning.code}-${index}`}>{warning.message}</p>)}</div> : null}
            {estimate.id ? <EstimateLifecycle estimate={estimate} onChanged={(next) => showSaved(next)} onRevise={reviseProject} onDuplicate={duplicateProject} busy={working} /> : null}
          </div>
        </section>

        <LivePreview><EstimateDocument estimate={estimate} editable={editable} onChange={updateMetadata} onConfigureDoor={editable ? (doorId) => openDoorWorkspace("edit", doorId) : undefined} /></LivePreview>
      </div>

      <div className="project-bar no-print">
        <div className="min-w-0 text-sm">
          {locked ? <p className="text-[#4d6577]">Finalized</p>
            : saveProblem ? <p className="font-semibold text-[#b45309]" role="status">Not saved: {saveProblem} <button type="button" className="underline" onClick={saveDraft} disabled={working}>Try again</button></p>
            : !estimate.id ? <button type="button" className="button secondary" onClick={saveDraft} disabled={working}>{busy ? "Saving…" : "Save draft"}</button>
            : unsaved || working ? <p className="text-[#4d6577]" role="status">{autoPricing || needsReprice ? "Updating the price…" : "Saving…"}</p>
            : <p className="flex items-center gap-1.5 font-medium text-[#1d7a51]"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 6 9 17l-5-5" /></svg>{savedAt ? `Saved ${savedAt}` : "Saved"}</p>}
        </div>
        <p className="project-bar-total">{totals ? <><strong>{money(totals.total)}</strong> <span>total, tax included{mainOption ? ` (${mainOption})` : ""}</span></> : <span>{hasProducts ? "Pricing…" : "No price yet"}</span>}</p>
        {following
          ? <button type="button" className="button primary" onClick={next} disabled={busy}>Next: {following.name} <span aria-hidden="true">→</span></button>
          : editable ? <button type="button" className="button primary" title={missingLocationLabels.length ? `Add a location to ${missingLocationLabels.join(", ")}` : undefined} onClick={finalizeProject} disabled={!canFinalize}>{working ? "Working…" : "Finalize estimate"}</button> : <span />}
      </div>
    </div>
  );
}
