/**
 * Opening the windows already on an estimate in the window designer, and putting the changes back.
 *
 * Every line the designer can show becomes one of its windows, holding on to the line it came from (WalkWindow.from), so
 * what the designer doesn't show stays as it was and a window nobody changed goes back exactly as it was. Windows with a
 * layout of their own, bays and patio doors take the house's colours and glass too, shown as drawings. Lines it can't
 * show at all are named, and stay on the estimate untouched.
 *
 * The estimate's options are opened as the designer's saved looks where they are one ("Black, triple glass, on every
 * window"). Any other option (doors to choose from, a change to some of the windows) stays an option as it is.
 */
import { isDoorOption, tierIsAsQuoted, variationName } from "@/components/estimate/OptionTiersCard";
import type { Design, Safety, Side, VinylType } from "@/components/windowDesigner/windowOptions";
import type { CustomerEstimate, CustomerWindowLine, EstimateTier, QuoteCatalog, QuoteLineInput, TierOverrides, WindowDetails } from "@/lib/api";
import { freshOptionNames } from "@/lib/doorWalkthrough";
import { panelsFor, patioDrawing, SLIDING_FALLBACK, slidingRowFor, swingPanels } from "@/lib/patioLayout";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { DEFAULT_JAMB_DEPTH, jambFromAccessories, temperedSides } from "@/lib/productOptions";
import { tierLineOverrides } from "@/lib/tierOverrides";
import { defaultHardware, defaultScreen } from "@/lib/windowDetails";
import { shapeLabel } from "@/lib/arches";
import { fmt, isSplit, type LayoutLeaf, type LayoutNode, OPERATION_LABELS, resolveLayout, SERIES_SHORT_LABELS, tryResolveLayout } from "@/lib/windowLayout";
import {
  asUnit, changesSomething, designFor, fitGrilles, FRAME_SERIES, grilleOf, layoutOf, lineFor, type Look, LOOK_KEYS, type LookFrame, type LookKey, lookLine, lookOn, operationsOf, optionLine, optionLineWith,
  overridesBetween, settleLook, specFor, START_LOOK, tierBetween, type WalkShape, type WalkTrim, type WalkWindow, withLook,
} from "@/lib/windowWalkthrough";

/** A look kept as an option. `name`: what it's called on the estimate already. */
export type SavedLook = { id: string; look: Look; name?: string };
/** A line that stays on the estimate as it is, and why the designer can't open it. */
export type StayingLine = { id: string; location: string; why: string };
export type Opened = {
  look: Look;
  windows: WalkWindow[];
  trim: WalkTrim;
  stays: StayingLine[];
  /** The estimate as quoted and its options, when at least one of them is a look. */
  saved: SavedLook[];
  /** Its other options, which go on changing these windows as they did. */
  otherOptions: string[];
};

type Values = Omit<Look, "keep">;
type Read = { look: Values; known: LookKey[]; safe: Safety; frosted: boolean };
type Line = Record<string, unknown>;

const record = (value: unknown): Line => (value && typeof value === "object" ? value as Line : {});
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const COLOURS: Record<string, string> = { white: "white", black: "black", charcoal: "charcoal", "dark bronze": "bronze", bronze: "bronze", sandstone: "sandstone", sandalwood: "sandalwood" };
const STYLES: VinylType[] = ["picture", "casement", "twin", "three", "awning", "over", "slider", "hung"];

// ---------------------------------------------------------------- one line

