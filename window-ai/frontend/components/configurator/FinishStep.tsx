"use client";

import { ReactNode } from "react";
import type { QuoteCatalog } from "@/lib/api";
import { FRAME_SWATCHES } from "@/components/WindowUnitDrawing";
import { ChipGroup, InchInput, OptionCard, SectionTitle, Stepper } from "@/components/configurator/parts";
import {
  activeGlass,
  CUSTOM_JAMB,
  defaultJamb,
  FinishOptions,
  GLASS_COATINGS,
  GLASS_TINTS,
  GlassPackage,
  GRILLE_COLOURS,
  GRILLE_COLOURS_NOT_OFFERED,
  GRILLE_STYLES,
  INTERIOR_COLOURS,
  jambDepthIn,
  jambDepthOptions,
  jambIsPrimed,
  jambLabel,
  JambProduct,
  primedMaxIn,
  TEMPERED_CHOICES,
  temperedSides,
  withColourRules,
} from "@/lib/productOptions";
import { fmtInches } from "@/lib/windowLayout";

const COATING_CHOICES = Object.entries(GLASS_COATINGS).map(([id, label]) => ({ id, label }));
const TINT_CHOICES = Object.entries(GLASS_TINTS).map(([id, label]) => ({ id, label }));

type Flag = { key: "loe180" | "i89" | "triple" | "tri_pane_lami" | "frost_tint"; label: string };

type Props = {
  catalog: QuoteCatalog;
  value: FinishOptions;
  onChange: (patch: Partial<FinishOptions>) => void;
  colours: string[];
  glass: GlassPackage[];
  /** Glass packages the selected product cannot take (e.g. triple on an 8 ft door). */
  unavailableGlass?: Record<string, string>;
  gases: Array<{ id: string; label: string; disabled?: boolean }>;
  flags: Flag[];
  /** Why a black interior is not offered on the current product, or null when it is. */
  interiorUnavailable?: string | null;
  /** Series (windows, bays) or door family picker, shown first. */
  lead?: ReactNode;
  brickmould?: { title: string; detail: string } | null;
  /** Product-specific trim after brickmould and jamb (bay head & seat, door kick lock). */
  extraTrim?: ReactNode;
  glassNote?: ReactNode;
  /** Jamb standard and priming limit follow the product (patio doors: 4 1/2", primed up to 4 1/2"). */
  jambProduct?: JambProduct;
  /** Offer grilles (windows and bays); the grid applies to every section. */
  grilles?: boolean;
  /** Said under the grille choices, e.g. that this window's sections each have their own. */
  grilleNote?: ReactNode;
  /** Offer tempered (safety) glass on the whole window; says what the choice covers. */
  tempered?: ReactNode;
};

function Swatch({ colour, active, onClick, disabled, title }: { colour: string; active: boolean; onClick: () => void; disabled?: boolean; title?: string }) {
  const swatch = FRAME_SWATCHES[colour] || FRAME_SWATCHES.white;
  return (
    <button type="button" onClick={onClick} aria-pressed={active} disabled={disabled} title={title} className="flex flex-col items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-40">
      <span className={`h-11 w-11 rounded-full border-2 shadow-inner transition ${active ? "border-brand-600 ring-4 ring-brand-100" : "border-slate-200 hover:border-slate-400"}`} style={{ background: `linear-gradient(135deg, ${swatch.light}, ${swatch.fill} 60%, ${swatch.edge})` }} />
      <span className={`text-[11px] capitalize ${active ? "font-semibold text-slate-900" : "text-slate-600"}`}>{colour}</span>
    </button>
  );
}

