import type { QuoteCatalog } from "@/lib/api";
import type { NumericInputValue } from "@/lib/numericInput";
import { fmtInches } from "@/lib/windowLayout";

/** Options every product line shares: colours, glass, and trim. */

/** Sandalwood is made in the Classic series only (the price book refuses it elsewhere). */
export const EXTERIOR_COLOURS = ["white", "black", "dark bronze", "charcoal", "sandstone", "sandalwood"];
export const INTERIOR_COLOURS = ["white", "black"];

/** New window lines start with a 5 1/2" primed wood jamb (user rule 2026-09-28). */
export const DEFAULT_JAMB_DEPTH = '5 1/2"';
/** New patio doors start with a 4 1/2" primed wood jamb (user rule 2026-09-28). */
export const DEFAULT_PATIO_JAMB_DEPTH = '4 1/2"';
export const CUSTOM_JAMB = "custom";

/** Window City primes jambs white up to 6 1/4" on windows and 4 1/2" on patio doors; deeper jambs are unfinished. */
export const PRIMED_MAX_IN: Record<JambProduct, number> = { window: 6.25, patio: 4.5 };

export type JambProduct = "window" | "patio";

type JambOptions = Pick<FinishOptions, "wood_jamb" | "jamb_depth" | "jamb_custom"> & { jamb_primed?: boolean };

export type FinishOptions = {
  colour_ext: string;
  colour_int: string;
  loe180: boolean;
  i89: boolean;
  gas: string;
  triple: boolean;
  tri_pane_lami: boolean;
  frost_tint: boolean;
  /** Which low-e coating and which tint to order (GLASS_COATINGS, GLASS_TINTS); "" or unset when nobody said. */
  coating?: string;
  tint?: string;
  /** Hung windows and sliders: the frost or tint is on one sash only (Cantor charges half). */
  tint_one_sash?: boolean;
  /** A laminated inside pane (windows, sliding doors, sidelites and transoms). */
  laminated?: boolean;
  /** Blinds between the glass: sliding doors in double pane only. */
  blinds?: boolean;
  /** Safety glass on the whole window: 0, 1 or 2 sides tempered. Windows and bays only; patio door glass already is. */
  tempered?: number;
  /** Panes ordered thicker than the size calls for: 0 (standard), 4 or 6 mm. Windows and bays only. */
  thickness_mm?: number;
  brickmould: boolean;
  /** The brickmould's price book row; "" is the 1" profile that fits the frame. */
  brickmould_name?: string;
  /** What an imported brickmould records beside its row (a flush one's width). */
  brickmould_extra?: Record<string, unknown>;
  /** A vinyl jamb's price book row, in place of the wood jamb; "" for none. */
  pvc_jamb?: string;
  /** Trim beside the brickmould and the jamb, as the line's accessories: nailing flange, casing, drywall return. */
  other_trim?: TrimItem[];
  wood_jamb: boolean;
  /** A catalog depth name ('5 1/2"'), the patio door's '4 1/2"', or "custom". */
  jamb_depth: string;
  jamb_custom: NumericInputValue;
  /** Primed white when the depth allows it (see PRIMED_MAX_IN); otherwise unfinished. */
  jamb_primed: boolean;
  /** Grilles on every section: "" for none, else a GRILLE_STYLES id. Windows and bays only. */
  grille_style?: string;
  grille_colour?: string;
  /** Grid per section: lites across x lites down (Window City's "2 by 2 grid"). */
  grille_across?: number;
  grille_down?: number;
  /** Window City's custom paint (Cantor custcolex / custcolin / custcolbm), over a standard frame colour. */
  custom_paint_exterior?: boolean;
  custom_paint_interior?: boolean;
  custom_paint_brickmould?: boolean;
};

/**
 * Which low-e coating and which tint to order, kept on a line's glazing; each is priced by the square foot
 * (mirrors services/windowcity/catalog.py GLASS_COATINGS, GLASS_TINTS).
 */