/** The look one line has. `known`: the parts it says something about (a slider's frame says nothing of the house's). */
function readLook(spec: QuoteLineInput, win: Pick<WalkWindow, "type" | "shape">): Read | { why: string } {
  const line = record(asUnit(spec));
  const patio = win.shape?.kind === "patio";
  const frame = (Object.keys(FRAME_SERIES) as LookFrame[]).find((key) => FRAME_SERIES[key] === String(line.series || "classic"));
  if (!frame && !patio) return { why: `it’s in the ${SERIES_SHORT_LABELS[String(line.series)] || String(line.series)} collection` };
  const outside = String(line.colour_ext || "white").toLowerCase(), inside = String(line.colour_int || "white").toLowerCase();
  const out = COLOURS[outside];
  if (!out) return { why: `it’s ${outside} outside, a colour the designer doesn’t have` };
  if (inside !== "white" && inside !== "black") return { why: `it’s ${inside} inside, a colour the designer doesn’t have` };

  const glass = record(line.glazing);
  // Laminated glass: a laminated inside pane (December 2026 on), or `tri_pane_lami` on a line from before.
  const lam = Boolean(glass.laminated || glass.tri_pane_lami);
  const triple = Boolean(glass.triple) && !lam;
  const tint = glass.tint === "grey" || glass.tint === "bronze" ? glass.tint : "clear";
  const frosted = !lam && (glass.tint === "frosted" || (Boolean(glass.frost_tint) && !glass.tint)); // older lines don't say which
  const bars = grilleOf(line);
  const classicOnly = operationsOf(win).some((op) => /slider|hung/.test(op));
  const look: Values = {
    frame: frame || "v83", out, in: inside, panes: triple ? "triple" : "double",
    coat: String(glass.coating || "").toLowerCase() === "loe272" ? "sun" : glass.i89 && !triple ? "warm" : "std",
    tint, grille: !bars ? "none" : /^sdl/i.test(bars.style) ? "bars" : "grid",
  };
  const silent: Partial<Record<LookKey, boolean>> = {
    frame: patio || classicOnly, panes: lam, tint: lam || frosted, grille: patio,
  };
  return { look, known: LOOK_KEYS.filter((key) => !silent[key]), safe: lam ? "lam" : temperedSides(glass.tempered) ? "temp" : "std", frosted };
}

const hingeOf = (leaf: LayoutLeaf) => leaf.hinge ?? (leaf.op === "awning" ? "top" : leaf.op === "casement" || leaf.op === "single_slider" ? "left" : "");

/** The designer's style a layout is, or null for one of its own. */
function styleOf(layout: LayoutNode, w: number, h: number): { type: VinylType; side: Side } | null {
  const sections = tryResolveLayout(layout, w, h).resolved?.sections;
  if (!sections) return null;
  for (const type of STYLES) {
    for (const side of ["left", "right"] as Side[]) {
      const model = resolveLayout(layoutOf({ type, side }).layout, w, h).sections;
      const alike = model.length === sections.length && model.every((want, index) => {
        const got = sections[index];
        const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
        return near(want.x, got.x) && near(want.y, got.y) && near(want.width, got.width) && near(want.height, got.height)
          && !got.node.shape && want.node.op === got.node.op && hingeOf(want.node) === hingeOf(got.node);
      });
      if (alike) return { type, side };
    }
  }
  return null;
}

/** "Fixed + casement": a layout in a few words. */
function layoutName(layout: LayoutNode): string {
  const leaves = (node: LayoutNode): LayoutLeaf[] => (isSplit(node) ? node.children.flatMap(leaves) : [node]);
  const names = leaves(layout).map((leaf) => (leaf.shape ? shapeLabel(leaf.shape) : OPERATION_LABELS[leaf.op] || "Window").toLowerCase());
  return names.length > 3 ? `${names.length} parts` : sentence(names.join(" + "));
}

type Shown = { type: VinylType; side: Side; w: number; h: number; shape?: WalkShape };

