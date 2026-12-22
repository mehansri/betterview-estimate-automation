import type {
  DoorCatalog,
  DoorOpeningSpec,
  QuoteCatalog,
  QuoteLineInput,
  WindowDetails,
} from "@/lib/api";
import { GLASS_COATINGS, GLASS_TINTS, PRIMED_MAX_IN, type JambProduct } from "@/lib/productOptions";
import { lockSummary, selectionSummary } from "@/lib/doorPipeline";
import { fmt, LayoutNode, layoutSummary, ResolvedSection, sectionLabel, SERIES_LABELS, tryResolveLayout } from "@/lib/windowLayout";

/** 5.5 -> "5 1/2", 4.75 -> "4 3/4" (sixteenths); mirrors descriptions.py _fraction. */
function fraction(value: number) {
  let whole = Math.floor(value);
  let sixteenths = Math.round((value - whole) * 16);
  if (sixteenths === 16) {
    whole += 1;
    sixteenths = 0;
  }
  if (!sixteenths) return String(whole);
  let num = sixteenths;
  let den = 16;
  while (num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return whole ? `${whole} ${num}/${den}` : `${num}/${den}`;
}

/**
 * Customer text for an accessory; wood jambs read '5 1/2" primed wood jamb', or
 * 'unfinished' past the product's priming limit (mirrors quote.py wood_jamb_finish).
 */
export function accessoryText(item: Record<string, unknown>, product: JambProduct = "window") {
  const name = text(item.name);
  if (item.kind === "wood_jamb") {
    let depth = item.depth_in != null ? Number(item.depth_in) : NaN;
    let size = "";
    if (Number.isFinite(depth)) size = `${fraction(depth)}"`;
    else {
      const match = name.match(/^([\d/ ]+)"/);
      size = match ? `${match[1].trim()}"` : "";
      const parts = size.replace('"', "").trim().split(/\s+/);
      depth = parts.reduce((sum, part) => sum + (part.includes("/") ? Number(part.split("/")[0]) / Number(part.split("/")[1]) : Number(part)), 0);
    }
    const primed = text(item.finish || "primed").toLowerCase() === "primed" && Number.isFinite(depth) && depth > 0 && depth <= PRIMED_MAX_IN[product] + 1e-6;
    return `${size} ${primed ? "primed" : "unfinished"} wood jamb`.trim();
  }
  return name || pretty(item.kind);
}

function colourText(specs: Array<Record<string, unknown>>) {
  const exterior = join(specs.map((item) => text(item.colour_ext || item.color)));
  const interior = join(specs.map((item) => text(item.colour_int)).filter((colour) => colour && colour.toLocaleLowerCase() !== "white"));
  return [exterior ? `Exterior colour: ${exterior}` : "", interior ? `Interior colour: ${interior}` : ""];
}

function text(value: unknown) {
  return value == null ? "" : String(value).trim();
}

function pretty(value: unknown) {
  return text(value).replace(/_/g, " ");
}

function join(parts: unknown[]) {
  const seen = new Set<string>();
  return parts
    .map(text)
    .filter((part) => {
      const key = part.toLocaleLowerCase();
      if (!part || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(" - ");
}

export function descriptionWithProductDetails(custom: string | undefined, generated: string) {
  const prefix = text(custom);
  if (!prefix || !generated || prefix.toLocaleLowerCase().includes(generated.toLocaleLowerCase())) {
    return prefix || generated;
  }
  return join([prefix, generated]);
}

function size(spec: Record<string, unknown>) {
  const width = spec.width;
  const height = spec.height;
  if (width == null && height == null) return "";
  if (width == null) return `${height} in high`;
  if (height == null) return `${width} in wide`;
  return `${width} x ${height} in`;
}

function windowOptions(spec: Record<string, unknown>) {
  const glazing = spec.glazing && typeof spec.glazing === "object"
    ? spec.glazing as Record<string, unknown>
    : {};
  const options: string[] = [];
  for (const [key, label] of [
    ["loe180", "LoE 180"],
    ["i89", "i89"],
    ["triple", "Triple pane"],
    ["tri_pane_lami", "Tri-pane laminated"],
    ["laminated", "Laminated glass"],
    ["blinds", "Blinds between the glass"],
    ["frost_tint", "Frost / tint"],
  ] as const) {
    if (glazing[key]) options.push(glassLabel(glazing, key, label));
  }
  const tempered = temperedText(glazing.tempered);
  // Patio door glass is tempered as standard and never carries the option.
  if (tempered && !text(spec.type).startsWith("patio_")) options.push(tempered);
  if (Number(glazing.thickness_mm) && !text(spec.type).startsWith("patio_")) options.push(`${Number(glazing.thickness_mm)} mm glass`);
  if (glazing.gas) options.push(`${pretty(glazing.gas)} gas`);
  const product: JambProduct = PATIO_TYPES.includes(text(spec.type)) ? "patio" : "window";
  for (const accessory of Array.isArray(spec.accessories) ? spec.accessories : []) {
    if (accessory && typeof accessory === "object") {
      const name = accessoryText(accessory as Record<string, unknown>, product);
      if (name) options.push(name);
    }
  }
  const grille = unitGrilleText(spec);
  if (grille) options.push(grille);
  for (const [key, label] of PAINT_LABELS) if (spec[key]) options.push(label);
  if (spec.kick_lock) options.push("Kick lock");
  if (spec.security_bar) options.push("Security bar");
  const handle = text(spec.handle);
  if (handle) options.push(`${handle.charAt(0).toUpperCase()}${handle.slice(1)} handle`);
  return options;
}

const PATIO_TYPES = ["patio_sliding", "patio_swing", "patio_lite"];
/** Window City's custom paint -- mirrors services/descriptions.py PAINT_LABELS. */
const PAINT_LABELS = [
  ["custom_paint_exterior", "Custom painted exterior"],
  ["custom_paint_interior", "Custom painted interior"],
  ["custom_paint_brickmould", "Painted brickmould"],
] as const;

/** Names the coating or tint ordered when the glazing records it -- mirrors services/descriptions.py _glass_label. */
function glassLabel(glazing: Record<string, unknown>, key: string, label: string): string {
  if (key === "loe180") return GLASS_COATINGS[text(glazing.coating).toLowerCase()] || label;
  if (key === "frost_tint") {
    const name = GLASS_TINTS[text(glazing.tint).toLowerCase()] || label;
    return glazing.tint_one_sash ? `${name} on one sash` : name;
  }
  return label;
}

/** "Tempered glass (both sides)" -- mirrors services/descriptions.py tempered_text. */
export function temperedText(value: unknown): string {
  return ({ "1": "Tempered glass (one side)", "2": "Tempered glass (both sides)", "3": "Tempered glass (all three panes)" } as Record<string, string>)[text(value)] || "";
}

/** A section's own tempered glass, "" when it is the same as the whole unit's. */
function sectionTempered(node: { glazing?: Record<string, unknown> }, spec: Record<string, unknown>): string {
  const whole = (spec.glazing as Record<string, unknown> | undefined)?.tempered;
  const own = node.glazing?.tempered;
  return text(own) === text(whole) ? "" : temperedText(own);
}

const GRILLE_STYLE_LABELS: Record<string, string> = {
  colonial: "Colonial", georgian: "Georgian", pencil: "Pencil",
  sdl: "Simulated divided lite", "sdl classic": "Simulated divided lite", "sdl heritage": "Simulated divided lite",
  prairie: "Prairie",
};

/** "Colonial grilles 2 x 2, black" -- mirrors services/descriptions.py grille_text. A sliding door's are a pattern: "Prairie grilles". */
export function grilleText(grilles: unknown): string {
  if (!grilles || typeof grilles !== "object") return "";
  const value = grilles as Record<string, unknown>;
  if (!value.squares) {
    if (String(value.style || "").toLowerCase() !== "prairie") return "";
    return `Prairie grilles${value.non_standard ? " (non-standard pattern)" : ""}`;
  }
  const label = GRILLE_STYLE_LABELS[String(value.style || "colonial").toLowerCase()] || "Colonial";
  const grid = value.across && value.down ? `${value.across} x ${value.down}` : String(value.grid || `${value.squares} squares`);
  return `${label} grilles ${grid}, ${String(value.colour || "white").toLowerCase()}`;
}

/** The grilles each section of a layout has of its own, in order. */
export function sectionGrilles(node: unknown): Array<Record<string, unknown>> {
  if (!node || typeof node !== "object") return [];
  const value = node as { grilles?: Record<string, unknown>; children?: unknown[] };
  return [...(value.grilles && value.grilles.squares ? [value.grilles] : []), ...(value.children || []).flatMap(sectionGrilles)];
}

/** "Colonial grilles 2 x 4 | 4 x 4 | 2 x 4, white" when sections have their own -- mirrors descriptions.py unit_grille_text. */
export function unitGrilleText(spec: Record<string, unknown>): string {
  const texts = sectionGrilles(spec.layout).map(grilleText);
  if (!texts.length) return grilleText(spec.grilles);
  const parts = texts.map((item) => {
    const [head, tail] = item.split(" grilles ");
    const comma = tail.lastIndexOf(", ");
    return { head, grid: tail.slice(0, comma), colour: tail.slice(comma + 2) };
  });
  if (parts.some((part) => part.head !== parts[0].head || part.colour !== parts[0].colour)) return `Grilles by section: ${texts.join(" | ")}`;
  return `${parts[0].head} grilles ${parts.map((part) => part.grid).join(" | ")}, ${parts[0].colour}`;
}

/** "Fixed 60 x 20 tempered glass (both sides), Casement 30 x 40" */
function sectionList(sections: ResolvedSection[], spec: Record<string, unknown>): string {
  return sections.map((section) => {
    const tempered = sectionTempered(section.node, spec).toLocaleLowerCase();
    return `${sectionLabel(section.node)} ${fmt(section.width)} x ${fmt(section.height)}${tempered ? ` ${tempered}` : ""}`
      + (section.node.vent_latches ? " with vent latches" : "");
  }).join(", ");
}

/** Mirrors services/descriptions.py unit_description (the estimate compares both). */
function unitParts(spec: Record<string, unknown>): string[] {
  const label = SERIES_LABELS[text(spec.series) || "classic"] || "Window";
  const { resolved } = tryResolveLayout(spec.layout as LayoutNode | undefined, spec.width, spec.height);
  if (!resolved) return [`${label} window`, size(spec)];
  if (resolved.sections.length === 1) {
    const only = resolved.sections[0].node;
    return [`${only.shape ? SERIES_LABELS.heritage : label} ${sectionLabel(only).toLocaleLowerCase()} window`, size(spec), sectionTempered(only, spec),
      only.vent_latches ? "Vent latches" : ""];
  }
  return [
    `${label} ${resolved.sections.length}-section window unit`,
    size(spec),
    layoutSummary(resolved),
    `Sections: ${sectionList(resolved.sections, spec)}`,
  ];
}

function windowStyle(style: unknown) {
  return text(style);
}

/** Mirrors services/descriptions.py bay_description. */
function bayParts(spec: Record<string, unknown>): string[] {
  const label = SERIES_LABELS[text(spec.series) || "classic"] || "Window";
  const kind = text(spec.style).toLocaleLowerCase() === "bow" ? "bow" : "bay";
  const { resolved } = tryResolveLayout(spec.layout as LayoutNode | undefined, spec.width, spec.height);
  if (!resolved) return [`${kind === "bow" ? "Bow" : "Bay"} window`, size(spec)];
  return [
    `${label} ${kind} window, ${resolved.sections.length} lites`,
    size(spec),
    `Lites: ${sectionList(resolved.sections, spec)}`,
    ...bayTrim(spec),
  ];
}

/** Mirrors services/descriptions.py _bay_trim: how the bay is finished and held together. */
function bayTrim(spec: Record<string, unknown>): string[] {
  const headSeat = text(spec.head_seat);
  const parts = headSeat
    ? [`Head & seat: ${headSeat}${spec.insulated ? " (insulated)" : ""}`]
    : spec.welded_brickmould_lites
      ? ["Welded brickmould"]
      : [spec.assembled ? "Assembled, no head & seat" : "Not assembled"];
  if (spec.steel === true) parts.push("Steel in the joints");
  return parts;
}

/** "Left hinge" for a single casement; "Lite 2 right hinge" inside a combination. */
function handingNotes(details: WindowDetails | null | undefined, combination: boolean) {
  const sections = Array.isArray(details?.sections) ? details.sections : [];
  return sections.flatMap((section, index) => {
    if (!section || (section.handing !== "left" && section.handing !== "right")) return [];
    const kind = section.operation === "casement" ? "hinge" : section.operation === "single_slider" ? "hand" : "";
    if (!kind) return [];
    const side = `${section.handing === "left" ? "Left" : "Right"} ${kind}`;
    return [combination ? `Lite ${index + 1} ${side.toLocaleLowerCase()}` : side];
  });
}

export function describeWindowSpec(spec: QuoteLineInput, catalog?: QuoteCatalog | null, details?: WindowDetails | null) {
  const value = spec as Record<string, unknown>;
  const nestedLites = (Array.isArray(value.lites) ? value.lites : []).filter((lite): lite is Record<string, unknown> => Boolean(lite && typeof lite === "object"));
  const allSpecs = [value, ...nestedLites];
  const common = [...colourText(allSpecs), ...allSpecs.flatMap(windowOptions)];
  // Appended last so the server's generated description (which has no
  // handing) stays a substring and is not repeated.
  const extras = handingNotes(details, value.type === "combination");
  const described = describeByType(value, nestedLites, common);
  return extras.length ? join([described, ...extras]) : described;
}

function describeByType(value: Record<string, unknown>, nestedLites: Record<string, unknown>[], common: string[]) {
  switch (value.type) {
    case "unit":
      return join([...unitParts(value), ...common]);
    case "window":
      return join([windowStyle(value.style) || "Window", size(value), ...common]);
    case "patio_sliding": {
      const transom = Number(value.transom_height) > 0 ? `Transom above, ${fmt(Number(value.transom_height))} in high` : "";
      return join(["Sliding patio door", value.nominal_ft != null ? `${value.nominal_ft} ft` : size(value), text(value.operation).toUpperCase(), transom, ...common]);
    }
    case "patio_lite":
      return join([`Patio door ${text(value.kind).toLowerCase() === "transom" ? "transom" : "sidelite"}`, size(value), ...common]);
    case "patio_swing":
      return join([`${pretty(value.kind) || "Swing"} patio door`, size(value), ...common]);
    case "combination": {
      const lites = nestedLites;
      return join([
        "Combination window assembly",
        lites.length ? `Styles: ${join(lites.map((lite) => windowStyle(lite.style)))}` : "",
        lites[0] ? size(lites[0]) : "",
        ...common,
      ]);
    }
    case "bay_bow": {
      if (value.layout) return join([...bayParts(value), ...common]);
      const lites = nestedLites;
      return join([
        "Bay / bow window assembly",
        lites.length ? `${lites.length} lites` : "",
        lites.length ? `Styles: ${join(lites.map((lite) => windowStyle(lite.style)))}` : "",
        value.head_seat,
        ...common,
      ]);
    }
    default:
      return join([pretty(value.type) || "Window", size(value), ...common]);
  }
}

const OPENING_TYPE_LABELS: Record<DoorOpeningSpec["opening_type"], string> = {
  single_door: "Single door",
  single_1_sidelite: "Single + 1 sidelite",
  single_2_sidelites: "Single + 2 sidelites",
  double_door: "Double door",
  double_2_sidelites: "Double + 2 sidelites",
};

function doorPart(part: Record<string, unknown> | undefined) {
  if (!part) return "";
  const design = part.design ? `design: ${text(part.design)}` : "";
  return join([part.panel || part.series, part.glass, design, part.glass_size, part.height]);
}

function doorFinish(spec: DoorOpeningSpec, catalog?: DoorCatalog | null) {
  const material = catalog?.materials.find((item) => item.key === spec.material);
  const finish = material?.finishes.find((item) => item.key === spec.finish);
  return finish?.label || pretty(spec.finish);
}

export function describeDoorSpec(spec: DoorOpeningSpec, catalog?: DoorCatalog | null) {
  if (spec.pipeline && catalog?.pipeline) {
    const pipe = spec.pipeline;
    const lock = lockSummary(pipe);
    const design = pipe.glass.door.design ? `design: ${pipe.glass.door.design}` : "";
    return join([...selectionSummary(catalog.pipeline, pipe), design, lock]);
  }
  const value = spec as unknown as Record<string, unknown>;
  const details: unknown[] = [
    spec.material === "fiberglass" ? "Fiberglass" : "Steel",
    OPENING_TYPE_LABELS[spec.opening_type] || pretty(spec.opening_type),
    doorFinish(spec, catalog),
  ];
  const door = doorPart(value.door as Record<string, unknown> | undefined);
  if (door) details.push(`Door: ${door}`);
  const door2 = doorPart(value.door2 as Record<string, unknown> | undefined);
  if (door2) details.push(`Second door: ${door2}`);
  (Array.isArray(value.sidelites) ? value.sidelites : []).forEach((sidelite, index) => {
    if (sidelite && typeof sidelite === "object") {
      const part = doorPart(sidelite as Record<string, unknown>);
      if (part) details.push(`Sidelite ${index + 1}: ${part}`);
    }
  });
  const transom = value.transom as Record<string, unknown> | undefined;
  if (transom) details.push(join(["Transom", pretty(transom.shape), pretty(transom.glass), transom.tempered ? "Tempered" : ""]));
  const panelUpcharge = value.panel_upcharge as Record<string, unknown> | undefined;
  if (panelUpcharge) details.push(join(["Panel upcharge", panelUpcharge.panel, panelUpcharge.code]));
  (Array.isArray(value.pull_bars) ? value.pull_bars : []).forEach((pull) => {
    if (pull && typeof pull === "object") {
      const item = pull as Record<string, unknown>;
      details.push(join(["Pull bar", item.length_in ? `${item.length_in} in` : "", pretty(item.finish), pretty(item.shape), pretty(item.block)]));
    }
  });
  (Array.isArray(value.options) ? value.options : []).forEach((option) => {
    if (option && typeof option === "object") {
      const item = option as Record<string, unknown>;
      if (item.item) details.push(`Option: ${text(item.item)}${item.column ? ` (${text(item.column)})` : ""}`);
    }
  });
  return join(details);
}

export function describeDoorLine(
  spec: DoorOpeningSpec,
  catalog?: DoorCatalog | null,
  custom?: string,
) {
  return descriptionWithProductDetails(custom || text(spec.label), describeDoorSpec(spec, catalog));
}