export const GLASS_COATINGS: Record<string, string> = {
  loe180: "LoE 180", loe272: "LoE 272 (sun control)", neat: "LoE 180 Neat", loe366: "LoE 366",
};
export const GLASS_TINTS: Record<string, string> = {
  grey: "Grey tint", bronze: "Bronze tint", frosted: "Frosted glass", glue_chip: "Glue chip glass",
  sandblasted: "Sandblasted glass", delta: "Delta glass", black_painted: "Black painted glass (dummy window)",
};
/** Sliding doors take LoE 180 only (Cantor refuses LoE 272 on a door pane), and a grey or bronze tint. */
export const DOOR_COATINGS = ["loe180"];
export const DOOR_TINTS = ["grey", "bronze"];
/** i89 is made with the LoE 180 coatings only. */
export const I89_COATINGS = ["loe180", "neat"];

/** Window operations with two sashes, where Window City can frost or tint just one of them. */
export const TWO_SASH_OPS = ["single_hung", "double_hung", "single_slider", "double_slider"];

/** Whether a layout is one hung window or slider (so a tint can go on one sash only). */
export function isTwoSashWindow(layout: unknown): boolean {
  const op = layout && typeof layout === "object" ? (layout as { op?: unknown }).op : undefined;
  return typeof op === "string" && TWO_SASH_OPS.includes(op);
}

/** The coating, tint and laminated pane a glazing selection records, left out where they say nothing. */
export function glassRecord(options: Partial<Pick<FinishOptions, "loe180" | "i89" | "frost_tint" | "coating" | "tint" | "tint_one_sash" | "laminated">>): { coating?: string; tint?: string; tint_one_sash?: boolean; laminated?: boolean } {
  const coating = options.coating || "";
  return {
    ...(options.loe180 && coating && coating !== "loe180" && coating in GLASS_COATINGS && (!options.i89 || I89_COATINGS.includes(coating)) ? { coating } : {}),
    ...(options.frost_tint && options.tint && options.tint in GLASS_TINTS ? { tint: options.tint } : {}),
    ...(options.frost_tint && options.tint_one_sash ? { tint_one_sash: true } : {}),
    ...(options.laminated ? { laminated: true } : {}),
  };
}

/**
 * Window City's book prices tempered glass by the pane (p.19). Triple glass can have all three tempered, as Window City
 * makes a tempered triple (order BVS0418 item 10, quote 63278 item 2: Tempered/Tempered/Tempered).
 */
export const TEMPERED_CHOICES = [
  { id: 0, label: "None" },
  { id: 1, label: "One side" },
  { id: 2, label: "Both sides" },
  { id: 3, label: "All three panes" },
];

/** The tempered choices this glass takes: all three panes on triple glass only. */
export function temperedChoices(triple: boolean) {
  return TEMPERED_CHOICES.filter((choice) => triple || choice.id !== 3);
}

/** A saved `glazing.tempered` as 0, 1, 2 or (triple glass) 3 panes. */
export function temperedSides(value: unknown): number {
  const sides = typeof value === "boolean" ? 0 : Number(value);
  return sides === 1 || sides === 2 || sides === 3 ? sides : 0;
}

/** Tempered panes as this glass can have them: all three of a triple become both sides once it isn't triple. */
export function temperedFor(value: unknown, triple: boolean): number {
  const sides = temperedSides(value);
  return sides === 3 && !triple ? 2 : sides;
}

/** Grille bars from Window City's price book (p.24), priced per grille square. */
export const GRILLE_STYLES = [
  { id: "colonial", label: "Colonial flat bar" },
  { id: "georgian", label: "Georgian" },
  { id: "pencil", label: "Pencil" },
  { id: "sdl", label: "Simulated divided lite" },
];

export const GRILLE_COLOURS = [
  { id: "white", label: "White" },
  { id: "black", label: "Black / pewter" },
  { id: "two-tone", label: "Two-tone (colour out, white in)" },
  { id: "brass", label: "Solid brass" },
];

/** Colours the book does not list for a bar (SDL in black is priced at two-tone by the engine). */
export const GRILLE_COLOURS_NOT_OFFERED: Record<string, string[]> = {
  georgian: ["brass"],
  pencil: ["two-tone"],
  sdl: ["brass"],
};

/** The engine's `grilles` field for a finish choice, or null for none. */
export function grillesSpec(options: Partial<FinishOptions>): Record<string, unknown> | null {
  if (!options.grille_style) return null;
  const across = Math.max(1, Math.round(options.grille_across || 2));
  const down = Math.max(1, Math.round(options.grille_down || 2));
  return { style: options.grille_style, colour: options.grille_colour || "white", across, down, squares: across * down };
}

