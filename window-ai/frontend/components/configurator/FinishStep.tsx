"use client";

import { ReactNode, useState } from "react";
import type { FitAnswer, QuoteCatalog } from "@/lib/api";
import { FRAME_SWATCHES } from "@/components/WindowUnitDrawing";
import { ChipGroup, InchInput, OptionCard, SectionTitle, Stepper } from "@/components/configurator/parts";
import { BrickmouldWidth, DEFAULT_VINYL_JAMB, OtherTrim, ThicknessChoice, VinylJambDepth } from "@/components/configurator/TrimOptions";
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
  I89_COATINGS,
  INTERIOR_COLOURS,
  jambDepthIn,
  jambDepthOptions,
  jambIsPrimed,
  jambLabel,
  JambProduct,
  primedMaxIn,
  temperedChoices,
  temperedFor,
  withColourRules,
} from "@/lib/productOptions";
import { fmtInches } from "@/lib/windowLayout";

type Flag = { key: "loe180" | "i89" | "triple" | "tri_pane_lami" | "frost_tint" | "laminated" | "blinds"; label: string; disabled?: string };

type Props = {
  catalog: QuoteCatalog;
  value: FinishOptions;
  onChange: (patch: Partial<FinishOptions>) => void;
  colours: string[];
  glass: GlassPackage[];
  /** Glass packages the selected product cannot take (e.g. triple on an 8 ft door). */
  unavailableGlass?: Record<string, string>;
  /** Each glass package on this window, from pricing (services/window_fit.py): made or not, and its ENERGY STAR rating. */
  glassFit?: Record<string, FitAnswer | undefined>;
  /** "Keep it ENERGY STAR": glass that isn't, on this window, can't be picked. Omitted where there is no switch. */
  keepEnergyStar?: boolean;
  onKeepEnergyStar?: (on: boolean) => void;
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
  /** The low-e coatings and tints the product is made with (GLASS_COATINGS, GLASS_TINTS ids); all of them by default. */
  coatings?: string[];
  tints?: string[];
  /** Offer frost or tint on one sash only (a single hung window or slider). */
  oneSashTint?: boolean;
  /** Offer Window City's custom paint; `interior` is null where it is not made, with the reason. */
  paint?: { exterior: string; interior: string | null; interiorUnavailable?: string; brickmould: string } | null;
};

/** Glass ticks a rep rarely needs: behind "Fine-tune the glass". Laminated and frost / tint stay in view. */
/** Held back by "Keep it ENERGY STAR": the card's badge already says so, so its note stays. */
const NOT_STARRED = "Not ENERGY STAR on this window";

const FINE_TUNE_FLAGS = new Set(["loe180", "i89", "triple", "tri_pane_lami"]);

/** ENERGY STAR or not for this window and glass, with its ER: from the certified listing, not a guess. */
function EnergyBadge({ fit }: { fit: FitAnswer }) {
  const { energy } = fit;
  if (!energy.rated) return <p className="mt-1 text-[11px] font-semibold text-slate-500">No energy rating on file</p>;
  return (
    <p className={`mt-1 inline-flex flex-wrap items-center gap-1 text-[11px] font-semibold ${energy.energy_star ? "text-emerald-700" : "text-slate-500"}`}>
      {energy.energy_star ? <span className="rounded bg-emerald-600 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-white">{energy.most_efficient ? "Most Efficient" : "ENERGY STAR"}</span> : "Not ENERGY STAR"}
      <span>· ER {energy.er}</span>
    </p>
  );
}

