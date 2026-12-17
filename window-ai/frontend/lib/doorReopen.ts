import type { CustomerDoorOpening, CustomerEstimate, DoorCatalog, DoorOpeningSpec, EstimateTier } from "./api";
import { type PipelineCatalog, type PipelineGlassChoice, type PipelineSelection, specFromSelection } from "./doorPipeline";
import { baseLayouts, buildSelection, configurationFor, glassKindOf, type GlassPrivacy, optionLine, settleChoices, STYLES, type WalkChoices } from "./doorWalkthrough";
import { describeDoorLine } from "./productDescriptions";

/**
 * A door on the estimate, opened again in the door designer (windows: windowReopen.ts).
 *
 * The designer asks for less than the full door builder does: no keypad, cut-down size or fire rating. So a door's choices
 * are read back from its Palma selection, built again, and only used when that gives the very same door. Anything else
 * stays with the full builder rather than losing a part.
 */

type Json = Record<string, unknown>;

/** The same whatever order the parts are in, and with "not set" left out: the API fills in the empty ones. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== "object") return value;
  const out: Json = {};
  for (const key of Object.keys(value as Json).sort()) {
    const part = plain((value as Json)[key]);
    const empty = part == null || (Array.isArray(part) && !part.length) || (typeof part === "object" && !Array.isArray(part) && !Object.keys(part as Json).length);
    if (!empty) out[key] = part;
  }
  return out;
}
/** Where a door is isn't part of what it is. */
const doorOnly = (spec: DoorOpeningSpec) => JSON.stringify(plain({ ...spec, label: undefined }));
export const sameDoor = (a: DoorOpeningSpec, b: DoorOpeningSpec) => doorOnly(a) === doorOnly(b);

const PRIVACY: Record<string, GlassPrivacy> = { clear: "clear", obscure: "textured", sandblast: "frosted" };
type Glass = { privacy: GlassPrivacy; design?: string };
function glassIn(part: PipelineGlassChoice | undefined): Glass | null {
  if (!part?.glazed || !part.family) return null;
  if (part.family === "decorative") return part.design ? { privacy: "clear", design: part.design } : null;
  return PRIVACY[part.family] ? { privacy: PRIVACY[part.family] } : null;
}

/** What the customer would pick in the designer to get this door; null when the designer can't make it. */
export function choicesFromSpec(catalog: PipelineCatalog, spec: DoorOpeningSpec): WalkChoices | null {
  const sel = spec.pipeline as PipelineSelection | null | undefined;
  if (!sel?.material || !sel.model || !sel.width || !sel.height) return null;
  const style = STYLES.find((item) => item.material === sel.material && item.model === sel.model && (item.pattern || null) === (sel.slab_design || null));
  const found = baseLayouts(catalog).flatMap((item) => [false, true].map((transom) => ({ layout: item.key, transom, key: configurationFor(catalog, item.key, transom)?.key })))
    .find((item) => item.key === sel.configuration);
  const { exterior, interior, frame } = sel.colours;
  if (!style || !found || !exterior?.type) return null;

  const door = glassIn(sel.glass.door);
  const kind = sel.glass.door.glazed ? glassKindOf(sel.glass.door.size || "") : "none";
  if (!kind || (kind !== "none" && !door)) return null;
  const side = glassIn(sel.glass.sidelites[0]);
  const { pull_bar: bar, handle, handle_model: model, handle_finish: finish, lock } = sel.standard;
  const base: WalkChoices = {
    height: sel.height, width: sel.width, layout: found.layout, transom: found.transom, style: style.key,
    outside: exterior.type === "white" ? { type: "white" } : { type: exterior.type as "painted" | "stained", colour: exterior.colour },
    inside: "white",
    frame: frame.mode !== "split" ? "match" : frame.exterior?.colour === "Black" ? "black" : "white",
    glass: { kind, ...(door || { privacy: "clear" }) },
    hardware: lock === "pull_bar" && bar ? { type: "pull_bar", length: bar.length_in as number, finish: bar.finish as string }
      : handle ? { type: "handleset", row: handle, ...(model ? { model } : {}), ...(finish ? { finish } : {}) } : undefined,
    hinge: sel.standard.hinge_side || "left",
    rep: { frame_depth: sel.frame_depth, brickmould: sel.standard.brickmould, sill: sel.standard.sill, hinges: sel.standard.hinges },
  };
  const width = sel.sidelite_width_in;
  const transomGlass: Glass[] = sel.glass.transom ? [{ privacy: "frosted" }, { privacy: "textured" }, { privacy: "clear" }] : [];

  // The few things more than one pick could mean: the one that gives this door back is right.
  const sides: Array<Glass | undefined> = [undefined, ...(side ? [side, ...(side.design ? ([{ ...side, privacy: "textured" }, { ...side, privacy: "frosted" }] as Glass[]) : [])] : []), ...transomGlass];
  const insides: Array<WalkChoices["inside"]> = JSON.stringify(plain(interior)) === JSON.stringify(plain(exterior)) ? ["white", "match"] : ["white"];
  for (const inside of insides) for (const sideGlass of sides) for (const sideliteWidth of width && found ? [undefined, width] : [undefined]) {
    const choices = settleChoices(catalog, { ...base, inside, ...(sideGlass ? { sideGlass } : {}), ...(sideliteWidth ? { sideliteWidth } : {}) });
    const built = specFromSelection(catalog, buildSelection(catalog, choices).selection, spec.label || "") as DoorOpeningSpec | null;
    if (built && sameDoor(built, spec)) return choices;
  }
  return null;
}

export type OpenedDoor = { door: CustomerDoorOpening; choices: WalkChoices | null };

/** Every door on the estimate, with its choices when the designer can open it. */
export function openDoors(catalog: PipelineCatalog, estimate: Pick<CustomerEstimate, "doors">): OpenedDoor[] {
  return estimate.doors.map((door) => ({ door, choices: choicesFromSpec(catalog, door.spec as DoorOpeningSpec) }));
}

/** The estimate's doors and options with one door changed; what was written by hand about it stays, and is named. */
export function changedDoor(estimate: Pick<CustomerEstimate, "doors" | "tiers">, catalog: DoorCatalog, opened: OpenedDoor, next: { spec: DoorOpeningSpec; location: string; choices: WalkChoices }):
{ doors: CustomerDoorOpening[]; tiers: EstimateTier[]; reread: string | null } {
  const { door, choices: was } = opened;
  const before = door.spec as DoorOpeningSpec;
  const written = (door.description || "").trim();
  const automatic = !written || written === describeDoorLine(before, catalog) || written === describeDoorLine({ ...before, label: door.location }, catalog);
  const pipe = catalog.pipeline as PipelineCatalog;
  return {
    doors: estimate.doors.map((item) => (item.id !== door.id ? item
      : { ...item, spec: next.spec, location: next.location, description: automatic ? describeDoorLine(next.spec, catalog) : item.description })),
    // An option that only offers this door says which door it is.
    tiers: (estimate.tiers || []).map((tier) => (was && (tier.door_ids || []).includes(door.id) && tier.description === optionLine(pipe, was) ? { ...tier, description: optionLine(pipe, next.choices) } : tier)),
    reread: automatic || sameDoor(before, next.spec) ? null : written,
  };
}
