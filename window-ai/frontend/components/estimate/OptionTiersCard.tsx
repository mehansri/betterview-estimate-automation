"use client";

import { useState } from "react";
import { ApplyVariationResult, CustomerDoorOpening, CustomerEstimate, CustomerWindowLine, EstimateTier, TierLineGroup, TierOverrides, TierSummary } from "@/lib/api";
import { EXTERIOR_COLOURS, GRILLE_STYLES, WINDOW_GASES, WINDOW_GLASS, activeGlass } from "@/lib/productOptions";
import { grilleText } from "@/lib/productDescriptions";
import { newEstimateLineId } from "@/lib/quoteHandoff";
import VariationWindows from "@/components/estimate/VariationWindows";
import { SERIES_SHORT_LABELS, seriesOfStyle } from "@/lib/windowLayout";

const COLLECTIONS = ["classic", "classic_400", "heritage", "heritage_maximum"];
const GLAZING_TOGGLES: Array<{ key: string; label: string }> = [
  { key: "loe180", label: "LoE 180" },
  { key: "i89", label: "i89" },
  { key: "triple", label: "Triple pane" },
  { key: "tri_pane_lami", label: "Laminated tri-pane" },
];
const CHANGE_LABELS: Record<string, string> = { collection: "Collection", colour: "Colour", glazing: "Glass", grilles: "Grilles" };

type Choice = { series: string; colour_ext: string; colour_int: string; glass: string };
type Change = NonNullable<TierSummary["kept_as_quoted"]>[number];
const EMPTY_CHOICE: Choice = { series: "", colour_ext: "", colour_int: "", glass: "" };

function money(value: number | undefined | null) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
}

/** "+$120" / "−$85", for a change vs the windows as quoted; "" when nothing changed. */
function signedMoney(value: number | null | undefined) {
  if (value == null || Math.abs(value) < 0.5) return "";
  return `${value > 0 ? "+" : "−"}${money(Math.abs(value))}`;
}

function capitalize(value: string) {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The collection a window line was quoted in; null for patio doors. */
function lineSeries(line: CustomerWindowLine): string | null {
  const spec = record(line.spec);
  if (spec.type === "patio_sliding" || spec.type === "patio_swing" || spec.type === "patio_lite") return null;
  if (spec.layout && (spec.type === "unit" || spec.type === "bay_bow")) return String(spec.series || "classic");
  const lites = Array.isArray(spec.lites) ? spec.lites.map(record) : [];
  return seriesOfStyle(spec.style || lites[0]?.style);
}

function majority(values: string[]): string {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  if (!sorted.length) return "";
  if (sorted.length === 1) return sorted[0][0];
  // A clear majority reads as "mostly"; an even mix names the two biggest.
  if (sorted[0][1] * 2 > values.length) return `${sorted[0][0]} (mostly)`;
  return `${sorted[0][0]} + ${sorted[1][0]}${sorted.length > 2 ? " + more" : ""}`;
}

/** "Classic · White · Double pane": what the estimate was quoted in. */
function quotedBaseline(windows: CustomerWindowLine[]) {
  const series = windows.map(lineSeries).filter((value): value is string => Boolean(value));
  const colours = windows.map((line) => {
    const spec = record(line.spec);
    const lites = Array.isArray(spec.lites) ? spec.lites.map(record) : [];
    return capitalize(String(spec.colour_ext || lites[0]?.colour_ext || "white"));
  });
  const glass = windows.map((line) => {
    const glazing = { loe180: false, i89: false, gas: "argon", triple: false, tri_pane_lami: false, ...record(record(line.spec).glazing) };
    return activeGlass(WINDOW_GLASS, glazing)?.title || "Custom glass";
  });
  const mainSeries = majority(series.map((value) => SERIES_SHORT_LABELS[value] || value));
  return {
    series: Array.from(new Set(series)),
    label: [mainSeries, majority(colours), majority(glass)].filter(Boolean).join(" · "),
  };
}

function glassId(glazing: Record<string, unknown> | undefined): string {
  if (!glazing || !Object.keys(glazing).length) return "";
  const match = WINDOW_GLASS.find((pkg) => Object.keys(pkg.patch).length === Object.keys(glazing).length
    && Object.entries(pkg.patch).every(([key, value]) => glazing[key] === value));
  return match?.id || "custom";
}

function overridesFrom(choice: Choice): TierOverrides {
  const pkg = WINDOW_GLASS.find((item) => item.id === choice.glass);
  const blackInside = choice.colour_int === "black";
  return {
    ...(choice.series ? { series: choice.series } : {}),
    ...(blackInside ? { colour_ext: "black", colour_int: "black" } : {
      ...(choice.colour_ext ? { colour_ext: choice.colour_ext } : {}),
      ...(choice.colour_int ? { colour_int: choice.colour_int } : {}),
    }),
    glazing: pkg ? { ...pkg.patch } : {},
  };
}

function choiceOf(overrides: TierOverrides): Choice {
  return {
    series: overrides.series || "",
    colour_ext: overrides.colour_ext || "",
    colour_int: overrides.colour_int || "",
    glass: glassId(overrides.glazing),
  };
}

function isAsQuoted(overrides: TierOverrides) {
  return !overrides.series && !overrides.colour_ext && !overrides.colour_int && !overrides.grilles && !Object.keys(overrides.glazing || {}).length;
}

/** Groups that actually pick windows and change something. */
function liveGroups(tier: Pick<EstimateTier, "line_groups">): TierLineGroup[] {
  return (tier.line_groups || []).filter((group) => group.line_ids.length && !isAsQuoted(group.overrides));
}

/** An option that names its doors: doors offered as alternatives, the customer picks one. */
export function isDoorOption(tier: Pick<EstimateTier, "door_ids">): boolean {
  return Array.isArray(tier.door_ids);
}

/** An option that changes nothing: the estimate as quoted. */
export function tierIsAsQuoted(tier: Pick<EstimateTier, "window_overrides" | "line_groups" | "door_ids">) {
  return isAsQuoted(tier.window_overrides) && !liveGroups(tier).length && !isDoorOption(tier);
}

function sameTier(a: Pick<EstimateTier, "window_overrides" | "line_groups" | "door_ids">, b: Pick<EstimateTier, "window_overrides" | "line_groups" | "door_ids">) {
  const norm = (o: TierOverrides) => ({ s: o.series || "", e: o.colour_ext || "", i: o.colour_int || "", g: Object.entries(o.glazing || {}).sort(), b: o.grilles ? Object.entries(o.grilles).sort() : null });
  const key = (tier: Pick<EstimateTier, "window_overrides" | "line_groups" | "door_ids">) => JSON.stringify({
    main: norm(tier.window_overrides),
    groups: liveGroups(tier).map((group) => ({ lines: [...group.line_ids].sort(), o: norm(group.overrides) })),
    doors: isDoorOption(tier) ? [...(tier.door_ids || [])].sort() : null,
  });
  return key(a) === key(b);
}

const OPTION_LETTERS = "ABCDEFGHIJKL";

function doorName(door: CustomerDoorOpening, index: number): string {
  return (door.description || door.location || `Door ${index + 1}`).trim();
}

/**
 * One option per picked door, "Option A", "Option B", ...: each includes its door and every door
 * that isn't picked (bought whichever option the customer chooses).
 */
export function doorOptionTiers(doors: CustomerDoorOpening[], picked: string[], makeId: () => string): EstimateTier[] {
  const alternatives = doors.filter((door) => picked.includes(door.id));
  const always = doors.filter((door) => !picked.includes(door.id)).map((door) => door.id);
  return alternatives.map((door, index) => ({
    id: makeId(),
    name: `Option ${OPTION_LETTERS[index] || index + 1}`,
    description: doorName(door, doors.indexOf(door)),
    window_overrides: {},
    line_groups: [],
    door_ids: [door.id, ...always],
  }));
}

/** Checkboxes for the doors an option includes. */
function DoorPicker({ doors, picked, disabled, onToggle }: { doors: CustomerDoorOpening[]; picked: string[]; disabled: boolean; onToggle: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {doors.map((door, index) => {
        const on = picked.includes(door.id);
        return (
          <button
            key={door.id}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onToggle(door.id)}
            className={`rounded-md border px-2 py-1 text-xs font-semibold ${on ? "border-brand-500 bg-brand-50 text-brand-800" : "border-slate-300 bg-white text-slate-500 line-through decoration-slate-400"}`}
          >
            {on ? "✓ " : ""}{doorName(door, index)}
          </button>
        );
      })}
    </div>
  );
}