/** Finish fields read back from a saved line's `grilles`. */
export function grilleFields(grilles: unknown): Pick<FinishOptions, "grille_style" | "grille_colour" | "grille_across" | "grille_down"> {
  const value = grilles && typeof grilles === "object" ? grilles as Record<string, unknown> : null;
  if (!value || !value.squares) return { grille_style: "", grille_colour: "white", grille_across: 2, grille_down: 2 };
  const style = String(value.style || "colonial").toLowerCase();
  return {
    grille_style: style.startsWith("sdl") ? "sdl" : style,
    grille_colour: String(value.colour || "white"),
    grille_across: Number(value.across) || Number(value.squares) || 2,
    grille_down: Number(value.down) || 1,
  };
}

export type TrimItem = Record<string, unknown> & { kind: string; name: string };

/** Glass thicknesses a window is ordered in; the standard one follows the size. */
export const GLASS_THICKNESSES = [
  { id: 0, label: "Standard for the size" },
  { id: 4, label: "4 mm" },
  { id: 6, label: "6 mm" },
];

export function thicknessOf(value: unknown): number {
  const mm = Number(value);
  return Number.isFinite(mm) && mm >= 4 ? mm : 0;
}

/** Vinyl jambs in stock depths: the price book's rows but the custom sizes, which carry no depth. */
export function vinylJambRows(catalog?: QuoteCatalog | null): string[] {
  return (catalog?.accessories.pvc_jamb || []).map((row) => row.name).filter((name) => !/custom/i.test(name));
}

/** Brickmoulds by width, beside the frame's own 1" profile; the sill-only and custom rows need Window City. */
export function widerBrickmoulds(catalog?: QuoteCatalog | null): string[] {
  return (catalog?.accessories.brickmould || []).map((row) => row.name)
    .filter((name) => !/custom|sill only/i.test(name) && name !== CLASSIC_BRICKMOULD && name !== HERITAGE_BRICKMOULD);
}

/** Trim priced by the foot round the frame that a rep can switch on (rosettes come with an imported order). */
export function otherTrimRows(catalog?: QuoteCatalog | null): TrimItem[] {
  return (["misc", "pvc_casing"] as const).flatMap((kind) =>
    (catalog?.accessories[kind] || []).filter((row) => !/\(each\)/i.test(row.name)).map((row) => ({ kind, name: row.name })));
}

/** Whether two trim items are the same row; an imported order may name it in short ("Nailing Flange"). */
export function sameTrim(a: TrimItem, b: TrimItem): boolean {
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return a.kind === b.kind && /\(each\)|rosette/.test(x) === /\(each\)|rosette/.test(y) && (x.includes(y) || y.includes(x));
}

export const CLASSIC_BRICKMOULD = '1" brickmould (classic)';
export const HERITAGE_BRICKMOULD = '1" brickmould (heritage)';

/** Whether a series id ("heritage_maximum") or style code ("HC-401") is on a Heritage frame. */
export function isHeritage(seriesOrStyle?: string | null): boolean {
  const value = String(seriesOrStyle || "").trim().toLowerCase();
  return value.startsWith("heritage") || value.startsWith("hc");
}

/**
 * The 1" brickmould that fits the frame: Heritage frames (HC- styles) take the
 * heritage profile, everything else the classic one, as Window City orders print
 * (cantor_printed_prices.json). Falls back to the catalog's first row.
 */
export function brickmouldFor(catalog: QuoteCatalog | null | undefined, seriesOrStyle?: string | null): string | undefined {
  const names = (catalog?.accessories.brickmould || []).map((row) => row.name);
  const wanted = isHeritage(seriesOrStyle) ? HERITAGE_BRICKMOULD : CLASSIC_BRICKMOULD;
  return names.includes(wanted) ? wanted : names[0];
}

export function defaultJamb(catalog?: QuoteCatalog | null, product: JambProduct = "window"): string {
  return product === "patio"
    ? catalog?.wood_jamb?.patio_default || DEFAULT_PATIO_JAMB_DEPTH
    : catalog?.wood_jamb?.default || DEFAULT_JAMB_DEPTH;
}

