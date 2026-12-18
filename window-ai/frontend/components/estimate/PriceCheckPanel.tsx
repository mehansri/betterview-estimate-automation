"use client";

import { useEffect, useRef, useState } from "react";
import { quoteLineInsights, type InsightChoice, type LineInsights, type NrcanCheck, type QuoteLineInput } from "@/lib/api";
import { money } from "@/components/configurator/parts";

/**
 * The price check under the configurator: on the dealer cost, what the line being
 * designed would cost an eighth of an inch smaller (Window City's price breaks), with
 * every other glass, and in every other colour, with energy ratings where Window City
 * has them. Internal only: wrap it in <InternalOnly>.
 */
export default function PriceCheckPanel({ line, enabled }: { line: QuoteLineInput; enabled: boolean }) {
  const [report, setReport] = useState<LineInsights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const key = JSON.stringify(line);

  useEffect(() => {
    const id = ++request.current;
    if (!enabled) {
      setLoading(false);
      return;
    }
    // Slower than the live price: the check prices the line a few dozen times.
    const timer = window.setTimeout(() => {
      setLoading(true);
      quoteLineInsights(JSON.parse(key) as QuoteLineInput)
        .then((next) => {
          if (request.current !== id) return;
          setReport(next);
          setError(null);
        })
        .catch((reason) => {
          if (request.current !== id) return;
          setError(reason instanceof Error ? reason.message : "The price check could not run.");
        })
        .finally(() => {
          if (request.current === id) setLoading(false);
        });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [enabled, key]);

  if (!enabled && !report) return null;

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Price check <span className="text-xs font-normal text-slate-500">· dealer cost, each</span></h2>
        <span className="text-xs text-slate-500">{loading ? "Checking…" : report?.dealer_each != null ? `This line: ${money(report.dealer_each)}` : ""}</span>
      </div>
      {error ? <p className="mt-2 text-sm text-rose-700">{error}</p> : null}
      {report?.error ? <p className="mt-2 text-sm text-rose-700">{report.error}</p> : null}
      {report && !report.error ? (
        <div className="mt-3 space-y-4 text-sm">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Size price breaks</h3>
            {report.price_breaks.length ? (
              <ul className="mt-1 space-y-1">
                {report.price_breaks.map((item) => (
                  <li key={`${item.kind}-${item.cut_in}`} className="rounded-lg bg-white px-3 py-2 text-slate-800 ring-1 ring-amber-200">
                    <b className="text-emerald-700">−{money(item.saving)}</b> {item.message.replace(/ saves .*$/, "")}
                  </li>
                ))}
                <li className="text-[11px] text-slate-500">Only smaller sizes are tried: check the opening still takes the smaller frame.</li>
              </ul>
            ) : <p className="mt-1 text-slate-600">No price break within 1″ smaller: this size is already on the cheaper side of Window City&apos;s limits.</p>}
          </div>
          <ChoiceTable title="Glass" choices={report.glass} showEnergy />
          <ChoiceTable title="Colour" choices={report.colours} />
          {report.energy ? <p className="text-xs text-emerald-800">This line: {report.energy.summary}</p> : line.type === "window" || line.type === "unit" ? <p className="text-xs text-amber-800">No energy rating on file for this line: Natural Resources Canada lists no Window City ENERGY STAR model for this style and glass{line.grilles ? " with grilles" : ""}, or for one of its sections. Don&apos;t promise ENERGY STAR.</p> : <p className="text-xs text-slate-500">No energy rating on file for this line (ratings cover windows only).</p>}
          {report.energy?.nrcan ? <NrcanNote check={report.energy.nrcan} /> : null}
        </div>
      ) : null}
    </section>
  );
}

/** Whether Natural Resources Canada certifies the line, with links to its listings. */
export function NrcanNote({ check }: { check: NrcanCheck }) {
  const tone = check.confirmed && check.status === "listed" ? "text-emerald-800" : "text-amber-800";
  return (
    <p className={`text-xs ${tone}`} data-testid="nrcan-note">
      {check.note}
      {check.listings.length ? (
        <>
          {" "}NRCan {check.listings.length > 1 ? "listings" : "listing"}:{" "}
          {check.listings.map((listing, index) => (
            <span key={listing.ref}>
              {index ? ", " : ""}
              <a href={listing.url} target="_blank" rel="noreferrer" className="underline" title={listing.model}>{listing.ref}</a>
            </span>
          ))}
          {check.checked ? <span className="text-slate-500"> (list read {check.checked})</span> : null}
        </>
      ) : null}
    </p>
  );
}

function ChoiceTable({ title, choices, showEnergy = false }: { title: string; choices: InsightChoice[]; showEnergy?: boolean }) {
  if (!choices.length) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      <table className="mt-1 w-full text-left">
        <tbody>
          {choices.map((choice) => (
            <tr key={choice.id} className={`border-b border-amber-100 last:border-0 ${choice.current ? "font-semibold" : ""}`}>
              <td className="py-1 pr-2 text-slate-800">{choice.label}{choice.current ? " (this line)" : ""}</td>
              <td className="py-1 pr-2 text-right tabular-nums">
                {choice.error ? <span className="text-xs text-slate-400">not made</span>
                  : choice.difference === 0 ? <span className="text-slate-500">same</span>
                    : <span className={(choice.difference ?? 0) < 0 ? "text-emerald-700" : "text-slate-800"}>{(choice.difference ?? 0) > 0 ? "+" : "−"}{money(Math.abs(choice.difference ?? 0))}</span>}
              </td>
              {showEnergy ? <td className="py-1 text-xs text-slate-500">{choice.energy?.summary || ""}</td> : null}
              <td className="py-1 pl-2 text-xs text-amber-700" title={[choice.error, ...choice.review].filter(Boolean).join("\n")}>
                {choice.error ? "" : choice.review.length ? "confirm with WC" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
