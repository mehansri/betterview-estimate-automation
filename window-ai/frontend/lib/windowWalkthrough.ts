/**
 * Designing a house's windows with the customer: the website's 3D window designer (Betterview
 * components/guides/WindowDesigner.jsx) turned into windows the estimate can price.
 *
 * The house has one look (frame, colours, glass, grilles); each window has its own room, style and size. What the website
 * shows and what the price book makes aren't quite the same, so everything between the two is here: a window that can't
 * take the look falls back to the nearest it can (and says so), and a look becomes an option on the estimate as the
 * changes it makes to each window (TierOverrides), priced by the same rules as any other option.
 */
import type { CustomerWindowLine, EstimateTier, QuoteCatalog, QuoteLineInput, TierLineGroup, TierOverrides, WindowDetails } from "@/lib/api";
import {
  coatsFor, colourOf, coloursFor, decode, type Coat, type Design, type Grille, frameOf, insidesFor, type Panes, type Safety, type Side, type Tint, typeOf, type VinylType, type Wall, withChange,
} from "@/components/windowDesigner/windowOptions";
import { grilleGrid } from "@/lib/grilleGrid";
import { DEFAULT_JAMB_DEPTH, jambAccessory } from "@/lib/productOptions";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { defaultHardware, defaultScreen } from "@/lib/windowDetails";
import { fmtInches, type LayoutLeaf, type LayoutNode, type WindowOperation } from "@/lib/windowLayout";

export type LookFrame = "v83" | "v83h" | "v114";
export type LookGrille = Exclude<Grille, "prairie">;

/** What every window in the house shares. */
export type Look = { frame: LookFrame; out: string; in: "white" | "black"; panes: Panes; coat: Coat; tint: Tint; grille: LookGrille };

/** One window (or `qty` the same). Sizes in inches. `plain`: no grilles in this one. */
export type WalkWindow = {
  id: string; location: string; type: VinylType; w: number; h: number; side: Side; qty: number; safe: Safety; frosted: boolean; plain: boolean;
};

/** What the rep decides for every window. */
export type WalkTrim = { brickmould: boolean; jamb_depth: string };

export const LOOK_FRAMES: LookFrame[] = ["v83", "v83h", "v114"];
export const LOOK_GRILLES: Array<[LookGrille, string]> = [["none", "None"], ["grid", "Colonial"], ["bars", "Divided lites"]];
/** The plainest house, so every choice from here shows what it adds. */
export const START_LOOK: Look = { frame: "v83", out: "white", in: "white", panes: "double", coat: "std", tint: "clear", grille: "none" };
export const START_TRIM: WalkTrim = { brickmould: false, jamb_depth: DEFAULT_JAMB_DEPTH };
export const START_WALL: Wall = "brick";

const SERIES: Record<LookFrame, string> = { v83: "classic", v83h: "heritage", v114: "heritage_maximum" };
const BOOK_COLOUR: Record<string, string> = { bronze: "dark bronze" };
/** Styles made in the Classic frame only, and only without the charcoal and bronze skins. */
const CLASSIC_ONLY: VinylType[] = ["slider", "hung"];

export function newWindow(id: string, type: VinylType = "three", location = "Living room"): WalkWindow {
  const [w, h] = typeOf(type).start;
  return { id, location, type, w, h, side: "left", qty: 1, safe: "std", frosted: false, plain: false };
}

// ---------------------------------------------------------------- what can be made

/** The look as it can be made: Heritage has no sandalwood, only double glass has the extra-warm coating, and so on. */
export function settleLook(look: Look): Look {
  const house = { frame: look.frame, type: "picture" as const };
  const out = coloursFor(house).some((colour) => colour.id === look.out) ? look.out : "sandstone";
  const inside = insidesFor({ ...house, out }).some(([key]) => key === look.in) ? look.in : "white";
  const coat = coatsFor(look).some(([key]) => key === look.coat) ? look.coat : "std";
  return { ...look, out, in: inside, coat };
}

/** What changed when the look was settled, in the customer's words. */
export function lookNotes(look: Look): string[] {
  const made = settleLook(look);
  const frame = frameOf(look.frame).name;
  return [
    made.out !== look.out ? `${frame} windows aren't made in ${colourOf(look.out).name.toLowerCase()}, so these are ${colourOf(made.out).name.toLowerCase()}.` : "",
    made.in !== look.in ? (made.out === "black" ? `${frame} windows are always white inside.` : "Black inside comes with black outside only, so these are white inside.") : "",
    made.coat !== look.coat ? "The extra-warm coating is for double glass only; triple glass is warmer already." : "",
  ].filter(Boolean);
}