/** Custom paint choices: what each one costs, as the product's note says. */
function PaintChoices({ paint, value, set }: { paint: NonNullable<Props["paint"]>; value: FinishOptions; set: (patch: Partial<FinishOptions>) => void }) {
  const choices = [
    { key: "custom_paint_exterior" as const, title: "Exterior", detail: paint.exterior, disabled: "" },
    { key: "custom_paint_interior" as const, title: "Interior", detail: paint.interior || "", disabled: paint.interior ? "" : paint.interiorUnavailable || "Not offered" },
    { key: "custom_paint_brickmould" as const, title: "Brickmould", detail: paint.brickmould, disabled: value.brickmould ? "" : "Add the brickmould first" },
  ];
  return (
    <div>
      <SectionTitle>Custom paint</SectionTitle>
      <div className="grid gap-2 sm:grid-cols-3">
        {choices.map((choice) => {
          const off = Boolean(choice.disabled) && !value[choice.key];
          return (
            <OptionCard key={choice.key} active={Boolean(value[choice.key])} disabled={off} onClick={() => set({ [choice.key]: !value[choice.key] } as Partial<FinishOptions>)} className="p-3">
              <p className="pr-6 text-sm font-semibold text-slate-900">{choice.title}</p>
              <p className="text-[11px] text-slate-500">{choice.disabled || choice.detail}</p>
            </OptionCard>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Any colour, painted by Window City over the frame colour picked above (usually white). Allow extra lead time.</p>
    </div>
  );
}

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
export default function FinishStep({ catalog, value, onChange, colours, glass, unavailableGlass = {}, glassFit, keepEnergyStar = false, onKeepEnergyStar, gases, flags, interiorUnavailable, lead, brickmould, extraTrim, glassNote, jambProduct = "window", grilles = false, grilleNote, tempered, coatings = Object.keys(GLASS_COATINGS), tints = Object.keys(GLASS_TINTS), oneSashTint = false, paint = null }: Props) {
  const set = (patch: Partial<FinishOptions>) => onChange(withColourRules(value, patch));
  const current = activeGlass(glass, value);
  const depths = jambDepthOptions(catalog, jambProduct);
  const customMax = catalog.wood_jamb?.custom_max_in || 7.5;
  const primedMax = primedMaxIn(catalog, jambProduct);
  const depth = jambDepthIn(value, catalog);
  const primeable = depth !== null && depth <= primedMax + 1e-6;
  const primed = jambIsPrimed(value, catalog, jambProduct);
  const coating = value.coating && coatings.includes(value.coating) && (!value.i89 || I89_COATINGS.includes(value.coating)) ? value.coating : "loe180";
  const coatingChoices = coatings.map((id) => ({ id, label: GLASS_COATINGS[id] || id, disabled: value.i89 && !I89_COATINGS.includes(id) }));
  const tintChoices = tints.map((id) => ({ id, label: GLASS_TINTS[id] || id }));
  const tripleGlass = Boolean(value.triple || value.tri_pane_lami);
  /** Why a package can't be picked: not made on this window, or not ENERGY STAR with the switch on. */
  const glassBlocked = (id: string) => {
    const fit = glassFit?.[id];
    if (unavailableGlass[id]) return unavailableGlass[id];
    if (fit?.status === "no") return fit.reasons[0] || "Not made on this window";
    if (keepEnergyStar && fit && !fit.energy.energy_star) return NOT_STARRED;
    return "";
  };
  const currentFit = current ? glassFit?.[current.id] : undefined;
  const starred = glass.find((pkg) => glassFit?.[pkg.id]?.energy.energy_star && !glassBlocked(pkg.id));
  const tuneFlags = flags.filter((flag) => FINE_TUNE_FLAGS.has(String(flag.key)));
  const extraFlags = flags.filter((flag) => !FINE_TUNE_FLAGS.has(String(flag.key)));
  const [tuneOpen, setTuneOpen] = useState(false);
  // Open by itself when the glass is something the cards don't show.
  const tuned = !current || Boolean(value.coating && value.coating !== "loe180") || Boolean(value.tri_pane_lami);
  const showTune = tuneOpen || tuned;
  const flagBoxes = (list: typeof flags) => (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700">
      {list.map((flag) => (
        <label key={flag.key} className={`flex items-center gap-2 ${flag.disabled ? "text-slate-400" : ""}`} title={flag.disabled}>
          <input type="checkbox" checked={Boolean(value[flag.key])} disabled={Boolean(flag.disabled) && !value[flag.key]} onChange={(e) => set({ [flag.key]: e.target.checked } as Partial<FinishOptions>)} />{flag.label}
        </label>
      ))}
    </div>
  );
  const flagNotes = (list: typeof flags) => list.some((flag) => flag.disabled)
    ? <p className="mt-1 text-[11px] text-slate-500">{list.filter((flag) => flag.disabled).map((flag) => `${flag.label}: ${flag.disabled}`).join(" ")}</p>
    : null;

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
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <SectionTitle>Glass package</SectionTitle>
          {onKeepEnergyStar ? (
            <label className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition ${keepEnergyStar ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-600 hover:border-emerald-300"}`}
              title="Only offers glass that keeps this window ENERGY STAR">
              <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={keepEnergyStar} onChange={(event) => onKeepEnergyStar(event.target.checked)} />
              Keep it ENERGY STAR
            </label>
          ) : null}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {glass.map((pkg) => {
            const fit = glassFit?.[pkg.id];
            const blocked = glassBlocked(pkg.id);
            return (
              <OptionCard key={pkg.id} active={current?.id === pkg.id} onClick={() => set({ ...pkg.patch })} className="p-3" disabled={Boolean(blocked) && current?.id !== pkg.id}>
                <div className="mb-2 flex gap-0.5" aria-hidden>
                  {Array.from({ length: pkg.panes }).map((_, i) => <span key={i} className="h-8 w-1.5 rounded-sm bg-gradient-to-b from-sky-200 to-sky-400" />)}
                </div>
                <p className="pr-6 text-sm font-semibold text-slate-900">{pkg.title}</p>
                <p className="text-[11px] text-slate-600">{pkg.detail}</p>
                {fit ? <EnergyBadge fit={fit} /> : null}
                <p className="mt-1 text-[11px] text-slate-500">{blocked && !(blocked === NOT_STARRED && fit) ? blocked : pkg.note}</p>
              </OptionCard>
            );
          })}
        </div>
        {keepEnergyStar && currentFit && !currentFit.energy.energy_star ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            This glass isn&apos;t ENERGY STAR on this window.{" "}
            {starred ? <button type="button" className="font-semibold underline" onClick={() => set({ ...starred.patch })}>Use {starred.title.toLowerCase()}</button> : "No glass here is."}
          </p>
        ) : null}
        {extraFlags.length ? <div className="mt-3">{flagBoxes(extraFlags)}{flagNotes(extraFlags)}</div> : null}
        {value.frost_tint && tints.length ? (
          <div className="mt-3"><ChipGroup label="Tint or privacy glass" options={tintChoices} value={value.tint || ""} onChange={(tint) => set({ tint })} /></div>
        ) : null}
        {value.frost_tint && oneSashTint ? (
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={Boolean(value.tint_one_sash)} onChange={(e) => set({ tint_one_sash: e.target.checked })} />
            One sash only (e.g. the bottom sash), at half the frost / tint price
          </label>
        ) : null}
        {gases.length > 1 || tuneFlags.length || (value.loe180 && coatings.length > 1) ? (
          <div className="mt-3">
            <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline disabled:text-slate-500 disabled:no-underline" aria-expanded={showTune} disabled={tuned} onClick={() => setTuneOpen(!tuneOpen)}>
              <span aria-hidden className={`inline-block transition-transform ${showTune ? "rotate-90" : ""}`}>›</span>
              Fine-tune the glass <span className="font-normal text-slate-500">· gas, coatings, layers{tuned ? " (in use)" : ""}</span>
            </button>
            {showTune ? (
              <div className="mt-2 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                {gases.length > 1 ? <ChipGroup label="Gas" options={gases} value={value.gas} onChange={(gas) => set({ gas })} /> : null}
                {tuneFlags.length ? <div>{flagBoxes(tuneFlags)}{flagNotes(tuneFlags)}</div> : null}
                {value.loe180 && coatings.length > 1 ? (
                  <ChipGroup label="Low-e coating" options={coatingChoices} value={coating} onChange={(next) => set({ coating: next === "loe180" ? "" : next })} />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {tempered ? (
          <div className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <ChipGroup label="Tempered (safety) glass" options={temperedChoices(tripleGlass)} value={temperedFor(value.tempered, tripleGlass)} onChange={(sides) => set({ tempered: sides })} />
            <p className="mt-2 text-[11px] text-slate-500">{tempered}</p>
          </div>
        ) : null}
        {/* Door glass is priced by the panel, whatever its thickness. */}
        {jambProduct === "window" ? <div className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3"><ThicknessChoice value={value} set={set} /></div> : null}
        {glassNote}
      </div>

      <div>
        <SectionTitle>Trim</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-2">
          {brickmould ? (
            <OptionCard active={value.brickmould} onClick={() => set({ brickmould: !value.brickmould, ...(value.brickmould ? { custom_paint_brickmould: false } : {}) })} className="p-3">
              <p className="pr-6 text-sm font-semibold text-slate-900">{brickmould.title}</p>
              <p className="text-[11px] text-slate-500">{brickmould.detail}</p>
            </OptionCard>
          ) : null}
          <OptionCard active={value.wood_jamb} onClick={() => set({ wood_jamb: !value.wood_jamb, pvc_jamb: "" })} className="p-3">
            <p className="pr-6 text-sm font-semibold text-slate-900">Wood jamb extension</p>
            <p className="text-[11px] text-slate-500">{value.wood_jamb ? jambLabel(value, catalog, jambProduct) : "Interior jamb extension"}</p>
          </OptionCard>
          {jambProduct === "window" ? (
            <OptionCard active={Boolean(value.pvc_jamb)} onClick={() => set(value.pvc_jamb ? { pvc_jamb: "" } : { pvc_jamb: DEFAULT_VINYL_JAMB, wood_jamb: false })} className="p-3">
              <p className="pr-6 text-sm font-semibold text-slate-900">Vinyl jamb extension</p>
              <p className="text-[11px] text-slate-500">In place of the wood jamb</p>
            </OptionCard>
          ) : null}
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
        <div className="mt-3 space-y-3">
          {brickmould && jambProduct === "window" ? <BrickmouldWidth catalog={catalog} value={value} set={set} /> : null}
          {jambProduct === "window" ? <VinylJambDepth catalog={catalog} value={value} set={set} /> : null}
          <OtherTrim catalog={catalog} value={value} set={set} />
          {extraTrim}
        </div>
      </div>

      {paint ? <PaintChoices paint={paint} value={value} set={set} /> : null}
    </div>
  );
}
