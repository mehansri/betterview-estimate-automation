/**
 * House packages: what Better View quotes in each collection, and why.
 *
 * The packages come from the engine config (`house_packages`, served with the
 * catalog). A package sets a line's series, glass and trim: the 1" brickmould
 * that fits the frame (EP326 on patio doors) and a primed wood jamb at the
 * standard depth when the line has none. Colour, size, grilles, and the glass
 * that belongs to the opening (tempered, frosted / tinted, laminated) stay as
 * they are, and a jamb depth someone measured is kept.
 */
import type { HousePackage, PackageGlazing, QuoteCatalog, QuoteLineInput } from "@/lib/api";
import { frameSeries } from "@/lib/arches";
import { brickmouldFor, CLASSIC_BRICKMOULD, defaultJamb, HERITAGE_BRICKMOULD, jambAccessory, type JambProduct } from "@/lib/productOptions";
import { isSplit, type LayoutNode, OPERATION_LABELS, seriesOfStyle, SERIES_SHORT_LABELS, STYLE_OPERATIONS, type WindowOperation } from "@/lib/windowLayout";

export const PATIO_BRICKMOULD_NAME = "Brickmould EP326 installed";
const ONE_INCH = [CLASSIC_BRICKMOULD, HERITAGE_BRICKMOULD];
const PATIO_TYPES = ["patio_sliding", "patio_swing", "patio_lite"];
/** Glass that belongs to the opening, not the package: kept on every line. */
const OPENING_GLASS = ["tempered", "frost_tint", "tint", "tint_one_sash", "laminated", "blinds"] as const;

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value && typeof value === "object" && !Array.isArray(value) ? value as Rec : {});

export function isPatioType(type: unknown): boolean {
  return PATIO_TYPES.includes(String(type || ""));
}

/** The style the same operation has in another series ("WC-125" → "HC-426"), or null when that series doesn't make it. */
export function styleInSeries(code: string, series: string, catalog: QuoteCatalog | null | undefined): string | null {
  const op = STYLE_OPERATIONS[String(code || "").toUpperCase()];
  if (!op) return null;
  const target = catalog?.layout?.series.find((item) => item.id === series);
  return target?.styles[op] || null;
}

/** The operations a layout uses, each once. */
export function layoutOperations(node: LayoutNode | null | undefined): WindowOperation[] {
  const found = new Set<WindowOperation>();
  const walk = (item: LayoutNode | null | undefined) => {
    if (!item) return;
    if (isSplit(item)) item.children.forEach(walk);
    else if (item.op) found.add(item.op);
  };
  walk(node);
  return Array.from(found);
}

/** Why a layout can't move to a series ("Heritage Maximum makes no single sliders"), or null when it can. */
export function seriesProblem(layout: LayoutNode | null | undefined, series: string, catalog: QuoteCatalog | null | undefined): string | null {
  const target = catalog?.layout?.series.find((item) => item.id === series);
  if (!target) return null;
  const missing = layoutOperations(layout).filter((op) => !target.operations.includes(op));
  if (!missing.length) return null;
  return `${SERIES_SHORT_LABELS[series] || target.label} makes no ${missing.map((op) => OPERATION_LABELS[op].toLowerCase()).join(" or ")} windows`;
}

/** The package's glass on top of the line's own, keeping what belongs to the opening. */
export function packageGlazing(current: unknown, glass: PackageGlazing, patio = false): Rec {
  const own = rec(current);
  const kept: Rec = {};
  for (const key of OPENING_GLASS) if (own[key] !== undefined && own[key] !== false && own[key] !== 0 && own[key] !== "") kept[key] = own[key];
  if (!patio) delete kept.blinds; // blinds are a sliding door option
  if (glass.triple) delete kept.blinds; // and double pane only
  return { ...kept, loe180: glass.loe180, i89: glass.i89, triple: glass.triple, gas: glass.gas };
}

