/**
 * Designing a door with the customer: the plain choices they make at the home visit (layout, style by look,
 * colour, glass, handle) and the Palma door those choices are, with the rep's defaults filled in.
 *
 * The customer's choices are kept as what they asked for (black paint, frosted half glass), not as Palma rows, so
 * changing the style later keeps their colour and glass and finds the same glass on the new door. buildSelection
 * turns them into the configurator's PipelineSelection, which prices and draws like any door built in /doors.
 *
 * The style groups, names and $ signs are the website door builder's (lib/doorLooks.data.json, copied by
 * utils/sync_door_looks.py). The defaults match the CRM's website-door import (Betterview-Crm
 * src/domain/built-door.ts): 4 5/8" frame, white inside as factory white (steel) or Bright White paint (fiberglass),
 * a white frame as Bright White paint, the first Palma glass size of the kind picked, a direct-set side glass.
 */
import looksData from "./doorLooks.data.json";
import {
  applyAstragalDefault,
  applyDefaultHandle,
  configurationOf,
  configurationOffered,
  directSetRanges,
  directSetSizeFor,
  doorOffers,
  type DoorMaterial,
  emptySelection,
  FRAME_HEIGHT_IN,
  frameAllowanceIn,
  frameDepths,
  type GlassFamilyMap,
  heightInches,
  materialOf,
  modelOf,
  normalizeSelection,
  pullBarLengths,
  type PipelineCatalog,
  type PipelineConfiguration,
  type PipelineGlassChoice,
  type PipelineHandle,
  type PipelineSelection,
  type PipelineSideliteChoice,
  sideliteModels,
  sideliteOffers,
  sideTypes,
} from "./doorPipeline";

export type DoorLook = { key: string; name: string; line: string };
export type DoorStyle = { key: string; material: DoorMaterial; model: string; pattern?: string; look: string; name: string; code: string; tiers: Record<string, number[]> };
export type GlassDesign = { key: string; name: string; group: string; privacy: number; sizes: string[] };

export const LOOKS = looksData.looks as DoorLook[];
export const STYLES = looksData.styles as DoorStyle[];
export const GLASS_DESIGNS = looksData.designs as GlassDesign[];

export const GLASS_KINDS = ["top", "half", "three-quarter", "full", "strip"] as const;
export type GlassKind = (typeof GLASS_KINDS)[number];
export const GLASS_KIND_LABELS: Record<GlassKind | "none", string> = {
  none: "No glass",
  top: "A small window at the top",
  half: "Half glass",
  "three-quarter": "3/4 glass",
  full: "Full glass",
  strip: "A tall narrow strip",
};
export type GlassPrivacy = "clear" | "textured" | "frosted";
export const PRIVACY_LABELS: Record<GlassPrivacy, { label: string; line: string }> = {
  clear: { label: "Clear", line: "See straight through; Low-E for energy" },
  textured: { label: "Textured", line: "Lets light in, blurs the view" },
  frosted: { label: "Frosted", line: "Soft white, the most privacy" },
};

/** What the customer picked. Everything is optional: the walkthrough fills it in step by step. */
export type WalkChoices = {
  height?: string;
  /** A configuration without a transom; `transom` adds the glass above. */
  layout?: string;
  transom?: boolean;
  /** Slab width, inches. */
  width?: number;
  /** Each sidelite's width, inches, when the opening was measured (else the catalog default is assumed). */
  sideliteWidth?: number;
  /** The old frame's outside width, inches, when the rep measured it. */
  openingWidth?: number;
  style?: string;
  outside?: { type: "white" | "painted" | "stained"; colour?: string };
  inside?: "white" | "match";
  frame?: "match" | "white" | "black";
  glass?: { kind: GlassKind | "none"; privacy: GlassPrivacy; design?: string };
  /** Glass in the sidelites and transom; unset follows the door glass. */
  sideGlass?: { privacy: GlassPrivacy; design?: string };
  hardware?: { type: "handleset"; row: string; model?: string; finish?: string } | { type: "pull_bar"; length: number; finish: string };
  hinge?: "left" | "right";
  /** The rep's corrections at the check: the parts the customer doesn't pick. */
  rep?: { frame_depth?: string; brickmould?: PipelineSelection["standard"]["brickmould"]; sill?: string; hinges?: PipelineSelection["standard"]["hinges"] };
};

const PLAIN_GLASS: Record<GlassPrivacy, [family: string, series: string]> = {
  clear: ["clear", "clear_lowe"],
  textured: ["obscure", "obscure"],
  frosted: ["sandblast", "sandblast"],
};
const TRANSOM_GLASS: Record<GlassPrivacy, string> = { clear: "clear_lowe_glass", textured: "sandblast_obscure_glass", frosted: "sandblast_obscure_glass" };
const DEFAULT_FRAME_DEPTH = "4.625";
const FLUSH_SIDELITE: Record<DoorMaterial, string> = { steel: "flush", fiberglass: "oak-flush" };
const DIRECT_SIDELITE = "direct-glazed-full-lite";