/** How a line is shown: as one of the designer's styles, or as a drawing. */
function readShape(spec: QuoteLineInput, catalog: QuoteCatalog | null): Shown | { why: string } {
  const line = record(asUnit(spec));
  const drawn = (shape: WalkShape, w: number, h: number): Shown => ({ type: "picture", side: "left", w, h, shape });
  if (line.type === "patio_sliding") {
    const rows = catalog?.patio_sliding?.length ? catalog.patio_sliding : SLIDING_FALLBACK;
    const picture = patioDrawing(line, rows);
    if (!picture) return { why: "its size isn’t filled in" };
    const custom = Number(line.width) > 0 && Number(line.height) > 0;
    const row = custom
      ? slidingRowFor(rows, picture.width, panelsFor(String(line.operation || "XO")))
      : rows.find((item) => item.nominal_ft === Number(line.nominal_ft));
    const name = custom ? `${fmt(picture.width)} × ${fmt(picture.height)} sliding patio door` : `${row?.nominal_ft} ft sliding patio door`;
    return drawn({ kind: "patio", name, layout: picture.layout, triple: row?.triple, tint: row?.tint }, picture.width, picture.height);
  }
  const w = Number(line.width), h = Number(line.height);
  const sized = w > 0 && h > 0;
  if (line.type === "patio_lite") {
    const kind = String(line.kind) === "transom" ? "transom" : "sidelite";
    return sized ? drawn({ kind: "patio", name: `Patio door ${kind}`, layout: { op: "fixed" }, tint: false }, w, h) : { why: "its size isn’t filled in" };
  }
  if (line.type === "patio_swing") {
    const kind = String(line.kind || "single");
    return sized ? drawn({ kind: "patio", name: `${kind === "double" ? "Double" : "Single"} swing patio door`, layout: swingPanels(kind, String(line.hinge || "left")), tint: false }, w, h) : { why: "its size isn’t filled in" };
  }
  if (!line.layout || (line.type !== "unit" && line.type !== "bay_bow")) return { why: "it was entered section by section" };
  if (spec.type === "window" && !catalogHas(catalog, String((spec as Line).style))) return { why: "its style isn’t one the designer has" };
  if (!sized) return { why: "its size isn’t filled in" };
  const layout = line.layout as LayoutNode;
  if (!tryResolveLayout(layout, w, h).resolved) return { why: "its sections don’t add up to its size" };
  if (line.type === "bay_bow") return drawn({ kind: "bay", name: String(line.style) === "bow" ? "Bow window" : "Bay window", layout: bare(layout) }, w, h);
  const style = styleOf(layout, w, h);
  return style ? { ...style, w, h } : drawn({ kind: "layout", name: layoutName(layout), layout: bare(layout) }, w, h);
}

/** A style code the designer's frames are made in: some old sliders belong to none of them. */
const catalogHas = (catalog: QuoteCatalog | null, style: string) => !catalog?.layout
  || catalog.layout.series.some((series) => Object.values(series.styles).some((code) => code === style.toUpperCase()));

/** A layout as it's drawn: without the glass, grilles and adders its sections may have of their own. */
function bare(node: LayoutNode): LayoutNode {
  if (isSplit(node)) return { ...node, children: node.children.map(bare) };
  return { op: node.op, ...(node.hinge ? { hinge: node.hinge } : {}), ...(node.shape ? { style: node.style, shape: node.shape } : {}) };
}

// ---------------------------------------------------------------- the house

/** The value most of them have; the first of them when it's a tie. */
function most<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** What most of these windows share. Grilles count as the house's when at least half the windows have them. */
function shared(reads: Read[]): Look {
  const look: Look = { ...START_LOOK };
  for (const key of LOOK_KEYS) {
    const values = reads.filter((read) => read.known.includes(key)).map((read) => read.look[key]);
    const barred = values.filter((value) => value !== "none");
    Object.assign(look, { [key]: most(key === "grille" && barred.length * 2 >= values.length ? barred : values) ?? START_LOOK[key] });
  }
  return settleLook(look);
}

/** The look with just enough kept of each window's own for every window to be what it should, or null if that can't be. */
function keeping(look: Look, windows: WalkWindow[], want: (win: WalkWindow) => Design, may: LookKey[] = LOOK_KEYS): Look | null {
  let keep: LookKey[] = [];
  for (;;) {
    const tried: Look = keep.length ? { ...look, keep } : look;
    const off = new Set<LookKey>();
    for (const win of windows) {
      const made = designFor(tried, win).design, right = want(win);
      LOOK_KEYS.forEach((key) => { if (made[key] !== right[key]) off.add(key); });
    }
    if (!off.size) return tried;
    if (!LOOK_KEYS.some((key) => off.has(key) && !keep.includes(key) && may.includes(key))) return null;
    keep = LOOK_KEYS.filter((key) => may.includes(key) && (off.has(key) || keep.includes(key)));
  }
}