/** Section-level glass overrides take the package glass too, keeping their own opening glass. */
function reglazeLayout(node: LayoutNode, glass: PackageGlazing): LayoutNode {
  if (isSplit(node)) return { ...node, children: node.children.map((child) => reglazeLayout(child, glass)) };
  return node.glazing ? { ...node, glazing: packageGlazing(node.glazing, glass) } : node;
}

/** Sections pinned to a style (a lift-out, an imported line) move to the series' style for that operation. */
function restyleLayout(node: LayoutNode, series: string, catalog: QuoteCatalog | null | undefined): LayoutNode | null {
  if (isSplit(node)) {
    const children = node.children.map((child) => restyleLayout(child, series, catalog));
    return children.some((child) => child === null) ? null : { ...node, children: children as LayoutNode[] };
  }
  if (node.shape) return node; // arches are made in one product whatever the collection
  if (!node.style || seriesOfStyle(node.style) === series) return node;
  const target = catalog?.layout?.series.find((item) => item.id === series);
  if (!target?.styles[node.op]) return null;
  const { style: _style, ...rest } = node;
  void _style;
  return rest;
}

/** A window's trim under a package: the frame's 1" brickmould and a primed jamb (the measured depth is kept). */
function windowTrim(accessories: unknown, series: string, catalog: QuoteCatalog | null | undefined, product: JambProduct = "window"): Rec[] {
  const list = (Array.isArray(accessories) ? accessories : []).map(rec);
  const others = list.filter((item) => item.kind !== "brickmould" && item.kind !== "wood_jamb");
  const brickmould = list.find((item) => item.kind === "brickmould");
  const jamb = list.find((item) => item.kind === "wood_jamb");
  const fits = brickmouldFor(catalog, series);
  // A wider or custom brickmould someone picked stays; the 1" profiles follow the frame.
  const nextBrickmould = brickmould && !ONE_INCH.includes(String(brickmould.name)) ? brickmould : fits ? { kind: "brickmould", name: fits } : null;
  // A vinyl jamb takes the wood one's place.
  const nextJamb = list.some((item) => item.kind === "pvc_jamb") ? null : jamb ? { ...jamb, finish: jamb.finish === "unfinished" ? "unfinished" : "primed" } : jambAccessory({ wood_jamb: true, jamb_depth: defaultJamb(catalog, product), jamb_custom: "", jamb_primed: true }, catalog, product);
  return [...(nextBrickmould ? [nextBrickmould] : []), ...others, ...(nextJamb ? [nextJamb] : [])];
}

function doorTrim(accessories: unknown, catalog: QuoteCatalog | null | undefined): Rec[] {
  const list = (Array.isArray(accessories) ? accessories : []).map(rec);
  const others = list.filter((item) => item.kind !== "brickmould" && item.kind !== "wood_jamb");
  const jamb = list.find((item) => item.kind === "wood_jamb")
    || jambAccessory({ wood_jamb: true, jamb_depth: defaultJamb(catalog, "patio"), jamb_custom: "", jamb_primed: true }, catalog, "patio");
  return [{ kind: "brickmould", name: PATIO_BRICKMOULD_NAME }, ...others, ...(jamb ? [jamb] : [])];
}

export type PackageResult = { spec: QuoteLineInput; skipped?: undefined } | { spec?: undefined; skipped: string };