/** Short name for one set of choices, e.g. "Heritage · Black · Triple pane". */
export function variationName(overrides: TierOverrides): string {
  if (isAsQuoted(overrides)) return "As quoted";
  const glass = glassId(overrides.glazing);
  return [
    overrides.series ? SERIES_SHORT_LABELS[overrides.series] || overrides.series : "",
    overrides.colour_int === "black" ? "Black in & out" : overrides.colour_ext ? capitalize(overrides.colour_ext) : "",
    glass === "custom" ? "Custom glass" : WINDOW_GLASS.find((pkg) => pkg.id === glass)?.title || "",
    overrides.grilles ? grilleChoice(overrides.grilles) : "",
  ].filter(Boolean).join(" · ");
}

/** An option's grilles in words: "Colonial grilles, white" when they're fitted to each window, or "No grilles". */
function grilleChoice(grilles: Record<string, unknown>): string {
  if (!grilles.fit) return grilleText(grilles) || "No grilles";
  return `${GRILLE_STYLES.find((style) => style.id === grilles.style)?.label || "Colonial"} grilles, ${String(grilles.colour || "white")}`;
}

function choicesDescription(overrides: TierOverrides): string {
  const pkg = WINDOW_GLASS.find((item) => item.id === glassId(overrides.glazing));
  return [
    overrides.series ? `${SERIES_SHORT_LABELS[overrides.series] || overrides.series} collection` : "",
    overrides.colour_int === "black" ? "black inside and out" : overrides.colour_ext ? `${overrides.colour_ext} exterior` : "",
    pkg ? `${pkg.title.toLowerCase()} glass (${pkg.detail})` : glassId(overrides.glazing) === "custom" ? "upgraded glass" : "",
    overrides.grilles ? grilleChoice(overrides.grilles).toLowerCase() : "",
  ].filter(Boolean).join(", ");
}

function windowLabel(windows: CustomerWindowLine[], lineId: string | null | undefined, location = "") {
  const index = windows.findIndex((line) => line.id === lineId);
  return location || windows[index]?.location || `Window ${index + 1}`;
}

