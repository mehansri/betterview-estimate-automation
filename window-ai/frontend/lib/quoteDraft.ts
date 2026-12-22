/**
 * The window builder's form ("draft") and the quote line it makes. `draftFromSpec` opens a saved line in the form and
 * `toQuoteLine` writes it back: whatever pricing reads on a line has to survive that trip, or saving an estimate
 * changes its price (lib/__tests__/quoteDraft.test.ts).
 */
import type { CustomQuoteEntry, QuoteCatalog, QuoteLineInput, QuoteLineType } from "@/lib/api";
import { frameSeries, shapeOf, trimShape } from "@/lib/arches";
import { bayTrimOf, type BayTrim, DEFAULT_BAY, headSeatFor } from "@/lib/bayLayout";
import type { NumericInputValue } from "@/lib/numericInput";
import {
  brickmouldFor,
  CUSTOM_JAMB,
  DEFAULT_JAMB_DEPTH,
  DEFAULT_PATIO_JAMB_DEPTH,
  defaultJamb,
  glassRecord,
  grilleFields,
  grillesSpec,
  isTwoSashWindow,
  jambAccessory,
  jambDepthOptions,
  jambFromAccessories,
  sameTrim,
  temperedFor,
  temperedSides,
  thicknessOf,
  type TrimItem,
} from "@/lib/productOptions";
import { type LayoutNode, layoutFromLegacySpec, seriesOfStyle, STYLE_OPERATIONS, tryResolveLayout, type WindowOperation } from "@/lib/windowLayout";
import { asUnit } from "@/lib/windowWalkthrough";

export type Kept = { line: Record<string, unknown>; glazing: Record<string, unknown> };

export type Draft = {
  type: QuoteLineType;
  style: string;
  width: NumericInputValue;
  height: NumericInputValue;
  qty: NumericInputValue;
  colour_ext: string;
  colour_int: string;
  loe180: boolean;
  i89: boolean;
  gas: string;
  triple: boolean;
  tri_pane_lami: boolean;
  frost_tint: boolean;
  coating: string;
  tint: string;
  tint_one_sash: boolean;
  laminated: boolean;
  blinds: boolean;
  tempered: number;
  thickness_mm: number;
  brickmould: boolean;
  brickmould_name: string;
  brickmould_extra: Record<string, unknown>;
  pvc_jamb: string;
  other_trim: TrimItem[];
  /** Steel in a divided window's joints: "" leaves it to Window City's rule, "none", or the joints that have it ("h", "v", "hv"). */
  unit_steel: string;
  /** Sliding doors come assembled unless an imported order says otherwise. */
  assembled: boolean;
  /** What an imported order put on the line that the form has no field for; it saves with the line (KEPT_LABELS). */
  kept: Kept;
  wood_jamb: boolean;
  jamb_depth: string;
  jamb_custom: NumericInputValue;
  jamb_primed: boolean;
  grille_style: string;
  grille_colour: string;
  grille_across: number;
  grille_down: number;
  custom_paint_exterior: boolean;
  custom_paint_interior: boolean;
  custom_paint_brickmould: boolean;
  sliding_ft: number;
  sliding_custom: boolean;
  operation: string;
  transom: boolean;
  transom_height: NumericInputValue;
  lite_kind: string;
  swing_kind: string;
  swing_hinge: string;
  kick_lock: boolean;
  security_bar: boolean;
  handle: string;
  door_grilles: boolean;
  head_seat: string;
  insulated: boolean;
  bay_trim: BayTrim;
  bay_assembled: boolean;
  bay_steel: boolean;
  cable_support: boolean;
  bay_style: string;
  lite_count: NumericInputValue;
  unit_series: string;
  layout: LayoutNode;
  preset: string;
  /** Window City's price for a size they make only on request (see CustomQuotePanel). */
  custom_quote: CustomQuoteEntry | null;
};

export const DEFAULT_LAYOUT: LayoutNode = { op: "casement", hinge: "left" };
export const PATIO_BRICKMOULD = { kind: "brickmould", name: "Brickmould EP326 installed" };