/** One saved line under a package. Lines the package's series can't make are skipped with the reason. */
export function applyPackageToSpec(spec: QuoteLineInput, pkg: HousePackage, catalog: QuoteCatalog | null | undefined): PackageResult {
  const raw = rec(spec);
  switch (spec.type) {
    case "unit":
    case "bay_bow": {
      if (spec.type === "bay_bow" && !raw.layout) return { skipped: "an older bay saved lite by lite; open it to change the series" };
      const layout = raw.layout as LayoutNode | undefined;
      const problem = seriesProblem(layout, pkg.series, catalog);
      if (problem) return { skipped: problem };
      const restyled = layout ? restyleLayout(layout, pkg.series, catalog) : layout;
      if (layout && !restyled) return { skipped: `a section's style isn't made in ${SERIES_SHORT_LABELS[pkg.series] || pkg.series}` };
      const next: Rec = {
        ...raw,
        series: pkg.series,
        glazing: packageGlazing(raw.glazing, pkg.glazing),
        ...(restyled ? { layout: reglazeLayout(restyled, pkg.glazing) } : {}),
      };
      // A bay's trim is its own (head & seat, welded brickmould or jamb); a unit takes the house trim.
      if (spec.type === "unit") next.accessories = windowTrim(raw.accessories, frameSeries(layout, pkg.series), catalog);
      return { spec: next as unknown as QuoteLineInput };
    }
    case "window": {
      const style = raw.shape ? String(raw.style) : styleInSeries(String(raw.style || ""), pkg.series, catalog);
      if (!style) return { skipped: `${raw.style} has no ${SERIES_SHORT_LABELS[pkg.series] || pkg.series} equivalent` };
      return { spec: { ...raw, style, glazing: packageGlazing(raw.glazing, pkg.glazing), accessories: windowTrim(raw.accessories, seriesOfStyle(style), catalog) } as unknown as QuoteLineInput };
    }
    case "combination": {
      const lites = (Array.isArray(raw.lites) ? raw.lites : []).map(rec);
      const moved = lites.map((lite) => ({ lite, style: styleInSeries(String(lite.style || ""), pkg.series, catalog) }));
      const missing = moved.find((item) => !item.style);
      if (missing) return { skipped: `${missing.lite.style} has no ${SERIES_SHORT_LABELS[pkg.series] || pkg.series} equivalent` };
      return {
        spec: {
          ...raw,
          lites: moved.map(({ lite, style }) => ({ ...lite, style, glazing: packageGlazing(lite.glazing, pkg.glazing) })),
          accessories: windowTrim(raw.accessories, pkg.series, catalog),
        } as unknown as QuoteLineInput,
      };
    }
    case "patio_sliding":
      return { spec: { ...raw, glazing: packageGlazing(raw.glazing, pkg.door_glazing, true), assembled: true, kick_lock: true, accessories: doorTrim(raw.accessories, catalog) } as unknown as QuoteLineInput };
    case "patio_lite":
      return { spec: { ...raw, glazing: packageGlazing(raw.glazing, pkg.door_glazing), accessories: doorTrim(raw.accessories, catalog) } as unknown as QuoteLineInput };
    case "patio_swing":
      return { skipped: "swing doors aren't part of the house packages" };
    default:
      return { skipped: "this product isn't part of the house packages" };
  }
}

/** The draft fields a package sets on the line being built. */
export type PackageDraftFields = {
  type: string;
  style: string;
  unit_series: string;
  layout: LayoutNode;
  loe180: boolean;
  i89: boolean;
  triple: boolean;
  gas: string;
  tri_pane_lami: boolean;
  coating: string;
  blinds: boolean;
  brickmould: boolean;
  wood_jamb: boolean;
  jamb_depth: string;
  jamb_primed: boolean;
  kick_lock: boolean;
  brickmould_name?: string;
  pvc_jamb?: string;
  assembled?: boolean;
};

