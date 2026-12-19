"use client";

import { type ReactNode, useState } from "react";
import type { FitAnswer, FitEnergy, HousePackage, WindowFit } from "@/lib/api";
import { packagesInTierOrder, tierForPackage, type TierKey } from "@/lib/goodBetterBest";
import { forCustomer, packageEnergyLine, packageStar } from "@/lib/housePackages";
import { InternalOnly, useViewMode } from "@/lib/viewMode";
import { fitWords, lowerFirst } from "@/lib/windowFit";

/** Each line as it would be on a package, before anything changes: made or not, and ENERGY STAR (services/window_fit.py). */
export type PackagePreview = {
  pkg: HousePackage;
  loading: boolean;
  rows: Array<{ id: string; label: string; skipped?: string; door?: boolean; fit?: WindowFit | null }>;
};

const TIER_PILL: Record<TierKey, string> = {
  good: "bg-sky-100 text-sky-800",
  better: "bg-indigo-100 text-indigo-800",
  best: "bg-amber-100 text-amber-900",
};

/** One green badge: the package's ENERGY STAR level across its styles. */
function StarBadge({ star }: { star: "most_efficient" | "qualified" | null }) {
  if (!star) return null;
  return star === "most_efficient"
    ? <span className="inline-flex items-center rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">ENERGY STAR Most Efficient</span>
    : <span className="inline-flex items-center rounded-full border border-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">ENERGY STAR</span>;
}

/** A small round mark: made (green tick), check first (amber !), not made (red cross), or waiting. */
function Mark({ tone }: { tone: "ok" | "warn" | "no" | "wait" | "door" }) {
  const look = { ok: "bg-emerald-100 text-emerald-700", warn: "bg-amber-100 text-amber-800", no: "bg-rose-100 text-rose-700", wait: "bg-slate-100 text-slate-400", door: "bg-slate-100 text-slate-500" }[tone];
  const glyph = { ok: "✓", warn: "!", no: "✕", wait: "…", door: "–" }[tone];
  return <span aria-hidden className={`mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${look}`}>{glyph}</span>;
}

/** "ENERGY STAR · ER 38" in a quiet line, for the rep. */
function EnergyWords({ energy }: { energy: FitEnergy }) {
  if (!energy.rated) return <span className="text-slate-400">No rating on file</span>;
  return (
    <span className={energy.energy_star ? "font-semibold text-emerald-700" : "text-slate-500"}>
      {energy.energy_star ? (energy.most_efficient ? "Most Efficient" : "ENERGY STAR") : "Not ENERGY STAR"}<span className="font-normal text-slate-400"> · ER {energy.er}</span>
    </span>
  );
}

const toneOf = (status: FitAnswer["status"]) => (status === "fits" ? "ok" : status === "no" ? "no" : "warn");

/** The window being built, on this package: made or not, and its energy, in one line. */
function ThisWindow({ fit }: { fit: FitAnswer }) {
  const words = fitWords(fit.status, fit.reasons[0] || fit.notes[0]);
  return (
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-white/70 px-2 py-1.5 text-xs ring-1 ring-slate-200" title={words?.detail || undefined}>
      <Mark tone={toneOf(fit.status)} />
      <span>
        <span className="font-semibold text-slate-800">This window: {fit.status === "fits" ? "made" : lowerFirst(words?.title || "")}</span>
        <span className="block"><EnergyWords energy={fit.energy} /></span>
      </span>
    </p>
  );
}

function PreviewRow({ row }: { row: PackagePreview["rows"][number] }) {
  const fit = row.fit;
  let tone: Parameters<typeof Mark>[0]["tone"] = "wait";
  let what: ReactNode = <span className="text-slate-400">Checking…</span>;
  let more: ReactNode = null;
  if (row.skipped) {
    tone = "door";
    what = <span className="text-slate-600">Stays as it is</span>;
    more = row.skipped;
  } else if (row.door) {
    tone = "door";
    what = <span className="text-slate-600">Patio door: takes the package&apos;s door glass</span>;
  } else if (fit === null) {
    tone = "door";
    what = <span className="text-slate-600">Not checked here</span>;
  } else if (fit) {
    tone = toneOf(fit.status);
    const words = fitWords(fit.status, fit.reasons[0] || fit.notes[0]);
    what = fit.status === "fits" ? <span className="text-slate-700">Can switch</span>
      : <span className={fit.status === "no" ? "font-semibold text-rose-700" : "font-semibold text-amber-800"}>{words?.title}{fit.status === "no" ? ": stays as it is" : ""}</span>;
    more = fit.status === "fits" ? null : words?.detail;
  }
  return (
    <li className="flex items-start gap-2.5 py-2">
      <Mark tone={tone} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span><span className="font-semibold text-slate-900">{row.label}</span> <span className="text-slate-400">·</span> {what}</span>
          {fit && !row.skipped && !row.door ? <span className="text-[11px]"><EnergyWords energy={fit.energy} /></span> : null}
        </p>
        {more ? <p className="text-[11px] leading-snug text-slate-500">{more}</p> : null}
      </div>
    </li>
  );
}

