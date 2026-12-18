"use client";

import { useEffect, useState } from "react";
import type { CustomQuoteEntry, CustomQuoteInfo } from "@/lib/api";
import { money } from "@/components/configurator/parts";

/**
 * A size Window City makes only on request (a single WC-175 frame past 72" × 72", up to the
 * largest they have built): the estimate shows the book price and can't be finalized until
 * the rep enters Window City's own price here. Internal only (dealer cost): wrap it in <InternalOnly>.
 */
export default function CustomQuotePanel({ info, value, onChange }: {
  info: CustomQuoteInfo;
  value: CustomQuoteEntry | null;
  onChange: (next: CustomQuoteEntry | null) => void;
}) {
  const [price, setPrice] = useState(value?.dealer ? String(value.dealer) : "");
  const [ref, setRef] = useState(value?.ref || "");
  useEffect(() => {
    setPrice(value?.dealer ? String(value.dealer) : "");
    setRef(value?.ref || "");
  }, [value?.dealer, value?.ref]);
  const dealer = Number(price);
  const ready = Number.isFinite(dealer) && dealer > 0;

  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" aria-label="Custom quote">
      <h2 className="text-base font-semibold">Custom size: Window City prices it on request</h2>
      <p className="mt-1">
        Cantor stops one frame this big, but Window City has made them on request. Send them the size and enter
        their price here. Until then the estimate shows the book price
        {info.book_dealer_each != null ? <> ({money(info.book_dealer_each)} dealer each)</> : null}, says the final
        price follows, and can&apos;t be finalized.
      </p>
      {info.priced ? (
        <p className="mt-2 rounded-lg bg-white px-3 py-2 font-semibold text-emerald-800">
          Priced from Window City&apos;s quote{info.ref ? ` ${info.ref}` : ""}: {money(info.dealer_each ?? 0)} dealer each.
        </p>
      ) : info.stale ? (
        <p className="mt-2 rounded-lg bg-white px-3 py-2 font-semibold text-rose-800">
          The price entered was for another size, glass or colour. Ask Window City again and enter the new price.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold">Window City&apos;s price, dealer each ($)</span>
          <input type="number" min="0" step="0.01" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)}
                 className="w-40 rounded-lg border border-amber-300 bg-white px-3 py-2" placeholder="e.g. 1457.82" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold">Their quote or order no.</span>
          <input type="text" value={ref} onChange={(event) => setRef(event.target.value)}
                 className="w-40 rounded-lg border border-amber-300 bg-white px-3 py-2" placeholder="e.g. 63999" />
        </label>
        <button type="button" disabled={!ready}
                onClick={() => onChange({ dealer: Math.round(dealer * 100) / 100, ref: ref.trim(), key: info.key })}
                className="rounded-lg bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-800 disabled:opacity-50">
          Use Window City&apos;s price
        </button>
        {value ? (
          <button type="button" onClick={() => onChange(null)} className="px-2 py-2 font-semibold text-amber-900 underline">
            Remove it
          </button>
        ) : null}
      </div>
    </section>
  );
}
