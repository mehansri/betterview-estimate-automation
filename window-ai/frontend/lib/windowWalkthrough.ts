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
import { brickmouldFor, CLASSIC_BRICKMOULD, DEFAULT_JAMB_DEPTH, HERITAGE_BRICKMOULD, jambAccessory, jambFromAccessories } from "@/lib/productOptions";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { FIT_RANK, madeRange, type SectionFit, sectionFit } from "@/lib/windowFit";
import { TIERS } from "@/lib/goodBetterBest";
import { defaultHardware, defaultScreen } from "@/lib/windowDetails";
import { trimShape } from "@/lib/arches";
import {
  fmtInches, isSplit, layoutFromLegacySpec, type LayoutLeaf, type LayoutNode, scaleLayout, seriesOfStyle, tryResolveLayout, type WindowOperation, withoutSectionGrilles,
} from "@/lib/windowLayout";

export type LookFrame = "v83" | "v83h" | "v114";
export type LookGrille = Exclude<Grille, "prairie">;

type LookValues = { frame: LookFrame; out: string; in: "white" | "black"; panes: Panes; coat: Coat; tint: Tint; grille: LookGrille };
export type LookKey = keyof LookValues;
export const LOOK_KEYS: LookKey[] = ["frame", "out", "in", "panes", "coat", "tint", "grille"];

/**
 * What every window in the house shares. `keep`: the parts the windows opened from an estimate don't share. Each of
 * those windows stays as it was there until one choice is picked for them all.
 */
export type Look = LookValues & { keep?: LookKey[] };

/**
 * A window opened from an estimate that isn't one of the designer's styles, so it's shown as a drawing. A `layout` can
 * be swapped for a style here; a bay's and a patio door's style and size are changed in the builder. `triple`, `tint`:
 * false for a patio door that isn't made with it.
 */
export type WalkShape = { kind: "layout" | "bay" | "patio"; name: string; layout: LayoutNode; triple?: boolean; tint?: boolean };
type Made = { type: VinylType; side: Side; w: number; h: number; qty: number; safe: Safety; frosted: boolean; plain: boolean; shape?: WalkShape };
/** The estimate line a window was opened from, the look it had there and what it was. */
export type WalkOrigin = { line: CustomerWindowLine; look: LookValues; was: Made };

/** One window (or `qty` the same). Sizes in inches. `plain`: no grilles in this one. */
export type WalkWindow = Made & { id: string; location: string; from?: WalkOrigin };

/** What the rep decides for every window. null: as it is on each window, and `usual` on the new ones. */
export type WalkTrim = { brickmould: boolean | null; jamb_depth: string | null; usual?: { brickmould: boolean; jamb_depth: string } };

export const LOOK_FRAMES: LookFrame[] = ["v83", "v83h", "v114"];
export const LOOK_GRILLES: Array<[LookGrille, string]> = [["none", "None"], ["grid", "Colonial"], ["bars", "Divided lites"]];
/** The plainest house, so every choice from here shows what it adds. */
export const START_LOOK: Look = { frame: "v83", out: "white", in: "white", panes: "double", coat: "std", tint: "clear", grille: "none" };
export const START_TRIM: WalkTrim = { brickmould: false, jamb_depth: DEFAULT_JAMB_DEPTH };
export const START_WALL: Wall = "brick";

export const FRAME_SERIES: Record<LookFrame, string> = { v83: "classic", v83h: "heritage", v114: "heritage_maximum" };
const BOOK_COLOUR: Record<string, string> = { bronze: "dark bronze" };
/** Styles made in the Classic frame only, and only without the charcoal and bronze skins. */
const CLASSIC_ONLY: VinylType[] = ["slider", "hung"];
const SLIDES = ["single_slider", "double_slider"];
const HANGS = ["single_hung", "double_hung"];

