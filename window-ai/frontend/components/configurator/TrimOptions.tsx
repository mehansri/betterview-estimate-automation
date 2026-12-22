"use client";

import type { QuoteCatalog } from "@/lib/api";
import { ChipGroup } from "@/components/configurator/parts";
import { KEPT_LABELS, type Kept } from "@/lib/quoteDraft";
import { FinishOptions, GLASS_THICKNESSES, otherTrimRows, sameTrim, type TrimItem, vinylJambRows, widerBrickmoulds } from "@/lib/productOptions";

type Props = { catalog: QuoteCatalog; value: FinishOptions; set: (patch: Partial<FinishOptions>) => void };

export const DEFAULT_VINYL_JAMB = '4 1/2" PVC jamb';

/** '4 1/2" PVC jamb' -> '4 1/2″' */
const inchesOf = (name: string) => name.replace(/ (combined )?(PVC jamb|brickmould)\b.*$/i, "").replace(/"/g, "″");

/** A row's plain name: the book's own wording says PVC and exterior. */
function trimName(item: TrimItem) {
  if (/nailing flange/i.test(item.name)) return "Nailing flange";
  if (/drywall/i.test(item.name)) return "Drywall return";
  if (/sill expander/i.test(item.name)) return "Sill expander";
  return item.name.replace(/PVC/g, "vinyl").replace(/Casing/, "casing").replace(/"/g, "″");
}

export function ThicknessChoice({ value, set }: Omit<Props, "catalog">) {
  const mm = value.thickness_mm || 0;
  const options = GLASS_THICKNESSES.some((item) => item.id === mm) ? GLASS_THICKNESSES : [...GLASS_THICKNESSES, { id: mm, label: `${mm} mm` }];
  return <ChipGroup label="Glass thickness" options={options} value={mm} onChange={(thickness_mm) => set({ thickness_mm })} />;
}

export function BrickmouldWidth({ catalog, value, set }: Props) {
  if (!value.brickmould) return null;
  const name = value.brickmould_name || "";
  const rows = widerBrickmoulds(catalog);
  const options = [{ id: "", label: "1″" }, ...(name && !rows.includes(name) ? [name, ...rows] : rows).map((row) => ({ id: row, label: rows.includes(row) ? inchesOf(row) : row.replace(/"/g, "″") }))];
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <ChipGroup label="Brickmould width" options={options} value={name} onChange={(brickmould_name) => set({ brickmould_name, brickmould_extra: {} })} />
      {value.brickmould_extra?.width_in != null ? <p className="mt-2 text-[11px] text-slate-500">Flush with the frame, as ordered. Pick a width to change it.</p>
        : name ? <p className="mt-2 text-[11px] text-slate-500">Price book rate, not yet checked against an order. A wider brickmould also raises the billed size.</p> : null}
    </div>
  );
}

export function VinylJambDepth({ catalog, value, set }: Props) {
  if (!value.pvc_jamb) return null;
  const rows = vinylJambRows(catalog);
  const options = (rows.includes(value.pvc_jamb) ? rows : [value.pvc_jamb, ...rows]).map((row) => ({ id: row, label: inchesOf(row) }));
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <ChipGroup label="Vinyl jamb depth" options={options} value={value.pvc_jamb} onChange={(pvc_jamb) => set({ pvc_jamb })} />
      {value.pvc_jamb === DEFAULT_VINYL_JAMB ? null : <p className="mt-2 text-[11px] text-slate-500">Price book rate; only the 4 1/2″ has been checked against an order.</p>}
    </div>
  );
}

export function OtherTrim({ catalog, value, set }: Props) {
  const picked = value.other_trim || [];
  const rows = otherTrimRows(catalog);
  const extra = picked.filter((item) => !rows.some((row) => sameTrim(row, item)));
  const chip = (key: string, label: string, on: boolean, onClick: () => void) => (
    <button key={key} type="button" aria-pressed={on} onClick={onClick} className={`rounded-full border px-3 py-1 text-xs font-semibold ${on ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}>{label}</button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
      <span className="text-xs font-semibold text-slate-600">Other trim</span>
      {rows.map((row) => {
        const on = picked.some((item) => sameTrim(row, item));
        return chip(`${row.kind} ${row.name}`, trimName(row), on, () => set({ other_trim: on ? picked.filter((item) => !sameTrim(row, item)) : [...picked, row] }));
      })}
      {extra.map((item, index) => chip(`${item.kind} ${item.name} ${index}`, `${trimName(item)}${item.qty ? ` × ${item.qty}` : ""}`, true, () => set({ other_trim: picked.filter((has) => has !== item) })))}
    </div>
  );
}

/** What an imported order put on the line that the form can't edit: shown, saved with it, and removable. */
export function KeptFromOrder({ kept, assembled, onChange }: { kept: Kept; assembled: boolean; onChange: (patch: { kept?: Kept; assembled?: boolean }) => void }) {
  const rows = (["line", "glazing"] as const).flatMap((part) => Object.entries(kept[part])
    .map(([key, value]) => ({ key, label: KEPT_LABELS[key]?.(value) || "", remove: () => { const { [key]: _gone, ...rest } = kept[part]; void _gone; onChange({ kept: { ...kept, [part]: rest } }); } })));
  if (!assembled) rows.push({ key: "assembled", label: "Door not assembled", remove: () => onChange({ assembled: true }) });
  const shown = rows.filter((row) => row.label);
  if (!shown.length) return null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-sm">
      <p className="font-semibold text-slate-800">Kept from the order</p>
      <ul className="mt-1 divide-y divide-slate-100">
        {shown.map((row) => (
          <li key={row.key} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0">{row.label}</span>
            {row.key === "lites" ? null : <button type="button" className="shrink-0 font-semibold text-brand-700 hover:underline" onClick={row.remove}>Remove</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
