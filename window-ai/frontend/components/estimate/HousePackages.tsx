"use client";

import { useState } from "react";
import type { HousePackage } from "@/lib/api";
import { packageEnergyLine } from "@/lib/housePackages";
import { InternalOnly } from "@/lib/viewMode";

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

/**
 * Better View's house packages: Heritage Maximum triple, Classic triple and
 * Classic double + i89, each with its ENERGY STAR ratings and the reasons it is
 * quoted. "Use" sets the line being built; "All lines" moves every saved line.
 */
export default function HousePackages({
  packages,
  activeId,
  lineCount,
  onUse,
  onApplyAll,
  notice,
}: {
  packages: HousePackage[];
  /** The package the line being built already matches, if any. */
  activeId: string | null;
  lineCount: number;
  onUse: (pkg: HousePackage) => void;
  onApplyAll: (pkg: HousePackage) => void;
  notice?: { tone: "ok" | "error"; text: string } | null;
}) {
  const [open, setOpen] = useState(true);
  if (!packages.length) return null;
  const includes = packages[0]?.includes || [];
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="House packages">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">House packages</h2>
          <p className="text-xs text-slate-500">What we quote in each collection, and why. Colour, size, grilles and safety or privacy glass stay as they are.</p>
        </div>
        <button type="button" className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open ? (
        <>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {packages.map((pkg) => {
              const active = pkg.id === activeId;
              const energy = packageEnergyLine(pkg);
              return (
                <article key={pkg.id} className={`flex flex-col rounded-xl border p-3 ${active ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-slate-50"}`} data-package={pkg.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{pkg.name}</p>
                      <p className="text-[11px] text-slate-500">{pkg.series_label || pkg.series}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 ring-1 ring-slate-200">{active ? "In use" : pkg.role}</span>
                  </div>
                  {energy ? <p className="mt-2 text-[11px] font-medium text-emerald-800">{energy}</p> : null}
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700">
                    {pkg.why.map((reason) => <li key={reason}>{reason}</li>)}
                  </ul>
                  {pkg.cost_note ? (
                    <InternalOnly>
                      <p className="mt-2 text-[11px] text-slate-500">{pkg.cost_note}</p>
                    </InternalOnly>
                  ) : null}
                  <InternalOnly>
                    <PackageNrcan pkg={pkg} />
                  </InternalOnly>
                  <div className="mt-auto flex flex-wrap gap-2 pt-3">
                    <button type="button" className="min-h-[2.25rem] rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700" onClick={() => onUse(pkg)}>
                      Use on this line
                    </button>
                    {lineCount ? (
                      <button type="button" className="min-h-[2.25rem] rounded-lg border border-brand-200 bg-white px-3 text-xs font-semibold text-brand-700 hover:bg-brand-50" onClick={() => onApplyAll(pkg)}>
                        All {lineCount} line{lineCount === 1 ? "" : "s"}
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
          {includes.length ? <p className="mt-3 text-xs text-slate-500"><span className="font-semibold text-slate-600">Every package:</span> {includes.join(" · ")}.</p> : null}
        </>
      ) : null}
      {notice ? <p className={`mt-2 text-xs ${notice.tone === "error" ? "text-rose-700" : "text-emerald-700"}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</p> : null}
    </section>
  );
}