export function newWindow(id: string, type: VinylType = "three", location = "Living room"): WalkWindow {
  const [w, h] = typeOf(type).start;
  return { id, location, type, w, h, side: "left", qty: 1, safe: "std", frosted: false, plain: false };
}

/** What a room's window usually is, to start from: one tap changes it. */
const USUAL: Array<[RegExp, VinylType]> = [
  [/living|family|dining/i, "three"], [/bath|ensuite|powder|laundry/i, "awning"], [/basement|kitchen/i, "slider"], [/stair|landing|hall/i, "picture"], [/primary|master/i, "twin"],
];
export const usualType = (room: string): VinylType => USUAL.find(([name]) => name.test(room))?.[1] ?? "casement";

/** The window that stands for the house in the picture: the biggest one the 3D has a model of. */
export function mainWindow(windows: WalkWindow[]): WalkWindow {
  const size = (win: WalkWindow) => win.w * win.h;
  const modelled = windows.filter((win) => !win.shape);
  return (modelled.length ? modelled : windows).reduce((best, win) => (size(win) > size(best) ? win : best));
}

/** A look with these choices picked for every window. */
export function withLook(look: Look, patch: Partial<LookValues>): Look {
  const { keep, ...rest } = look;
  const left = (keep || []).filter((key) => !(key in patch));
  return { ...rest, ...patch, ...(left.length ? { keep: left } : {}) };
}