export function emptyDraft(style = "WC-100", type: QuoteLineType = "unit"): Draft {
  return {
    type,
    style,
    width: 30,
    height: 60,
    qty: 1,
    colour_ext: "white",
    colour_int: "white",
    loe180: true,
    i89: false,
    gas: "argon",
    triple: false,
    tri_pane_lami: false,
    frost_tint: false,
    coating: "",
    tint: "",
    tint_one_sash: false,
    laminated: false,
    blinds: false,
    tempered: 0,
    thickness_mm: 0,
    brickmould: false,
    brickmould_name: "",
    brickmould_extra: {},
    pvc_jamb: "",
    other_trim: [],
    unit_steel: "",
    assembled: true,
    kept: { line: {}, glazing: {} },
    // Every new line item starts with a primed wood jamb, 5 1/2" on windows and
    // 4 1/2" on patio doors; reps change the depth for non-standard walls, leave
    // it unfinished, or turn it off.
    wood_jamb: true,
    jamb_depth: isPatio(type) ? DEFAULT_PATIO_JAMB_DEPTH : DEFAULT_JAMB_DEPTH,
    jamb_custom: "",
    jamb_primed: true,
    grille_style: "",
    grille_colour: "white",
    grille_across: 2,
    grille_down: 2,
    custom_paint_exterior: false,
    custom_paint_interior: false,
    custom_paint_brickmould: false,
    sliding_ft: 6,
    sliding_custom: false,
    operation: "XO",
    transom: false,
    transom_height: 14,
    lite_kind: "sidelite",
    swing_kind: "single",
    swing_hinge: "left",
    kick_lock: true,
    security_bar: false,
    handle: "",
    door_grilles: false,
    head_seat: "up to 8ft wide",
    insulated: false,
    bay_trim: "head_seat",
    bay_assembled: true,
    bay_steel: false,
    custom_quote: null,
    cable_support: false,
    bay_style: "bay",
    lite_count: 3,
    unit_series: "classic",
    layout: DEFAULT_LAYOUT,
    preset: "",
  };
}

export function finiteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function withSectionShape(spec: QuoteLineInput): QuoteLineInput {
  const drawn = spec.type === "window" || spec.type === "unit" ? layoutFromLegacySpec(spec as Record<string, unknown>) : null;
  return drawn ? { ...asUnit(spec), layout: drawn.layout } as QuoteLineInput : spec;
}

export const SERIES_BY_PREFIX: Array<[RegExp, string]> = [[/^HC-4/, "heritage_maximum"], [/^HC-1/, "heritage"], [/^WC-4/, "classic_400"]];

/** Older bays listed their lites; draw and edit them as a layout. */
export function bayFromLites(lites: Array<Record<string, unknown>>): { layout: LayoutNode; width: number; height: number; series: string } | null {
  if (!lites.length) return null;
  const leaf = (lite: Record<string, unknown>) => {
    const op: WindowOperation = STYLE_OPERATIONS[String(lite.style || "").toUpperCase()] || "fixed";
    return { op, ...(op === "casement" ? { hinge: "left" as const } : op === "awning" ? { hinge: "top" as const } : {}) };
  };
  const widths = lites.map((lite) => finiteNumber(lite.width, 0));
  const style = String(lites[0].style || "").toUpperCase();
  return {
    layout: { split: "cols", sizes: widths, children: lites.map(leaf) },
    width: widths.reduce((a, b) => a + b, 0),
    height: finiteNumber(lites[0].height, 60),
    series: SERIES_BY_PREFIX.find(([pattern]) => pattern.test(style))?.[1] || "classic",
  };
}