// ---------------------------------------------------------------- sizes

type ParsedSize = { w: number; h: number; n: number };

/** "22x36" -> 22 x 36, one lite; "07x64 (x2)" -> two lites. Same parse as the website builder data. */
export function parseGlassSize(size: string): ParsedSize | null {
  const match = size.match(/^(\d+(?:\.\d+)?)x(\d+(?:[.-]\d+(?:\/\d+)?)?)(?:\s*\(x(\d)\))?/);
  return match ? { w: Number(match[1]), h: Number(String(match[2]).split("-")[0]), n: Number(match[3] ?? 1) } : null;
}

/** The kind of glass a Palma size is, as the website builder names them; null for sizes it doesn't offer. */
export function glassKindOf(size: string): GlassKind | null {
  const parsed = parseGlassSize(size);
  if (!parsed) return null;
  const { w, h, n } = parsed;
  if (n !== 1) return null;
  if (w >= 18 && h >= 8 && h <= 17) return "top";
  if (w >= 18 && h >= 34 && h <= 38) return "half";
  if (w >= 18 && h >= 46 && h <= 50) return "three-quarter";
  if (w >= 18 && h >= 62) return "full";
  if (w <= 8 && h >= 60) return "strip";
  return null;
}

/** "2236" for 22 x 36: Trimlite's size code. */
export function sizeCode(size: string): string | null {
  const parsed = parseGlassSize(size);
  return parsed ? `${String(parsed.w).padStart(2, "0")}${String(parsed.h).padStart(2, "0")}` : null;
}

/**
 * A size the walkthrough can glaze whatever the customer picks: it comes clear (textured or frosted fall back to clear
 * where Palma doesn't make them). Sizes only made as a venting window, with blinds inside or as decorative glass
 * alone ("22x10 Camber", "Oval 3/4") are left to the full builder.
 */
function plainSize(families: GlassFamilyMap) {
  return Boolean(families.clear?.length);
}

/** Whole inches down to the nearest 1/8". */
export function floorEighth(value: number) {
  return Math.floor(value * 8 + 1e-6) / 8;
}

/** 15.5 -> 15-1/2" */
export function inches(value: number) {
  const whole = Math.floor(value + 1e-9);
  const eighths = Math.round((value - whole) * 8);
  if (!eighths) return `${whole}"`;
  const [num, den] = eighths % 4 === 0 ? [eighths / 4, 2] : eighths % 2 === 0 ? [eighths / 2, 4] : [eighths, 8];
  return `${whole ? `${whole}-` : ""}${num}/${den}"`;
}

// ---------------------------------------------------------------- opening

/** Configurations without a transom, in catalog order: the layouts the customer chooses between. */
export function baseLayouts(catalog: PipelineCatalog): PipelineConfiguration[] {
  return catalog.configurations.filter((item) => !item.transom);
}

/** The configuration a layout is with or without glass above (null when Palma has no transom version). */
export function configurationFor(catalog: PipelineCatalog, layout: string | undefined, transom: boolean | undefined): PipelineConfiguration | null {
  const base = catalog.configurations.find((item) => item.key === layout);
  if (!base) return null;
  if (!transom) return base;
  return catalog.configurations.find((item) => item.transom && item.doors === base.doors && item.sidelites === base.sidelites) || null;
}

/** Slab widths a customer chooses from: the standard widths and 42", where some door is made. */
export function walkWidths(catalog: PipelineCatalog): number[] {
  return catalog.widths.filter((width) => catalog.standard_widths.includes(width) || width === 42).sort((a, b) => a - b);
}

/** The narrowest and widest direct-set side glass Palma makes at this height (any material), or null. */
export function sideliteRange(catalog: PipelineCatalog, height: string): { low: number; high: number } | null {
  let low = Infinity;
  let high = -Infinity;
  for (const material of Object.values(catalog.materials)) {
    for (const model of material.sidelite_models.filter((item) => item.direct_glazed)) {
      const sizes = Object.keys(sideliteOffers(model, height).glazed?.glass || {});
      const ranges = directSetRanges(sizes);
      if (!ranges.length) continue;
      low = Math.min(low, ranges[0].low);
      high = Math.max(high, ranges[ranges.length - 1].high);
    }
  }
  return Number.isFinite(low) ? { low, high } : null;
}

export type LayoutFit = { layout: string; doors: number; sidelites: number; width: number; sideliteWidth?: number; frameWidth: number; caption: string };