export function primedMaxIn(catalog?: QuoteCatalog | null, product: JambProduct = "window"): number {
  return catalog?.wood_jamb?.primed_max_in?.[product] ?? PRIMED_MAX_IN[product];
}

/** The depths a rep can pick: the price book's rows, plus the 4 1/2" standard on patio doors. */
export function jambDepthOptions(catalog?: QuoteCatalog | null, product: JambProduct = "window"): Array<{ name: string; depth_in: number }> {
  const depths: Array<{ name: string; depth_in: number }> = [...(catalog?.wood_jamb?.depths || [])];
  if (product === "patio") {
    const name = defaultJamb(catalog, "patio");
    const depth = parseInches(name);
    if (depth && !depths.some((item) => item.name === name)) depths.push({ name, depth_in: depth });
  }
  return depths.sort((a, b) => a.depth_in - b.depth_in);
}

function parseInches(value: string): number | null {
  const match = value.match(/^(\d+)(?:\s+(\d+)\/(\d+))?/);
  return match ? Number(match[1]) + (match[2] ? Number(match[2]) / Number(match[3]) : 0) : null;
}

/** "6 1/4″": the deepest jamb that can be primed on the product. */
export function fmtJambLimit(catalog?: QuoteCatalog | null, product: JambProduct = "window"): string {
  return `${fmtInches(primedMaxIn(catalog, product))}″`;
}

/** True when the jamb will be primed white: the rep wants it and the depth allows it. */
export function jambIsPrimed(options: JambOptions, catalog?: QuoteCatalog | null, product: JambProduct = "window"): boolean {
  const depth = jambDepthIn(options, catalog);
  return options.jamb_primed !== false && depth !== null && depth <= primedMaxIn(catalog, product) + 1e-6;
}

/**
 * Window City sells an interior colour only as matching black in / black out:
 * picking a black interior also makes the exterior black, and moving the
 * exterior off black puts the interior back to white.
 */
export function withColourRules<T extends Pick<FinishOptions, "colour_ext" | "colour_int">>(current: T, patch: Partial<T>): Partial<T> {
  const next = { ...current, ...patch };
  if (patch.colour_int && patch.colour_int !== "white") return { ...patch, colour_ext: patch.colour_int };
  if (patch.colour_ext && next.colour_int !== "white" && patch.colour_ext !== next.colour_int) return { ...patch, colour_int: "white" };
  return patch;
}

/** A saved line's exterior colour; combinations and older bays keep it on their lites. */
export function specExteriorColour(spec: Record<string, unknown> | null | undefined): string {
  const lites = Array.isArray(spec?.lites) ? (spec.lites as Array<Record<string, unknown> | null>) : [];
  return String(spec?.colour_ext || lites[0]?.colour_ext || "white");
}

/** The styles offering black in / black out (HC-4xx, WC-100/125/175). */
export function blackInteriorStyles(catalog?: QuoteCatalog | null): Set<string> {
  return new Set(catalog?.colours?.black_interior_styles || ["HC-401", "HC-426", "HC-451", "HC-476", "WC-100", "WC-125", "WC-175"]);
}

export function jambDepthIn(options: Pick<FinishOptions, "jamb_depth" | "jamb_custom">, catalog?: QuoteCatalog | null): number | null {
  if (options.jamb_depth === CUSTOM_JAMB) {
    const value = Number(options.jamb_custom);
    return options.jamb_custom !== "" && Number.isFinite(value) && value > 0 ? value : null;
  }
  const row = catalog?.wood_jamb?.depths.find((item) => item.name === options.jamb_depth);
  if (row) return row.depth_in;
  return parseInches(options.jamb_depth);
}

/**
 * The wood-jamb accessory for a line: a printed depth by name, a custom depth
 * by inches, and its finish (primed white only where the depth allows it).
 */
export function jambAccessory(options: JambOptions, catalog?: QuoteCatalog | null, product: JambProduct = "window"): { kind: "wood_jamb"; name?: string; depth_in?: number; finish: "primed" | "unfinished" } | null {
  if (!options.wood_jamb) return null;
  const depth = jambDepthIn(options, catalog);
  const finish = jambIsPrimed(options, catalog, product) ? "primed" : "unfinished";
  if (options.jamb_depth === CUSTOM_JAMB) return depth ? { kind: "wood_jamb", depth_in: depth, finish } : null;
  return { kind: "wood_jamb", name: options.jamb_depth, ...(depth ? { depth_in: depth } : {}), finish };
}