/** The Natural Resources Canada listing behind each style's rating, linked, for the rep. */
function PackageNrcan({ pkg }: { pkg: HousePackage }) {
  const rows = Object.entries(pkg.energy).filter(([, rating]) => rating);
  if (!rows.length) return null;
  return (
    <p className="mt-1 text-[11px] text-slate-500" data-testid="package-nrcan">
      NRCan:{" "}
      {rows.map(([op, rating], index) => (
        <span key={op}>
          {index ? " · " : ""}
          {op}{" "}
          {rating?.nrcan ? (
            <a href={rating.nrcan.url} target="_blank" rel="noreferrer" className="underline" title={`${rating.nrcan.model} · listed until ${rating.nrcan.listed_until}`}>{rating.nrcan.ref}</a>
          ) : (
            <span className="text-amber-700">not listed</span>
          )}
        </span>
      ))}
    </p>
  );
}

/** "Put every window on Classic triple?": each line as it would be, then switch the ones that are made, or all. */
function PackagePreviewPanel({ preview, onConfirm, onCancel }: { preview: PackagePreview; onConfirm?: (only: "made" | "all") => void; onCancel?: () => void }) {
  const windows = preview.rows.filter((row) => !row.skipped);
  const unmade = preview.rows.filter((row) => row.fit?.status === "no").length;
  const switching = windows.length - unmade;
  const lost = preview.rows.filter((row) => row.fit && !row.skipped && !row.door && row.fit.status !== "no" && !row.fit.energy.energy_star).length;
  const summary = preview.loading
    ? "Checking each window against the price book…"
    : [
      `${switching} of ${windows.length} can switch.`,
      unmade ? `${unmade} can't be made this way and will stay as ${unmade === 1 ? "it is" : "they are"}.` : "",
      lost ? `${lost} won't be ENERGY STAR.` : "",
    ].filter(Boolean).join(" ");
  return (
    <div className="mt-4 rounded-xl border border-brand-200 bg-white p-4 shadow-sm" role="region" aria-label={`${preview.pkg.name} on every line`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-900">Put every window on {preview.pkg.name}?</p>
          <p className="mt-0.5 text-xs text-slate-600" role="status">{summary}</p>
        </div>
        <button type="button" aria-label="Close" className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100" onClick={onCancel}>✕</button>
      </div>
      <ul className="mt-2 divide-y divide-slate-100 text-xs">{preview.rows.map((row) => <PreviewRow key={row.id} row={row} />)}</ul>
      <details className="mt-1 text-[11px] text-slate-500">
        <summary className="cursor-pointer select-none font-semibold text-slate-600">What changes on each window</summary>
        <p className="mt-1">Windows move to {preview.pkg.series_label || preview.pkg.series} with its glass, the 1&quot; brickmould that fits the frame and a primed jamb (measured depths stay). Patio doors take the package&apos;s door glass, EP326 brickmould and kick lock. Colour, size, grilles and safety / privacy glass stay as they are.</p>
      </details>
      <div className="mt-3 flex flex-wrap gap-2">
        {unmade ? (
          <button type="button" disabled={preview.loading} className="min-h-[2.5rem] rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60" onClick={() => onConfirm?.("made")}>
            Switch the {switching} that can
          </button>
        ) : null}
        <button type="button" disabled={preview.loading} className={`min-h-[2.5rem] rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${unmade ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50" : "bg-brand-600 text-white hover:bg-brand-700"}`} onClick={() => onConfirm?.("all")}>
          {unmade ? `Switch all ${windows.length} anyway` : `Switch all ${windows.length}`}
        </button>
        <button type="button" className="min-h-[2.5rem] rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Better View's house packages as Good, Better, Best: one promise and one energy badge each, how the
 * window being built comes out on it, and the price book's reasons behind "Why we quote it".
 * "Use for this window" sets the line being built; "Use for all" shows every line first.
 */
export default function HousePackages({
  packages,
  activeId,
  lineCount,
  onUse,
  onApplyAll,
  notice,
  preview,
  onConfirm,
  onCancel,
  thisLine,
}: {
  packages: HousePackage[];
  /** The package the line being built already matches, if any. */
  activeId: string | null;
  lineCount: number;
  onUse: (pkg: HousePackage) => void;
  onApplyAll: (pkg: HousePackage) => void;
  notice?: { tone: "ok" | "error"; text: string } | null;
  /** "Use for all" shows each line on the package first; then switch the ones that are made, or all of them. */
  preview?: PackagePreview | null;
  onConfirm?: (only: "made" | "all") => void;
  onCancel?: () => void;
  /** The window being built, on each package (by package id): made or not, and ENERGY STAR. */
  thisLine?: Record<string, FitAnswer>;
}) {
  const [open, setOpen] = useState(true);
  const { internal } = useViewMode();
  const words = (text: string) => (internal ? text : forCustomer(text));
  if (!packages.length) return null;
  const includes = packages[0]?.includes || [];
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="House packages">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Good, Better, Best</h2>
          <p className="text-xs text-slate-500">Our house packages: one tap sets the frame and glass. Colour, size, grilles and safety or privacy glass stay as they are.</p>
        </div>
        <button type="button" className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open ? (
        <>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {packagesInTierOrder(packages).map((pkg) => {
              const active = pkg.id === activeId;
              const tier = tierForPackage(pkg);
              return (
                <article key={pkg.id} className={`flex flex-col rounded-xl border p-4 transition ${active ? "border-brand-500 bg-brand-50/60 ring-1 ring-brand-500" : "border-slate-200 bg-white hover:border-slate-300"}`} data-package={pkg.id}>
                  <div className="flex items-center justify-between gap-2">
                    {tier ? <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${TIER_PILL[tier.key]}`}>{tier.name}</span> : <span />}
                    {active ? <span className="text-[11px] font-semibold text-brand-700">✓ On this window</span> : null}
                  </div>
                  <p className="mt-2 text-base font-semibold leading-snug text-slate-900">{pkg.name}</p>
                  <p className="text-[11px] text-slate-500">{pkg.series_label || pkg.series}</p>
                  {tier ? <p className="mt-2 text-xs leading-snug text-slate-700">{tier.why}</p> : null}
                  <div className="mt-2"><StarBadge star={packageStar(pkg)} /></div>
                  {thisLine?.[pkg.id] ? <ThisWindow fit={thisLine[pkg.id]} /> : null}
                  <details className="mt-3 text-xs text-slate-600">
                    <summary className="cursor-pointer select-none font-semibold text-slate-600 hover:text-slate-900">Why we quote it</summary>
                    <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{pkg.role}</p>
                    {packageEnergyLine(pkg) ? <p className="mt-1 text-[11px] font-medium text-emerald-800">{packageEnergyLine(pkg)}</p> : null}
                    <ul className="mt-2 list-disc space-y-1 pl-4">
                      {pkg.why.map((reason) => <li key={reason}>{words(reason)}</li>)}
                    </ul>
                    {pkg.cost_note ? (
                      <InternalOnly>
                        <p className="mt-2 text-[11px] text-slate-500">{pkg.cost_note}</p>
                      </InternalOnly>
                    ) : null}
                    <InternalOnly>
                      <PackageNrcan pkg={pkg} />
                    </InternalOnly>
                  </details>
                  <div className="mt-auto flex flex-wrap gap-2 pt-4">
                    <button type="button" className="min-h-[2.5rem] flex-1 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700" onClick={() => onUse(pkg)}>
                      Use for this window
                    </button>
                    {lineCount ? (
                      <button type="button" className="min-h-[2.5rem] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700" onClick={() => onApplyAll(pkg)}>
                        Use for all {lineCount}
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
          {includes.length ? <p className="mt-3 text-[11px] text-slate-500"><span className="font-semibold text-slate-600">Every package includes:</span> {includes.join(" · ")}.</p> : null}
          {preview ? <PackagePreviewPanel preview={preview} onConfirm={onConfirm} onCancel={onCancel} /> : null}
        </>
      ) : null}
      {notice ? <p className={`mt-2 text-xs ${notice.tone === "error" ? "text-rose-700" : "text-emerald-700"}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</p> : null}
    </section>
  );
}