export function draftFromSpec(saved: QuoteLineInput, catalog: QuoteCatalog): Draft {
  // An imported arch keeps its shape on the line; the builder edits it on the section.
  const spec = shapeOf(saved) ? withSectionShape(saved) : saved;
  const raw = recordValue(spec);
  const nestedLites = Array.isArray(raw.lites)
    ? raw.lites.map(recordValue).filter((lite) => Object.keys(lite).length > 0)
    : [];
  const source = nestedLites[0] || raw;
  const glazing = recordValue(source.glazing && Object.keys(recordValue(source.glazing)).length ? source.glazing : raw.glazing);
  // Combination accessories live on the assembly; older saved lines kept them on lites.
  const accessorySource = Array.isArray(raw.accessories) && raw.accessories.length ? raw.accessories : source.accessories;
  const accessories = Array.isArray(accessorySource) ? accessorySource.map(recordValue) : [];
  const type = spec.type;
  const defaultDraft = emptyDraft(String(source.style || raw.style || catalog.styles[0]?.code || "WC-100"), type);
  const legacyBay = type === "bay_bow" && !raw.layout ? bayFromLites(nestedLites) : null;
  const jamb = jambFromAccessories(accessories, catalog, isPatio(type) ? "patio" : "window");

  const draft: Draft = {
    ...defaultDraft,
    custom_quote: customQuoteOf(raw.custom_quote),
    width: finiteNumber(legacyBay ? legacyBay.width : source.width ?? raw.width, defaultDraft.width as number),
    height: finiteNumber(legacyBay ? legacyBay.height : source.height ?? raw.height, defaultDraft.height as number),
    qty: finiteNumber(raw.qty, defaultDraft.qty as number),
    colour_ext: String(source.colour_ext || raw.colour_ext || defaultDraft.colour_ext),
    colour_int: String(source.colour_int || raw.colour_int || "white"),
    loe180: Boolean(glazing.loe180),
    i89: Boolean(glazing.i89),
    gas: String(glazing.gas || defaultDraft.gas),
    triple: Boolean(glazing.triple),
    tri_pane_lami: Boolean(glazing.tri_pane_lami),
    frost_tint: Boolean(glazing.frost_tint),
    coating: String(glazing.coating || ""),
    tint: String(glazing.tint || ""),
    tint_one_sash: Boolean(glazing.tint_one_sash),
    laminated: Boolean(glazing.laminated),
    blinds: Boolean(glazing.blinds),
    tempered: temperedSides(glazing.tempered),
    thickness_mm: thicknessOf(glazing.thickness_mm),
    ...trimFields(accessories, isPatio(type) ? null : brickmouldFor(catalog, specSeries(spec))),
    ...jamb,
    unit_steel: type === "unit" ? steelOf(raw.steel) : "",
    assembled: type !== "patio_sliding" || raw.assembled !== false,
    kept: keptOf(raw, glazing),
    ...grilleFields(raw.grilles ?? source.grilles),
    custom_paint_exterior: Boolean(raw.custom_paint_exterior),
    custom_paint_interior: Boolean(raw.custom_paint_interior),
    custom_paint_brickmould: Boolean(raw.custom_paint_brickmould),
    sliding_ft: finiteNumber(raw.nominal_ft, defaultDraft.sliding_ft),
    sliding_custom: type === "patio_sliding" && raw.nominal_ft == null && finiteNumber(raw.width, 0) > 0,
    operation: String(raw.operation || (finiteNumber(raw.nominal_ft, 6) >= 10 ? "OXXO" : "XO")),
    transom: finiteNumber(raw.transom_height, 0) > 0,
    transom_height: finiteNumber(raw.transom_height, 0) > 0 ? finiteNumber(raw.transom_height, 14) : defaultDraft.transom_height,
    lite_kind: type === "patio_lite" && raw.kind === "transom" ? "transom" : "sidelite",
    swing_kind: type === "patio_swing" ? String(raw.kind || defaultDraft.swing_kind) : defaultDraft.swing_kind,
    swing_hinge: String(raw.hinge || defaultDraft.swing_hinge),
    kick_lock: type === "patio_sliding" ? Boolean(raw.kick_lock) : defaultDraft.kick_lock,
    security_bar: Boolean(raw.security_bar),
    handle: String(raw.handle || "") === "classic-10" ? "" : String(raw.handle || ""),
    door_grilles: String(recordValue(raw.grilles).style || "").toLowerCase() === "prairie",
    head_seat: String(raw.head_seat || (type === "bay_bow" && bayTrimOf(raw) !== "head_seat" ? "" : defaultDraft.head_seat)),
    insulated: Boolean(raw.insulated),
    bay_trim: type === "bay_bow" ? bayTrimOf(raw) : defaultDraft.bay_trim,
    bay_assembled: type === "bay_bow" && bayTrimOf(raw) === "jamb" ? Boolean(raw.assembled) : defaultDraft.bay_assembled,
    bay_steel: type === "bay_bow" && raw.steel === true,
    cable_support: Boolean(raw.cable_support),
    bay_style: String(raw.style === "bow" ? "bow" : "bay"),
    lite_count: nestedLites.length || defaultDraft.lite_count,
    unit_series: String(raw.series || legacyBay?.series || defaultDraft.unit_series),
    layout: raw.layout && typeof raw.layout === "object" ? raw.layout as LayoutNode : legacyBay ? legacyBay.layout : defaultDraft.layout,
    preset: String(raw.preset || ""),
  };
  if (type === "combination" && nestedLites.length) {
    // The form shows one lite; the others may differ, so each keeps what was saved but for what the rep changes.
    draft.kept.line.lites = { saved: { lites: nestedLites, accessories: raw.accessories, layout: raw.layout }, shown: formLites(draft, catalog) } satisfies KeptLites;
  }
  return draft;
}

/** An older combination as saved, and what the form read from it. */
type KeptLites = { saved: { lites: Array<Record<string, unknown>>; accessories: unknown; layout: unknown }; shown: ReturnType<typeof formLites> };

const formLites = (draft: Draft, catalog: QuoteCatalog | null) => ({
  lite: windowLine(draft) as Record<string, unknown>,
  accessories: [...draftAccessories(draft, catalog), ...draft.other_trim],
});

/** The saved lites with the form's changes on every one of them. */
function keptLites(draft: Draft, catalog: QuoteCatalog | null): Record<string, unknown> {
  const { saved, shown } = draft.kept.line.lites as KeptLites;
  const now = formLites(draft, catalog);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const changed = Object.fromEntries(Object.entries(now.lite).filter(([key, value]) => !same(value, shown.lite[key])));
  const dropped = Object.keys(shown.lite).filter((key) => !(key in now.lite));
  const trimmed = !same(now.accessories, shown.accessories);
  return {
    layout: saved.layout || { cols: 2, rows: 1 },
    lites: saved.lites.map((lite) => {
      const next: Record<string, unknown> = { ...lite, ...changed, ...(trimmed ? { accessories: [] } : {}) };
      for (const key of dropped) delete next[key];
      return next;
    }),
    ...(trimmed ? { accessories: now.accessories } : saved.accessories ? { accessories: saved.accessories } : {}),
  };
}