/** One window in the house's look, as the 3D picture and the price book both make it, and what had to be different. */
export function designFor(look: Look, win: WalkWindow, wall: Wall = START_WALL): { design: Design; notes: string[] } {
  const made = settleLook(look);
  const notes: string[] = [];
  const design: Design = {
    ...made, type: win.type, w: win.w, h: win.h, side: win.side, wall, safe: win.safe, grille: win.plain ? "none" : made.grille,
  };
  if (CLASSIC_ONLY.includes(win.type)) {
    const name = win.type === "slider" ? "Sliders" : "Hung windows";
    if (design.frame !== "v83") {
      design.frame = "v83";
      notes.push(`${name} are made in the Classic frame only.`);
    }
    if (design.out === "charcoal" || design.out === "bronze") {
      notes.push(`${name} aren't made in ${colourOf(design.out).name.toLowerCase()}, so this one is black outside.`);
      design.out = "black";
    }
    if (design.in === "black") {
      design.in = "white";
      notes.push(`${name} are always white inside.`);
    }
  }
  if (win.safe === "lam" && (design.panes === "triple" || design.tint !== "clear" || win.frosted)) {
    if (design.panes === "triple") notes.push("Laminated glass is made as double glass, not triple.");
    if (design.tint !== "clear") notes.push("Laminated glass is made clear, so this one has no tint.");
    design.panes = "double";
    design.tint = "clear";
  }
  if (win.frosted && win.safe !== "lam" && design.tint !== "clear") {
    notes.push("This one is frosted instead of tinted.");
    design.tint = "clear";
  }
  return { design, notes };
}

/** The sections a style is made of: how it opens, and its share of the width and height. */
export function sectionsOf(type: VinylType): Array<{ op: WindowOperation; w: number; h: number }> {
  switch (type) {
    case "casement": return [{ op: "casement", w: 1, h: 1 }];
    case "twin": return [{ op: "casement", w: 0.5, h: 1 }, { op: "casement", w: 0.5, h: 1 }];
    case "three": return [{ op: "casement", w: 0.25, h: 1 }, { op: "fixed", w: 0.5, h: 1 }, { op: "casement", w: 0.25, h: 1 }];
    case "awning": return [{ op: "awning", w: 1, h: 1 }];
    case "over": return [{ op: "fixed", w: 1, h: 2 / 3 }, { op: "awning", w: 1, h: 1 / 3 }];
    case "slider": return [{ op: "single_slider", w: 1, h: 1 }];
    case "hung": return [{ op: "single_hung", w: 1, h: 1 }];
    default: return [{ op: "fixed", w: 1, h: 1 }];
  }
}

export type SizeRange = { minW: number; maxW: number; minH: number; maxH: number };
/** Window City builds triple casements to 36" wide with a warranty, past the printed 32" (the engine's advisory). */
const TRIPLE_CASEMENT_MAX_W = 36;

/** The overall sizes a style is made in, from the price book's ranges, or null when the catalog has none. */
export function sizeRange(catalog: QuoteCatalog | null, frame: LookFrame, type: VinylType, panes: Panes, safe: Safety = "std"): SizeRange | null {
  const styles = catalog?.layout?.series.find((item) => item.id === SERIES[CLASSIC_ONLY.includes(type) ? "v83" : frame])?.styles;
  if (!catalog || !styles) return null;
  const double = panes === "double" && safe !== "lam"; // laminated glass is three sheets, sized as triple
  const range: SizeRange = { minW: 0, maxW: Infinity, minH: 0, maxH: Infinity };
  for (const section of sectionsOf(type)) {
    const row = catalog.styles.find((item) => item.code === styles[section.op]);
    const printed = row?.size_ranges?.find((item) => (item.label || "").toLowerCase().startsWith("double") === double)?.ranges;
    if (!printed?.length) return null;
    const widths = printed.filter((_, index) => index % 2 === 0);
    const heights = printed.filter((_, index) => index % 2 === 1);
    const most = Math.max(...widths.map((item) => item.max));
    const maxW = section.op === "casement" && !double ? Math.max(most, TRIPLE_CASEMENT_MAX_W) : most;
    range.minW = Math.max(range.minW, Math.min(...widths.map((item) => item.min)) / section.w);
    range.maxW = Math.min(range.maxW, maxW / section.w);
    range.minH = Math.max(range.minH, Math.min(...heights.map((item) => item.min)) / section.h);
    range.maxH = Math.min(range.maxH, Math.max(...heights.map((item) => item.max)) / section.h);
  }
  return range;
}