/** How much narrower than the old frame a new frame may be without sidelites: trim covers the rest. */
export const FRAME_GAP_IN = 2;

/**
 * The layouts that fill an opening `openingWidth` wide (the old frame's outside): a door alone or a pair when the
 * frame lands within FRAME_GAP_IN of it, and with sidelites when the side glass comes out between Palma's narrowest
 * and widest direct-set glass. Side glass is rounded down to 1/8", so the new frame is never wider than the old one.
 */
export function layoutFits(catalog: PipelineCatalog, openingWidth: number, height: string): LayoutFit[] {
  const range = sideliteRange(catalog, height);
  const fits: LayoutFit[] = [];
  for (const layout of baseLayouts(catalog)) {
    for (const width of walkWidths(catalog)) {
      const allowance = frameAllowanceIn(layout.doors, layout.sidelites);
      const slabs = layout.doors * width;
      if (!layout.sidelites) {
        const frameWidth = slabs + allowance;
        if (frameWidth <= openingWidth && openingWidth - frameWidth <= FRAME_GAP_IN) {
          fits.push({ layout: layout.key, doors: layout.doors, sidelites: 0, width, frameWidth, caption: layoutCaption(layout.doors, 0, width) });
        }
        continue;
      }
      if (!range) continue;
      const side = floorEighth((openingWidth - allowance - slabs) / layout.sidelites);
      if (side < range.low || side > range.high) continue;
      fits.push({ layout: layout.key, doors: layout.doors, sidelites: layout.sidelites, width, sideliteWidth: side, frameWidth: slabs + allowance + side * layout.sidelites, caption: layoutCaption(layout.doors, layout.sidelites, width, side) });
    }
  }
  return fits;
}

/** '42" door + one 15-1/2" sidelite'; the same words as pipeline.layout_caption on the estimate. */
export function layoutCaption(doors: number, sidelites: number, width: number, sideliteWidth?: number, transom = false) {
  const door = doors === 2 ? `Two ${width}" doors` : `${width}" door`;
  const side = sideliteWidth ? ` ${inches(sideliteWidth)}` : "";
  const parts = [door];
  if (sidelites) parts.push(sidelites === 2 ? `two${side} sidelites` : `one${side} sidelite`);
  if (transom) parts.push("glass above");
  return parts.join(" + ");
}

// ---------------------------------------------------------------- style

/** A style's catalog model, in its material. */
function styleModel(catalog: PipelineCatalog, style: DoorStyle) {
  return catalog.materials[style.material]?.models.find((model) => model.key === style.model) || null;
}

/** Styles made at this height and width with this layout (sidelites in that material at that height) and with glass the walkthrough offers. */
export function stylesFor(catalog: PipelineCatalog, choices: WalkChoices): DoorStyle[] {
  const { height, width } = choices;
  if (!height || !width) return [];
  const layout = configurationFor(catalog, choices.layout, choices.transom);
  return STYLES.filter((style) => {
    const model = styleModel(catalog, style);
    if (!model?.offers.some((offer) => offer.height === height && offer.widths.includes(width))) return false;
    const probe = { ...emptySelection(), material: style.material, height, width, model: style.model } as PipelineSelection;
    // A door made only with glass the walkthrough doesn't name (two narrow lites, an oval) is built in /doors.
    if (!glassKinds(catalog, probe).length) return false;
    return !layout || configurationOffered(catalog, probe, layout);
  });
}

export function styleOf(key: string | undefined): DoorStyle | null {
  return STYLES.find((style) => style.key === key) || null;
}

/** $ to $$$$: the website's sign for this style at this height, standard width or 42". Compares doors, never a price. */
export function styleSigns(style: DoorStyle, height: string | undefined, width: number | undefined): number {
  const tiers = height ? style.tiers[height] : undefined;
  return tiers?.[width === 42 ? 1 : 0] ?? tiers?.[0] ?? 1;
}

/** The plainest style first, as the website lists each look. */
export function plainestFirst(list: DoorStyle[], height?: string, width?: number): DoorStyle[] {
  return [...list].sort((a, b) => styleSigns(a, height, width) - styleSigns(b, height, width) || a.name.length - b.name.length);
}

/**
 * The style to show when the customer switches between steel and fiberglass, so the two are compared fairly: the one
 * they had there (`last`), else the same design by name ("Six panels"), else the plainest of the same look.
 */
export function materialStyle(catalog: PipelineCatalog, choices: WalkChoices, material: DoorMaterial, last?: string): DoorStyle | null {
  const list = plainestFirst(stylesFor(catalog, choices).filter((style) => style.material === material), choices.height, choices.width);
  const was = styleOf(choices.style);
  return list.find((style) => style.key === (was?.material === material ? was.key : last))
    || list.find((style) => style.look === was?.look && style.name === was?.name)
    || list.find((style) => style.name === was?.name)
    || list.find((style) => style.look === was?.look)
    || list[0] || null;
}