/** An estimate's windows as the designer's, or null when it has none the designer can show (a patio door alone isn't one). */
export function openEstimate(estimate: Pick<CustomerEstimate, "windows" | "tiers">, catalog: QuoteCatalog | null): Opened | null {
  const stays: StayingLine[] = [];
  const found: Array<{ line: CustomerWindowLine; shown: Shown; read: Read }> = [];
  estimate.windows.forEach((line, index) => {
    const shown = readShape(line.spec, catalog);
    const read = "why" in shown ? shown : readLook(line.spec, shown);
    if ("why" in shown || "why" in read) stays.push({ id: line.id, location: line.location.trim() || `Window ${index + 1}`, why: (read as { why: string }).why });
    else found.push({ line, shown, read });
  });
  if (!found.some((item) => item.shown.shape?.kind !== "patio")) return null;

  const house = shared(found.map((item) => item.read));
  const windows = found.map(({ line, shown, read }): WalkWindow => {
    const own = { ...house, ...Object.fromEntries(read.known.map((key) => [key, read.look[key]])) } as Values;
    const plain = house.grille !== "none" && read.known.includes("grille") && own.grille === "none";
    if (plain) own.grille = house.grille;
    const was = { ...shown, qty: Math.max(1, Math.round(Number(record(line.spec).qty) || 1)), safe: read.safe, frosted: read.frosted, plain };
    return { id: line.id, location: line.location, ...was, from: { line, look: own, was } };
  });
  const look = keeping(house, windows, (win) => designFor(win.from!.look, win).design) ?? { ...house, keep: [...LOOK_KEYS] };

  const jambs = windows.filter((win) => win.shape?.kind !== "patio" && win.shape?.kind !== "bay")
    .map((win) => ({ list: (record(win.from!.line.spec).accessories || []) as Line[] }))
    .map(({ list }) => ({ brickmould: list.some((item) => item.kind === "brickmould"), jamb: jambFromAccessories(list, catalog) }));
  const depth = most(jambs.map(({ jamb }) => (!jamb.wood_jamb ? "" : jamb.jamb_depth === "custom" ? DEFAULT_JAMB_DEPTH : jamb.jamb_depth)));
  const trim: WalkTrim = { brickmould: null, jamb_depth: null, usual: { brickmould: most(jambs.map((item) => item.brickmould)) ?? false, jamb_depth: depth ?? DEFAULT_JAMB_DEPTH } };

  const tiers = estimate.tiers || [];
  const looks = tiers.filter((tier) => !tierIsAsQuoted(tier)).map((tier) => ({ tier, look: optionLook(tier, look, windows) }));
  const opened = looks.filter((item): item is { tier: EstimateTier; look: Look } => Boolean(item.look));
  const quoted = tiers.find(tierIsAsQuoted);
  return {
    look, windows, trim, stays,
    saved: quoted || opened.length ? [{ id: quoted?.id || QUOTED, look, name: quoted?.name || "As quoted" }, ...opened.map(({ tier, look: own }) => ({ id: tier.id, look: own, name: tier.name }))] : [],
    otherOptions: tiers.filter((tier) => tier !== quoted && !opened.some((item) => item.tier === tier)).map((tier) => tier.name),
  };
}

/** The saved look that is the estimate as quoted, when the estimate has no option that says so. */
const QUOTED = "as-quoted";

// ---------------------------------------------------------------- options

