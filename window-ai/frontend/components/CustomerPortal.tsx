"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";
import {
  acceptPublicEstimate,
  fetchPublicEstimate,
  publicEstimatePdfUrl,
  publicHousePhotoUrl,
  type FinancingOptions,
  type PublicEstimate,
} from "@/lib/api";
import SignaturePad from "@/components/SignaturePad";
import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import DoorOpeningCard, { doorCardHeading } from "@/components/estimate/DoorOpeningCard";
import { WindowSpecsBox } from "@/components/estimate/WindowSpecs";
import { sharedWindowSpecs, windowGroups, windowLineParts } from "@/lib/windowSpecs";
import { OptionDifferences, doorOptionCards, doorOptionKicker } from "@/components/estimate/DoorOptions";
import { PAYMENT_DUE_LABELS, sortSchedule, type PaymentMilestone } from "@/lib/paymentSchedule";
import { DoorGeometryDrawing } from "@/components/DoorDrawing";

type PublicTier = PublicEstimate["tiers"][number];

const moneyFormatter = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });

function money(value: number | null | undefined): string {
  return moneyFormatter.format(Number(value || 0));
}

function dateLabel(value?: string | null): string {
  if (!value) return "—";
  const date = value.length <= 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function websiteHref(site: string): string {
  return /^https?:\/\//i.test(site) ? site : `https://${site}`;
}

function lowestMonthly(financing: FinancingOptions | undefined): number | null {
  const options = financing?.options ?? [];
  if (options.length === 0) return null;
  return Math.min(...options.map((option) => option.monthly_payment));
}

function isNotFound(message: string): boolean {
  return /not\s*found|404|unknown|invalid/i.test(message);
}

// ---------------------------------------------------------------- small building blocks

function Card({ children, className = "", id, labelledBy }: { children: ReactNode; className?: string; id?: string; labelledBy?: string }) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={`rounded-2xl border border-[#d5e2ec] bg-white p-5 shadow-sm sm:p-8 print:break-inside-avoid print:rounded-none print:border-0 print:p-0 print:shadow-none ${className}`}
    >
      {children}
    </section>
  );
}

function Heading({ id, children }: { id?: string; children: ReactNode }) {
  return <h2 id={id} className="mb-3.5 text-xl print:break-after-avoid font-semibold tracking-tight text-[#08243a]">{children}</h2>;
}

function SubHeading({ amount, children }: { amount?: number; children: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-4 print:break-after-avoid">
      <h3 className="text-base font-semibold text-[#08243a]">{children}</h3>
      {amount !== undefined ? <p className="text-base font-semibold tabular-nums text-[#08243a]">{money(amount)}</p> : null}
    </div>
  );
}

const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#248fd0] focus-visible:ring-offset-2";

/** "35% at signing, 65% at completion", with what each comes to for this total. The last one takes the rounding. */
function paymentAmounts(schedule: PaymentMilestone[] | null | undefined, total: number, deposit: number) {
  const rows = sortSchedule(schedule ?? []);
  if (!rows.length || !(total > 0)) return [];
  let left = total;
  return rows.map((row, index) => {
    const share = row.trigger === "deposit" && deposit > 0 ? deposit : Math.round(total * row.percentage) / 100;
    const amount = index === rows.length - 1 ? Math.round(left * 100) / 100 : share;
    left -= amount;
    return { label: PAYMENT_DUE_LABELS[row.trigger].toLowerCase(), percent: `${Number(row.percentage)}%`, amount };
  });
}

/** "Your new windows and front door": what the estimate is for, in the customer's words. */
function productTitle(windows: Array<{ description: string; qty: number }>, doors: Array<{ location?: string | null }>): string {
  const count = (lines: Array<{ qty: number }>) => lines.reduce((sum, line) => sum + Number(line.qty || 1), 0);
  const patio = windows.filter((line) => /patio door/i.test(line.description || ""));
  const panes = windows.filter((line) => !patio.includes(line));
  const places = new Set(doors.map((door) => (door.location || "").trim().toLowerCase()));
  const front = places.size === 1 && /front|entry|main/.test(Array.from(places)[0]);
  const parts = [
    panes.length ? (count(panes) === 1 ? "window" : "windows") : "",
    patio.length ? (count(patio) === 1 ? "patio door" : "patio doors") : "",
    // Doors for the same place are options for one opening.
    doors.length ? (front ? "front door" : places.size === 1 ? "door" : "doors") : "",
  ].filter(Boolean);
  if (!parts.length) return "Your estimate";
  return `Your new ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}`;
}

/** Two or three cards a row, so that the last one isn't left alone. */
function columns(count: number): string {
  return count === 1 ? "sm:max-w-sm" : count === 2 || count === 4 ? "sm:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-3";
}