/** Whether a style's slab is smooth (no stain): steel, or a smooth fiberglass skin. */
export function smoothStyle(catalog: PipelineCatalog, style: DoorStyle | null): boolean {
  if (!style) return false;
  return style.material === "steel" || Boolean(styleModel(catalog, style)?.smooth);
}

// ---------------------------------------------------------------- colour

/** The outside finishes offered for a style: factory white on steel, paint, and stain on woodgrain fiberglass. */
export function outsideTypes(catalog: PipelineCatalog, style: DoorStyle | null): Array<"white" | "painted" | "stained"> {
  if (!style) return [];
  const keys = (catalog.materials[style.material]?.side_types || []).map((type) => type.key);
  const smooth = smoothStyle(catalog, style);
  return keys.filter((key): key is "white" | "painted" | "stained" => (key === "white" || key === "painted" || key === "stained") && !(smooth && key === "stained"));
}

// ---------------------------------------------------------------- build

type Built = { selection: PipelineSelection; notes: string[] };

/** The plain glass row for a pane, else clear; a note when the privacy asked for isn't made there. */
function plainGlass(families: GlassFamilyMap, privacy: GlassPrivacy, where: string, notes: string[]): Pick<PipelineGlassChoice, "family" | "series"> | null {
  const [family, series] = PLAIN_GLASS[privacy];
  if (families[family]?.includes(series)) return { family, series };
  const clear = families.clear?.[0];
  if (!clear) return null;
  notes.push(`${PRIVACY_LABELS[privacy].label} glass isn't made for ${where}, so it is clear.`);
  return { family: "clear", series: clear };
}

/** Where a design fits among sizes: the size Trimlite makes it in with its Palma group offered there. */
function designSize(design: GlassDesign, sizes: Array<{ size: string; families: GlassFamilyMap }>) {
  return sizes.find((item) => {
    const code = sizeCode(item.size);
    return code && design.sizes.includes(code) && item.families.decorative?.includes(`group_${design.group.toLowerCase()}`);
  }) || null;
}

export function designOf(name: string | undefined): GlassDesign | null {
  return GLASS_DESIGNS.find((design) => design.name === name) || null;
}

/** The door's glass sizes of a kind, plain sizes only, in Palma's order. */
export function kindSizes(catalog: PipelineCatalog, sel: PipelineSelection, kind: GlassKind) {
  const offer = doorOffers(modelOf(catalog, sel), sel).glazed;
  return Object.entries(offer?.glass || {}).filter(([size, families]) => glassKindOf(size) === kind && plainSize(families)).map(([size, families]) => ({ size, families }));
}

/** The glass kinds this door is made with (plus "none" when it comes solid). */
export function glassKinds(catalog: PipelineCatalog, sel: PipelineSelection): Array<GlassKind | "none"> {
  const offers = doorOffers(modelOf(catalog, sel), sel);
  const kinds: Array<GlassKind | "none"> = offers.solid ? ["none"] : [];
  for (const kind of GLASS_KINDS) if (kindSizes(catalog, sel, kind).length) kinds.push(kind);
  return kinds;
}

/** Decorative designs (with pictures) made for this door in a kind of glass. */
export function doorDesigns(catalog: PipelineCatalog, sel: PipelineSelection, kind: GlassKind): GlassDesign[] {
  const sizes = kindSizes(catalog, sel, kind);
  return GLASS_DESIGNS.filter((design) => designSize(design, sizes));
}

function doorGlass(catalog: PipelineCatalog, sel: PipelineSelection, choice: WalkChoices["glass"], notes: string[]): PipelineGlassChoice {
  const offers = doorOffers(modelOf(catalog, sel), sel);
  if (!choice) return {};
  if (choice.kind === "none") {
    if (offers.solid) return { glazed: false };
    notes.push("This style isn't made without glass.");
    return {};
  }
  const sizes = kindSizes(catalog, sel, choice.kind);
  if (!sizes.length) {
    notes.push(`This style isn't made with ${GLASS_KIND_LABELS[choice.kind].toLowerCase()}.`);
    return {};
  }
  const design = designOf(choice.design);
  const fitted = design ? designSize(design, sizes) : null;
  if (design && fitted) return { glazed: true, size: fitted.size, family: "decorative", design: design.name };
  if (design) notes.push(`${design.name} glass isn't made for this door's glass, so it is ${PRIVACY_LABELS[choice.privacy].label.toLowerCase()}.`);
  // The first size that comes in the plain glass picked, else the first that comes clear.
  const [family, series] = PLAIN_GLASS[choice.privacy];
  const picked = sizes.find((item) => item.families[family]?.includes(series)) || sizes.find((item) => item.families.clear?.length) || sizes[0];
  const row = plainGlass(picked.families, choice.privacy, "the door glass", notes);
  return row ? { glazed: true, size: picked.size, ...row } : {};
}