/** A line with an option's changes on it, as services/customer_estimates.py makes them (its checks aside). */
function withOverrides(spec: QuoteLineInput, overrides: TierOverrides, win: WalkWindow): QuoteLineInput {
  if (!changesSomething(overrides)) return spec;
  const line = copy(asUnit(spec)) as Line & Parameters<typeof fitGrilles>[0];
  const patio = win.shape?.kind === "patio";
  if (overrides.series && !patio && !operationsOf(win).some((op) => /slider|hung/.test(op))) line.series = overrides.series;
  const inside = overrides.colour_int || "";
  const outside = inside && inside !== "white" ? inside : overrides.colour_ext;
  if (outside) line.colour_ext = outside;
  if (inside) line.colour_int = inside;
  else if (outside && !["white", outside].includes(String(line.colour_int || "white"))) line.colour_int = "white";
  line.glazing = { ...(line.glazing || {}), ...(overrides.glazing || {}) };
  if (overrides.grilles && !patio) fitGrilles(line, overrides.grilles.style ? { style: String(overrides.grilles.style), colour: String(overrides.grilles.colour || "white") } : null);
  return line as unknown as QuoteLineInput;
}

/** An option as a look on every window, or null for one that isn't: it changes some of them, or something a look hasn't got. */
function optionLook(tier: EstimateTier, house: Look, windows: WalkWindow[]): Look | null {
  if (isDoorOption(tier)) return null;
  const picked = tierLineOverrides(tier);
  const each = windows.map((win) => picked.get(win.id) || tier.window_overrides);
  if (each.some((overrides) => overrides.grilles?.squares && !overrides.grilles.fit)) return null; // squares someone counted out
  const reads = windows.map((win, index) => readLook(withOverrides(win.from!.line.spec, each[index], win), win));
  if (reads.some((read, index) => "why" in read || read.safe !== windows[index].safe || read.frosted !== windows[index].frosted)) return null;
  const made = reads as Read[];
  const asked = shared(made.map((read, index) => (windows[index].plain ? { ...read, known: read.known.filter((key) => key !== "grille") } : read)));
  const right = new Map(windows.map((win, index) => {
    const own = { ...asked, ...Object.fromEntries(made[index].known.map((key) => [key, made[index].look[key]])) } as Values;
    return [win.id, { own, design: designFor(own, win).design }];
  }));
  // A part this window can't have: the estimate leaves it as quoted, where a look would make the nearest to it.
  if (windows.some((win, index) => made[index].known.some((key) => !(key === "grille" && win.plain) && right.get(win.id)!.design[key] !== right.get(win.id)!.own[key]))) return null;
  return keeping(asked, windows, (win) => right.get(win.id)!.design, house.keep || []);
}

// ---------------------------------------------------------------- back onto the estimate

// What a generated description says of a window, in today's wording or an earlier one ('1 1/4" wood jamb 1 1/4" x 3/4"').
// Mirrors _SPEC_PART in services/descriptions.py.
const SPEC_PART = new RegExp([
  "^(exterior|interior) colour: |^loe \\d|^i89$|\\bpane( laminated)?$|^tri-pane|\\bgas$|^sections: |^frost / tint$",
  "^(frosted|tempered|grey tint|bronze tint|glue chip|sandblasted|delta|black painted)\\b.*|^laminated glass$",
  "^blinds between the glass$|^transom above\\b|^security bar$|^[\\w-]+ handle$|^prairie grilles\\b|^custom painted (exterior|interior)$",
  "^\\d+ mm glass$|\\bpvc (jamb|casing)\\b|\\brosette pvc\\b|\\bnailing flange\\b|^(3/4\" )?drywall or wood return$|\\bsill expander$",
  "\\bwood jamb\\b|\\bbrickmould\\b|\\bgrilles \\d|^[\\d ./]+ x [\\d ./]+( in)?$",
  "^(fixed|casement|awning|single|double|end|half round|quarter round|eyebrow|elliptical|gothic|round|oval)\\b.* [|/] ",
].join("|"), "i");

/**
 * A line's words once its window changed. What named the old window is written again, in whatever wording it was saved
 * with; the rep's own notes beside it stay, and so do words that were never made from the window.
 */