export function inRange(range: SizeRange | null, w: number, h: number): boolean {
  if (!range) return true;
  const near = 1e-6;
  return w >= range.minW - near && w <= range.maxW + near && h >= range.minH - near && h <= range.maxH + near;
}

const round = (value: number, up: boolean) => (up ? Math.ceil(value * 4 - 1e-6) : Math.floor(value * 4 + 1e-6)) / 4;

/** "13 to 36" wide, 13 to 72" tall", rounded inwards to the quarter inch. */
export function rangeText(range: SizeRange): string {
  return `${fmtInches(round(range.minW, true))}″ to ${fmtInches(round(range.maxW, false))}″ wide and ${fmtInches(round(range.minH, true))}″ to ${fmtInches(round(range.maxH, false))}″ tall`;
}

// ---------------------------------------------------------------- the window as the estimate holds it

function leaf(op: WindowOperation, hinge?: "left" | "right" | "top"): LayoutLeaf {
  return { op, ...(hinge ? { hinge } : {}) };
}

function layoutOf(win: Pick<WalkWindow, "type" | "side">): { layout: LayoutNode; preset?: string } {
  // A casement's hinges are on the side it doesn't open from; a slider's `hinge` is the sash that moves.
  const opposite = win.side === "left" ? "right" : "left";
  switch (win.type) {
    case "casement": return { layout: leaf("casement", opposite) };
    case "twin": return { preset: "twin_casement", layout: { split: "cols", sizes: ["*", "*"], children: [leaf("casement", "left"), leaf("casement", "right")] } };
    case "three": return { preset: "picture_flankers", layout: { split: "cols", sizes: ["1/4", "1/2", "1/4"], children: [leaf("casement", "left"), leaf("fixed"), leaf("casement", "right")] } };
    case "awning": return { layout: leaf("awning", "top") };
    case "over": return { preset: "fixed_over_awning", layout: { split: "rows", sizes: ["2/3", "*"], children: [leaf("fixed"), leaf("awning", "top")] } };
    case "slider": return { layout: leaf("single_slider", win.side) };
    case "hung": return { layout: leaf("single_hung") };
    default: return { layout: leaf("fixed") };
  }
}

/** The bars' colour: colonial bars between the panes match the inside; divided lites follow the frame, in and out. */
function grilleChoice(design: Pick<Design, "grille" | "out" | "in">): { style: string; colour: string } | null {
  if (design.grille === "grid") return { style: "colonial", colour: design.in === "black" ? "black" : "white" };
  if (design.grille === "bars") return { style: "sdl", colour: design.in === "black" ? "black" : design.out === "white" ? "white" : "two-tone" };
  return null;
}

/** The glass as the engine prices it. */
function glazingOf(design: Design, frosted: boolean): Record<string, unknown> {
  const lam = design.safe === "lam";
  const triple = design.panes === "triple" && !lam;
  const tint = frosted && !lam ? "frosted" : design.tint === "clear" ? "" : design.tint;
  return {
    loe180: true,
    i89: design.coat === "warm" && !triple,
    gas: triple ? "90/5" : "argon",
    triple,
    tri_pane_lami: lam, // the book's "Laminated 1 side"
    frost_tint: Boolean(tint),
    ...(design.coat === "sun" ? { coating: "loe272" } : {}),
    ...(tint ? { tint } : {}),
    ...(design.safe === "temp" ? { tempered: 2 } : {}),
  };
}