function listNames(names: string[]) {
  const unique = Array.from(new Set(names));
  if (unique.length > 4) return plural(names.length, "window");
  return unique.length === 1 ? unique[0] : `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}

/** Option name from all its choices: "Heritage · Black on 3 windows", "Triple pane + Heritage on 2 windows". */
function tierName(tier: Pick<EstimateTier, "window_overrides" | "line_groups">): string {
  const groups = liveGroups(tier);
  if (!groups.length) return variationName(tier.window_overrides);
  const picked = groups.map((group) => `${variationName(group.overrides)} on ${plural(group.line_ids.length, "window")}`).join(" + ");
  return isAsQuoted(tier.window_overrides) ? picked : `${picked}, ${variationName(tier.window_overrides)} elsewhere`;
}

/** Customer-facing line under the option name. */
function tierDescription(tier: Pick<EstimateTier, "window_overrides" | "line_groups">, windows: CustomerWindowLine[]): string {
  if (tierIsAsQuoted(tier)) return "Windows as quoted";
  const groups = liveGroups(tier);
  const main = choicesDescription(tier.window_overrides);
  const parts = groups.map((group) => `${listNames(group.line_ids.map((id) => windowLabel(windows, id)))}: ${choicesDescription(group.overrides)}`);
  if (main) parts.unshift(groups.length ? `Other windows: ${main}` : main);
  return parts.join("; ").replace(/^./, (letter) => letter.toUpperCase());
}

function makeTier(overrides: TierOverrides, windows: CustomerWindowLine[], groups: TierLineGroup[] = []): EstimateTier {
  const tier = { window_overrides: overrides, line_groups: groups };
  return { id: newEstimateLineId("tier"), name: tierName(tier), description: tierDescription(tier, windows), ...tier };
}

function glassPatch(id: string): Record<string, unknown> {
  return { ...(WINDOW_GLASS.find((pkg) => pkg.id === id)?.patch || {}) };
}

function starterTiers(): EstimateTier[] {
  return [
    { id: newEstimateLineId("tier"), name: "Good", description: "Windows as quoted", window_overrides: {} },
    { id: newEstimateLineId("tier"), name: "Better", description: "LoE 180 + i89 low-e glass for more comfort", window_overrides: { glazing: glassPatch("double_i89") } },
    { id: newEstimateLineId("tier"), name: "Best", description: "Triple-pane glass for the quietest, most efficient home", window_overrides: { glazing: glassPatch("triple") } },
  ];
}

/** Tri-state toggle: inherit the line's own setting, force on, or force off. */
function GlazingOverride({ value, onChange, disabled }: { value: unknown; onChange: (value: boolean | undefined) => void; disabled: boolean }) {
  const current = value === true ? "on" : value === false ? "off" : "";
  return (
    <select className="project-input" value={current} disabled={disabled} onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value === "on")}>
      <option value="">As quoted</option>
      <option value="on">Yes</option>
      <option value="off">No</option>
    </select>
  );
}

/** Collection / exterior / interior / glass pickers, shared by the composer, each option and each window group. */
function ChoiceFields({ value, onChange, disabled, quotedSeries }: { value: Choice; onChange: (patch: Partial<Choice>) => void; disabled: boolean; quotedSeries: string[] }) {
  const blackInside = value.colour_int === "black";
  return (
    <div className="grid gap-2 grid-cols-2 lg:grid-cols-4">
      <label className="project-field"><span>Collection</span>
        <select className="project-input" value={value.series} disabled={disabled} onChange={(event) => onChange({ series: event.target.value })}>
          <option value="">As quoted</option>
          {COLLECTIONS.map((id) => <option key={id} value={id}>{SERIES_SHORT_LABELS[id]}{quotedSeries.length === 1 && quotedSeries[0] === id ? " (quoted)" : ""}</option>)}
        </select>
      </label>
      <label className="project-field"><span>Exterior colour</span>
        <select className="project-input" value={blackInside ? "black" : value.colour_ext} disabled={disabled || blackInside} onChange={(event) => onChange({ colour_ext: event.target.value })}>
          <option value="">As quoted</option>
          {EXTERIOR_COLOURS.map((colour) => <option key={colour} value={colour}>{capitalize(colour)}</option>)}
        </select>
      </label>
      <label className="project-field"><span>Interior colour</span>
        <select className="project-input" value={value.colour_int} disabled={disabled} onChange={(event) => onChange({ colour_int: event.target.value })}>
          <option value="">As quoted</option>
          <option value="white">White</option>
          <option value="black">Black (in &amp; out)</option>
        </select>
      </label>
      <label className="project-field"><span>Glass</span>
        <select className="project-input" value={value.glass} disabled={disabled} onChange={(event) => onChange({ glass: event.target.value })}>
          <option value="">As quoted</option>
          {WINDOW_GLASS.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.title}</option>)}
          {value.glass === "custom" ? <option value="custom">Custom (fine-tuned)</option> : null}
        </select>
      </label>
    </div>
  );
}

/** Toggle chips, one per window: "3 · Kitchen". Windows taken by another group are shown but locked. */
function WindowPicker({ windows, picked, takenBy, disabled, onToggle, onSetAll }: {
  windows: CustomerWindowLine[];
  picked: string[];
  takenBy?: Map<string, string>;
  disabled: boolean;
  onToggle: (lineId: string) => void;
  onSetAll: (lineIds: string[]) => void;
}) {
  const free = windows.filter((line) => !takenBy?.has(line.id)).map((line) => line.id);
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {windows.map((line, index) => {
          const on = picked.includes(line.id);
          const taken = takenBy?.get(line.id);
          return (
            <button
              key={line.id}
              type="button"
              aria-pressed={on}
              disabled={disabled || Boolean(taken)}
              title={taken ? `Already in ${taken}` : line.description || undefined}
              onClick={() => onToggle(line.id)}
              className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${on ? "border-brand-500 bg-brand-500 text-white" : taken ? "border-dashed border-slate-200 text-slate-300" : "border-slate-300 bg-white text-slate-700 hover:border-brand-400"}`}
            >
              {on ? "✓ " : ""}{index + 1} · {line.location || "No location"}
            </button>
          );
        })}
      </div>
      {!disabled ? (
        <div className="mt-1 flex gap-3 text-[11px] font-semibold text-brand-700">
          <button type="button" className="hover:underline" onClick={() => onSetAll(free)}>Select all</button>
          <button type="button" className="hover:underline" onClick={() => onSetAll([])}>Clear</button>
        </div>
      ) : null}
    </div>
  );
}