/** Line fields pricing reads that the form has no control for, by product. */
const KEPT_KEYS: Partial<Record<QuoteLineType, string[]>> = {
  window: ["adders", "vent_latches", "end_vent"],
  patio_sliding: ["transom_glazing", "mulled_frame"],
  patio_lite: ["mulled_frame", "custom_paint_exterior", "custom_paint_brickmould"],
  bay_bow: ["steel", "coupler_lineal_ft", "angle"],
};

const isSet = (value: unknown) => value != null && value !== false && value !== "" && !(Array.isArray(value) && !value.length);

function keptOf(raw: Record<string, unknown>, glazing: Record<string, unknown>): Kept {
  const type = raw.type as QuoteLineType;
  const line: Record<string, unknown> = {};
  for (const key of KEPT_KEYS[type] || []) if (isSet(raw[key])) line[key] = raw[key];
  if (line.steel === true) delete line.steel; // the bay's own switch
  // Bent trim is charged on a unit with an arch; an order that didn't bend it isn't charged for it now.
  if (type === "unit" && !raw.shape && Array.isArray(raw.accessories) && raw.accessories.length && "shape" in trimShape(raw.layout as LayoutNode)) line.flat_trim = true;
  // The colour of a door's prairie grilles, and whether they are a non-standard pattern (an upcharge).
  const { style, ...bars } = recordValue(raw.grilles);
  if (type === "patio_sliding" && String(style || "").toLowerCase() === "prairie" && Object.keys(bars).length) line.grilles = bars;
  return {
    line,
    glazing: {
      ...(glazing.black_glass_only ? { black_glass_only: true } : {}),
      ...(type === "patio_lite" && temperedSides(glazing.tempered) ? { tempered: temperedSides(glazing.tempered) } : {}),
    },
  };
}

/** What the kept fields say, for the builder's "from the order" list. */
export const KEPT_LABELS: Record<string, (value: unknown) => string> = {
  adders: (value) => `Options: ${(Array.isArray(value) ? value : [value]).join(", ")}`,
  vent_latches: () => "Vent latches",
  end_vent: () => "End vent",
  transom_glazing: () => "The transom has its own glass",
  mulled_frame: (value) => {
    const frame = recordValue(value);
    return `Joined into one ${frame.width}″ × ${frame.height}″ frame; its trim is on this line`;
  },
  custom_paint_exterior: () => "Custom painted exterior",
  custom_paint_brickmould: () => "Painted brickmould",
  flat_trim: () => "Trim round the arch isn’t charged as bent, as ordered",
  lites: (value) => ((value as KeptLites).saved.lites.some((lite, _index, all) => ["style", "width", "height"].some((key) => lite[key] !== all[0][key])) ? "Lites of different sizes: the size here is the first one’s" : ""),
  steel: () => "Steel between the lites, as ordered",
  coupler_lineal_ft: (value) => `${value} ft of coupler`,
  angle: (value) => `${value}° angle`,
  grilles: (value) => `Prairie grilles: ${[recordValue(value).colour, recordValue(value).non_standard ? "non-standard pattern" : ""].filter(Boolean).join(", ") || "as ordered"}`,
  black_glass_only: () => "Black glass, without the dummy window charge",
  tempered: (value) => `Tempered glass, ${value} side${value === 1 ? "" : "s"}`,
};

function trimFields(accessories: Array<Record<string, unknown>>, standard: string | null | undefined): Pick<Draft, "brickmould" | "brickmould_name" | "brickmould_extra" | "pvc_jamb" | "other_trim"> {
  const brickmould = accessories.find((item) => item.kind === "brickmould");
  const { kind: _kind, name, ...extra } = brickmould || {};
  void _kind;
  return {
    brickmould: Boolean(brickmould),
    // Patio doors have the one brickmould; a window's 1" profile follows its frame.
    brickmould_name: standard && name && name !== standard ? String(name) : "",
    brickmould_extra: extra,
    pvc_jamb: String(accessories.find((item) => item.kind === "pvc_jamb")?.name || ""),
    other_trim: accessories.filter((item) => !DRAFT_ACCESSORY_KINDS.has(String(item.kind || ""))) as TrimItem[],
  };
}

function steelOf(value: unknown): string {
  if (value === false) return "none";
  const joints = Array.isArray(value) ? value.map((item) => String(item).toLowerCase()[0]) : [];
  return value && Array.isArray(value) ? ["h", "v"].filter((side) => joints.includes(side)).join("") || "none" : "";
}

/** The unit's `steel` field, or nothing where Window City's rule decides (or the window has no joints). */
function unitSteel(draft: Draft): { steel?: false | string[] } {
  if (!draft.unit_steel || !("split" in draft.layout)) return {};
  return { steel: draft.unit_steel === "none" ? false : draft.unit_steel.split("") };
}