/** Decorative designs made in the flush side glass at this height (Trimlite size and Palma group). */
export function sideDesigns(catalog: PipelineCatalog, sel: PipelineSelection): GlassDesign[] {
  const sizes = flushSideSizes(catalog, sel);
  return GLASS_DESIGNS.filter((design) => designSize(design, sizes));
}

function flushSideSizes(catalog: PipelineCatalog, sel: PipelineSelection) {
  if (!sel.material) return [];
  const model = sideliteModels(catalog, sel).find((item) => item.key === FLUSH_SIDELITE[sel.material!]);
  return Object.entries(sideliteOffers(model, sel.height).glazed?.glass || {})
    .filter(([size]) => (parseGlassSize(size)?.h ?? 0) >= 60 && (parseGlassSize(size)?.n ?? 1) === 1)
    .map(([size, families]) => ({ size, families }));
}

function sideGlass(catalog: PipelineCatalog, sel: PipelineSelection, choice: { privacy: GlassPrivacy; design?: string }, width: number, notes: string[]): PipelineSideliteChoice {
  const design = designOf(choice.design);
  if (design && sel.material) {
    const fitted = designSize(design, flushSideSizes(catalog, sel));
    // Palma's flush sidelite is a 12" or 14" panel; wider side glass is direct-set (plain glass only).
    if (fitted && width <= 14) return { model: FLUSH_SIDELITE[sel.material], glazed: true, size: fitted.size, family: "decorative", design: design.name };
    notes.push(fitted ? `${design.name} side glass comes in Palma's 14" sidelite; at ${inches(width)} the side glass is ${PRIVACY_LABELS[choice.privacy].label.toLowerCase()}.` : `${design.name} glass isn't made for the side glass, so it is ${PRIVACY_LABELS[choice.privacy].label.toLowerCase()}.`);
  }
  const direct = sideliteModels(catalog, sel).find((item) => item.key === DIRECT_SIDELITE);
  const glass = sideliteOffers(direct, sel.height).glazed?.glass || {};
  const size = directSetSizeFor(width, Object.keys(glass));
  if (!direct || !size) return {};
  const row = plainGlass(glass[size], choice.privacy, "the side glass", notes);
  return row ? { model: DIRECT_SIDELITE, glazed: true, size, ...row } : {};
}

/** The rep's frame depth, else 4 5/8" where this frame has it, else the first standard depth. */
function frameDepthFor(catalog: PipelineCatalog, sel: PipelineSelection, wanted?: string) {
  const depths = frameDepths(catalog, sel);
  return depths.find((depth) => depth.key === (wanted || DEFAULT_FRAME_DEPTH))?.key || depths.find((depth) => depth.standard)?.key || depths[0]?.key;
}

/** The fiberglass "white" inside: Bright White paint (steel's factory white has no paint charge). */
const BRIGHT_WHITE = "Bright White";