/** A window in this look as an estimate line: a layout-first unit, so it opens in the window builder like any other. */
export function specFor(look: Look, win: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null): QuoteLineInput {
  const { design } = designFor(look, win);
  const series = SERIES[design.frame as LookFrame];
  const { layout, preset } = layoutOf(win);
  const grilles = grilleChoice(design);
  let built: LayoutNode = layout;
  let whole: Record<string, unknown> | null = null;
  if (grilles) {
    const fitted = sectionsOf(win.type).map((part) => ({ ...grilles, ...grilleGrid(series, part.op, win.w * part.w, win.h * part.h) }));
    // The same squares everywhere stay on the window, where the builder edits them; otherwise each section has its own.
    if (fitted.every((item) => item.across === fitted[0].across && item.down === fitted[0].down)) whole = fitted[0];
    else if ("children" in layout) built = { ...layout, children: layout.children.map((child, index) => ({ ...child, grilles: fitted[index] })) };
  }
  const brickmould = trim.brickmould ? catalog?.accessories.brickmould?.[0]?.name : undefined;
  const jamb = jambAccessory({ wood_jamb: Boolean(trim.jamb_depth), jamb_depth: trim.jamb_depth, jamb_custom: "", jamb_primed: true }, catalog);
  return {
    type: "unit",
    series,
    width: win.w,
    height: win.h,
    qty: win.qty,
    colour_ext: BOOK_COLOUR[design.out] || design.out,
    ...(design.in === "black" ? { colour_int: "black" } : {}),
    glazing: glazingOf(design, win.frosted),
    ...(whole ? { grilles: whole } : {}),
    accessories: [...(brickmould ? [{ kind: "brickmould", name: brickmould }] : []), ...(jamb ? [jamb] : [])],
    layout: built,
    ...(preset ? { preset } : {}),
  } as QuoteLineInput;
}

/** The finished line for the estimate. `tag`: its number on the estimate. */
export function lineFor(look: Look, win: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null, id: string, tag: string): CustomerWindowLine {
  const spec = specFor(look, win, trim, catalog);
  const operations = sectionsOf(win.type).map((part) => part.op) as Parameters<typeof defaultScreen>[0];
  const details: WindowDetails = {
    tag,
    elevation: null,
    notes: null,
    sections: null,
    screen: defaultScreen(operations) ? { frame_colour: "white", mesh_colour: "black" } : null,
    hardware: defaultHardware(operations) || null,
    spacer: "Black",
    jamb_finish: trim.jamb_depth ? "primed" : null,
  } as WindowDetails;
  return { id, location: win.location.trim() || "Window", description: describeWindowSpec(spec, catalog, details), spec, details };
}

// ---------------------------------------------------------------- a look as an estimate option

const PACKAGE_KEYS = ["loe180", "i89", "gas", "triple", "tri_pane_lami"];
const GLASS_DEFAULTS: Record<string, unknown> = { coating: "loe180", tint: "", frost_tint: false, tempered: 0 };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What an option has to change on one line for it to become the other. */
export function overridesBetween(from: QuoteLineInput, to: QuoteLineInput): TierOverrides {
  const before = from as Record<string, unknown>;
  const after = to as Record<string, unknown>;
  const oldGlass = (before.glazing || {}) as Record<string, unknown>;
  const newGlass = (after.glazing || {}) as Record<string, unknown>;
  const glazing: Record<string, unknown> = {};
  // A whole glass package or none of it, so the estimate page recognises "Triple pane".
  if (PACKAGE_KEYS.some((key) => !same(oldGlass[key], newGlass[key]))) for (const key of PACKAGE_KEYS) glazing[key] = newGlass[key];
  for (const [key, none] of Object.entries(GLASS_DEFAULTS)) {
    const value = newGlass[key] ?? none;
    if (!same(oldGlass[key] ?? none, value)) glazing[key] = value;
  }
  const insideOf = (spec: Record<string, unknown>) => spec.colour_int || "white";
  const recoloured = before.colour_ext !== after.colour_ext || insideOf(before) !== insideOf(after);
  const bars = (spec: Record<string, unknown>) => [spec.grilles, spec.layout];
  const grilles = grilleOf(after);
  return {
    ...(before.series !== after.series ? { series: String(after.series) } : {}),
    // Both colours together: the inside depends on the outside.
    ...(recoloured ? { colour_ext: String(after.colour_ext), colour_int: String(insideOf(after)) } : {}),
    ...(same(bars(before), bars(after)) ? {} : { grilles: grilles ? { ...grilles, fit: true } : {} }),
    glazing,
  };
}