export function glazingOf(draft: Draft) {
  return {
    loe180: draft.loe180,
    i89: draft.i89,
    gas: draft.gas,
    triple: draft.triple,
    tri_pane_lami: draft.tri_pane_lami,
    frost_tint: draft.frost_tint,
    // One frosted sash applies to a single hung window or slider only.
    ...glassRecord({ ...draft, tint_one_sash: draft.tint_one_sash && isTwoSashWindow(draft.layout) }),
    ...(draft.tempered ? { tempered: temperedFor(draft.tempered, draft.triple || draft.tri_pane_lami) } : {}),
    ...(draft.thickness_mm ? { thickness_mm: draft.thickness_mm } : {}),
    ...(draft.tint === "black_painted" && draft.kept.glazing.black_glass_only ? { black_glass_only: true } : {}),
  };
}

export function colourOf(draft: Draft) {
  return { colour_ext: draft.colour_ext, ...(draft.colour_int && draft.colour_int !== "white" ? { colour_int: draft.colour_int } : {}) };
}

/**
 * Window City's custom paint, left out where nothing was picked. Patio doors
 * are painted outside only; brickmould paint needs a brickmould.
 */
export function paintOf(draft: Draft, interior = true): Record<string, boolean> {
  return {
    ...(draft.custom_paint_exterior ? { custom_paint_exterior: true } : {}),
    ...(interior && draft.custom_paint_interior ? { custom_paint_interior: true } : {}),
    ...(draft.brickmould && draft.custom_paint_brickmould ? { custom_paint_brickmould: true } : {}),
  };
}

/** The draft's grilles as the engine's `grilles` field, or nothing (windows, units and bays). */
export function grillesOf(draft: Draft): { grilles?: Record<string, unknown> } {
  const grilles = grillesSpec(draft);
  return grilles ? { grilles } : {};
}

export function windowLine(draft: Draft, qty: NumericInputValue = 1): QuoteLineInput {
  const accessories: Array<Record<string, unknown>> = [];
  return {
    type: "window",
    style: draft.style,
    width: draft.width,
    height: draft.height,
    qty,
    ...colourOf(draft),
    glazing: glazingOf(draft),
    ...grillesOf(draft),
    accessories,
  };
}

/** The series the draft's frame is in: units and bays pick it, single windows go by their style. */
export function draftSeries(draft: Draft): string {
  if (draft.type === "unit") return frameSeries(draft.layout, draft.unit_series);
  return draft.type === "bay_bow" ? draft.unit_series : seriesOfStyle(draft.style);
}

/** The series a saved line's frame is in. */
export function specSeries(spec: QuoteLineInput): string {
  const raw = recordValue(spec);
  if (spec.type === "unit" || spec.type === "bay_bow") return frameSeries(raw.layout as LayoutNode | undefined, String(raw.series || "classic"));
  if (spec.type === "combination") return seriesOfStyle(recordValue(Array.isArray(raw.lites) ? raw.lites[0] : null).style);
  return seriesOfStyle(raw.style);
}

/**
 * The catalog brickmould / wood-jamb rows selected on the draft. The 1"
 * brickmould follows the frame: heritage profile on Heritage series.
 */
export function draftAccessories(draft: Draft, catalog: QuoteCatalog | null, series = draftSeries(draft)): Array<Record<string, unknown>> {
  const accessories: Array<Record<string, unknown>> = [];
  if (draft.brickmould) {
    const name = draft.brickmould_name || brickmouldFor(catalog, series);
    if (name) accessories.push({ kind: "brickmould", name, ...draft.brickmould_extra });
  }
  const jamb = draftJamb(draft, catalog);
  if (jamb) accessories.push(jamb);
  return accessories;
}

/** The window or bay's jamb: vinyl where one was picked, else wood. */
function draftJamb(draft: Draft, catalog: QuoteCatalog | null): Record<string, unknown> | null {
  return draft.pvc_jamb ? { kind: "pvc_jamb", name: draft.pvc_jamb } : jambAccessory(draft, catalog);
}

/** A sliding door's glass: blinds between the glass are made for sliding doors only. */
export function slidingGlazing(draft: Draft) {
  return {
    loe180: draft.loe180,
    i89: draft.i89,
    gas: draft.gas,
    triple: draft.triple,
    frost_tint: draft.frost_tint,
    ...glassRecord(draft),
    ...(draft.blinds && !draft.triple ? { blinds: true } : {}),
  };
}

/** A sliding door's hardware and grilles, left out where nothing was picked. */
export function doorExtras(draft: Draft): Record<string, unknown> {
  return {
    ...(draft.security_bar ? { security_bar: true } : {}),
    ...(draft.handle ? { handle: draft.handle } : {}),
    ...(draft.door_grilles ? { grilles: { style: "prairie", ...recordValue(draft.kept.line.grilles) } } : {}),
  };
}

/** Patio doors: Window City's installed EP326 brickmould and the wood jamb. */
export function doorAccessories(draft: Draft, catalog: QuoteCatalog | null): Array<Record<string, unknown>> {
  const accessories: Array<Record<string, unknown>> = [];
  if (draft.brickmould) accessories.push({ ...PATIO_BRICKMOULD, ...draft.brickmould_extra });
  const jamb = jambAccessory(draft, catalog, "patio");
  if (jamb) accessories.push(jamb);
  return accessories;
}