/** The customer's choices as the configurator's selection, with the rep's defaults, and what couldn't be done. */
export function buildSelection(catalog: PipelineCatalog, choices: WalkChoices): Built {
  const notes: string[] = [];
  const style = styleOf(choices.style);
  const layout = configurationFor(catalog, choices.layout, choices.transom);
  const sel = emptySelection();
  sel.height = choices.height;
  sel.width = choices.width;
  sel.configuration = layout?.key;
  if (!style) return { selection: sel, notes };
  const material = catalog.materials[style.material];
  sel.material = style.material;
  sel.frame_type = material.default_frame_type;
  sel.frame_depth = frameDepthFor(catalog, sel, choices.rep?.frame_depth);
  sel.model = style.model;
  if (style.pattern) sel.slab_design = style.pattern;

  // Colour
  const allowed = sideTypes(catalog, sel).map((type) => type.key);
  const outside = choices.outside && allowed.includes(choices.outside.type) ? choices.outside : undefined;
  if (choices.outside && !outside) notes.push(choices.outside.type === "stained" ? "Palma's stains are for woodgrain doors; choose a paint colour." : "Choose a colour for this door.");
  if (outside) {
    sel.colours.exterior = outside.type === "white" ? { type: "white" } : { type: outside.type, colour: outside.colour };
    const white = style.material === "steel" ? { type: "white" } : { type: "painted", colour: BRIGHT_WHITE };
    sel.colours.interior = choices.inside === "match" ? { ...sel.colours.exterior } : white;
    if (choices.frame === "white" || choices.frame === "black") {
      const front = choices.frame === "black" ? { type: "painted", colour: "Black" } : style.material === "steel" ? { type: "white" } : { type: "painted", colour: BRIGHT_WHITE };
      sel.colours.frame = { mode: "split", exterior: front, interior: { ...sel.colours.interior } };
    }
  }

  // Glass
  sel.glass.door = doorGlass(catalog, sel, choices.glass, notes);
  const sidePrivacy = choices.sideGlass || (choices.glass ? { privacy: choices.glass.privacy, design: choices.glass.design } : { privacy: "clear" as const });
  const sides = layout?.sidelites ?? 0;
  const sideWidth = choices.sideliteWidth || catalog.default_sidelite_width || 14;
  if (sides) {
    sel.sidelite_width_in = sideWidth;
    const part = sideGlass(catalog, sel, sidePrivacy, sideWidth, notes);
    sel.glass.sidelites = Array.from({ length: sides }, () => ({ ...part }));
  }
  if (layout?.transom) {
    const glass = designOf(sidePrivacy.design) ? "decorative_glass" : TRANSOM_GLASS[sidePrivacy.privacy];
    sel.glass.transom = { shape: "rectangle", glass, tempered: false };
  }

  // Handle
  const hardware = choices.hardware;
  if (hardware?.type === "pull_bar") {
    sel.standard.lock = "pull_bar";
    sel.standard.pull_bar = { style: "straight", block: "with_multipoint_lock_and_t_bar_handle", length_in: hardware.length, finish: hardware.finish, shape: "round" };
  } else {
    sel.standard.lock = "multipoint";
    if (hardware?.type === "handleset" && material.handles.some((row) => row.item === hardware.row)) {
      sel.standard.handle = hardware.row;
      if (hardware.model) sel.standard.handle_model = hardware.model;
      if (hardware.finish) sel.standard.handle_finish = hardware.finish;
    } else {
      applyDefaultHandle(catalog, sel);
    }
  }
  if (choices.hinge) sel.standard.hinge_side = choices.hinge;
  if (choices.rep?.brickmould) sel.standard.brickmould = choices.rep.brickmould;
  if (choices.rep?.sill) sel.standard.sill = choices.rep.sill;
  if (choices.rep?.hinges) sel.standard.hinges = choices.rep.hinges;
  applyAstragalDefault(catalog, emptySelection(), sel);

  const result = normalizeSelection(catalog, sel);
  return { selection: result.selection, notes: [...notes, ...result.cleared] };
}

// ---------------------------------------------------------------- handles

/** Handle sets a customer chooses from: Palma's rows with handles in them (not the EMTEK prep). */
export function handleRows(catalog: PipelineCatalog, material: DoorMaterial | undefined): PipelineHandle[] {
  if (!material) return [];
  return catalog.materials[material].handles.filter((row) => row.tier !== "prep" && (row.models?.length ?? 0) > 0);
}

/** $ for the small lever row, $$ for the higher tier: what a handle set adds, compared. */
export function handleSigns(row: PipelineHandle): number {
  return row.tier === "small" ? 1 : 2;
}

// ---------------------------------------------------------------- rep check

/** The frame's outside size, estimated from Palma's chart (Palma confirms), as inches. */
export function frameSize(catalog: PipelineCatalog, sel: PipelineSelection): { width: number; height: number } | null {
  const layout = configurationOf(catalog, sel);
  if (!layout || !sel.width || !sel.height) return null;
  const sides = layout.sidelites ? (sel.sidelite_width_in || catalog.default_sidelite_width || 14) * layout.sidelites : 0;
  const width = layout.doors * sel.width + sides + frameAllowanceIn(layout.doors, layout.sidelites);
  const base = FRAME_HEIGHT_IN[sel.height] ?? heightInches(catalog, sel.height) + 3.25;
  const height = layout.transom ? base + (sel.glass.transom?.height_in ?? catalog.default_transom_height) + 1.5 : base;
  return { width, height };
}

/**
 * What the walkthrough decided for the customer, for the rep to check before the estimate: the parts the customer
 * doesn't choose and the sizes that weren't measured. Same wording as the CRM's website-door import where it overlaps.
 */