/** One line per distinct reason, naming the windows it hits: "North side ×4, Kitchen". */
function ChangeList({ rows, windows }: { rows: Change[]; windows: CustomerWindowLine[] }) {
  const byReason = new Map<string, { change: string; reason: string; lines: Change[] }>();
  rows.forEach((row) => {
    const key = `${row.change}|${row.reason}`;
    if (!byReason.has(key)) byReason.set(key, { change: row.change, reason: row.reason, lines: [] });
    byReason.get(key)!.lines.push(row);
  });
  const where = (lines: Change[]) => {
    if (lines.length === windows.length && windows.length > 1) return `all ${windows.length} windows`;
    const counts = new Map<string, number>();
    lines.forEach((row) => {
      const name = windowLabel(windows, row.line_id, row.location);
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    return Array.from(counts.entries()).map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(", ");
  };
  return (
    <ul className="mt-1 space-y-0.5">
      {Array.from(byReason.values()).map((group) => (
        <li key={`${group.change}-${group.reason}`}>
          <span className="font-semibold">{where(group.lines)}</span> · {CHANGE_LABELS[group.change] || group.change}: {group.reason}
        </li>
      ))}
    </ul>
  );
}

/** What happened when a variation was written into the windows. */
function BakedNotice({ name, result, windows, onClose }: { name: string; result: ApplyVariationResult; windows: CustomerWindowLine[]; onClose: () => void }) {
  const kept = result.kept_as_quoted;
  const adjusted = result.adjusted || [];
  return (
    <div className={`mb-3 rounded-lg border px-3 py-2 text-xs ${kept.length ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">
          “{name}” is now the quoted estimate. {plural(result.applied_lines, "window")} changed.
          {kept.length ? " Some changes couldn't be made, so these stay as they were:" : ""}
        </p>
        <button type="button" className="text-slate-500 hover:text-slate-800" aria-label="Dismiss" onClick={onClose}>✕</button>
      </div>
      {kept.length ? <ChangeList rows={kept} windows={windows} /> : null}
      {adjusted.length ? <><p className="mt-1.5 font-semibold">Adjusted to fit:</p><ChangeList rows={adjusted} windows={windows} /></> : null}
    </div>
  );
}

function ResultList({ summary, windows, targeted, asQuoted }: { summary: TierSummary; windows: CustomerWindowLine[]; targeted: number; asQuoted: boolean }) {
  const kept = summary.kept_as_quoted || [];
  const adjusted = summary.adjusted || [];
  if (asQuoted && !summary.error) return <p className="mt-2 text-xs text-slate-500">The estimate exactly as quoted, for comparison.</p>;
  if (summary.error) return <p className="mt-2 rounded-md bg-rose-50 px-2 py-1.5 text-xs text-rose-800">{summary.error}</p>;
  if (summary.applied_lines === undefined) return null;
  const scope = targeted === windows.length ? `all ${plural(targeted, "window")}` : plural(targeted, "picked window");
  return (
    <>
      {!kept.length ? (
        <p className="mt-2 text-xs font-semibold text-emerald-700">✓ Applied to {scope}</p>
      ) : (
        <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          <p className="font-semibold">
            {summary.applied_lines >= targeted ? `Applied to ${scope}, except what isn't made that way:` : `Applied to ${summary.applied_lines} of ${plural(targeted, "window")}. Kept as quoted because they aren't made that way:`}
          </p>
          <ChangeList rows={kept} windows={windows} />
        </div>
      )}
      {adjusted.length ? (
        <div className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs text-sky-900">
          <p className="font-semibold">Adjusted so {adjusted.length === 1 ? "it fits" : "they fit"}:</p>
          <ChangeList rows={adjusted} windows={windows} />
        </div>
      ) : null}
      {summary.customer_note ? <p className="mt-1.5 text-xs italic text-slate-600">Customer sees: “{summary.customer_note}”</p> : null}
    </>
  );
}

export default function OptionTiersCard({
  estimate,
  editable,
  internal,
  updating = false,
  onBake,
  onChange,
}: {
  estimate: CustomerEstimate;
  editable: boolean;
  internal: boolean;
  /** Pricing is being refreshed; shown prices are from before the last change. */
  updating?: boolean;
  /** Write a variation into the window lines; omitted until the estimate is saved. */
  onBake?: (tierId: string) => Promise<ApplyVariationResult | null>;
  onChange: (tiers: EstimateTier[], selectedTier: string | null) => void;
}) {
  const tiers = estimate.tiers || [];
  const windows = estimate.windows;
  const doors = estimate.doors || [];
  const doorOptions = tiers.filter(isDoorOption);
  /** Doors picked to offer as options; null = all of them. */
  const [doorPicked, setDoorPicked] = useState<string[] | null>(null);
  const summaries = new Map<string, TierSummary>((estimate.pricing?.tiers || []).map((tier) => [tier.id, tier]));
  const selected = estimate.selected_tier;
  const baseline = quotedBaseline(windows);
  const [draft, setDraft] = useState<Choice>(EMPTY_CHOICE);
  const [draftScope, setDraftScope] = useState<"all" | "picked">("all");
  const [draftPicked, setDraftPicked] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [baked, setBaked] = useState<{ name: string; result: ApplyVariationResult } | null>(null);
  /** The variation whose "Make this the quoted estimate" is waiting for Yes / Cancel. */
  const [confirmingBake, setConfirmingBake] = useState<string | null>(null);

  const asQuotedTier = tiers.find(tierIsAsQuoted);
  const baseTotal = asQuotedTier ? summaries.get(asQuotedTier.id)?.total : !selected ? estimate.pricing?.totals?.total : undefined;
  // The windows as quoted, for "was" descriptions and per-window price differences.
  const baseLines = asQuotedTier ? summaries.get(asQuotedTier.id)?.scope?.sections.windows.lines
    : !selected ? estimate.pricing?.sections?.windows.lines : undefined;
  // Internal: cost and profit as quoted, for each option's cost difference.
  const baseProfitability = asQuotedTier ? summaries.get(asQuotedTier.id)?.scope?.profitability
    : !selected ? estimate.pricing?.profitability : undefined;

  function update(id: string, patch: Partial<EstimateTier>) {
    onChange(tiers.map((tier) => (tier.id === id ? { ...tier, ...patch } : tier)), selected);
  }

  /** New choices; a name or description still matching the old automatic text follows along. */
  function retune(tier: EstimateTier, next: Pick<EstimateTier, "window_overrides" | "line_groups">) {
    update(tier.id, {
      ...next,
      name: tier.name === tierName(tier) ? tierName(next) : tier.name,
      description: !tier.description || tier.description === tierDescription(tier, windows) ? tierDescription(next, windows) : tier.description,
    });
  }

  function nextOverrides(current: TierOverrides, patch: Partial<Choice>) {
    const next = { ...choiceOf(current), ...patch };
    const overrides = overridesFrom(next);
    // Keep fine-tuned glass when only collection or colour changed.
    if (next.glass === "custom") overrides.glazing = current.glazing;
    // This card has no grille choice; an option designed with its own grilles keeps them.
    if (current.grilles) overrides.grilles = current.grilles;
    return overrides;
  }

  function changeChoice(tier: EstimateTier, patch: Partial<Choice>) {
    retune(tier, { window_overrides: nextOverrides(tier.window_overrides, patch), line_groups: tier.line_groups });
  }

  function updateGlazing(tier: EstimateTier, key: string, value: unknown) {
    const glazing = { ...(tier.window_overrides.glazing || {}) };
    if (value === undefined || value === "") delete glazing[key];
    else glazing[key] = value;
    retune(tier, { window_overrides: { ...tier.window_overrides, glazing }, line_groups: tier.line_groups });
  }

  function updateGroup(tier: EstimateTier, groupId: string, patch: Partial<TierLineGroup>) {
    const line_groups = (tier.line_groups || []).map((group) => (group.id === groupId ? { ...group, ...patch } : group));
    retune(tier, { window_overrides: tier.window_overrides, line_groups });
  }

  function addGroup(tier: EstimateTier) {
    const line_groups = [...(tier.line_groups || []), { id: newEstimateLineId("group"), line_ids: [], overrides: { glazing: {} } }];
    retune(tier, { window_overrides: tier.window_overrides, line_groups });
  }

  function removeGroup(tier: EstimateTier, groupId: string) {
    retune(tier, { window_overrides: tier.window_overrides, line_groups: (tier.line_groups || []).filter((group) => group.id !== groupId) });
  }

  /** Add variations, with "As quoted" first so the customer can still pick the original. */
  function addVariations(list: EstimateTier[]) {
    const fresh = list.filter((candidate) => !tiers.some((tier) => sameTier(tier, candidate)));
    if (!fresh.length) {
      setNotice("That variation is already on the estimate.");
      return false;
    }
    const base = !asQuotedTier && !fresh.some(tierIsAsQuoted) ? [makeTier({}, windows)] : [];
    onChange([...tiers, ...base, ...fresh], selected);
    setNotice(base.length ? "Added, along with “As quoted” so the customer can still choose the original." : null);
    return true;
  }

  function addFromComposer() {
    const overrides = overridesFrom(draft);
    const added = draftScope === "picked"
      ? addVariations([makeTier({ glazing: {} }, windows, [{ id: newEstimateLineId("group"), line_ids: draftPicked, overrides }])])
      : addVariations([makeTier(overrides, windows)]);
    if (added) {
      setDraft(EMPTY_CHOICE);
      setDraftPicked([]);
    }
  }

  /**
   * Asked on the card itself, not in a browser dialog: some browsers (embedded
   * views, blocked pop-ups) cancel window.confirm silently, so the button did nothing.
   */
  function bakeWarning(summary: TierSummary | undefined, tier: EstimateTier) {
    if (isDoorOption(tier)) {
      const removed = doors.filter((door) => !(tier.door_ids || []).includes(door.id)).length;
      return `This keeps only this option's door${(tier.door_ids || []).length === 1 ? "" : "s"} on the estimate: ${plural(removed, "other door")} and the other door options will be removed.`
        + (isAsQuoted(tier.window_overrides) && !liveGroups(tier).length ? "" : " Its window changes are made too.");
    }
    const kept = summary?.kept_as_quoted?.length || 0;
    const adjusted = summary?.adjusted?.length || 0;
    return "This changes the windows themselves (not just an option)."
      + (kept ? ` ${plural(kept, "change")} can't be made and will stay as quoted, as listed above.` : " Every window it covers can take it.")
      + (adjusted ? ` ${plural(adjusted, "window")} will get a white interior so ${adjusted === 1 ? "it fits" : "they fit"}.` : "")
      + " The current version won't be offered anymore. To keep it as a choice for the customer, add it back as a variation afterwards.";
  }

  async function bake(tier: EstimateTier) {
    setConfirmingBake(null);
    // "Added, along with As quoted…" no longer applies once the windows themselves change.
    setNotice(null);
    if (!onBake) return;
    const result = await onBake(tier.id);
    if (result) setBaked({ name: tier.name, result });
  }

  /** Replace the door options with one per picked door; window variations stay. */
  function offerDoorOptions(picked: string[]) {
    const fresh = doorOptionTiers(doors, picked, () => newEstimateLineId("tier"));
    const kept = tiers.filter((tier) => !isDoorOption(tier));
    onChange([...fresh, ...kept], selected && kept.some((tier) => tier.id === selected) ? selected : null);
    setDoorPicked(null);
    setNotice(null);
  }

  /** The doors an option has: the ones it names, else the main price's when doors are offered as options (tier_doors()). */
  function doorsOf(tier: EstimateTier): string[] {
    const offered = tiers.filter(isDoorOption);
    const main = isDoorOption(tier) ? tier : offered.find((item) => item.id === selected) ?? offered[0];
    return main ? main.door_ids || [] : doors.map((door) => door.id);
  }

  function toggleTierDoor(tier: EstimateTier, doorId: string) {
    const current = doorsOf(tier);
    const next = current.includes(doorId) ? current.filter((id) => id !== doorId) : [...current, doorId];
    update(tier.id, { door_ids: doors.filter((door) => next.includes(door.id)).map((door) => door.id) });
  }

  const draftOverrides = overridesFrom(draft);
  const draftReady = !isAsQuoted(draftOverrides) && (draftScope === "all" || draftPicked.length > 0);
  const draftLabel = draftScope === "picked"
    ? `${variationName(draftOverrides)} on ${plural(draftPicked.length, "window")}`
    : variationName(draftOverrides);
  const windowCount = windows.length;

  return (
    <div className="editor-card">
      <div className="card-heading">
        <div><p className="eyebrow">Options</p><h3>Estimate variations</h3></div>
        <span className="status-pill">{tiers.length ? `${tiers.length} option${tiers.length === 1 ? "" : "s"}` : "Single price"}</span>
      </div>
      <p className="project-help">
        Re-price this same job in another collection, colour or glass, for every window at once or only the ones you pick (say Heritage at the front, Classic everywhere else). A window that isn&apos;t made with a choice keeps its quoted product, and the card shows which ones. Every option uses the same discount, and the customer picks one when accepting.
      </p>
      {baked ? <BakedNotice name={baked.name} result={baked.result} windows={windows} onClose={() => setBaked(null)} /> : null}
      {!windowCount && doors.length < 2 ? <p className="review-box">Add windows to offer variations, or two or more doors to offer them as options.</p> : null}

      {editable && doors.length >= 2 ? (
        <div className="mb-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Doors as options</p>
          <p className="mt-1 text-xs text-slate-600">
            The customer picks one door instead of buying them all (say steel, plain fiberglass and grooved fiberglass for the same opening). Each picked door becomes its own option, priced on its own; doors left unpicked are in every option.
            {doorOptions.length ? ` Offered now: ${doorOptions.length} door options.` : ""}
          </p>
          <div className="mt-2">
            <DoorPicker
              doors={doors}
              picked={doorPicked ?? doors.map((door) => door.id)}
              disabled={false}
              onToggle={(id) => setDoorPicked((current) => {
                const list = current ?? doors.map((door) => door.id);
                return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
              })}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="button primary" disabled={(doorPicked ?? doors).length < 2} onClick={() => offerDoorOptions(doorPicked ?? doors.map((door) => door.id))}>
              {(doorPicked ?? doors).length < 2
                ? "Pick two or more doors"
                : `${doorOptions.length ? "Replace with" : "Offer"} ${(doorPicked ?? doors).length} door options (Option A–${OPTION_LETTERS[(doorPicked ?? doors).length - 1] || (doorPicked ?? doors).length})`}
            </button>
            {doorOptions.length ? (
              <button type="button" className="button secondary" onClick={() => onChange(tiers.filter((tier) => !isDoorOption(tier)), selected && doorOptions.some((tier) => tier.id === selected) ? null : selected)}>
                Stop offering doors as options
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {windowCount ? (
        <p className="mb-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">Quoted in:</span> {baseline.label || "—"}
          {baseTotal != null ? <> · <span className="font-semibold text-slate-800">{money(baseTotal)}</span></> : null}
        </p>
      ) : null}

      {editable && windowCount ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">New variation</p>
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Apply to">
              {(["all", "picked"] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={draftScope === scope}
                  onClick={() => { setDraftScope(scope); setNotice(null); }}
                  className={`rounded-md px-2.5 py-1 ${draftScope === scope ? "bg-brand-500 text-white" : "text-slate-600 hover:text-slate-900"}`}
                >
                  {scope === "all" ? "All windows" : "Picked windows"}
                </button>
              ))}
            </div>
          </div>
          {draftScope === "picked" ? (
            <div className="mb-2">
              <p className="mb-1 text-xs text-slate-600">Pick the windows that change. The rest stay as quoted (you can give them their own choice afterwards).</p>
              <WindowPicker
                windows={windows}
                picked={draftPicked}
                disabled={false}
                onToggle={(id) => { setNotice(null); setDraftPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]); }}
                onSetAll={(ids) => { setNotice(null); setDraftPicked(ids); }}
              />
            </div>
          ) : null}
          <ChoiceFields value={draft} onChange={(patch) => { setNotice(null); setDraft((current) => ({ ...current, ...patch })); }} disabled={false} quotedSeries={baseline.series} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="button primary" disabled={!draftReady} onClick={addFromComposer}>
              {draftReady ? `Add “${draftLabel}”` : draftScope === "picked" && !draftPicked.length ? "Pick windows and a change" : "Pick a change to add"}
            </button>
            <span className="text-xs text-slate-500">or quick sets:</span>
            <button type="button" className="button secondary" onClick={() => addVariations(COLLECTIONS.filter((id) => !(baseline.series.length === 1 && baseline.series[0] === id)).map((series) => makeTier({ series, glazing: {} }, windows)))}>Compare collections</button>
            <button type="button" className="button secondary" onClick={() => (tiers.length ? addVariations(starterTiers().slice(1).map((tier) => makeTier(tier.window_overrides, windows))) : onChange(starterTiers(), null))}>Good / Better / Best glass</button>
          </div>
          {notice ? <p className="mt-2 text-xs text-slate-600">{notice}</p> : null}
        </div>
      ) : null}

      <div className="mt-3 space-y-3">
        {tiers.map((tier) => {
          const summary = summaries.get(tier.id);
          const isSelected = selected === tier.id;
          const glazing = tier.window_overrides.glazing || {};
          const groups = tier.line_groups || [];
          const pickedIds = new Set(liveGroups(tier).flatMap((group) => group.line_ids));
          const targeted = isAsQuoted(tier.window_overrides) ? pickedIds.size : windowCount;
          const asQuoted = tierIsAsQuoted(tier);
          const diff = summary?.total != null && baseTotal != null && !asQuoted && !isDoorOption(tier) ? summary.total - baseTotal : null;
          const profitDiff = signedMoney(summary?.profit != null && baseProfitability && !asQuoted ? summary.profit - baseProfitability.profit : null);
          const factoryDiff = signedMoney(summary?.factory_cost != null && baseProfitability?.factory_cost != null && !asQuoted ? summary.factory_cost - baseProfitability.factory_cost : null);
          return (
            <div key={tier.id} className={`rounded-lg border p-3 ${isSelected ? "border-brand-500 bg-brand-50" : "border-slate-200"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <label className="project-field min-w-[12rem] flex-1"><span>Option name</span>
                  <input className="project-input font-semibold" value={tier.name} onChange={(event) => update(tier.id, { name: event.target.value })} disabled={!editable} />
                </label>
                <div className={`min-w-[9rem] text-right ${updating ? "opacity-50" : ""}`}>
                  {summary && !summary.error && summary.total != null ? (
                    <>
                      <p className="text-lg font-bold text-slate-900">{money(summary.total)}</p>
                      {diff != null ? <p className={`text-xs font-semibold ${diff > 0 ? "text-slate-700" : "text-emerald-700"}`}>{diff >= 0 ? "+" : "−"}{money(Math.abs(diff))} vs as quoted</p> : null}
                      {internal && summary.margin_percent != null ? <p className={`text-xs font-semibold ${Number(summary.margin_percent) < 20 ? "text-rose-700" : "text-emerald-700"}`}>{summary.margin_percent.toFixed(1)}% margin · {money(summary.profit)} profit{profitDiff ? ` (${profitDiff})` : ""}</p> : null}
                      {internal && summary.factory_cost != null ? (
                        <p className="text-xs text-slate-600">
                          Factory cost {money(summary.factory_cost)}
                          {factoryDiff ? <span className="font-semibold"> ({factoryDiff})</span> : null}
                        </p>
                      ) : null}
                      {summary.review_required ? <p className="text-xs text-amber-700">Needs review</p> : null}
                    </>
                  ) : !summary || updating ? <p className="text-xs text-slate-500">Pricing…</p> : null}
                  {updating && summary ? <p className="text-[11px] text-slate-500">Updating…</p> : null}
                </div>
              </div>

              {groups.map((group, index) => {
                const takenBy = new Map<string, string>();
                groups.forEach((other, otherIndex) => {
                  if (other.id !== group.id) other.line_ids.forEach((id) => takenBy.set(id, `group ${otherIndex + 1}`));
                });
                return (
                  <div key={group.id} className="mt-2 rounded-md border border-brand-200 bg-white p-2.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-brand-800">
                        {groups.length > 1 ? `Group ${index + 1} · ` : ""}{group.line_ids.length ? plural(group.line_ids.length, "picked window") : "Pick windows for this choice"}
                      </p>
                      {editable ? <button type="button" className="text-xs font-semibold text-rose-600 hover:underline" onClick={() => removeGroup(tier, group.id)}>Remove group</button> : null}
                    </div>
                    <WindowPicker
                      windows={windows}
                      picked={group.line_ids}
                      takenBy={takenBy}
                      disabled={!editable}
                      onToggle={(id) => updateGroup(tier, group.id, { line_ids: group.line_ids.includes(id) ? group.line_ids.filter((item) => item !== id) : [...group.line_ids, id] })}
                      onSetAll={(ids) => updateGroup(tier, group.id, { line_ids: ids })}
                    />
                    <div className="mt-2">
                      <ChoiceFields value={choiceOf(group.overrides)} onChange={(patch) => updateGroup(tier, group.id, { overrides: nextOverrides(group.overrides, patch) })} disabled={!editable} quotedSeries={baseline.series} />
                    </div>
                  </div>
                );
              })}

              {doors.length && (isDoorOption(tier) || doorOptions.length) ? (
                <div className="mt-2">
                  <p className="mb-1 text-xs font-bold text-slate-700">{isDoorOption(tier) ? "Doors in this option" : "Doors: the main price's (click to pick others)"}</p>
                  <DoorPicker doors={doors} picked={doorsOf(tier)} disabled={!editable} onToggle={(id) => toggleTierDoor(tier, id)} />
                </div>
              ) : null}
              {windowCount ? (
                <div className="mt-2">
                  {groups.length ? <p className="mb-1 text-xs font-bold text-slate-700">All other windows</p> : null}
                  <ChoiceFields value={choiceOf(tier.window_overrides)} onChange={(patch) => changeChoice(tier, patch)} disabled={!editable} quotedSeries={baseline.series} />
                </div>
              ) : null}
              {editable && windowCount > 1 ? (
                <button type="button" className="mt-1.5 text-xs font-semibold text-brand-700 hover:underline" onClick={() => addGroup(tier)}>
                  + Different choice for some windows
                </button>
              ) : null}

              {summary && !updating && (windowCount || summary.error) ? <ResultList summary={summary} windows={windows} targeted={targeted} asQuoted={asQuoted} /> : null}
              {summary && !summary.error && !updating && !asQuoted && windowCount ? (
                <VariationWindows
                  summary={summary}
                  windows={windows}
                  baseLines={baseLines}
                  costs={internal ? summary.scope?.profitability?.window_line_costs : undefined}
                  baseCosts={internal ? baseProfitability?.window_line_costs : undefined}
                  targeted={(lineId) => {
                    const group = groups.find((item) => item.line_ids.includes(lineId));
                    return !isAsQuoted(group ? group.overrides : tier.window_overrides);
                  }}
                />
              ) : null}

              <details className="mt-2 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-600">{windowCount ? "Customer description & fine-tune glass" : "Customer description"}</summary>
                <div className="mt-2 space-y-2">
                  <label className="project-field"><span>Customer description</span>
                    <input className="project-input" value={tier.description || ""} onChange={(event) => update(tier.id, { description: event.target.value })} disabled={!editable} />
                  </label>
                  {windowCount ? <p className="text-slate-500">Fine-tune glass{groups.length ? " (all other windows)" : ""}:</p> : null}
                  <div className={`grid gap-2 grid-cols-2 lg:grid-cols-5 ${windowCount ? "" : "hidden"}`}>
                    {GLAZING_TOGGLES.map((toggle) => (
                      <label key={toggle.key} className="project-field"><span>{toggle.label}</span>
                        <GlazingOverride value={glazing[toggle.key]} disabled={!editable} onChange={(value) => updateGlazing(tier, toggle.key, value)} />
                      </label>
                    ))}
                    <label className="project-field"><span>Gas</span>
                      <select className="project-input" value={String(glazing.gas || "")} disabled={!editable} onChange={(event) => updateGlazing(tier, "gas", event.target.value || undefined)}>
                        <option value="">As quoted</option>
                        {WINDOW_GASES.map((gas) => <option key={gas.id} value={gas.id}>{gas.label}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
              </details>

              {editable ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={`button ${isSelected ? "primary" : "secondary"}`} onClick={() => onChange(tiers, isSelected ? null : tier.id)}>
                    {isSelected ? "Main price ✓ (click to unset)" : "Use as main price"}
                  </button>
                  {onBake && !asQuoted ? (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={updating || !summary || Boolean(summary.error)}
                      title="Change the windows themselves to this variation, instead of offering it as an option"
                      onClick={() => setConfirmingBake(confirmingBake === tier.id ? null : tier.id)}
                    >
                      Make this the quoted estimate
                    </button>
                  ) : null}
                  <button type="button" className="button secondary" onClick={() => onChange(tiers.filter((entry) => entry.id !== tier.id), isSelected ? null : selected)}>Remove</button>
                </div>
              ) : null}
              {editable && onBake && confirmingBake === tier.id ? (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
                  <p className="font-semibold">Make “{tier.name}” the quoted estimate?</p>
                  <p className="mt-1">{bakeWarning(summary, tier)}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className="button primary" disabled={updating} onClick={() => void bake(tier)}>Yes, make it the quote</button>
                    <button type="button" className="button secondary" onClick={() => setConfirmingBake(null)}>Cancel</button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {tiers.length > 0 && editable ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="button secondary" onClick={() => { onChange([], null); setNotice(null); }}>Remove all variations</button>
        </div>
      ) : null}
    </div>
  );
}