export function customQuoteOf(value: unknown): CustomQuoteEntry | null {
  const entry = recordValue(value);
  const dealer = Number(entry.dealer);
  return Number.isFinite(dealer) && dealer > 0 && typeof entry.key === "string"
    ? { dealer, ref: String(entry.ref || ""), key: entry.key }
    : null;
}

export function toQuoteLine(draft: Draft, catalog: QuoteCatalog | null): QuoteLineInput {
  const line = productLine(draft, catalog);
  // Window City's price for a custom size rides on the line; the engine uses it only while the line is unchanged.
  return draft.custom_quote ? { ...line, custom_quote: draft.custom_quote } : line;
}

export function productLine(draft: Draft, catalog: QuoteCatalog | null): QuoteLineInput {
  if (draft.type === "unit") {
    // Layout-first unit: one frame, divisions, a product per section. Colour,
    // glazing and brickmould / jamb apply to the whole unit.
    return {
      type: "unit",
      series: draft.unit_series,
      width: draft.width,
      height: draft.height,
      qty: draft.qty,
      ...colourOf(draft),
      glazing: glazingOf(draft),
      ...grillesOf(draft),
      accessories: [...draftAccessories(draft, catalog), ...draft.other_trim],
      layout: draft.layout,
      ...(draft.kept.line.flat_trim ? {} : trimShape(draft.layout)),
      ...(draft.preset ? { preset: draft.preset } : {}),
      ...paintOf(draft),
      ...unitSteel(draft),
    };
  }

  if (draft.type === "window") {
    const line = windowLine(draft, draft.qty);
    return { ...line, accessories: [...draftAccessories(draft, catalog), ...draft.other_trim], ...paintOf(draft), ...draft.kept.line };
  }

  if (draft.type === "combination") {
    if (draft.kept.line.lites) return { type: "combination", qty: draft.qty, ...keptLites(draft, catalog), ...paintOf(draft) } as QuoteLineInput;
    // Brickmould and jambs wrap the whole assembly once: the engine prices
    // accessories on the combination line around its outer frame.
    return {
      type: "combination",
      qty: draft.qty,
      layout: { cols: 2, rows: 1 },
      lites: [windowLine(draft), windowLine(draft)],
      accessories: [...draftAccessories(draft, catalog), ...draft.other_trim],
      ...paintOf(draft),
    };
  }

  if (draft.type === "patio_sliding") {
    const { transom_glazing, grilles: _bars, ...kept } = draft.kept.line;
    void _bars; // with the door's grilles, in doorExtras
    const transom = draft.transom && Number(draft.transom_height) > 0 ? Number(draft.transom_height) : 0;
    return {
      type: "patio_sliding",
      qty: draft.qty,
      // A custom door's width and height are the whole frame, transom included.
      ...(draft.sliding_custom ? { width: draft.width, height: draft.height } : { nominal_ft: draft.sliding_ft }),
      operation: draft.operation,
      ...(transom ? { transom_height: transom } : {}),
      ...colourOf(draft),
      glazing: slidingGlazing(draft),
      assembled: draft.assembled,
      kick_lock: draft.kick_lock,
      ...doorExtras(draft),
      accessories: [...doorAccessories(draft, catalog), ...draft.other_trim],
      ...paintOf(draft, false),
      ...kept,
      ...(transom && transom_glazing ? { transom_glazing } : {}),
    };
  }

  if (draft.type === "patio_lite") {
    return {
      type: "patio_lite",
      qty: draft.qty,
      kind: draft.lite_kind === "transom" ? "transom" : "sidelite",
      width: draft.width,
      height: draft.height,
      ...colourOf(draft),
      glazing: { ...glazingOf({ ...draft, tempered: 0 }), ...draft.kept.glazing },
      accessories: [...doorAccessories(draft, catalog), ...draft.other_trim],
      ...draft.kept.line,
    };
  }

  if (draft.type === "patio_swing") {
    return {
      type: "patio_swing",
      qty: draft.qty,
      kind: draft.swing_kind,
      ...(draft.swing_kind === "single" ? { hinge: draft.swing_hinge } : {}),
      width: draft.width,
      height: draft.height,
      ...colourOf(draft),
      glazing: {
        loe180: draft.loe180,
        i89: draft.i89,
        gas: draft.gas,
        triple: draft.triple,
      },
      accessories: [...doorAccessories(draft, catalog), ...draft.other_trim],
    };
  }

  // Layout-first bay / bow: the engine prices one window per lite from the
  // series, plus head & seat (or welded brickmould), couplers and trim.
  const lites = tryResolveLayout(draft.layout, draft.width, draft.height).resolved?.sections.length;
  return {
    type: "bay_bow",
    style: draft.bay_style,
    series: draft.unit_series,
    width: draft.width,
    height: draft.height,
    qty: draft.qty,
    ...colourOf(draft),
    glazing: glazingOf(draft),
    ...grillesOf(draft),
    layout: draft.layout,
    ...(draft.preset ? { preset: draft.preset } : {}),
    ...(draft.bay_trim === "brickmould"
      ? { welded_brickmould_lites: lites || 3 }
      : draft.bay_trim === "jamb"
        ? (draft.bay_assembled ? { assembled: true } : {})
        : { head_seat: draft.head_seat || headSeatFor(Number(draft.width) || 0, catalog?.baybow.head_seat_sizes || []), ...(draft.insulated ? { insulated: true } : {}) }),
    ...draft.kept.line,
    ...(draft.bay_steel ? { steel: true } : {}),
    ...(draft.cable_support ? { cable_support: true } : {}),
    // A plywood head & seat has its own 5 7/8" jamb; Window City bills no wood jamb with it.
    accessories: (() => { const jamb = draft.bay_trim === "head_seat" ? null : draftJamb(draft, catalog); return [...(jamb ? [jamb] : []), ...draft.other_trim]; })(),
  };
}