/** The style and colour of a line's grilles, wherever they are kept. */
function grilleOf(spec: Record<string, unknown>): { style: string; colour: string } | null {
  const find = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== "object") return null;
    const value = node as { grilles?: Record<string, unknown>; children?: unknown[] };
    if (value.grilles) return value.grilles;
    for (const child of value.children || []) { const hit = find(child); if (hit) return hit; }
    return null;
  };
  const grilles = (spec.grilles as Record<string, unknown> | undefined) || find(spec.layout);
  return grilles ? { style: String(grilles.style), colour: String(grilles.colour) } : null;
}

const changes = (overrides: TierOverrides) => Boolean(
  overrides.series || overrides.colour_ext || overrides.colour_int || overrides.grilles || Object.keys(overrides.glazing || {}).length,
);

/**
 * The same windows in another look (or otherwise changed), as an option on the estimate: one group of line changes for
 * every set of windows that change the same way. `whole`: these are all the windows there are, so when they all change,
 * what most of them share goes on the option itself (and later windows get it too); only the odd ones out are a group.
 */
export function tierBetween(
  before: Array<{ id: string; spec: QuoteLineInput }>,
  after: Array<{ id: string; spec: QuoteLineInput }>,
  option: { id: string; name: string; description: string; whole?: boolean },
): EstimateTier {
  const groups = new Map<string, { line_ids: string[]; overrides: TierOverrides }>();
  const each = before.map((line, index) => overridesBetween(line.spec, after[index].spec));
  // A frame change can refit the grilles on some windows and not others. Fitting them again where nothing moves changes
  // nothing, so every changed window with those grilles says the same and they stay one group.
  const refit = each.find((overrides) => overrides.grilles?.style)?.grilles;
  before.forEach((line, index) => {
    const overrides = each[index];
    if (!changes(overrides)) return;
    const own = grilleOf(after[index].spec as Record<string, unknown>);
    if (refit && !overrides.grilles && own && own.style === refit.style && own.colour === refit.colour) overrides.grilles = refit;
    const key = JSON.stringify(overrides);
    const group = groups.get(key) || { line_ids: [], overrides };
    group.line_ids.push(line.id);
    groups.set(key, group);
  });
  const all = Array.from(groups.values()).sort((a, b) => b.line_ids.length - a.line_ids.length);
  const base = { id: option.id, name: option.name, description: option.description };
  const shared = option.whole && all.reduce((sum, group) => sum + group.line_ids.length, 0) === before.length ? all.shift() : undefined;
  const line_groups: TierLineGroup[] = all.map((group, index) => ({ id: `${option.id}-${index + 1}`, ...group }));
  return { ...base, window_overrides: shared?.overrides || { glazing: {} }, line_groups };
}

// ---------------------------------------------------------------- words

/** "Heritage Max, black outside and white inside, triple glass, colonial grilles". */
export function lookLine(look: Look): string {
  const made = settleLook(look);
  const out = colourOf(made.out).name.toLowerCase();
  return [
    frameOf(made.frame).name,
    made.in === made.out ? `${out} inside and out` : `${out} outside, ${made.in} inside`,
    `${made.panes} glass`,
    made.coat === "sun" ? "sun-control coating" : made.coat === "warm" ? "extra-warm coating" : "",
    made.tint === "clear" ? "" : `${made.tint} tint`,
    made.grille === "grid" ? "colonial grilles" : made.grille === "bars" ? "divided lites" : "",
  ].filter(Boolean).join(", ");
}

/**
 * What an option on the estimate says. `added`: the rooms these windows are in, when the estimate has other windows
 * too, as the look is only theirs: "Kitchen and Bathroom: Classic, white inside and out, double glass".
 */
export function optionLine(look: Look, added: string[] = []): string {
  const line = lookLine(look), rooms = Array.from(new Set(added.map((room) => room.trim()).filter(Boolean)));
  if (!added.length) return line;
  const where = !rooms.length || rooms.length > 4 ? `${added.length} new window${added.length === 1 ? "" : "s"}`
    : rooms.length === 1 ? rooms[0] : `${rooms.slice(0, -1).join(", ")} and ${rooms[rooms.length - 1]}`;
  return `${where}: ${line}`;
}