export function refreshDescription(stored: string, before: string, after: string): string {
  const at = before ? stored.toLowerCase().indexOf(before.toLowerCase()) : -1;
  if (at >= 0) return `${stored.slice(0, at)}${after}${stored.slice(at + before.length)}`;
  if (!/(^| - )exterior colour: /i.test(stored)) return stored;
  const said = new Set([...before.split(" - "), ...after.split(" - ")].map((part) => part.toLowerCase()));
  return [after, ...stored.split(" - ").slice(1).filter((part) => !said.has(part.toLowerCase()) && !SPEC_PART.test(part))].join(" - ");
}

/** An option's words once its look changed: the look is said again wherever it was said. Other words stay. */
function refreshLook(stored: string, look: Look, whole: string): string {
  const said = stored.match(SAYS_LOOK) || [];
  return said.length === 1 ? stored.replace(said[0], () => lookLine(look)) : said.length ? whole : stored;
}
/** What lookLine writes. */
const SAYS_LOOK = /\b(?:Mixed frames|Classic|Heritage Max|Heritage), [^;:.]*?\b(?:double|triple) glass(?:, (?:sun-control coating|extra-warm coating|some tinted|\w+ tint|grilles on some|colonial grilles|divided lites))*/gi;

/**
 * An option that changes every window also changes the ones added later, but not into its own look where it leaves a part
 * alone: "Heritage Max, white inside and out" beside a new black window. What it says once these lines join them.
 */
export function wordsWith(tier: EstimateTier, lines: CustomerWindowLine[], catalog: QuoteCatalog | null): string | undefined {
  if (!tier.description?.match(SAYS_LOOK)) return tier.description;
  const opened = openEstimate({ windows: lines, tiers: [] }, catalog);
  if (!opened) return tier.description;
  const made = lines.map((line) => {
    const win = opened.windows.find((item) => item.id === line.id);
    return win ? { ...line, spec: withOverrides(line.spec, tier.window_overrides, win) } : line;
  });
  const look = openEstimate({ windows: made, tiers: [] }, catalog)?.look;
  return look ? optionLineWith(tier.description, look, lines.map((line) => line.location)) : tier.description;
}
const ANY_LOOK = /\b(white|black|charcoal|bronze|sandstone|sandalwood|glass|pane|grilles?|lites|classic|heritage|exterior)\b/i;

/** An opened window's line, changed only where the window did: exactly the line it was when nothing is different. */
export function lineAgain(look: Look, win: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null, copyTag?: string): CustomerWindowLine {
  const { line, was } = win.from!;
  const spec = specFor(look, win, trim, catalog);
  const location = win.location.trim() || line.location;
  const changed = !same(spec, line.spec);
  const details: WindowDetails | null | undefined = line.details ? { ...line.details } : line.details;
  if (details && changed) {
    if (!same(layoutOf(was).layout, layoutOf(win).layout)) {
      const ops = (item: Pick<WalkWindow, "type" | "shape">) => operationsOf(item) as Parameters<typeof defaultScreen>[0];
      details.sections = null;
      details.screen = defaultScreen(ops(win)) ? details.screen || { frame_colour: "white", mesh_colour: "black" } : null;
      const usual = defaultHardware(ops(win));
      details.hardware = !usual ? null : details.hardware && details.hardware !== defaultHardware(ops(was)) ? details.hardware : usual;
    }
    if (!same(record(line.spec).accessories, record(spec).accessories)) {
      const jamb = ((record(spec).accessories || []) as Line[]).find((item) => item.kind === "wood_jamb");
      details.jamb_finish = jamb ? String(jamb.finish || "primed") : null;
    }
  }
  if (copyTag !== undefined) Object.assign(details || {}, { tag: copyTag });
  if (!changed && location === line.location && copyTag === undefined) return line;
  const description = changed ? refreshDescription(line.description, describeWindowSpec(line.spec, catalog, line.details), describeWindowSpec(spec, catalog, details)) : line.description;
  return { ...line, id: win.id, location, description, spec, details };
}

/** An option that changes every window on the estimate, patio doors and later windows too. */
const changesEvery = (tier: EstimateTier) => changesSomething(tier.window_overrides);

/** `removed`: the windows taken off. `reread`: words on the estimate that stay as they were, though what they're about changed. */
export type SavedEstimate = { windows: CustomerWindowLine[]; tiers: EstimateTier[]; removed: string[]; reread: Array<{ name: string; words: string }> };