export const DRAFT_ACCESSORY_KINDS = new Set(["brickmould", "wood_jamb", "pvc_jamb"]);

/**
 * Apply the draft's colour, glazing and brickmould / wood-jamb choices to an
 * added line, keeping its type, style, size, quantity and layout. Each line
 * type keeps the exact shape `toQuoteLine` builds for it.
 */
export function applyDraftOptions(spec: QuoteLineInput, draft: Draft, catalog: QuoteCatalog | null): QuoteLineInput {
  const raw = recordValue(spec);
  // Safety glass belongs to the opening (beside a tub, a door), so each line keeps its own.
  const glazingFor = (value: unknown) => {
    const tempered = temperedSides(recordValue(recordValue(value).glazing).tempered);
    // So do thicker panes, unless this one asks for them too.
    const thickness_mm = draft.thickness_mm || thicknessOf(recordValue(recordValue(value).glazing).thickness_mm);
    return { ...glazingOf({ ...draft, tempered, thickness_mm }) };
  };
  const colours = { colour_ext: draft.colour_ext, colour_int: draft.colour_int || "white" };
  // Each line keeps its own series, so its brickmould is the one that fits its frame.
  const accessories = draftAccessories(draft, catalog, specSeries(spec));
  const withoutDraftAccessories = (items: unknown) =>
    (Array.isArray(items) ? items : []).filter((item) => !DRAFT_ACCESSORY_KINDS.has(String(recordValue(item).kind || "")));
  /** A line keeps its other trim (casing, a flange) and takes this window's. */
  const otherTrim = (items: unknown) => {
    const own = withoutDraftAccessories(items) as TrimItem[];
    return [...own, ...draft.other_trim.filter((item) => !own.some((has) => sameTrim(has, item)))];
  };
  const applyToWindow = (value: unknown, withAccessories: boolean) => {
    const lite = recordValue(value);
    const { grilles: _previousGrilles, ...rest } = lite;
    void _previousGrilles;
    const next: Record<string, unknown> = { ...rest, ...colours, glazing: glazingFor(lite), ...grillesOf(draft) };
    if (withAccessories) next.accessories = [...accessories.map((item) => ({ ...item })), ...otherTrim(lite.accessories)];
    return next;
  };

  switch (spec.type) {
    case "unit":
      return { ...applyToWindow(spec, true), type: "unit" };
    case "window":
      return { ...applyToWindow(spec, true), type: "window" };
    case "combination": {
      // Accessories belong to the assembly; clear any older per-lite copies.
      const lites = Array.isArray(raw.lites)
        ? raw.lites.map((lite) => ({ ...applyToWindow(lite, false), accessories: withoutDraftAccessories(recordValue(lite).accessories) }))
        : raw.lites;
      return { ...spec, lites, accessories: [...accessories.map((item) => ({ ...item })), ...otherTrim(raw.accessories)] } as QuoteLineInput;
    }
    case "bay_bow": {
      // Bays take the wood jamb only; bay brickmould is the welded option.
      const jamb = draftJamb(draft, catalog);
      const bayAccessories = [...withoutDraftAccessories(raw.accessories), ...(jamb ? [jamb] : [])];
      if (raw.layout) {
        const { grilles: _previousGrilles, ...bay } = raw;
        void _previousGrilles;
        return { ...bay, type: "bay_bow", ...colours, glazing: glazingFor(raw), ...grillesOf(draft), accessories: bayAccessories } as QuoteLineInput;
      }
      return { ...spec, lites: Array.isArray(raw.lites) ? raw.lites.map((lite) => applyToWindow(lite, false)) : raw.lites };
    }
    case "patio_sliding":
      return {
        ...spec,
        ...colours,
        glazing: slidingGlazing(draft),
        accessories: [...withoutDraftAccessories(raw.accessories), ...doorAccessories(draft, catalog)],
      };
    case "patio_lite":
      return {
        ...spec,
        ...colours,
        glazing: glazingOf({ ...draft, tempered: 0 }),
        accessories: [...withoutDraftAccessories(raw.accessories), ...doorAccessories(draft, catalog)],
      };
    case "patio_swing":
      return {
        ...spec,
        ...colours,
        glazing: { loe180: draft.loe180, i89: draft.i89, gas: draft.gas, triple: draft.triple },
        accessories: [...withoutDraftAccessories(raw.accessories), ...doorAccessories(draft, catalog)],
      };
    default:
      return spec;
  }
}