/** Glass & finish: the same colours, glass and trim fields, in the same order, for every product. */
export default function FinishStep({ catalog, value, onChange, colours, glass, unavailableGlass = {}, gases, flags, interiorUnavailable, lead, brickmould, extraTrim, glassNote, jambProduct = "window", grilles = false, grilleNote, tempered }: Props) {
  const set = (patch: Partial<FinishOptions>) => onChange(withColourRules(value, patch));
  const current = activeGlass(glass, value);
  const depths = jambDepthOptions(catalog, jambProduct);
  const customMax = catalog.wood_jamb?.custom_max_in || 7.5;
  const primedMax = primedMaxIn(catalog, jambProduct);
  const depth = jambDepthIn(value, catalog);
  const primeable = depth !== null && depth <= primedMax + 1e-6;
  const primed = jambIsPrimed(value, catalog, jambProduct);

  return (
    <div className="space-y-6">
      {lead}

      <div className="grid gap-5 sm:grid-cols-[1fr_auto]">
        <div>
          <SectionTitle>Exterior colour</SectionTitle>
          <div className="flex flex-wrap gap-3">
            {colours.map((colour) => <Swatch key={colour} colour={colour} active={value.colour_ext === colour} onClick={() => set({ colour_ext: colour })} />)}
          </div>
        </div>
        <div>
          <SectionTitle>Interior colour</SectionTitle>
          <div className="flex flex-wrap gap-3">
            {INTERIOR_COLOURS.map((colour) => (
              <Swatch
                key={colour}
                colour={colour}
                active={(value.colour_int || "white") === colour}
                disabled={colour !== "white" && Boolean(interiorUnavailable)}
                title={colour !== "white" && interiorUnavailable ? interiorUnavailable : colour === "black" ? "Black in / black out" : undefined}
                onClick={() => set({ colour_int: colour })}
              />
            ))}
          </div>
        </div>
      </div>
      {value.colour_int === "black" ? (
        <p className="-mt-3 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">Black in / black out — the black interior is priced with a black exterior.</p>
      ) : interiorUnavailable ? (
        <p className="-mt-3 text-[11px] text-slate-500">{interiorUnavailable}</p>
      ) : null}

      <div>
        <SectionTitle>Glass package</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-3">
          {glass.map((pkg) => (
            <OptionCard key={pkg.id} active={current?.id === pkg.id} onClick={() => set({ ...pkg.patch })} className="p-3" disabled={Boolean(unavailableGlass[pkg.id])}>
              <div className="mb-2 flex gap-0.5" aria-hidden>
                {Array.from({ length: pkg.panes }).map((_, i) => <span key={i} className="h-8 w-1.5 rounded-sm bg-gradient-to-b from-sky-200 to-sky-400" />)}
              </div>
              <p className="pr-6 text-sm font-semibold text-slate-900">{pkg.title}</p>
              <p className="text-[11px] text-slate-600">{pkg.detail}</p>
              <p className="mt-1 text-[11px] text-slate-500">{unavailableGlass[pkg.id] || pkg.note}</p>
            </OptionCard>
          ))}
        </div>
        {gases.length > 1 ? <div className="mt-3"><ChipGroup label="Gas" options={gases} value={value.gas} onChange={(gas) => set({ gas })} /></div> : null}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700">
          {flags.map((flag) => (
            <label key={flag.key} className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value[flag.key])} onChange={(e) => set({ [flag.key]: e.target.checked } as Partial<FinishOptions>)} />{flag.label}</label>
          ))}
        </div>
        {jambProduct === "window" && value.loe180 && !value.i89 ? (
          <div className="mt-3"><ChipGroup label="Low-e coating (same price)" options={COATING_CHOICES} value={value.coating === "loe272" ? "loe272" : "loe180"} onChange={(coating) => set({ coating: coating === "loe180" ? "" : coating })} /></div>
        ) : null}
        {value.frost_tint ? (
          <div className="mt-3"><ChipGroup label="Which tint to order (same price)" options={jambProduct === "window" ? TINT_CHOICES : TINT_CHOICES.filter((item) => item.id !== "frosted")} value={value.tint || ""} onChange={(tint) => set({ tint })} /></div>
        ) : null}
        {tempered ? (
          <div className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <ChipGroup label="Tempered (safety) glass" options={TEMPERED_CHOICES} value={temperedSides(value.tempered)} onChange={(sides) => set({ tempered: sides })} />
            <p className="mt-2 text-[11px] text-slate-500">{tempered}</p>
          </div>
        ) : null}
        {glassNote}
      </div>

      <div>
        <SectionTitle>Trim</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-2">
          {brickmould ? (
            <OptionCard active={value.brickmould} onClick={() => set({ brickmould: !value.brickmould })} className="p-3">
              <p className="pr-6 text-sm font-semibold text-slate-900">{brickmould.title}</p>
              <p className="text-[11px] text-slate-500">{brickmould.detail}</p>
            </OptionCard>
          ) : null}
          <OptionCard active={value.wood_jamb} onClick={() => set({ wood_jamb: !value.wood_jamb })} className="p-3">
            <p className="pr-6 text-sm font-semibold text-slate-900">Wood jamb extension</p>
            <p className="text-[11px] text-slate-500">{value.wood_jamb ? jambLabel(value, catalog, jambProduct) : "Interior jamb extension"}</p>
          </OptionCard>
          {grilles ? (
            <OptionCard active={Boolean(value.grille_style)} onClick={() => set({ grille_style: value.grille_style ? "" : "colonial", grille_colour: value.grille_colour || "white", grille_across: value.grille_across || 2, grille_down: value.grille_down || 2 })} className="p-3">
              <p className="pr-6 text-sm font-semibold text-slate-900">Grilles</p>
              <p className="text-[11px] text-slate-500">
                {value.grille_style
                  ? `${GRILLE_STYLES.find((item) => item.id === value.grille_style)?.label || value.grille_style} · ${value.grille_across || 2} × ${value.grille_down || 2} per section`
                  : "Between the glass, priced per grille square"}
              </p>
            </OptionCard>
          ) : null}
        </div>
        {grilles && value.grille_style ? (
          <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-white p-3">
            <ChipGroup
              label="Bar"
              options={GRILLE_STYLES}
              value={value.grille_style}
              onChange={(grille_style) => set({
                grille_style,
                ...((GRILLE_COLOURS_NOT_OFFERED[grille_style] || []).includes(value.grille_colour || "white") ? { grille_colour: "white" } : {}),
              })}
            />
            <ChipGroup
              label="Colour"
              options={GRILLE_COLOURS.map((item) => ({ ...item, disabled: (GRILLE_COLOURS_NOT_OFFERED[value.grille_style || ""] || []).includes(item.id) }))}
              value={value.grille_colour || "white"}
              onChange={(grille_colour) => set({ grille_colour })}
            />
            <div className="flex flex-wrap items-center gap-4">
              <Stepper label="Across" value={value.grille_across || 2} onChange={(grille_across) => set({ grille_across })} min={1} max={8} />
              <Stepper label="Down" value={value.grille_down || 2} onChange={(grille_down) => set({ grille_down })} min={1} max={8} />
              <span className="text-[11px] text-slate-500">{(value.grille_across || 2) * (value.grille_down || 2)} squares in every section</span>
            </div>
          </div>
        ) : null}
        {grilleNote}
        {value.wood_jamb ? (
          <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-xs font-semibold text-slate-700">Jamb depth <span className="font-normal text-slate-500">· {defaultJamb(catalog, jambProduct).replace('"', "″")} is the standard</span></p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {depths.map((depth) => (
                <button key={depth.name} type="button" aria-pressed={value.jamb_depth === depth.name} onClick={() => set({ jamb_depth: depth.name })} className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${value.jamb_depth === depth.name ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}>{depth.name.replace('"', "″")}</button>
              ))}
              <button type="button" aria-pressed={value.jamb_depth === CUSTOM_JAMB} onClick={() => set({ jamb_depth: CUSTOM_JAMB })} className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${value.jamb_depth === CUSTOM_JAMB ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}>Custom depth…</button>
            </div>
            {value.jamb_depth === CUSTOM_JAMB ? (
              <div className="mt-3 max-w-[12rem]">
                <InchInput label="Custom depth" value={value.jamb_custom} onChange={(jamb_custom) => set({ jamb_custom })} min={0.5} hint={`Up to ${customMax}″, priced on the custom row.`} />
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" aria-pressed={primed} disabled={!primeable} onClick={() => set({ jamb_primed: !value.jamb_primed })} className={`rounded-full border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${primed ? "border-brand-500 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}>Primed white</button>
              {primed ? null : <span className="text-[11px] text-slate-500">{primeable ? "Unfinished" : `Unfinished: priming is only offered up to ${fmtInches(primedMax)}″ on ${jambProduct === "patio" ? "patio doors" : "windows"}`}</span>}
            </div>
          </div>
        ) : null}
        {extraTrim ? <div className="mt-3">{extraTrim}</div> : null}
      </div>
    </div>
  );
}