/** The estimate's windows and options with what was designed on them. The first saved look is the estimate as quoted. */
export function savedEstimate(
  estimate: Pick<CustomerEstimate, "windows" | "tiers">,
  opened: Opened,
  now: { windows: WalkWindow[]; saved: SavedLook[]; trim: WalkTrim },
  catalog: QuoteCatalog | null,
  makeId: () => string,
): SavedEstimate {
  const { windows, saved, trim } = now;
  const base = saved[0].look;
  const here = new Map(windows.map((win) => [win.id, win]));
  const before = new Set(opened.windows.map((win) => win.id));
  const tags = estimate.windows.map((line) => Number(line.details?.tag)).filter(Number.isFinite);
  let number = Math.max(estimate.windows.length, ...tags);
  const lines = estimate.windows.flatMap((line) => {
    const win = here.get(line.id);
    return win ? [lineAgain(base, win, trim, catalog)] : before.has(line.id) ? [] : [line];
  });
  for (const win of windows) {
    if (before.has(win.id)) continue;
    number += 1;
    lines.push(win.from ? lineAgain(base, win, trim, catalog, String(number)) : lineFor(base, win, trim, catalog, win.id, String(number)));
  }

  const specs = (look: Look) => windows.map((win) => ({ id: win.id, spec: specFor(look, win, trim, catalog) }));
  const quoted = specs(base);
  const rooms = opened.stays.length ? windows.map((win) => win.location) : [];
  const words = (look: Look) => sentence(optionLine(look, rooms));
  const fresh = (look: Look, name: string, id: string): EstimateTier => tierBetween(quoted, specs(look), { id, name, description: words(look), whole: !opened.stays.length });

  // A name the estimate page made from an option's changes ("Black · Triple pane") is made again from the new ones,
  // unless another option has it already.
  const taken = new Set((estimate.tiers || []).map((tier) => tier.name));
  const renamed = (name: string) => {
    const free = taken.has(name) ? freshOptionNames(Array.from(taken), 1)[0] : name;
    taken.add(free);
    return free;
  };

  const existing = (estimate.tiers || []).flatMap((tier): EstimateTier[] => {
    const was = opened.saved.find((option) => option.id === tier.id);
    const at = saved.findIndex((option) => option.id === tier.id);
    if (tierIsAsQuoted(tier)) {
      if (was && at !== 0) return []; // taken off, or another look is the quoted one now
      return [{ ...tier, description: same(settleLook(opened.look), settleLook(base)) ? tier.description : refreshLook(tier.description || "", base, words(base)) }];
    }
    if (!was) return [tier]; // not a look: it goes on changing what it changed
    if (at < 0) return [];
    const option = saved[at];
    const picked = tierLineOverrides(tier);
    const wanted = specs(option.look);
    const still = windows.every((win, index) => !changesSomething(overridesBetween(withOverrides(quoted[index].spec, picked.get(win.id) || tier.window_overrides, win), wanted[index].spec)));
    const relook = !same(settleLook(was.look), settleLook(option.look));
    if (at > 0 && still) return [relook ? { ...tier, description: words(option.look) } : tier];
    const next = tierBetween(quoted, wanted, { id: tier.id, name: tier.name, description: "", whole: !opened.stays.length || changesEvery(tier) });
    const main = (item: EstimateTier) => (changesEvery(item) || !item.line_groups?.length ? item.window_overrides : item.line_groups[0].overrides);
    const made = variationName(main(next));
    return [{
      ...tier, window_overrides: next.window_overrides, line_groups: next.line_groups,
      name: relook && at > 0 && tier.name === variationName(main(tier)) && made !== tier.name ? renamed(made) : tier.name,
      description: relook || at === 0 ? words(option.look) : tier.description,
    }];
  });

  const known = new Set(existing.map((tier) => tier.id));
  const added = saved.filter((option, index) => !known.has(option.id) && !(index === 0 && option.id === QUOTED));
  let tiers = existing;
  if (saved.length > 1 && added.length) {
    // The quoted look is an option too, once there is something to choose between.
    const quotedOption = existing.some(tierIsAsQuoted) ? null : added.find((option) => option.id === saved[0].id) || null;
    const others = added.filter((option) => option.id !== saved[0].id);
    const names = freshOptionNames(existing.map((tier) => tier.name), others.length + (quotedOption ? 1 : 0));
    tiers = [
      ...(quotedOption ? [{ id: makeId(), name: quotedOption.name || names.shift()!, description: words(base), window_overrides: { glazing: {} }, line_groups: [] }] : []),
      ...existing,
      ...others.map((option) => fresh(option.look, option.name || names.shift()!, makeId())),
    ];
  }
  // One look left, where there were more to choose between: that's the estimate now, not an option.
  if (tiers.length === 1 && (estimate.tiers || []).length > 1 && tierIsAsQuoted(tiers[0])) tiers = [];
  const old = new Map(estimate.windows.map((line) => [line.id, line]));
  const reread = [
    ...lines.flatMap((line, index) => {
      const was = old.get(line.id), kept = line.description.trim();
      return was && kept && !same(was.spec, line.spec) && was.description === line.description && !kept.includes("Exterior colour: ") ? [{ name: line.location.trim() || `Window ${index + 1}`, words: kept }] : [];
    }),
    // An option that isn't one of the looks: what it says may be about the windows as they were.
    ...(same(lines, estimate.windows) ? [] : tiers.filter((tier) => {
      const stored = (estimate.tiers || []).find((item) => item.id === tier.id);
      return stored && !tier.door_ids?.length && stored.description === tier.description && ANY_LOOK.test(tier.description || "")
        && (tierIsAsQuoted(tier) ? !same(settleLook(opened.look), settleLook(base)) && tier.description !== "Windows as quoted" && !tier.description!.includes(lookLine(base)) : !opened.saved.some((option) => option.id === tier.id));
    }).map((tier) => ({ name: tier.name, words: tier.description!.trim() }))),
  ];
  return { windows: lines, tiers, reread, removed: opened.windows.filter((win) => !here.has(win.id)).map((win) => win.location.trim() || "A window") };
}