/** The look as one window takes it: what wasn't picked for them all stays as it was on that window's estimate line. */
export function lookOn(look: Look, win: Pick<WalkWindow, "from">): LookValues {
  const { keep, ...shared } = look;
  if (!keep?.length || !win.from) return shared;
  const { look: own } = win.from;
  return { ...shared, ...Object.fromEntries(keep.map((key) => [key, own[key]])) };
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

/** Whether the opened windows still differ in this. White outside is white inside, whatever each of them had. */
export function isMixed(look: Look, key: LookKey): boolean {
  if (!look.keep?.includes(key)) return false;
  return key !== "in" || look.keep.includes("out") || look.out !== "white";
}

/** What changed when the look was settled, in the customer's words. */
export function lookNotes(look: Look): string[] {
  const made = settleLook(look);
  const frame = frameOf(look.frame).name;
  const own = (key: LookKey) => look.keep?.includes(key); // said for the window it's on
  return [
    made.out !== look.out && !own("out") ? `${frame} windows aren't made in ${colourOf(look.out).name.toLowerCase()}, so these are ${colourOf(made.out).name.toLowerCase()}.` : "",
    made.in !== look.in && !own("in") ? (made.out === "black" ? `${frame} windows are always white inside.` : "Black inside comes with black outside only, so these are white inside.") : "",
    made.coat !== look.coat && !own("coat") ? "The extra-warm coating is for double glass only; triple glass is warmer already." : "",
  ].filter(Boolean);
}

/** One window in the house's look, as the 3D picture and the price book both make it, and what had to be different. */
export function designFor(look: Look, win: WalkWindow, wall: Wall = START_WALL): { design: Design; notes: string[] } {
  const asked = lookOn(look, win);
  const { keep: _shared, ...made } = settleLook(asked);
  const ofAll = lookNotes(look);
  // A part of its own that this look can't take: said for this window, as it isn't said for them all.
  const notes: string[] = look.keep?.length ? lookNotes(asked).filter((note) => !ofAll.includes(note)) : [];
  const design: Design = {
    ...made, type: win.type, w: win.w, h: win.h, side: win.side, wall, safe: win.safe, grille: win.plain ? "none" : made.grille,
  };
  if (win.shape?.kind === "patio") {
    design.frame = "v83"; // a patio door has its own frame, and no grilles
    design.grille = "none";
    if (design.panes === "triple" && win.shape.triple === false) {
      notes.push("This patio door isn't made with triple glass, so it has double.");
      design.panes = "double";
    }
    if (design.tint !== "clear" && win.shape.tint === false) {
      notes.push("This patio door isn't made with tinted glass, so it's clear.");
      design.tint = "clear";
    }
    if (design.coat === "sun") {
      notes.push("Patio doors come with the everyday coating, not sun control.");
      design.coat = "std";
    }
    return { design, notes };
  }
  const slides = win.shape ? operationsOf(win).some((op) => SLIDES.includes(op)) : win.type === "slider";
  if (slides || (win.shape ? operationsOf(win).some((op) => HANGS.includes(op)) : CLASSIC_ONLY.includes(win.type))) {
    const name = slides ? "Sliders" : "Hung windows";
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

/** How each of a window's sections opens. */
export function operationsOf(win: Pick<WalkWindow, "type" | "shape">): WindowOperation[] {
  const under = (node: LayoutNode): WindowOperation[] => (isSplit(node) ? node.children.flatMap(under) : [node.op]);
  return win.shape ? under(win.shape.layout) : sectionsOf(win.type).map((part) => part.op);
}

/** "Three-part", or what a window with its own layout is. */
export const styleName = (win: Pick<WalkWindow, "type" | "shape">): string => win.shape?.name ?? typeOf(win.type).name;

export type SizeRange = { minW: number; maxW: number; minH: number; maxH: number };

const seriesStyles = (catalog: QuoteCatalog | null, frame: LookFrame, type: VinylType) =>
  catalog?.layout?.series.find((item) => item.id === FRAME_SERIES[CLASSIC_ONLY.includes(type) ? "v83" : frame])?.styles;

/**
 * The overall sizes a style is made in without a custom quote, from each part's made sizes (lib/windowFit:
 * the price book's ranges and the limits pricing applies past them), or null when the catalog has none.
 * Laminated is double glass with a laminated inside pane, so it takes double glass's sizes.
 */
export function sizeRange(catalog: QuoteCatalog | null, frame: LookFrame, type: VinylType, panes: Panes, _safe: Safety = "std"): SizeRange | null {
  const styles = seriesStyles(catalog, frame, type);
  if (!catalog || !styles) return null;
  const range: SizeRange = { minW: 0, maxW: Infinity, minH: 0, maxH: Infinity };
  for (const section of sectionsOf(type)) {
    const made = madeRange(catalog.styles.find((item) => item.code === styles[section.op]), panes === "triple");
    if (!made) return null;
    range.minW = Math.max(range.minW, made.minW / section.w);
    range.maxW = Math.min(range.maxW, made.maxW / section.w);
    range.minH = Math.max(range.minH, made.minH / section.h);
    range.maxH = Math.min(range.maxH, made.maxH / section.h);
  }
  return range;
}

/**
 * How a style is made at this size, as pricing grades it: its worst part (lib/windowFit). "custom" is a
 * picture window past 72" made on request; "note" is made, with something to know. `brickmouldIn` counts
 * toward a one-part triple's glass area, as on the quote.
 */
export function typeFit(catalog: QuoteCatalog | null, frame: LookFrame, type: VinylType, panes: Panes, w: number, h: number,
  brickmouldIn = 0): SectionFit {
  const styles = seriesStyles(catalog, frame, type);
  if (!catalog || !styles) return { status: "fits", reason: null };
  const parts = sectionsOf(type);
  let out: SectionFit = { status: "fits", reason: null };
  for (const section of parts) {
    const style = catalog.styles.find((item) => item.code === styles[section.op]);
    const fit = sectionFit(style, w * section.w, h * section.h, panes === "triple", { brickmouldIn: parts.length === 1 ? brickmouldIn : 0, label: SECTION_NAMES[section.op] });
    if (FIT_RANK[fit.status] > FIT_RANK[out.status]) out = fit;
  }
  return out;
}

/** What a customer calls each part: no model codes in the walkthrough. */
const SECTION_NAMES: Record<string, string> = {
  casement: "casement", awning: "awning", fixed: "picture window", slim_fixed: "picture window",
  single_slider: "slider", double_slider: "slider", single_hung: "hung window", double_hung: "hung window",
};

/** How far the 1" brickmould grows a window in its own frame on each side (quote.py SINGLE_FRAME_BRICKMOULD_WIDTHS), or 0 with none. */
export const brickmouldInches = (trim: WalkTrim, frame: LookFrame) =>
  (trim.brickmould ?? trim.usual?.brickmould) ? (FRAME_SERIES[frame] === "classic" ? 0.9563 : 0.9421) : 0;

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

export function layoutOf(win: Pick<WalkWindow, "type" | "side" | "shape">): { layout: LayoutNode; preset?: string } {
  // A casement's hinges are on the side it doesn't open from; a slider's `hinge` is the sash that moves.
  const opposite = win.side === "left" ? "right" : "left";
  if (win.shape) return { layout: win.shape.layout };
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
function glazingOf(design: Design, win: Pick<WalkWindow, "frosted" | "shape">): Record<string, unknown> {
  const lam = design.safe === "lam";
  const triple = design.panes === "triple" && !lam;
  const tint = win.frosted && !lam ? "frosted" : design.tint === "clear" ? "" : design.tint;
  return {
    loe180: true,
    i89: design.coat === "warm" && !triple,
    gas: triple && win.shape?.kind !== "patio" ? "90/5" : "argon", // a patio door's triple glass is priced with argon
    triple,
    tri_pane_lami: false, // the rep's "Tri-pane laminated" (triple glass); the designer laminates double glass only
    ...(lam ? { laminated: true } : {}), // Window City's "laminated inside pane" on double glass
    frost_tint: Boolean(tint),
    ...(design.coat === "sun" ? { coating: "loe272" } : {}),
    ...(tint ? { tint } : {}),
    // Window City tempers every pane of a tempered triple (order BVS0418 item 10, quote 63278 item 2).
    ...(design.safe === "temp" ? { tempered: triple ? 3 : 2 } : {}),
  };
}

type Spec = Record<string, unknown> & { layout?: LayoutNode; grilles?: unknown; glazing?: Record<string, unknown>; accessories?: Array<Record<string, unknown>> };
type Bars = { style: string; colour: string };

/** A window line from before layouts ("style": "WC-100") as the one-section unit it's the same as, at the same price. */
export function asUnit(spec: QuoteLineInput): QuoteLineInput {
  const { style, ...rest } = spec as Record<string, unknown>;
  const drawn = spec.type === "window" ? layoutFromLegacySpec(spec as Record<string, unknown>) : null;
  return drawn ? { ...rest, type: "unit", series: seriesOfStyle(style), layout: drawn.layout } as QuoteLineInput : spec;
}

/** Puts grilles on a line, as many squares as fit each section's glass. Off every section first, so it can refit them. */
export function fitGrilles(spec: Spec, bars: Bars | null) {
  delete spec.grilles;
  if (spec.layout) spec.layout = withoutSectionGrilles(spec.layout);
  const sections = bars && tryResolveLayout(spec.layout, spec.width, spec.height).resolved?.sections;
  if (!bars || !sections) return;
  const fitted = sections.map((section) => ({ ...bars, ...grilleGrid(String(spec.series), section.node.op, section.width, section.height) }));
  // The same squares everywhere stay on the window, where the builder edits them; otherwise each section has its own.
  if (fitted.every((item) => item.across === fitted[0].across && item.down === fitted[0].down)) spec.grilles = fitted[0];
  else sections.forEach((section, index) => { section.node.grilles = fitted[index]; }); // the layout's own sections
}

const jambOf = (depth: string, catalog: QuoteCatalog | null) => jambAccessory({ wood_jamb: Boolean(depth), jamb_depth: depth, jamb_custom: "", jamb_primed: true }, catalog);
/** The 1" brickmould that fits the frame's series. */
const brickmouldOf = (catalog: QuoteCatalog | null, series: string) => {
  const name = brickmouldFor(catalog, series);
  return name ? [{ kind: "brickmould", name }] : [];
};
const ONE_INCH_BRICKMOULDS = [CLASSIC_BRICKMOULD, HERITAGE_BRICKMOULD];

/** A window in this look as an estimate line: a layout-first unit, so it opens in the window builder like any other. */
export function specFor(look: Look, win: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null): QuoteLineInput {
  if (win.from) return remake(look, win, win.from, trim, catalog);
  const { design } = designFor(look, win);
  const { layout, preset } = layoutOf(win);
  const depth = trim.jamb_depth ?? trim.usual?.jamb_depth ?? DEFAULT_JAMB_DEPTH;
  const jamb = jambOf(depth, catalog);
  const series = FRAME_SERIES[design.frame as LookFrame];
  const spec: Spec = {
    type: "unit",
    series,
    width: win.w,
    height: win.h,
    qty: win.qty,
    colour_ext: BOOK_COLOUR[design.out] || design.out,
    ...(design.in === "black" ? { colour_int: "black" } : {}),
    glazing: glazingOf(design, win),
    accessories: [...(trim.brickmould ?? trim.usual?.brickmould ? brickmouldOf(catalog, series) : []), ...(jamb ? [jamb] : [])],
    layout,
    ...trimShape(layout),
    ...(preset ? { preset } : {}),
  };
  fitGrilles(spec, grilleChoice(design));
  return spec as unknown as QuoteLineInput;
}

/**
 * A window opened from an estimate, in this look: its own line with only what's different now changed on it, so whatever
 * the designer doesn't show (a section's exact width, a Georgian grille, reinforcement) stays. Exactly the line it was
 * when nothing is different.
 */
function remake(look: Look, win: WalkWindow, from: WalkOrigin, trim: WalkTrim, catalog: QuoteCatalog | null): QuoteLineInput {
  const { was } = from;
  const before = designFor(from.look, { ...win, ...was, shape: was.shape }).design;
  const after = designFor(look, win).design;
  const whole = asUnit(from.line.spec);
  const spec = JSON.parse(JSON.stringify(whole)) as Spec;

  const restyled = !same(layoutOf(was).layout, layoutOf(win).layout);
  const resized = was.w !== win.w || was.h !== win.h;
  const reframed = before.frame !== after.frame;
  if (restyled) {
    const { layout, preset } = layoutOf(win);
    spec.layout = JSON.parse(JSON.stringify(layout)) as LayoutNode;
    if (preset) spec.preset = preset; else delete spec.preset;
    delete spec.shape; // the old window's; a new arch has its own on the section
    Object.assign(spec, trimShape(layout));
  }
  if (resized) {
    Object.assign(spec, { width: win.w, height: win.h });
    // Sections given in inches that no longer add up grow or shrink with the window.
    if (spec.layout && !tryResolveLayout(spec.layout, win.w, win.h).resolved) spec.layout = scaleLayout(scaleLayout(spec.layout, "cols", win.w / was.w), "rows", win.h / was.h);
  }
  if (was.qty !== win.qty) spec.qty = win.qty;
  if (reframed) spec.series = FRAME_SERIES[after.frame as LookFrame];
  if (before.out !== after.out || before.in !== after.in) {
    spec.colour_ext = BOOK_COLOUR[after.out] || after.out;
    if (after.in === "black") spec.colour_int = "black"; else delete spec.colour_int;
  }

  const oldGlass = glazingOf(before, was), newGlass = glazingOf(after, win);
  // A whole glass package or none of it, as an option changes it.
  const changed = PACKAGE_KEYS.some((key) => !same(oldGlass[key], newGlass[key])) || relaminated(oldGlass, newGlass) ? [...PACKAGE_KEYS] : [];
  for (const key of Object.keys(GLASS_DEFAULTS)) if (!same(oldGlass[key], newGlass[key])) changed.push(key);
  // Safety glass is one choice: a line both laminated and tempered shows as laminated, and keeps neither once another is picked.
  if (was.safe !== win.safe) changed.push(...SAFETY_KEYS.filter((key) => !changed.includes(key)));
  if (changed.length) {
    const reglaze = (glazing: Record<string, unknown>) => {
      for (const key of changed) if (newGlass[key] === undefined) delete glazing[key]; else glazing[key] = newGlass[key];
      return glazing;
    };
    spec.glazing = reglaze(spec.glazing || {});
    const sections = (node: LayoutNode): void => { if (isSplit(node)) node.children.forEach(sections); else if (node.glazing) reglaze(node.glazing); };
    if (spec.layout) sections(spec.layout);
  }

  const oldBars = grilleChoice(before), newBars = grilleChoice(after), had = grilleOf(spec) || grilleOf(whole as Spec);
  if (oldBars?.style !== newBars?.style || (restyled && newBars)) fitGrilles(spec, newBars && { ...newBars, ...(had && oldBars?.style === newBars.style ? { style: had.style } : {}) });
  else if (oldBars && newBars && had) {
    const bars = { style: had.style, colour: had.colour === oldBars.colour ? newBars.colour : had.colour };
    if ((resized || reframed) && grillesFit(whole as Spec)) fitGrilles(spec, bars); // squares someone counted out stay
    else if (bars.colour !== had.colour) recolour(spec, bars.colour);
  }

  // A bay's and a patio door's trim is their own.
  if (!win.shape || win.shape.kind === "layout") {
    const list = (spec.accessories || []) as Array<Record<string, unknown>>;
    const jamb = jambFromAccessories(list, catalog);
    let next = list;
    if (trim.jamb_depth !== null && (jamb.wood_jamb ? jamb.jamb_depth : "") !== trim.jamb_depth) {
      const made = jambOf(trim.jamb_depth, catalog);
      next = [...next.filter((item) => item.kind !== "wood_jamb"), ...(made ? [made] : [])];
    }
    if (trim.brickmould !== null && next.some((item) => item.kind === "brickmould") !== trim.brickmould) {
      next = trim.brickmould ? [...brickmouldOf(catalog, String(spec.series)), ...next] : next.filter((item) => item.kind !== "brickmould");
    }
    // A new frame takes its own 1" profile; any other brickmould someone picked stays.
    const fits = brickmouldFor(catalog, String(spec.series));
    if (reframed && fits && next.some((item) => item.kind === "brickmould" && ONE_INCH_BRICKMOULDS.includes(String(item.name)) && item.name !== fits)) {
      next = next.map((item) => (item.kind === "brickmould" && ONE_INCH_BRICKMOULDS.includes(String(item.name)) ? { ...item, name: fits } : item));
    }
    if (next !== list) spec.accessories = next;
  }
  return same(spec, whole) ? from.line.spec : spec as unknown as QuoteLineInput;
}

/** The squares on a line are the ones that fit its glass, as the designer counts them. */
function grillesFit(line: Spec): boolean {
  const bars = grilleOf(line);
  if (!bars) return true;
  const fitted = JSON.parse(JSON.stringify(line)) as Spec;
  fitGrilles(fitted, bars);
  const squares = (spec: Spec) => {
    const sections = tryResolveLayout(spec.layout, spec.width, spec.height).resolved?.sections || [];
    return sections.map(({ node }) => { const own = (node.grilles || spec.grilles || {}) as Record<string, unknown>; return [own.across, own.down]; });
  };
  return same(squares(line), squares(fitted));
}

function recolour(spec: Spec, colour: string) {
  const paint = (grilles: unknown) => (grilles ? { ...(grilles as Record<string, unknown>), colour } : grilles);
  if (spec.grilles) spec.grilles = paint(spec.grilles);
  const sections = (node: LayoutNode): void => { if (isSplit(node)) node.children.forEach(sections); else if (node.grilles) node.grilles = paint(node.grilles) as LayoutLeaf["grilles"]; };
  if (spec.layout) sections(spec.layout);
}

/** The finished line for the estimate. `tag`: its number on the estimate. */
export function lineFor(look: Look, win: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null, id: string, tag: string): CustomerWindowLine {
  const spec = specFor(look, win, trim, catalog);
  const operations = operationsOf(win) as Parameters<typeof defaultScreen>[0];
  const jamb = ((spec as Spec).accessories || []).find((item) => item.kind === "wood_jamb");
  const details: WindowDetails = {
    tag,
    elevation: null,
    notes: null,
    sections: null,
    screen: defaultScreen(operations) ? { frame_colour: "white", mesh_colour: "black" } : null,
    hardware: defaultHardware(operations) || null,
    spacer: "Black",
    jamb_finish: jamb ? String(jamb.finish || "primed") : null,
  } as WindowDetails;
  return { id, location: win.location.trim() || "Window", description: describeWindowSpec(spec, catalog, details), spec, details };
}

// ---------------------------------------------------------------- a look as an estimate option

const PACKAGE_KEYS = ["loe180", "i89", "gas", "triple", "tri_pane_lami"];
const SAFETY_KEYS = ["tempered", "laminated"];
const GLASS_DEFAULTS: Record<string, unknown> = { coating: "loe180", tint: "", frost_tint: false, tempered: 0, laminated: false };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Laminated glass put in or taken out. A line laminated before December 2026 said so with `tri_pane_lami` alone. */
const relaminated = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  Boolean(before.laminated || before.tri_pane_lami) !== Boolean(after.laminated || after.tri_pane_lami);

/** What an option has to change on one line for it to become the other. */
export function overridesBetween(from: QuoteLineInput, to: QuoteLineInput): TierOverrides {
  const before = asUnit(from) as Record<string, unknown>;
  const after = asUnit(to) as Record<string, unknown>;
  const oldGlass = (before.glazing || {}) as Record<string, unknown>;
  const newGlass = (after.glazing || {}) as Record<string, unknown>;
  const glazing: Record<string, unknown> = {};
  // A whole glass package or none of it, so the estimate page recognises "Triple pane".
  if (PACKAGE_KEYS.some((key) => !same(oldGlass[key], newGlass[key])) || relaminated(oldGlass, newGlass)) for (const key of PACKAGE_KEYS) glazing[key] = newGlass[key];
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
export function grilleOf(spec: Record<string, unknown>): Bars | null {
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

export const changesSomething = (overrides: TierOverrides) => Boolean(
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
    if (!changesSomething(overrides)) return;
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
  const mixed = (key: LookKey) => isMixed(look, key);
  const colours = mixed("out") ? (mixed("in") ? "mixed colours" : `mixed colours outside, ${made.in} inside`)
    : mixed("in") ? `${out} outside, mixed inside` : made.in === made.out ? `${out} inside and out` : `${out} outside, ${made.in} inside`;
  return [
    mixed("frame") ? "Mixed frames" : frameOf(made.frame).name,
    colours,
    mixed("panes") ? "double and triple glass" : `${made.panes} glass`,
    mixed("coat") ? "" : made.coat === "sun" ? "sun-control coating" : made.coat === "warm" ? "extra-warm coating" : "",
    mixed("tint") ? "some tinted" : made.tint === "clear" ? "" : `${made.tint} tint`,
    mixed("grille") ? "grilles on some" : made.grille === "grid" ? "colonial grilles" : made.grille === "bars" ? "divided lites" : "",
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

/** "4 windows and a patio door". */
export function countText(windows: WalkWindow[]): string {
  const doors = countWindows(windows.filter((win) => win.shape?.kind === "patio")), panes = countWindows(windows) - doors;
  return [panes ? `${panes} window${panes === 1 ? "" : "s"}` : "", doors ? (doors === 1 ? "a patio door" : `${doors} patio doors`) : ""].filter(Boolean).join(" and ");
}

/** Where the windows opened from an estimate differ in one part of their look: "Kitchen: black. The rest: white." "" when they don't. */
export function mixedLine(look: Look, windows: WalkWindow[], key: LookKey): string {
  if (!isMixed(look, key)) return "";
  const name = (value: string) => (key === "frame" ? frameOf(value as LookFrame).name : key === "out" ? colourOf(value).name.toLowerCase()
    : key === "coat" ? { std: "everyday", sun: "sun control", warm: "extra warm" }[value] : key === "grille" ? { none: "no grilles", grid: "colonial", bars: "divided lites" }[value] : value) || value;
  /** The room, with the size where another window has the same one, or none has a name. */
  const called = (win: WalkWindow) => {
    const room = win.location.trim();
    const size = win.shape?.kind === "patio" ? "" : sizeText(win);
    return !room ? [styleName(win), size].filter(Boolean).join(", ") : size && windows.some((other) => other !== win && other.location.trim() === room) ? `${room} (${size})` : room;
  };
  const groups = new Map<string, string[]>();
  for (const win of windows) {
    if (win.shape?.kind === "patio" && (key === "frame" || key === "grille")) continue;
    const value = name(designFor(look, win).design[key]);
    groups.set(value, [...(groups.get(value) || []), called(win)]);
  }
  const [rest, ...others] = Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
  if (!others.length) return "";
  return `${others.map(([value, rooms]) => `${rooms.length > 3 ? `${rooms.length} windows` : rooms.join(", ")}: ${value}.`).join(" ")} The rest: ${rest[0]}.`;
}

/** The windows that can't take the whole look, and why. */
export function exceptionsTo(look: Look, windows: WalkWindow[]): Array<{ id: string; location: string; notes: string[] }> {
  return windows.map((win) => ({ id: win.id, location: win.location, notes: designFor(look, win).notes })).filter((item) => item.notes.length);
}

/** What the rep should know before this goes on an estimate. */
export function walkAssumptions(look: Look, windows: WalkWindow[]): string[] {
  const made = settleLook(look);
  return [
    windows.some((win) => win.safe === "lam") ? "Laminated glass is ordered as double glass with a laminated inside pane (Window City's \"laminated inside pane\")." : "",
    windows.some((win) => win.safe === "temp") ? (made.panes === "triple" ? "Tempered glass is priced on all three panes, as Window City makes a tempered triple." : "Tempered glass is priced on both sides.") : "",
    made.coat === "sun" ? "Sun control is ordered as LoE 272. The book has one price for it and LoE 180; its energy rating isn't on file, so none is printed." : "",
    made.tint !== "clear" || windows.some((win) => win.frosted) ? "Tinted and frosted glass are priced by kind (grey and frosted alike); the line says which to order. No energy rating is printed for them." : "",
    made.tint === "bronze" ? "Bronze glass isn't stocked: it is priced at Window City's bronze rate with 6 mm glass, and takes longer to arrive." : "",
    made.grille === "none" ? "" : "Grille squares are counted to match the picture (about 12″ × 14″ each).",
    windows.some((win) => !win.from) ? "Handles and screens are white, with black mesh, and spacers black, as on any new window line. Change them in the window builder." : "",
  ].filter(Boolean);
}

// ---------------------------------------------------------------- three ways to do the house

/** The comparison most customers ask for, in the colours and grilles they already picked. */
/** Good, Better, Best: the house packages, as everywhere else (lib/goodBetterBest). */
export const THREE_WAYS: Array<{ key: string; name: string; line: string; why: string; change: Partial<Look> }> =
  TIERS.map((tier) => ({ key: tier.key, name: tier.name, line: tier.line, why: tier.why, change: { ...tier.look } }));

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