function SummaryRow({ label, value, good = false }: { label: string; value: string; good?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${good ? "font-medium text-emerald-700" : ""}`}>
      <dt className={good ? "" : "text-[#24435a]"}>{label}</dt>
      <dd className={`tabular-nums ${good ? "" : "font-semibold text-[#08243a]"}`}>{value}</dd>
    </div>
  );
}

function FinancingPanel({ financing, tierName }: { financing: NonNullable<FinancingOptions>; tierName?: string | null }) {
  if (!financing.options?.length) return null;
  return (
    <div className="rounded-xl border border-[#cfe0ec] bg-[#eef5fb] p-4 sm:p-5">
      <p className="text-sm font-semibold text-[#08243a]">
        Financing available{tierName ? <span className="font-normal text-[#4d6577]"> for {tierName}</span> : null}
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {financing.options.map((option) => (
          <li key={option.months} className="flex items-baseline justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-[#cfe0ec]">
            <span className="text-[#4d6577]">{option.months} months</span>
            <span className="font-semibold tabular-nums text-[#08243a]">
              {money(option.monthly_payment)}
              <span className="font-normal text-[#4d6577]">/mo</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-[#4d6577]">APR {Number(financing.apr_percent || 0).toLocaleString("en-CA", { maximumFractionDigits: 2 })}%</p>
      {financing.disclaimer ? <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#4d6577]">{financing.disclaimer}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- page states

/** The door cards' and spec box's colours (globals.css), as the rest of this page. */
const PALETTE = { "--estimate-blue": "#1b74ae", "--estimate-navy": "#08243a", "--estimate-line": "#d5e2ec", "--estimate-soft": "#f1f6fa", "--estimate-muted": "#4d6577" } as CSSProperties;

function PortalShell({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-[#f7fafd] text-[#08243a] print:bg-white" style={PALETTE}>{children}</div>;
}

function LoadingState() {
  return (
    <PortalShell>
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6" role="status" aria-live="polite">
        <span className="sr-only">Loading your estimate…</span>
        <div className="animate-pulse space-y-6" aria-hidden="true">
          <div className="rounded-2xl border border-[#d5e2ec] bg-white p-6 shadow-sm sm:p-8">
            <div className="h-10 w-44 rounded bg-slate-200" />
            <div className="mt-6 h-4 w-2/3 rounded bg-slate-100" />
            <div className="mt-3 h-4 w-1/2 rounded bg-slate-100" />
          </div>
          <div className="rounded-2xl border border-[#d5e2ec] bg-white p-6 shadow-sm sm:p-8">
            <div className="h-5 w-32 rounded bg-slate-200" />
            <div className="mt-5 space-y-3">
              <div className="h-4 rounded bg-slate-100" />
              <div className="h-4 rounded bg-slate-100" />
              <div className="h-4 w-5/6 rounded bg-slate-100" />
            </div>
          </div>
        </div>
        <p className="mt-6 text-center text-sm text-[#4d6577]">Loading your estimate…</p>
      </div>
    </PortalShell>
  );
}

function ErrorState({ notFound, message, onRetry }: { notFound: boolean; message: string; onRetry: () => void }) {
  return (
    <PortalShell>
      <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
        <img src="/branding/better-view-solutions.png" alt="Better View Solutions" className="h-12 w-auto" />
        <div className="mt-8 w-full rounded-2xl border border-[#d5e2ec] bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-semibold text-[#08243a]">
            {notFound ? "We couldn't find this estimate" : "We couldn't load your estimate"}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#4d6577]">
            {notFound
              ? "The link may be incomplete or no longer active. Please check the link in your email, or contact your Better View Solutions representative for a new one."
              : "Something went wrong while loading this page. Please check your connection and try again."}
          </p>
          {!notFound && message ? <p className="mt-3 text-xs text-slate-400">{message}</p> : null}
          {!notFound ? (
            <button type="button" onClick={onRetry} className={`${buttonBase} mt-6 bg-[#1b74ae] text-white hover:bg-[#0a5f96]`}>
              Try again
            </button>
          ) : null}
        </div>
      </main>
    </PortalShell>
  );
}

// ---------------------------------------------------------------- main component