/** The parts of a window the picture isn't exact about. They stay on its line until they're changed here. */
export function notShown(win: WalkWindow, now?: Look): string[] {
  if (!win.from) return [];
  const { line, look } = win.from;
  // The line as it will be saved in the look picked now, against the window the designer draws in this window's own
  // look; the line as it was opened when no look is given.
  const item = now ? win : { ...win, ...win.from.was, shape: win.from.was.shape };
  const trim: WalkTrim = { brickmould: null, jamb_depth: null };
  const made = asUnit(specFor(withLook(now ? lookOn(now, win) : look, {}), { ...item, from: undefined }, trim, null)) as Line;
  const own = asUnit(now ? specFor(now, win, trim, null) : line.spec) as Line;
  const glass = (spec: Line) => {
    const g = record(spec.glazing);
    return [g.loe180 !== false, Boolean(g.i89), String(g.gas || "argon").toLowerCase(), Boolean(g.triple), Boolean(g.tri_pane_lami), Boolean(g.laminated), String(g.coating || "loe180"), Boolean(g.frost_tint), String(g.tint || ""), temperedSides(g.tempered)];
  };
  const leaves = (node: unknown): LayoutLeaf[] => (!node ? [] : isSplit(node as LayoutNode) ? (node as { children: LayoutNode[] }).children.flatMap(leaves) : [node as LayoutLeaf]);
  const squares = (spec: Line) => leaves(spec.layout).map((leaf) => { const g = record(leaf.grilles || spec.grilles); return [g.style, g.colour, g.across, g.down]; });
  return [
    !same(glass(own), glass(made)) || leaves(own.layout).some((leaf) => leaf.glazing) ? "glass" : "",
    win.shape?.kind !== "patio" && !same(squares(own), squares(made)) ? "grilles" : "",
  ].filter(Boolean);
}