/** A saved favourite: every draft option except the measured size and quantity. */
export type FavouriteOptions = Omit<Draft, "width" | "height" | "qty">;

export const LINE_TYPES: QuoteLineType[] = ["unit", "window", "combination", "patio_sliding", "patio_swing", "patio_lite", "bay_bow"];

export function favouriteFromDraft(draft: Draft): FavouriteOptions {
  const { width: _width, height: _height, qty: _qty, ...options } = draft;
  return options;
}

/** Never taken from a favourite: they belong to the one opening they were ordered for. */
const OWN_FIELDS: Array<keyof Draft> = ["width", "height", "qty", "unit_steel", "assembled", "kept", "brickmould_extra"];

/** Overlay a saved favourite on the draft, ignoring unknown or mistyped keys. */
export function applyFavourite(current: Draft, payload: unknown, catalog: QuoteCatalog | null): Draft {
  const saved = recordValue(payload);
  // A favourite from before these were options sets a plain 1" brickmould and wood jamb.
  const next: Draft = { ...current, brickmould_name: "", brickmould_extra: {}, pvc_jamb: "" };
  const template = emptyDraft();
  (Object.keys(template) as Array<keyof Draft>).forEach((key) => {
    if (OWN_FIELDS.includes(key) || !(key in saved)) return;
    if (key === "other_trim" && !Array.isArray(saved[key])) return;
    const value = saved[key];
    const expected = typeof template[key];
    if (key === "lite_count" || key === "jamb_custom") {
      if (value === "" || (typeof value === "number" && Number.isFinite(value))) (next as Record<string, unknown>)[key] = value as NumericInputValue;
      return;
    }
    if (key === "layout") {
      // A saved layout keeps its divisions as shares, so it fits the current size.
      if (value && typeof value === "object") next.layout = value as LayoutNode;
      return;
    }
    if (typeof value === expected) (next as Record<string, unknown>)[key] = value;
  });
  if (!LINE_TYPES.includes(next.type)) next.type = current.type;
  if (next.type !== current.type) Object.assign(next, { unit_steel: "", assembled: true, kept: { line: {}, glazing: {} } });
  if (catalog && !catalog.styles.some((style) => style.code === next.style)) next.style = current.style;
  if (next.jamb_depth !== CUSTOM_JAMB && catalog?.wood_jamb && !jambDepthOptions(catalog, isPatio(next.type) ? "patio" : "window").some((depth) => depth.name === next.jamb_depth)) next.jamb_depth = current.jamb_depth;
  return next;
}

/** Switching product keeps colour, glass and trim; the shape starts from that product's default. */
export function switchProduct(current: Draft, type: QuoteLineType, catalog: QuoteCatalog | null): Draft {
  if (type === current.type) return current;
  // What an imported order recorded belongs to the product it was ordered for.
  const next: Draft = { ...current, type, preset: "", unit_steel: "", assembled: true, kept: { line: {}, glazing: {} } };
  if (isPatio(type)) Object.assign(next, { brickmould_name: "", brickmould_extra: {}, pvc_jamb: "" });
  const wasBay = current.type === "bay_bow";
  const wasDoor = isPatio(current.type);
  // Patio doors and windows each start from their own standard jamb depth.
  if (isPatio(type) && !wasDoor && current.jamb_depth === defaultJamb(catalog, "window")) next.jamb_depth = defaultJamb(catalog, "patio");
  if (!isPatio(type) && wasDoor && current.jamb_depth === defaultJamb(catalog, "patio")) next.jamb_depth = defaultJamb(catalog, "window");
  if (type === "bay_bow") {
    Object.assign(next, { layout: JSON.parse(JSON.stringify(DEFAULT_BAY.layout)), width: DEFAULT_BAY.width, height: DEFAULT_BAY.height, preset: DEFAULT_BAY.id, bay_style: "bay", head_seat: headSeatFor(DEFAULT_BAY.width, catalog?.baybow.head_seat_sizes || []) });
  } else if (type === "unit" && (wasBay || wasDoor)) {
    Object.assign(next, { layout: DEFAULT_LAYOUT, width: 30, height: 60 });
  } else if (type === "patio_swing") {
    Object.assign(next, { width: current.swing_kind === "double" ? 60 : 34, height: 80, gas: "argon" });
  } else if (type === "patio_sliding") {
    Object.assign(next, { sliding_custom: false, operation: current.sliding_ft >= 10 ? "OXXO" : current.operation === "OX" ? "OX" : "XO", gas: current.triple ? current.gas : "argon" });
  } else if ((type === "window" || type === "combination") && (wasBay || wasDoor)) {
    Object.assign(next, { width: 30, height: 60 });
  }
  return next;
}

export function isPatio(type: QuoteLineType) {
  return type === "patio_sliding" || type === "patio_swing" || type === "patio_lite";
}
