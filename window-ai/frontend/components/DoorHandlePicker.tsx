"use client";

import { useEffect } from "react";
import { money, OptionCard } from "@/components/configurator/parts";
import { handleFinishes, handlePhoto, handlePhotoKey } from "@/lib/doorHandles";
import type { PipelineHandle } from "@/lib/doorPipeline";

const TIER_TEXT: Record<string, string> = { small: "text-emerald-700", standard: "text-amber-700", prep: "text-slate-500" };

/** Same handle: the exact model, or a typed name that shows the same photo ("Miami 910 Lever"). */
export function sameHandle(chosen: string | null | undefined, model: string): boolean {
  const a = String(chosen || "").trim().toLowerCase();
  if (!a) return false;
  if (a === model.trim().toLowerCase()) return true;
  const key = handlePhotoKey(chosen);
  return Boolean(key && key === handlePhotoKey(model));
}

/** What the handle adds to this door over double-bore prep (customer price). */
function addOn(handle: PipelineHandle, doors: number): number | null {
  if (!handle.upgrade) return null;
  return doors === 2 ? handle.upgrade.double : handle.upgrade.single;
}

/** Tedee pairs with every FERCO handle, and with only the Miami handles in the lever rows. */
function tedeeWorks(row: PipelineHandle, model: string): boolean {
  return row.tedee === "yes" || (row.tedee === "miami_only" && /miami/i.test(model));
}

/** A handle's photo from Palma's hardware sheet, or its name on a grey tile when the sheet has none. */
export function HandleImage({ model, className = "" }: { model: string; className?: string }) {
  const photo = handlePhoto(model);
  if (!photo) {
    return <div className={`flex aspect-square w-full items-center justify-center rounded-lg bg-slate-100 p-2 text-center text-[10px] leading-tight text-slate-500 ${className}`}>No photo from Palma</div>;
  }
  return <img src={photo.src} alt={photo.name} loading="lazy" className={`aspect-square w-full rounded-lg bg-white object-contain ${className}`} />;
}

/** Small photos of the handles a priced row covers, for the row cards. */
export function HandleThumbs({ models, max = 4 }: { models: string[]; max?: number }) {
  const shown = models.filter((model) => handlePhoto(model)).slice(0, max);
  if (!shown.length) return null;
  const more = models.length - shown.length;
  return (
    <div className="mb-1.5 flex items-center gap-1">
      {shown.map((model) => <img key={model} src={handlePhoto(model)!.src} alt="" loading="lazy" className="h-10 w-10 rounded-md border border-slate-100 bg-white object-contain" />)}
      {more > 0 ? <span className="ml-0.5 text-[10px] font-semibold text-slate-500">+{more}</span> : null}
    </div>
  );
}

/** The handles in the chosen row as photo cards, then the chosen handle's finishes. */
export function HandleModelPicker({ handle, model, finish, onModel, onFinish }: {
  handle: PipelineHandle;
  model?: string;
  finish?: string;
  onModel: (model: string) => void;
  onFinish: (finish: string) => void;
}) {
  const models = handle.models || [];
  if (!models.length) return null;
  const finishes = model ? handleFinishes(model, handle.finishes) : [];
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Pick the handle</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {models.map((item) => {
            const photo = handlePhoto(item);
            return (
              <OptionCard key={item} active={sameHandle(model, item)} onClick={() => onModel(item)} className="p-1.5">
                <HandleImage model={item} />
                <p className="mt-1 px-0.5 text-[11px] font-semibold leading-tight text-slate-900">{photo?.name ?? item}</p>
                {photo?.plate ? <p className="px-0.5 text-[10px] text-slate-500">{photo.plate} plate</p> : null}
              </OptionCard>
            );
          })}
        </div>
      </div>
      {finishes.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600">Finish</span>
          {finishes.map((item) => {
            const active = (finish || "").toLowerCase() === item.toLowerCase();
            return (
              <button key={item} type="button" aria-pressed={active} onClick={() => onFinish(item)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${active ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}>
                {item}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every multipoint handle, large, to go through with the customer. Grouped by tier:
 * the small levers share one price; the higher tier's rows differ, so each card shows its own.
 */
export function HandleGallery({ handles, doors, handle, model, onPick, onClose }: {
  handles: PipelineHandle[];
  doors: number;
  handle?: string;
  model?: string;
  onPick: (item: string, model: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tiers = (["small", "standard"] as const)
    .map((tier) => {
      const rows = handles.filter((row) => (row.tier ?? "standard") === tier && row.models?.length);
      const prices = new Set(rows.map((row) => addOn(row, doors)));
      return {
        tier,
        label: rows[0]?.tier_label ?? (tier === "small" ? "Small lever" : "Higher tier"),
        rows,
        shared: prices.size === 1 ? addOn(rows[0], doors) : null,
        allTedee: rows.every((row) => (row.models || []).every((item) => tedeeWorks(row, item))),
      };
    })
    .filter((group) => group.rows.length);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Multipoint handle options" onClick={onClose}>
      <div className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Multipoint handle options</h2>
            <p className="text-xs text-slate-500">Tap a handle to put it on the door. Each comes with the FERCO multipoint lock{doors === 2 ? "; the inactive door gets the matching dummy" : ""}.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Done</button>
        </div>
        <div className="space-y-6 overflow-y-auto px-5 py-4">
          {tiers.map((group) => (
            <section key={group.tier}>
              <h3 className={`mb-2 text-sm font-semibold uppercase tracking-wide ${TIER_TEXT[group.tier]}`}>
                {group.label}
                {group.shared ? <span className="ml-2 font-normal normal-case tracking-normal text-slate-600">+{money(group.shared)}</span> : null}
                {group.allTedee ? <span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-500">· all work with the Tedee smart lock</span> : null}
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {group.rows.flatMap((row) => (row.models || []).map((item) => {
                  const photo = handlePhoto(item);
                  const finishes = handleFinishes(item, row.finishes);
                  const price = group.shared ? null : addOn(row, doors);
                  return (
                    <OptionCard key={`${row.item}|${item}`} active={handle === row.item && sameHandle(model, item)} onClick={() => onPick(row.item, item)} className="p-2">
                      <HandleImage model={item} />
                      <div className="mt-1.5 flex items-baseline justify-between gap-2 px-0.5">
                        <p className="text-sm font-semibold leading-tight text-slate-900">{photo?.name ?? item}</p>
                        {price ? <p className="shrink-0 text-xs font-semibold text-slate-600">+{money(price)}</p> : null}
                      </div>
                      {photo?.plate ? <p className="px-0.5 text-[11px] text-slate-500">{photo.plate} plate</p> : null}
                      {finishes.length ? <p className="mt-0.5 px-0.5 text-[11px] leading-snug text-slate-500">{finishes.join(" · ")}</p> : null}
                      {!group.allTedee && tedeeWorks(row, item) ? <p className="mt-0.5 px-0.5 text-[10px] text-slate-500">Works with the Tedee smart lock</p> : null}
                    </OptionCard>
                  );
                }))}
              </div>
            </section>
          ))}
          <p className="text-[11px] text-slate-400">Photos and finishes from Palma&apos;s 2025 multi-point hardware sheet. Real finishes can look a little different; Palma has samples.</p>
        </div>
      </div>
    </div>
  );
}