export function walkAssumptions(catalog: PipelineCatalog, choices: WalkChoices, sel: PipelineSelection): string[] {
  const material = materialOf(catalog, sel);
  if (!material) return [];
  const layout = configurationOf(catalog, sel);
  const out: string[] = [];
  const depth = material.frame_depths.find((item) => item.key === sel.frame_depth);
  out.push(`The frame is ${depth?.label || sel.frame_depth} deep.`);
  const frame = frameSize(catalog, sel);
  if (frame) out.push(`The new frame is about ${inches(frame.width)} wide by ${inches(frame.height)} high (from Palma's chart; Palma confirms)${choices.openingWidth ? `, for an old frame ${inches(choices.openingWidth)} wide` : ""}.`);
  if (layout?.sidelites && !choices.sideliteWidth) out.push(`Side glass is ${inches(sel.sidelite_width_in || 14)} wide: the opening wasn't measured.`);
  if (layout?.transom) out.push(`Glass above is ${inches(sel.glass.transom?.height_in ?? catalog.default_transom_height)} high: measure it on site.`);
  if (choices.inside !== "match" && sel.colours.interior) out.push(`White inside is priced as ${sel.material === "steel" ? "factory white" : "Bright White paint"}.`);
  if (choices.frame === "white" && sel.material === "fiberglass") out.push("White frame is priced as Bright White paint.");
  const brickmould = catalog.brickmoulds?.find((item) => item.key === sel.standard.brickmould)?.label;
  const sill = material.sills.find((item) => item.key === sel.standard.sill)?.label;
  const hinges = catalog.hinges?.find((item) => item.key === sel.standard.hinges)?.label;
  out.push([sill ? `Sill: ${sill}` : null, brickmould ? `brickmould: ${brickmould}` : null, hinges ? `hinges: ${hinges}` : null].filter(Boolean).join("; ") + ".");
  if (sel.standard.lock === "multipoint") {
    const row = material.handles.find((item) => item.item === sel.standard.handle);
    const handle = [sel.standard.handle_model || row?.label, sel.standard.handle_finish].filter(Boolean).join(" in ");
    out.push(`Handle set: ${handle} on a multipoint lock${choices.hardware ? "" : " (the customer didn't pick one)"}.`);
  } else if (sel.standard.lock === "pull_bar") {
    out.push(`Pull bar: straight, round, ${sel.standard.pull_bar?.length_in}" ${sel.standard.pull_bar?.finish}, with a multipoint lock and T-bar handle.`);
  }
  if (layout?.doors === 2) out.push(`Double door: the second door gets a matching ${sel.standard.lock === "pull_bar" ? "pull bar" : "handle"} that doesn't work the lock (a dummy)${sel.extras.astragal_lock ? ", and an astragal with a mortise lock" : ""}, each priced as its own line.`);
  if (!sel.standard.hinge_side) out.push("Handing isn't set: the drawing shows hinges on the left.");
  if (layout?.sidelites === 1) out.push("Which side the side glass goes on isn't recorded: put it on the order.");
  return out;
}

/** "Farmhouse · Planks, Black outside": a saved option's short name. */
export function optionLine(catalog: PipelineCatalog, choices: WalkChoices): string {
  const style = styleOf(choices.style);
  const look = LOOKS.find((item) => item.key === style?.look)?.name;
  // The colour as built: one this style doesn't take (stain on steel) isn't named.
  const exterior = buildSelection(catalog, choices).selection.colours.exterior;
  const colour = exterior?.type === "white" ? "White" : exterior?.colour;
  return [look && style ? `${look} · ${style.name}` : style?.name, colour].filter(Boolean).join(", ");
}

/** The option letter for the nth option ("Option A"). */
export function optionName(index: number) {
  return `Option ${"ABCDEFGHIJKL"[index] || index + 1}`;
}

/** Names for `count` new options, after the last option letter on the estimate (D, E, F there: G, H). */
export function freshOptionNames(taken: string[], count: number): string[] {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  let start = 0;
  for (let index = 0; index < 12; index += 1) if (used.has(optionName(index).toLowerCase())) start = index + 1;
  const names: string[] = [];
  for (let index = start; names.length < count; index += 1) {
    const name = optionName(index);
    if (!used.has(name.toLowerCase())) names.push(name);
  }
  return names;
}

/** Door options to add to the estimate's options: one per walkthrough door, each with the doors every option has. */
export function walkthroughTiers(
  existing: Array<{ id: string; door_ids?: string[] | null }>,
  projectDoorIds: string[],
  newDoors: Array<{ id: string; name: string; description: string }>,
  makeId: () => string,
) {
  // Doors already in a door option are alternatives; the rest are on every option (a back door, say).
  const inOptions = new Set(existing.flatMap((tier) => tier.door_ids || []));
  const always = projectDoorIds.filter((id) => !inOptions.has(id));
  return newDoors.map((door) => ({ id: makeId(), name: door.name, description: door.description, window_overrides: {}, line_groups: [], door_ids: [door.id, ...always] }));
}

// ---------------------------------------------------------------- one page, like the website builder