export function jambLabel(options: JambOptions, catalog?: QuoteCatalog | null, product: JambProduct = "window"): string {
  if (!options.wood_jamb) return "no wood jamb";
  const depth = jambDepthIn(options, catalog);
  return depth ? `${fmtInches(depth)}″ ${jambIsPrimed(options, catalog, product) ? "primed" : "unfinished"} wood jamb` : "wood jamb (enter a depth)";
}

/** Read a saved accessory list back into jamb options (older lines kept the catalog row name). */
export function jambFromAccessories(accessories: Array<Record<string, unknown>>, catalog?: QuoteCatalog | null, product: JambProduct = "window"): Pick<FinishOptions, "wood_jamb" | "jamb_depth" | "jamb_custom" | "jamb_primed"> {
  const jamb = accessories.find((item) => String(item.kind || "") === "wood_jamb");
  if (!jamb) return { wood_jamb: false, jamb_depth: defaultJamb(catalog, product), jamb_custom: "", jamb_primed: true };
  // Lines saved before the finish was recorded were primed wherever the depth allowed.
  const jamb_primed = String(jamb.finish || "primed") !== "unfinished";
  const name = String(jamb.name || "");
  const depths = jambDepthOptions(catalog, product);
  const byName = depths.find((item) => name === item.name || name.startsWith(`${item.name} wood jamb`));
  if (byName) return { wood_jamb: true, jamb_depth: byName.name, jamb_custom: "", jamb_primed };
  const depth = Number(jamb.depth_in);
  const byDepth = Number.isFinite(depth) ? depths.find((item) => Math.abs(item.depth_in - depth) < 1e-6) : undefined;
  if (byDepth) return { wood_jamb: true, jamb_depth: byDepth.name, jamb_custom: "", jamb_primed };
  return { wood_jamb: true, jamb_depth: CUSTOM_JAMB, jamb_custom: Number.isFinite(depth) ? depth : "", jamb_primed };
}

export type GlassPackage = {
  id: string;
  title: string;
  detail: string;
  note: string;
  panes: 2 | 3;
  patch: Partial<FinishOptions>;
};

export const WINDOW_GLASS: GlassPackage[] = [
  { id: "double", title: "Double pane", detail: "LoE 180 · argon", note: "Standard. ER 31–36 on the Classic series.", panes: 2, patch: { loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: false } },
  { id: "double_i89", title: "Double pane + i89", detail: "LoE 180 · i89 room-side coat · argon", note: "Warmer interior glass, less condensation.", panes: 2, patch: { loe180: true, i89: true, gas: "argon", triple: false, tri_pane_lami: false } },
  { id: "triple", title: "Triple pane", detail: "2 × LoE 180 · 90/5 argon-krypton", note: "ENERGY STAR Most Efficient on casement, awning and fixed.", panes: 3, patch: { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false } },
];

/** WC-500 sliding doors: the three glass packages on Window City's order. */
export const DOOR_GLASS: GlassPackage[] = [
  { id: "double", title: "Regular", detail: "LoE 180 · argon, tempered", note: "Standard sliding door glass.", panes: 2, patch: { loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: false } },
  { id: "double_i89", title: "ENERGY STAR", detail: "LoE 180 · i89 · argon, tempered", note: "Warmer room-side glass; ENERGY STAR (ER 36) on WC-500 doors.", panes: 2, patch: { loe180: true, i89: true, gas: "argon", triple: false, tri_pane_lami: false } },
  { id: "triple", title: "Triple pane", detail: "2 × LoE 180 · argon, tempered", note: "Not offered on 8 ft and 16 ft doors.", panes: 3, patch: { loe180: true, i89: false, gas: "argon", triple: true, tri_pane_lami: false } },
];

export const WINDOW_GASES = [
  { id: "argon", label: "Argon" },
  { id: "90/5", label: "90/5 argon-krypton" },
  { id: "krypton", label: "Krypton" },
];

export function activeGlass(packages: GlassPackage[], value: Partial<FinishOptions>): GlassPackage | undefined {
  return packages.find((pkg) => Object.entries(pkg.patch).every(([key, v]) => value[key as keyof FinishOptions] === v));
}