export default function CustomerPortal({ token }: { token: string }) {
  const [estimate, setEstimate] = useState<PublicEstimate | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [chosenTierId, setChosenTierId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [justAccepted, setJustAccepted] = useState(false);

  const topRef = useRef<HTMLDivElement | null>(null);
  const uid = useId();
  const ids = {
    name: `${uid}-name`,
    signature: `${uid}-signature`,
    terms: `${uid}-terms`,
    hint: `${uid}-hint`,
    error: `${uid}-error`,
    options: `${uid}-options`,
  };

  const syncTierSelection = useCallback((data: PublicEstimate) => {
    const tiers = data.tiers ?? [];
    const preselected = tiers.find((tier) => tier.selected)?.id ?? (tiers.some((tier) => tier.id === data.selected_tier) ? data.selected_tier : null);
    setChosenTierId(preselected ?? null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchPublicEstimate(token)
      .then((data) => {
        if (cancelled) return;
        setEstimate(data);
        syncTierSelection(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey, syncTierSelection]);

  const tiers: PublicTier[] = useMemo(() => estimate?.tiers ?? [], [estimate]);
  const chosenTier = useMemo(() => tiers.find((tier) => tier.id === chosenTierId) ?? null, [tiers, chosenTierId]);

  if (loading && !estimate) return <LoadingState />;
  if (!estimate) {
    const message = loadError ?? "";
    return <ErrorState notFound={isNotFound(message)} message={message} onRetry={() => setReloadKey((key) => key + 1)} />;
  }

  const company = estimate.company ?? { name: "", phone: "", email: "", address: "", website: "", gst_number: "" };
  const copy = estimate.document;
  const gstNumber = copy?.gst_number || company.gst_number;
  const companyName = company.name || "Better View Solutions Inc.";
  const sections = estimate.sections;
  const windowLines = sections?.windows?.lines ?? [];
  const windowSpecs = sharedWindowSpecs(windowLines.map((line) => line.description || ""));
  // Many windows: grouped by where they are, each group headed by its name, count and subtotal.
  const windowBlocks = windowGroups(windowLines.map((line) => line.location)) ?? [{ label: "", indexes: windowLines.map((_, index) => index) }];
  const doorOpenings = sections?.doors?.openings ?? [];
  // Doors offered as options (gone once one is accepted): every option's door, each option priced on its own.
  const doorOptions = estimate.door_options?.openings?.length ? estimate.door_options : null;
  const optionDoors = new Map(doorOptions ? doorOptionCards(doorOptions, tiers).map(({ tier, doors }) => [tier.id, doors[0]]) : []);
  const adderLines = sections?.adders?.lines ?? [];
  const totals = estimate.totals;
  const discount = Number(totals?.discount || 0);
  const taxLines =
    totals?.tax_lines && totals.tax_lines.length > 0
      ? totals.tax_lines.map((line) => ({ label: line.label, amount: line.amount }))
      : [{ label: "HST", amount: totals?.hst ?? 0 }];

  const hasTiers = tiers.length > 0;
  const financing = (chosenTier?.financing ?? estimate.financing) || null;
  const summaryTotal = chosenTier?.total ?? totals?.total ?? 0;
  const summaryDeposit = chosenTier ? chosenTier.deposit ?? estimate.deposit ?? 0 : estimate.deposit ?? 0;
  const isAccepted = estimate.status === "accepted";
  const isLost = estimate.status === "lost";
  const canAccept = estimate.can_accept && !isAccepted && !isLost;

  const trimmedName = name.trim();
  const missing: string[] = [];
  if (hasTiers && !chosenTier) missing.push("choose an option");
  if (trimmedName.length < 2) missing.push("enter your full name");
  if (!signature) missing.push("sign");
  if (!agreed) missing.push("tick the acceptance box");
  const ready = missing.length === 0;

  const handleAccept = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || submitting || !signature) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const updated = await acceptPublicEstimate(token, {
        name: trimmedName,
        signature,
        tier_id: hasTiers ? chosenTier?.id ?? null : null,
        accepted_terms: true,
      });
      setEstimate(updated);
      syncTierSelection(updated);
      setJustAccepted(true);
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      topRef.current?.focus({ preventScroll: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "We couldn't record your acceptance. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const contactLinks = (
    <>
      {company.phone ? (
        <a href={telHref(company.phone)} className="font-semibold underline decoration-1 underline-offset-2 hover:no-underline">
          {company.phone}
        </a>
      ) : null}
      {company.phone && company.email ? " or " : null}
      {company.email ? (
        <a href={`mailto:${company.email}`} className="font-semibold underline decoration-1 underline-offset-2 hover:no-underline">
          {company.email}
        </a>
      ) : null}
    </>
  );

  const hasContact = Boolean(company.phone || company.email);

  // What the summary shows: the option picked, or the estimate as quoted. Only the latter has a discount and tax in parts.
  const asQuoted = !chosenTier || Math.abs(Number(chosenTier.total || 0) - Number(totals?.total || 0)) < 0.01;
  const summaryLines = asQuoted ? taxLines : [{ label: taxLines.length === 1 ? taxLines[0].label : totals?.tax_label || "HST", amount: Number(chosenTier?.hst || 0) }];
  const payments = paymentAmounts(copy?.payment_schedule, Number(summaryTotal), Number(summaryDeposit));
  const quotedName = tiers.find((tier) => tier.id === estimate.quoted_tier)?.name;
  const undecided = hasTiers && !chosenTier;

  // Options that change the windows and options that change the door, each under its own heading (one is picked overall).
  const doorChoices = tiers.filter((tier) => Array.isArray(tier.door_ids));
  const otherChoices = tiers.filter((tier) => !Array.isArray(tier.door_ids));
  const optionGroups = doorChoices.length && otherChoices.length
    ? [{ label: "Windows", tiers: otherChoices }, { label: "Door", tiers: doorChoices }]
    : [{ label: "", tiers }];

  const optionCard = (tier: PublicTier) => {
    const checked = tier.id === chosenTierId;
    const monthly = lowestMonthly(tier.financing);
    const door = optionDoors.get(tier.id);
    const finish = door ? doorCardHeading(door, 1).sub.replace(/^To supply and install · /, "") : "";
    return (
      <label
        key={tier.id}
        className={`relative flex flex-col rounded-xl border p-5 transition print:break-inside-avoid focus-within:ring-2 focus-within:ring-[#248fd0] focus-within:ring-offset-2 ${canAccept ? "cursor-pointer" : "cursor-default"} ${
          checked ? "border-[#1b74ae] bg-[#eef5fb] shadow-[inset_0_0_0_1px_#1b74ae,0_6px_18px_rgba(8,36,58,0.07)]" : "border-[#d5e2ec] bg-white hover:border-[#9cc4de]"
        } ${chosenTierId && !checked ? "print:hidden" : ""}`}
      >
        <input
          type="radio"
          name={`${uid}-tier`}
          value={tier.id}
          checked={checked}
          disabled={!canAccept}
          onChange={() => {
            setChosenTierId(tier.id);
            setSubmitError(null);
          }}
          className="sr-only"
        />
        {door?.drawing ? (
          <span className="mb-3 flex flex-col items-center rounded-lg bg-white/70 py-2">
            <DoorGeometryDrawing geometry={door.drawing} size={150} dimensions title={`${tier.name}, viewed from outside`} />
            {door.drawing.layout_caption ? <span className="mt-1 text-center text-xs text-[#4d6577]">{door.drawing.layout_caption}</span> : null}
          </span>
        ) : null}
        <span className="flex min-h-7 items-center justify-between gap-2">
            <span className="text-lg font-semibold leading-tight text-[#08243a]">{tier.name}</span>
            {checked ? <span className="rounded-full bg-[#d3e6f3] px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-wide text-[#0a5f96]">{isAccepted ? "Accepted" : "Selected"}</span> : null}
          </span>
        {tier.description ? <span className="mt-1 whitespace-pre-line text-sm leading-snug text-[#4d6577]">{tier.description}</span> : null}
        {finish ? <span className="mt-0.5 text-xs text-[#4d6577]">{finish}</span> : null}
        {tier.customer_note ? <span className="mt-1 text-xs leading-snug text-[#7a4a00]">{tier.customer_note}</span> : null}
        <OptionDifferences lines={doorOptions?.differences?.[tier.id]} />
        <span className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-2 pt-4">
          <span>
            <span className="block text-2xl font-bold tracking-tight tabular-nums text-[#08243a]">{tier.total != null ? money(tier.total) : "—"}</span>
            <span className="block text-xs text-[#4d6577]">Tax included{tier.subtotal != null ? ` (${money(tier.subtotal)} + ${totals?.tax_label || "HST"})` : ""}</span>
            {monthly != null ? <span className="mt-1 block text-sm font-medium text-[#0a5f96]">or from {money(monthly)}/mo</span> : null}
          </span>
          {checked ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#1b74ae" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="mb-1 h-6 w-6"><path d="M20 6 9 17l-5-5" /></svg>
          ) : canAccept ? <span aria-hidden="true" className="rounded-lg border border-[#c3d6e4] bg-white px-4 py-2 text-sm font-semibold text-[#08243a] print:hidden">Select</span> : null}
        </span>
      </label>
    );
  };

  return (
    <PortalShell>
      <div className="border-b border-[#dfe9f1] bg-white print:border-0">
        <div className="mx-auto flex max-w-[78rem] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3.5 sm:px-6 lg:px-8 print:px-0">
          <img src="/branding/better-view-solutions.png" alt={companyName} className="h-11 w-auto sm:h-12" />
          <div className="flex items-center gap-4 text-sm">
            <p className="text-right leading-tight text-[#4d6577]">
              {isAccepted ? "Accepted estimate" : "Estimate"}
              <span className="block font-semibold text-[#08243a]">{estimate.estimate_number || ""}{estimate.revision_number > 1 ? ` · Revision ${estimate.revision_number}` : ""}</span>
            </p>
            <button type="button" onClick={() => window.print()} className={`${buttonBase} border border-[#cfdce6] bg-white text-[#08243a] hover:border-[#248fd0] max-sm:hidden print:hidden`}>Print</button>
          </div>
        </div>
      </div>

      <main className={`mx-auto max-w-[78rem] px-4 py-6 sm:px-6 sm:py-10 lg:px-8 print:max-w-none print:p-0 ${canAccept ? "pb-28 sm:pb-12" : ""}`}>
        {/* Status banners */}
        <div ref={topRef} tabIndex={-1} className="space-y-3 focus:outline-none [&:not(:empty)]:mb-8" aria-live="polite">
          {estimate.superseded_by ? (
            <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 print:hidden">
              <p className="font-semibold">A newer version of this estimate is available</p>
              <p className="mt-1">
                Your estimate has been updated since this version was sent.{" "}
                <a
                  href={`/estimate/${encodeURIComponent(estimate.superseded_by)}`}
                  className="font-semibold text-amber-900 underline decoration-1 underline-offset-2 hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                >
                  View the latest estimate →
                </a>
              </p>
            </div>
          ) : null}

          {isAccepted ? (
            <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-900 sm:p-5">
              <div className="flex items-start gap-3">
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600">
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                    clipRule="evenodd"
                  />
                </svg>
                <div className="min-w-0">
                  <p className="font-semibold">{justAccepted ? "Thank you — your estimate has been accepted" : "This estimate has been accepted"}</p>
                  {estimate.accepted ? (
                    <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                      <div className="flex gap-1.5"><dt className="text-emerald-800">Accepted by:</dt><dd className="font-medium">{estimate.accepted.name}</dd></div>
                      <div className="flex gap-1.5"><dt className="text-emerald-800">Date:</dt><dd className="font-medium">{dateLabel(estimate.accepted.accepted_at)}</dd></div>
                      {estimate.accepted.tier_name ? (
                        <div className="flex gap-1.5"><dt className="text-emerald-800">Option:</dt><dd className="font-medium">{estimate.accepted.tier_name}</dd></div>
                      ) : null}
                      {estimate.accepted.total != null ? (
                        <div className="flex gap-1.5"><dt className="text-emerald-800">Total:</dt><dd className="font-medium tabular-nums">{money(estimate.accepted.total)}</dd></div>
                      ) : null}
                      {Number(estimate.accepted.deposit || 0) > 0 ? (
                        <div className="flex gap-1.5"><dt className="text-emerald-800">Deposit due:</dt><dd className="font-medium tabular-nums">{money(estimate.accepted.deposit)}</dd></div>
                      ) : null}
                    </dl>
                  ) : null}
                  <p className="mt-2 text-sm text-emerald-800">
                    {justAccepted ? "We've received your signature and will be in touch shortly to schedule the next steps." : "Our team will be in touch about next steps."}
                    {hasContact ? <> Questions? Reach us at {contactLinks}.</> : null}
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {isLost ? (
            <div role="status" className="rounded-xl border border-slate-300 bg-slate-100 p-4 text-sm text-[#08243a]">
              <p className="font-semibold">This estimate is closed</p>
              <p className="mt-1">It can no longer be accepted online.{hasContact ? <> If you'd like to revisit your project, contact us at {contactLinks}.</> : null}</p>
            </div>
          ) : null}

          {estimate.expired && !isAccepted && !isLost ? (
            <div role="status" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
              <p className="font-semibold">This estimate expired on {dateLabel(estimate.valid_until)}</p>
              <p className="mt-1">
                Pricing may have changed.{" "}
                {hasContact ? <>Please contact us at {contactLinks} for an updated estimate.</> : "Please contact us for an updated estimate."}
              </p>
            </div>
          ) : null}
        </div>

        <header className="mt-2">
          <h1 className="text-[2rem] font-bold leading-[1.1] tracking-[-0.02em] text-[#08243a] [text-wrap:balance] sm:text-[2.6rem]">{productTitle(windowLines, doorOptions?.openings ?? doorOpenings)}</h1>
          <p className="mt-2 text-lg text-[#4d6577]">Prepared for {estimate.customer_name || "you"}{estimate.company_name ? `, ${estimate.company_name}` : ""}</p>
          <p className="mt-2 flex items-center gap-2 text-sm text-[#4d6577]">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" /></svg>
            <span>Estimate prepared {dateLabel(estimate.estimate_date)}{estimate.valid_until ? <span className={estimate.expired && !isAccepted ? "font-semibold text-rose-700" : ""}> · {estimate.expired && !isAccepted ? "Expired" : "Valid until"} {dateLabel(estimate.valid_until)}</span> : null}</span>
          </p>
        </header>

        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_21.5rem] lg:gap-10 print:mt-5 print:block">
          <div className="min-w-0 space-y-9 print:space-y-5">
            {/* Options, first: what the customer has to decide. */}
            {hasTiers ? (
              <section aria-labelledby={ids.options}>
                <fieldset>
                  <legend className="sr-only">Choose an option</legend>
                  <Heading id={ids.options}>{canAccept ? "Choose your option" : "Your options"}</Heading>
                  {optionGroups.map((group) => (
                    <div key={group.label || "all"} className="mb-5 last:mb-0">
                      {group.label ? <h3 className="mb-2.5 text-sm font-semibold text-[#4d6577]">{group.label}</h3> : null}
                      <div className={`grid gap-3 sm:gap-4 ${columns(group.tiers.length)}`}>{group.tiers.map(optionCard)}</div>
                    </div>
                  ))}
                  {optionGroups.length > 1 && canAccept ? <p className="mt-3 text-sm text-[#4d6577]">Want one of these windows with another door? Tell us and we&apos;ll price that too.</p> : null}
                  {undecided && canAccept ? <p className="mt-3 text-sm text-[#4d6577]">Select the option you&apos;d like to go ahead with.</p> : null}
                </fieldset>
              </section>
            ) : null}

            {estimate.description ? (
              <section>
                <Heading>About the project</Heading>
                <p className="whitespace-pre-line text-[0.95rem] leading-relaxed text-[#24435a]">{estimate.description}</p>
              </section>
            ) : null}

            <section aria-labelledby={`${uid}-included`} className="space-y-6">
              <div>
                <Heading id={`${uid}-included`}>What&apos;s included</Heading>
                {quotedName && !asQuoted && windowLines.length ? <p className="-mt-1 text-sm text-[#4d6577]">The drawings and prices below are for {quotedName}. {chosenTier?.name} changes them as described above; its total is in the summary.</p> : null}
              </div>

              {windowLines.length > 0 ? (
                <div>
                  <SubHeading amount={sections.windows.base_subtotal ?? sections.windows.subtotal}>Windows</SubHeading>
                  <WindowSpecsBox shared={windowSpecs.shared} />
                  {windowBlocks.map((group) => (
                    <div key={group.label || "all"} className="mt-4">
                      {group.label ? (
                        <p className="mb-2.5 flex items-baseline justify-between gap-3 border-b border-[#dfe9f1] pb-1.5 text-sm font-semibold text-[#08243a]">
                          <span>{group.label} <span className="font-normal text-[#4d6577]">· {group.indexes.length} window{group.indexes.length === 1 ? "" : "s"}</span></span>
                          <span className="tabular-nums">{money(group.indexes.reduce((sum, i) => sum + Number(windowLines[i].line_total || 0), 0))}</span>
                        </p>
                      ) : null}
                      <ul className={`grid grid-cols-1 gap-3 sm:gap-4 print:grid-cols-3 ${columns(group.indexes.length)}`}>
                        {group.indexes.map((index) => {
                          const line = windowLines[index];
                          const { type, detail } = windowLineParts(windowSpecs.own[index] ?? line.description);
                          return (
                            <li key={line.id} className="flex flex-col overflow-hidden rounded-xl border border-[#d5e2ec] bg-white print:break-inside-avoid">
                              {line.drawing ? (
                                <span className="flex h-40 items-center justify-center bg-[#eaf1f7] p-3"><WindowUnitDrawing geometry={line.drawing} size={136} showDimensions labelPx={9} showIndexes={false} title={`Window ${index + 1}, viewed from outside`} /></span>
                              ) : null}
                              <span className="flex flex-1 flex-col p-4">
                                <span className="flex items-baseline justify-between gap-2">
                                  <span className="text-[0.98rem] font-semibold leading-tight text-[#08243a]">{line.location || type || `Window ${index + 1}`}</span>
                                  <span className="text-xs tabular-nums text-[#4d6577]">{index + 1}</span>
                                </span>
                                {line.location ? <span className="mt-1 text-sm font-medium leading-snug text-[#24435a]">{type}</span> : null}
                                {detail ? <span className="mt-0.5 text-[0.82rem] leading-snug text-[#4d6577]">{detail}</span> : null}
                                {line.energy ? <span className="mt-1 text-xs leading-snug text-[#4d6577]">{line.energy}</span> : null}
                                <span className="mt-auto flex items-baseline justify-between gap-2 pt-3">
                                  <span className="text-[1.02rem] font-bold tabular-nums text-[#08243a]">{money(line.line_total)}</span>
                                  {line.qty > 1 ? <span className="text-xs tabular-nums text-[#4d6577]">{line.qty} × {money(line.unit_price)}</span> : null}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Doors offered as options: every option's door, with its own price. Else the doors that are part of the price. */}
              {doorOptions || doorOpenings.length > 0 ? (
                <div>
                  <SubHeading amount={doorOptions ? undefined : sections.doors.base_subtotal ?? sections.doors.subtotal}>{doorOptions ? "Your door options" : doorOpenings.length > 1 ? "Doors" : "Door"}</SubHeading>
                  <div className="space-y-5">
                    {doorOptions ? doorOptions.openings.map((opening, openingIndex) => (
                      <DoorOpeningCard
                        key={opening.id}
                        opening={opening}
                        housePhotoSrc={opening.house_photo ? publicHousePhotoUrl(token, opening.house_photo.id) : null}
                        index={openingIndex + 1}
                        kicker={doorOptionKicker(opening, openingIndex + 1)}
                        everyOption={opening.in_every_option}
                        price={money(opening.base_subtotal ?? opening.subtotal)}
                        taxLabel={totals?.tax_label || "HST"}
                      />
                    )) : doorOpenings.map((opening, openingIndex) => (
                      <DoorOpeningCard
                        key={opening.id}
                        opening={opening}
                        housePhotoSrc={opening.house_photo ? publicHousePhotoUrl(token, opening.house_photo.id) : null}
                        index={openingIndex + 1}
                        price={money(opening.base_subtotal ?? opening.subtotal)}
                        taxLabel={totals?.tax_label || "HST"}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {adderLines.length > 0 ? (
                <div>
                  <SubHeading amount={sections.adders?.subtotal}>Additional work</SubHeading>
                  <ul className="divide-y divide-[#e3ebf2] rounded-xl border border-[#d5e2ec] bg-white">
                    {adderLines.map((line) => (
                      <li key={line.id} className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
                        <span className="min-w-0"><span className="block font-semibold text-[#08243a]">{line.name}</span>{line.note ? <span className="mt-0.5 block whitespace-pre-line text-[0.82rem] text-[#4d6577]">{line.note}</span> : null}</span>
                        <span className="shrink-0 text-right tabular-nums"><span className="block font-semibold text-[#08243a]">{money(line.line_total)}</span>{line.qty > 1 ? <span className="block text-xs text-[#4d6577]">{line.qty} × {money(line.unit_price)}</span> : null}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {/* Product details by collection */}
            {copy?.collections?.length ? (
              <section>
                <Heading>About your windows</Heading>
                <div className="space-y-3">
                  {copy.collections.map((block) => (
                    <div key={block.key} className="rounded-xl bg-[#f1f6fa] p-4 ring-1 ring-[#dfe9f1] print:break-inside-avoid print:bg-white">
                      <h3 className="text-sm font-semibold text-[#08243a]">{block.title}</h3>
                      <div className="mt-1 space-y-0.5 text-sm text-[#24435a]">
                        {block.summary.map((line) => <p key={line}>{line}</p>)}
                      </div>
                      {block.features.length ? (
                        <ul className="mt-3 list-disc gap-x-8 space-y-1 pl-5 text-xs leading-relaxed text-[#4d6577] sm:columns-2">
                          {block.features.map((line) => <li key={line} className="break-inside-avoid">{line}</li>)}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {financing?.options?.length ? (
              <section aria-labelledby={`${uid}-financing`}>
                <Heading id={`${uid}-financing`}>Pay monthly instead</Heading>
                <FinancingPanel financing={financing} tierName={chosenTier?.financing ? chosenTier.name : null} />
              </section>
            ) : null}

            {/* General notes & terms of payment (company's standing copy) */}
            {copy?.general_notes?.length || copy?.payment_terms?.length ? (
              <Card>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-5">
                  {copy.general_notes.length ? (
                    <div className={copy.payment_terms.length ? "md:col-span-3" : "md:col-span-5"}>
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-[#0a5f96]">General notes</h2>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#24435a]">
                        {copy.general_notes.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  {copy.payment_terms.length ? (
                    <div className={copy.general_notes.length ? "md:col-span-2" : "md:col-span-5"}>
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-[#0a5f96]">Terms of payment</h2>
                      <div className="mt-2 space-y-1 text-sm leading-relaxed text-[#24435a]">
                        {copy.payment_terms.map((line) => <p key={line}>{line}</p>)}
                      </div>
                    </div>
                  ) : null}
                </div>
              </Card>
            ) : null}

            {/* Notes & terms */}
            {estimate.notes || estimate.terms ? (
              <Card>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  {estimate.notes ? (
                    <div>
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-[#0a5f96]">Notes</h2>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#24435a]">{estimate.notes}</p>
                    </div>
                  ) : null}
                  {estimate.terms ? (
                    <div className={estimate.notes ? "" : "md:col-span-2"}>
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-[#0a5f96]">Terms</h2>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#24435a]">{estimate.terms}</p>
                    </div>
                  ) : null}
                </div>
              </Card>
            ) : null}

            {/* Acceptance */}
            {canAccept ? (
              <Card id="accept" labelledBy={`${uid}-accept`} className="scroll-mt-6 border-[#cfe0ec] ring-1 ring-[#cfe0ec] print:hidden">
                <Heading id={`${uid}-accept`}>Accept and sign</Heading>
                <div className="mb-6 rounded-xl bg-[#f1f6fa] p-4 ring-1 ring-[#dfe9f1]">
                  <dl className="space-y-1.5 text-sm">
                    {hasTiers ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#4d6577]">Option</dt>
                        <dd className="font-medium text-[#08243a]">{chosenTier ? chosenTier.name : <span className="text-[#4d6577]">Not selected yet</span>}</dd>
                      </div>
                    ) : null}
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#4d6577]">Total (incl. tax)</dt>
                      <dd className="font-semibold tabular-nums text-[#08243a]">{hasTiers && !chosenTier ? "—" : money(summaryTotal)}</dd>
                    </div>
                    {Number(summaryDeposit) > 0 && (!hasTiers || chosenTier) ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#4d6577]">Deposit due on acceptance</dt>
                        <dd className="font-semibold tabular-nums text-[#08243a]">{money(summaryDeposit)}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>

                <form onSubmit={handleAccept} noValidate className="space-y-5">
                  <div>
                    <label htmlFor={ids.name} className="block text-sm font-medium text-[#08243a]">
                      Full name
                    </label>
                    <input
                      id={ids.name}
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      disabled={submitting}
                      required
                      minLength={2}
                      className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-[#08243a] shadow-sm placeholder:text-slate-400 focus:border-[#248fd0] focus:outline-none focus:ring-2 focus:ring-[#248fd0]/30 disabled:bg-slate-100"
                      placeholder="Your full name"
                    />
                  </div>

                  <div>
                    <p id={`${ids.signature}-label`} className="block text-sm font-medium text-[#08243a]">
                      Signature
                    </p>
                    <div className="mt-1.5" aria-labelledby={`${ids.signature}-label`} role="group">
                      <SignaturePad id={ids.signature} onChange={setSignature} disabled={submitting} />
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <input
                      id={ids.terms}
                      type="checkbox"
                      checked={agreed}
                      onChange={(event) => setAgreed(event.target.checked)}
                      disabled={submitting}
                      required
                      className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-[#1b74ae] focus:ring-2 focus:ring-[#248fd0] focus:ring-offset-2"
                    />
                    <label htmlFor={ids.terms} className="text-sm leading-relaxed text-[#24435a]">
                      I accept this estimate and its terms
                      {hasTiers && chosenTier ? <span className="text-[#4d6577]"> ({chosenTier.name}, {money(summaryTotal)})</span> : null}
                    </label>
                  </div>

                  {submitError ? (
                    <div id={ids.error} role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
                      {submitError}
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p id={ids.hint} className="text-xs text-[#4d6577]" aria-live="polite">
                      {ready ? "Your signature and name will be recorded with today's date." : `To accept, please ${missing.join(", ")}.`}
                    </p>
                    <button
                      type="submit"
                      disabled={!ready || submitting}
                      aria-describedby={`${ids.hint}${submitError ? ` ${ids.error}` : ""}`}
                      className={`${buttonBase} w-full bg-[#1b74ae] px-6 py-3 text-base text-white shadow-sm hover:bg-[#0a5f96] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-[#4d6577] sm:w-auto`}
                    >
                      {submitting ? (
                        <>
                          <svg aria-hidden="true" className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
                            <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                          </svg>
                          Submitting…
                        </>
                      ) : (
                        "Accept estimate"
                      )}
                    </button>
                  </div>
                </form>
              </Card>
            ) : null}
          </div>

          {/* The price, always in view on computers; on phones it follows the products, with a bar at the bottom. */}
          <aside className="space-y-4 lg:sticky lg:top-6 print:mt-5 print:break-inside-avoid" aria-label="Price summary">
            <div className="rounded-2xl border border-[#cfe0ec] bg-[#eaf2f9] p-5 shadow-[0_14px_36px_rgba(8,36,58,0.1)] sm:p-6 print:bg-white print:shadow-none">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[#08243a]">{chosenTier ? `${chosenTier.name} summary` : "Price summary"}</h2>
                {chosenTier || isAccepted ? <span className="rounded-full bg-[#d3e6f3] px-3 py-1 text-xs font-semibold text-[#0a5f96]">{isAccepted ? "Accepted" : "Selected"}</span> : null}
              </div>
              {undecided && doorOptions ? (
                <p className="mt-4 text-sm leading-relaxed text-[#24435a]">Choose an option to see its total.</p>
              ) : (
                <dl className="mt-4 space-y-2.5 text-[0.95rem]">
                  {asQuoted && discount > 0 ? (
                    <>
                      <SummaryRow label="Original subtotal" value={money(totals.base_subtotal)} />
                      <SummaryRow label="Offer discount" value={`−${money(discount)}`} good />
                    </>
                  ) : null}
                  <SummaryRow label="Subtotal" value={money(asQuoted ? totals?.subtotal : chosenTier?.subtotal)} />
                  {summaryLines.map((line, index) => <SummaryRow key={`${line.label}-${index}`} label={line.label} value={money(line.amount)} />)}
                  <div className="flex items-baseline justify-between gap-4 border-t border-[#c3d6e4] pt-4">
                    <dt className="text-lg font-semibold text-[#08243a]">Total</dt>
                    <dd className="text-[1.75rem] font-bold leading-none tracking-tight tabular-nums text-[#08243a]">{money(summaryTotal)}</dd>
                  </div>
                </dl>
              )}
              {payments.length && !(undecided && doorOptions) ? (
                <div className="mt-4 space-y-1 text-sm text-[#24435a]">
                  {payments.map((item) => <p key={item.label} className="flex justify-between gap-3"><span>{item.percent} {item.label}</span><span className="font-semibold tabular-nums text-[#08243a]">{money(item.amount)}</span></p>)}
                </div>
              ) : Number(summaryDeposit) > 0 && !undecided ? (
                <p className="mt-4 flex justify-between gap-3 text-sm text-[#24435a]"><span>Deposit due on acceptance</span><span className="font-semibold tabular-nums text-[#08243a]">{money(summaryDeposit)}</span></p>
              ) : null}
              <div className="mt-5 space-y-2.5 print:hidden">
                {canAccept ? <a href="#accept" className={`${buttonBase} w-full bg-[#1b74ae] py-3 text-base text-white hover:bg-[#0a5f96]`}>Accept and sign</a> : null}
                <a href={publicEstimatePdfUrl(token)} target="_blank" rel="noopener noreferrer" className={`${buttonBase} w-full border border-[#c3d6e4] bg-white/60 py-3 text-base text-[#08243a] hover:border-[#248fd0] hover:bg-white`}>
                  Download PDF<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </div>
              {canAccept ? <p className="mt-4 text-[0.82rem] leading-relaxed text-[#4d6577] print:hidden">Read the terms and sign on this page. Nothing is agreed until you sign.</p> : null}
              {undecided && !doorOptions ? <p className="mt-3 text-[0.82rem] leading-relaxed text-[#4d6577]">This is the price as quoted. Choose an option to see its total.</p> : null}
              {gstNumber ? <p className="mt-3 text-xs text-[#4d6577]">GST/HST No. {gstNumber}</p> : null}
            </div>

            <div className="rounded-2xl border border-[#dfe9f1] bg-white p-5 text-sm leading-relaxed text-[#4d6577] sm:p-6">
              <p className="font-semibold text-[#08243a]">{estimate.project_name || "Your project"}</p>
              {estimate.project_address ? <p className="whitespace-pre-line">{estimate.project_address}</p> : null}
              {estimate.salesperson ? <p className="mt-2">Your representative: <span className="font-medium text-[#08243a]">{estimate.salesperson}</span></p> : null}
              <address className="mt-3 border-t border-[#e3ebf2] pt-3 not-italic">
                <p className="font-semibold text-[#08243a]">{companyName}</p>
                {company.address ? <p className="whitespace-pre-line">{company.address}</p> : null}
                {company.phone ? <p><a href={telHref(company.phone)} className="font-medium text-[#0a5f96] hover:underline">{company.phone}</a></p> : null}
                {company.email ? <p><a href={`mailto:${company.email}`} className="break-all font-medium text-[#0a5f96] hover:underline">{company.email}</a></p> : null}
                {company.website ? <p><a href={websiteHref(company.website)} target="_blank" rel="noopener noreferrer" className="font-medium text-[#0a5f96] hover:underline">{company.website.replace(/^https?:\/\//i, "")}</a></p> : null}
              </address>
            </div>
          </aside>
        </div>

        <footer className="pb-4 pt-12 text-center text-xs text-[#4d6577]">
          <p className="font-medium text-[#4d6577]">{companyName}</p>
          <p className="mt-1">
            {[company.phone, company.email, company.website].filter(Boolean).join(" · ")}
          </p>
        </footer>
      </main>

      {/* Sticky mobile call-to-action */}
      {canAccept ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#d5e2ec] bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur sm:hidden print:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs text-[#4d6577]">{hasTiers ? (chosenTier ? chosenTier.name : "Choose an option") : "Total (incl. tax)"}</p>
              <p className="text-lg font-bold tabular-nums text-[#08243a]">{hasTiers && !chosenTier ? "—" : money(summaryTotal)}</p>
            </div>
            <a href="#accept" className={`${buttonBase} shrink-0 bg-[#1b74ae] text-white hover:bg-[#0a5f96]`}>
              Review &amp; accept
            </a>
          </div>
        </div>
      ) : null}
    </PortalShell>
  );
}