/** The draft under a package, or why the package can't be used on it. */
export function packageDraftPatch<T extends PackageDraftFields>(draft: T, pkg: HousePackage, catalog: QuoteCatalog | null | undefined): { patch: Partial<T>; problem?: undefined } | { patch?: undefined; problem: string } {
  const patio = isPatioType(draft.type);
  if (draft.type === "patio_swing") return { problem: "Swing doors aren't part of the house packages." };
  const glass = patio ? pkg.door_glazing : pkg.glazing;
  const patch: Partial<PackageDraftFields> = {
    loe180: glass.loe180,
    i89: glass.i89,
    triple: glass.triple,
    gas: glass.gas,
    tri_pane_lami: false,
    coating: "",
    brickmould: true,
    // A wider brickmould someone picked stays; the 1" profiles follow the frame.
    ...(ONE_INCH.includes(String(draft.brickmould_name)) ? { brickmould_name: "" } : {}),
    wood_jamb: !draft.pvc_jamb,
    jamb_primed: true,
    // A depth someone measured stays; a line with no jamb gets the standard one.
    jamb_depth: draft.wood_jamb ? draft.jamb_depth : defaultJamb(catalog, patio ? "patio" : "window"),
  };
  if (patio) {
    if (glass.triple) patch.blinds = false;
    if (draft.type === "patio_sliding") Object.assign(patch, { kick_lock: true, assembled: true });
  } else if (draft.type === "unit" || draft.type === "bay_bow") {
    const problem = seriesProblem(draft.layout, pkg.series, catalog);
    if (problem) return { problem: `${problem}; pick another layout or another package.` };
    patch.unit_series = pkg.series;
  } else {
    const style = styleInSeries(draft.style, pkg.series, catalog);
    if (!style) return { problem: `${draft.style} has no ${SERIES_SHORT_LABELS[pkg.series] || pkg.series} equivalent.` };
    patch.style = style;
  }
  return { patch: patch as Partial<T> };
}

/** Whether the line being built is already on a package (series and glass). */
export function draftMatchesPackage(draft: PackageDraftFields, pkg: HousePackage): boolean {
  const patio = isPatioType(draft.type);
  const glass = patio ? pkg.door_glazing : pkg.glazing;
  const series = draft.type === "unit" || draft.type === "bay_bow" ? draft.unit_series : seriesOfStyle(draft.style);
  return (patio || series === pkg.series)
    && draft.loe180 === glass.loe180 && draft.i89 === glass.i89 && draft.triple === glass.triple
    && (glass.triple ? true : draft.gas === glass.gas) && !draft.tri_pane_lami
    && draft.brickmould && (draft.wood_jamb || Boolean(draft.pvc_jamb));
}

const STAR = { most_efficient: "Most Efficient", qualified: "Qualified" } as const;

/** Customers hear "the factory", never the maker or its order system; reps keep the exact words. */
export const forCustomer = (text: string) => text
  .replace(/Cantor refuses/g, "the factory won't make")
  .replace(/\b(?:Window City|Cantor)\b/g, "the factory");

/** The package's ENERGY STAR level across its styles: Most Efficient only when every style is, none if one isn't. */
export function packageStar(pkg: HousePackage): "most_efficient" | "qualified" | null {
  const stars = (["casement", "awning", "fixed"] as const).map((op) => pkg.energy[op]).filter(Boolean).map((rating) => rating!.energy_star);
  if (!stars.length || stars.some((star) => !star)) return null;
  return stars.every((star) => star === "most_efficient") ? "most_efficient" : "qualified";
}

/** "Casement ER 43 · Awning ER 43 · Fixed ER 48 — ENERGY STAR Most Efficient" */
export function packageEnergyLine(pkg: HousePackage): string {
  const parts = (["casement", "awning", "fixed"] as const)
    .map((op) => ({ op, rating: pkg.energy[op] }))
    .filter((item) => item.rating);
  if (!parts.length) return "";
  const stars = Array.from(new Set(parts.map((item) => item.rating?.energy_star ?? null)));
  const ratings = parts.map(({ op, rating }) => `${OPERATION_LABELS[op]} ER ${rating?.er} (U ${rating?.u_ip})`).join(" · ");
  if (stars.length === 1) {
    const only = stars[0];
    return `${ratings} — ${only ? `ENERGY STAR ${STAR[only]}` : "not ENERGY STAR"}`;
  }
  const by = parts.map(({ op, rating }) => `${OPERATION_LABELS[op].toLowerCase()} ${rating?.energy_star ? STAR[rating.energy_star] : "not rated"}`).join(", ");
  return `${ratings} — ENERGY STAR: ${by}`;
}