/**
 * The door the builder opens on, as the website's does: teak planks with glass on one side, a black frame and a
 * 48" black pull bar. Every choice has a value from the start, so the door is drawn finished and can be priced.
 */
export const START_CHOICES: WalkChoices = {
  height: `6'8"`,
  layout: "single_1sl",
  width: 36,
  style: "1-panel-true-plank-dratp",
  outside: { type: "stained", colour: "Teak" },
  inside: "white",
  frame: "black",
  glass: { kind: "none", privacy: "clear" },
  hardware: { type: "pull_bar", length: 48, finish: "black" },
  hinge: "left",
};

/** The glass kinds a style is made with at this height and width. */
export function styleKinds(catalog: PipelineCatalog, style: DoorStyle, height: string | undefined, width: number | undefined): Array<GlassKind | "none"> {
  const probe = { ...emptySelection(), material: style.material, height, width, model: style.model } as PipelineSelection;
  return glassKinds(catalog, probe);
}

/**
 * The choices as the door can be made, like the website builder's: a pick that no longer fits falls back rather
 * than leaving a gap (a stain on a smooth door shows black paint, a style not made at the new size gives way to the
 * plainest one of the same look), while the customer's own pick is kept for when it fits again.
 */
export function settleChoices(catalog: PipelineCatalog, choices: WalkChoices): WalkChoices {
  const next: WalkChoices = { ...choices };
  if (!catalog.heights.some((height) => height.key === next.height)) next.height = catalog.heights[0]?.key;
  const widths = walkWidths(catalog);
  if (!next.width || !widths.includes(next.width)) next.width = widths.includes(36) ? 36 : widths[0];
  const layouts = baseLayouts(catalog);
  if (!layouts.some((layout) => layout.key === next.layout)) next.layout = layouts[0]?.key;
  if (next.transom && !configurationFor(catalog, next.layout, true)) next.transom = false;

  const styles = stylesFor(catalog, next);
  if (!styles.some((style) => style.key === next.style)) {
    const was = styleOf(next.style);
    const plainest = (list: DoorStyle[]) => plainestFirst(list, next.height, next.width)[0];
    const same = styles.filter((style) => style.look === was?.look && style.material === was?.material);
    // The same design is often another model in another size ("Deep planks" at 6'8" and at 8').
    next.style = (plainest(same.filter((style) => style.name === was?.name))
      || plainest(same)
      || plainest(styles.filter((style) => style.material === was?.material))
      || plainest(styles))?.key;
  }
  const style = styleOf(next.style);
  if (!style) return next;

  const types = outsideTypes(catalog, style);
  const outside = next.outside;
  if (!outside || !types.includes(outside.type) || (outside.type !== "white" && !outside.colour)) {
    next.outside = types.includes("painted") ? { type: "painted", colour: "Black" } : { type: types[0] ?? "white" };
  }
  if (!next.inside) next.inside = "white";
  if (!next.frame) next.frame = "match";

  const kinds = styleKinds(catalog, style, next.height, next.width);
  const glass = next.glass || { kind: "none" as const, privacy: "clear" as const };
  const kind = kinds.includes(glass.kind) ? glass.kind : kinds.includes("none") ? "none" : kinds[0] ?? "none";
  next.glass = { kind, privacy: glass.privacy };
  if (glass.design && kind === glass.kind) next.glass.design = glass.design;
  const probe = buildSelection(catalog, { ...next, glass: { kind, privacy: glass.privacy }, sideGlass: undefined }).selection;
  if (next.glass.design && (kind === "none" || !doorDesigns(catalog, probe, kind).some((design) => design.name === next.glass?.design))) delete next.glass.design;
  if (next.sideGlass?.design && !sideDesigns(catalog, probe).some((design) => design.name === next.sideGlass?.design)) next.sideGlass = { privacy: next.sideGlass.privacy };

  const material = catalog.materials[style.material];
  const hardware = next.hardware;
  if (hardware?.type === "pull_bar") {
    const lengths = material.pull_bars ? pullBarLengths(catalog, probe) : [];
    if (!lengths.length) next.hardware = undefined;
    else if (!lengths.includes(hardware.length)) next.hardware = { ...hardware, length: lengths.includes(48) ? 48 : lengths[0] };
    if (next.hardware?.type === "pull_bar" && !material.pull_bars?.finishes.some((finish) => finish.key === hardware.finish)) next.hardware = { ...next.hardware, finish: material.pull_bars?.finishes[0]?.key ?? "black" };
  } else if (hardware?.type === "handleset" && !handleRows(catalog, style.material).some((row) => row.item === hardware.row)) {
    next.hardware = undefined;
  }
  if (!next.hinge) next.hinge = "left";
  return next;
}