/** An option's words once more windows join it in this look: added to what it says, unless it says just that already. */
export function optionLineWith(description: string, look: Look, added: string[]): string {
  return description.trim().toLowerCase() === lookLine(look).toLowerCase() ? description : `${description}; ${optionLine(look, added)}`;
}

/** `96″ × 60″`, with fractions as a tape measure reads them. */
export function sizeText(win: Pick<WalkWindow, "w" | "h">): string {
  return `${fmtInches(win.w)}″ × ${fmtInches(win.h)}″`;
}

export function countWindows(windows: WalkWindow[]): number {
  return windows.reduce((sum, win) => sum + win.qty, 0);
}

/** The windows that can't take the whole look, and why. */
export function exceptionsTo(look: Look, windows: WalkWindow[]): Array<{ id: string; location: string; notes: string[] }> {
  return windows.map((win) => ({ id: win.id, location: win.location, notes: designFor(look, win).notes })).filter((item) => item.notes.length);
}

/** What the rep should know before this goes on an estimate. */
export function walkAssumptions(look: Look, windows: WalkWindow[]): string[] {
  const made = settleLook(look);
  return [
    windows.some((win) => win.safe === "lam") ? "Laminated glass is priced as the book's \"Laminated 1 side\". Confirm the make-up with Window City before ordering." : "",
    windows.some((win) => win.safe === "temp") ? "Tempered glass is priced on both sides." : "",
    windows.some((win) => win.safe === "temp") && made.panes === "triple" ? "With triple glass, confirm the middle pane of the tempered windows with Window City." : "",
    made.coat === "sun" ? "Sun control is ordered as LoE 272. The book has one price for it and LoE 180; its energy rating isn't on file, so none is printed." : "",
    made.tint !== "clear" || windows.some((win) => win.frosted) ? "Tinted and frosted glass have one price in the book; the line says which to order. No energy rating is printed for them." : "",
    made.grille === "none" ? "" : "Grille squares are counted to match the picture (about 12″ × 14″ each).",
    "Handles and screens are white, with black mesh, and spacers black, as on any new window line. Change them in the window builder.",
  ].filter(Boolean);
}

// ---------------------------------------------------------------- three ways to do the house

/** The comparison most customers ask for, in the colours and grilles they already picked. */
export const THREE_WAYS: Array<{ key: string; name: string; line: string; why: string; change: Partial<Look> }> = [
  { key: "good", name: "Good", line: "Classic frame, double glass", why: "The all-rounder: clean, square lines that suit most homes.", change: { frame: "v83", panes: "double" } },
  { key: "better", name: "Better", line: "Classic frame, triple glass", why: "The same look, warmer to sit beside in winter.", change: { frame: "v83", panes: "triple" } },
  { key: "best", name: "Best", line: "Heritage Max frame, triple glass", why: "The slimmest frame: about 40% less of it, so more glass and light.", change: { frame: "v114", panes: "triple" } },
];

// ---------------------------------------------------------------- a design made on the website

export type WebsiteDesign = { look: Look; type: VinylType; w: number; h: number; side: Side; wall: Wall; safe: Safety; notes: string[] };

/** A website window design from its link (".../design/windows?w=v83.three.96.60...") or its bare code, or null. */
export function websiteDesign(text: string): WebsiteDesign | null {
  const value = text.trim();
  const code = (/[?&]w=([^&#\s]+)/.exec(value)?.[1] ?? value).replace(/%2E/gi, ".");
  if (!/^(v83h?|v114|a60|a65|a75)\.[a-z]+\.\d+/.test(code)) return null;
  const drawn = decode(code);
  const notes: string[] = [];
  let design = drawn;
  if (frameOf(drawn.frame).kind === "aluminium") {
    notes.push(`The website design is ${frameOf(drawn.frame).name} aluminium, which is quoted separately. This starts from the nearest vinyl window.`);
    design = withChange(drawn, "frame", "v83");
  }
  if (design.grille === "prairie") {
    notes.push("The website design has prairie grilles, which aren't in the price book: ask Window City for them.");
    design = { ...design, grille: "none" };
  }
  return {
    look: { frame: design.frame as LookFrame, out: design.out, in: design.in === "black" ? "black" : "white", panes: design.panes, coat: design.coat, tint: design.tint, grille: design.grille as LookGrille },
    type: design.type as VinylType, w: design.w, h: design.h, side: design.side, wall: design.wall, safe: design.safe, notes,
  };
}
