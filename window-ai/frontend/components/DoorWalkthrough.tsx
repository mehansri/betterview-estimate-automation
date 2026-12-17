"use client";

import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import DoorDrawing, { drawingFrameSize, finishHex, stainSwatchUrl } from "@/components/DoorDrawing";
import { HandleImage, HandleThumbs, sameHandle } from "@/components/DoorHandlePicker";
import HouseScene, { HOUSES, type SceneLabel } from "@/components/HouseScene";
import { money } from "@/components/configurator/parts";
import { GoodToKnow, Icon, type IconName, More, Note, Pick, Pill, pickClass, Signs, Step, Swatch } from "@/components/walkthrough/controls";
import DoorCutaway from "@/components/walkthrough/Cutaways";
import DesignerShell, { ChoiceCard, difference, Part } from "@/components/walkthrough/DesignerShell";
import { Answers, CaresPicker, CHECK_BAR, CheckPrice, Helps, Matches } from "@/components/walkthrough/HomeParts";
import { PAINT_COLOUR_NOTE } from "@/components/estimate/DoorOpeningCard";
import { isDoorOption } from "@/components/estimate/OptionTiersCard";
import { selectionDrawingProps } from "@/components/selectionDrawing";
import {
  appendCustomerEstimateLines,
  compareDoors,
  type CustomerDoorOpening,
  type CustomerEstimate,
  type DoorCatalog,
  type DoorOpeningSpec,
  type DoorPrice,
  type EstimateTier,
  fetchCustomerEstimate,
  fetchDoorCatalog,
  isLockedStatus,
  priceCustomerEstimate,
  updateCustomerEstimate,
} from "@/lib/api";
import { changedDoor, type OpenedDoor, openDoors, sameDoor } from "@/lib/doorReopen";
import { glassDesignKey, glassDesignSrc } from "@/lib/doorGlass";
import { handleFinishes, handlePhoto } from "@/lib/doorHandles";
import { type DoorMaterial, frameDepths, type PipelineCatalog, type PipelineSelection, pullBarLengths, sills, specFromSelection } from "@/lib/doorPipeline";
import {
  baseLayouts,
  buildSelection,
  configurationFor,
  doorDesigns,
  type DoorStyle,
  freshOptionNames,
  GLASS_KIND_LABELS,
  type GlassDesign,
  type GlassPrivacy,
  glassKinds,
  handleRows,
  handleSigns,
  inches,
  layoutCaption,
  layoutFits,
  LOOKS,
  materialStyle,
  optionLine,
  optionName,
  outsideTypes,
  plainestFirst,
  PRIVACY_LABELS,
  settleChoices,
  sideDesigns,
  sideliteRange,
  smoothStyle,
  START_CHOICES,
  styleKinds,
  styleOf,
  styleSigns,
  stylesFor,
  walkAssumptions,
  type WalkChoices,
  walkthroughTiers,
  walkWidths,
} from "@/lib/doorWalkthrough";
import { type Care, caresIn, doorAnswers, houseFor, keepHome, memoWith, readHome, restSaving, wallFor, windowColours } from "@/lib/homeNotes";
import { stainKey } from "@/lib/palmaColours";
import { describeDoorLine } from "@/lib/productDescriptions";
import { estimateToDraft, newEstimateLineId } from "@/lib/quoteHandoff";
import { useViewMode } from "@/lib/viewMode";

/**
 * Designing an entry door with the customer at the home visit, steel or fiberglass: the door on a house (or drawn to
 * scale, or from inside) fills one side, and the other asks one thing at a time with the exact price always showing.
 * The choices, pictures and words are the website's "Build your door" (Betterview components/guides/DoorBuilder.jsx);
 * the layout is the approved mockup (docs/mockups/mockup-doors.webp). Unlike the website, the choices are Palma's real
 * rows for this size, beside every choice is what it would change on this estimate (services/door_compare.py), each
 * door the customer likes is saved as an option (A, B, C…), and the rep checks what was assumed before making the estimate.
 *
 * The door is the configurator's own selection (lib/doorWalkthrough.ts buildSelection), so it prices, draws and
 * prints exactly as a door built in /doors, and the rep can open it there afterwards for anything not asked here.
 *
 * `change` opens a door that's on the estimate already (lib/doorReopen.ts): the same steps, what it costs against what it
 * was, and the door is saved back in its place.
 */

type Phase = "design" | "check";
type View = "home" | "plain" | "inside";
type SavedOption = { id: string; choices: WalkChoices };
type Kept = { /** The door that was opened, as it was then. */ was?: string; choices: WalkChoices; saved: SavedOption[]; location: string; editing: string | null; phase: Phase; step?: string; seen?: string[]; last?: LastStyles; house?: string; prices?: boolean };

const keptKey = (projectId: string, doorId?: string) => `door-walkthrough:${projectId}${doorId ? `:${doorId}` : ""}`;

function readKept(projectId: string, doorId?: string): Kept | null {
  try {
    const raw = window.sessionStorage.getItem(keptKey(projectId, doorId));
    const kept = raw ? (JSON.parse(raw) as Kept) : null;
    if (!kept || !kept.choices || !Array.isArray(kept.saved)) return null;
    return kept;
  } catch {
    return null;
  }
}

// The website builder's lists, in its order: the paints most people ask for, and the stains shown first.
const POPULAR_PAINTS = ["Black", "Iron Ore", "Graphite", "Slate", "Dover Gray", "Pebble", "Cashmere", "Bright White",
  "Espresso", "Commercial Brown", "Sandstone", "Midnight Surf", "Wedgewood Blue", "Forest Green", "Burgundy", "Red"];
const FIRST_STAINS = ["teak", "rustic-cherry", "white-oak", "dark-walnut", "charcoal-grey", "english-oak", "driftwood", "red-mahogany", "timber-grey", "bleached-oak"];
const LAYOUT_SHORT: Record<string, string> = { single: "Door only", single_1sl: "Glass one side", single_2sl: "Glass both sides", double: "Double door", double_2sl: "Double + glass" };
const FINISH_TYPE = { white: "Factory white", painted: "Paint", stained: "Wood stain" } as const;

/** 6'8" -> 6 ft 8, as the website names heights. */
function heightName(key: string) {
  const match = key.match(/^(\d+)'(\d+)"$/);
  if (!match) return key;
  return match[2] === "0" ? `${match[1]} ft` : `${match[1]} ft ${match[2]}`;
}

/** 15-1/2" never splits over two lines. */
function unbroken(text: string) {
  return text.replace(/(\d)-(\d)/g, "$1‑$2");
}

/** "Black paint", "Teak stain", "Factory white". */
function finishName(outside: WalkChoices["outside"]) {
  if (!outside) return "";
  if (outside.type === "white") return "Factory white";
  return `${outside.colour} ${outside.type === "stained" ? "stain" : "paint"}`;
}

// ---------------------------------------------------------------- the choices' own pictures and notes

/**
 * What a customer usually asks at each step, in plain words. Only what holds for every door here: anything that
 * depends on the door is in the step's own notes.
 */
const GOOD_TO_KNOW = {
  house: [
    "The houses are examples. The door fills the doorway in the picture whatever its size; the Drawing tab shows it with its measurements.",
    "The Inside tab shows the inside colour, the hinges and the inside of the lock.",
  ],
  layout: [
    "Most front doors are 36\" wide and 6 ft 8 tall. A 7 ft or 8 ft door suits a high ceiling or a tall entrance.",
    "Glass beside the door (sidelites) or above it brings daylight into the hall. They need a wider or taller opening.",
    "A double door opens to its full width for furniture. One door is used every day; the other stays bolted until it's needed.",
    "The second door gets a matching handle that doesn't turn. A strip called an astragal closes the gap where the two doors meet.",
    "The opening is measured before anything is ordered, so a size here is a starting point.",
  ],
  material: [
    "Steel: a painted steel skin over the foam core. Touch up a deep scratch so it doesn't rust.",
    "Fiberglass: two moulded skins over the foam core, with a wood grain to stain or a smooth face to paint.",
    "The prices are for this door in each material: the same size, glass and handle, and the closest style.",
  ],
  style: [
    "Beside each style is what it changes on the price, at this size and with the other choices kept.",
    "Only styles Palma makes in the size picked are shown: change the size and the list changes.",
  ],
  colour: [
    "Stain shows the wood grain through the colour; paint gives one solid colour.",
    "The inside can be a different colour from the outside. White inside goes with most interior trim.",
    "The frame can match the door or contrast with it: a black frame is popular on modern homes.",
    "Colours on screen are approximate, so check the final choice against Palma's samples.",
  ],
  glass: [
    "Clear glass shows the view. Textured and frosted glass still let the light in but blur what's behind them.",
    "Decorative designs are rated for privacy out of 10: the higher the number, the more it hides.",
    "The glass beside the door can be plainer than the door's, for privacy where people walk past.",
  ],
  handle: [
    "A handle set has a lever to open and a key to lock. A pull bar is a long bar to pull the door open, with its own lock.",
    "The handle side is as seen from outside; the hinges are on the other edge, and the door opens inward.",
    "A keypad or smart lock is added in the full door builder afterwards.",
  ],
} as const;

/** A layout as a small line picture: doors and the glass beside them (one sidelite on the left, as DoorDrawing draws it). */
function LayoutIcon({ doors, sidelites }: { doors: number; sidelites: number }) {
  const pair = doors === 2;
  const dw = pair ? 9 : 11;
  const w = dw * doors + sidelites * 5;
  const x0 = (34 - w) / 2 + (sidelites ? 5 : 0);
  return (
    <svg viewBox="0 0 34 28" aria-hidden="true" className="h-8 w-[2.43rem]" fill="none" stroke="currentColor" strokeWidth="1.3">
      {sidelites ? <rect x={x0 - 5} y="3" width="5" height="22" fill="#bfe0f5" /> : null}
      {Array.from({ length: doors }, (_, i) => <rect key={i} x={x0 + i * dw} y="3" width={dw} height="22" fill="#fff" />)}
      {sidelites === 2 ? <rect x={x0 + dw * doors} y="3" width="5" height="22" fill="#bfe0f5" /> : null}
      {pair ? <path d={`M${x0 + dw - 2} 13v4M${x0 + dw + 2} 13v4`} /> : <path d={`M${x0 + dw - 2.5} 13v4`} />}
    </svg>
  );
}

/** Short lists first; a pick further down keeps the whole list open. */
function shortList<T>(items: T[], all: boolean, size: number, picked: (item: T) => boolean) {
  return all || items.length <= size + 1 || items.findIndex(picked) >= size ? items : items.slice(0, size);
}

/** The door these choices make, drawn. */
function ChoiceDrawing({ catalog, choices, size, view = "outside", dimensions = false, tone }: { catalog: PipelineCatalog; choices: WalkChoices; size: number; view?: "outside" | "inside"; dimensions?: boolean; tone?: string }) {
  const selection = buildSelection(catalog, choices).selection;
  const props = selectionDrawingProps(catalog, selection, view);
  // The style cards are one plain tone, as the website draws them: wood for a woodgrain skin, off-white for smooth.
  const toned = tone ? { slabColour: tone, frameColour: tone, stain: null, frameStain: null, grain: false, paintGrain: false } : {};
  return <DoorDrawing {...props} {...toned} size={size} showDimensions={dimensions} />;
}

// ---------------------------------------------------------------- what each step offers, and what it would cost

type StepId = "house" | "size" | "material" | "style" | "colour" | "glass" | "handle" | "price";
const STEPS: Array<{ id: StepId; name: string }> = [
  { id: "house", name: "Home" }, { id: "size", name: "Size" }, { id: "material", name: "Material" }, { id: "style", name: "Style" },
  { id: "colour", name: "Colour" }, { id: "glass", name: "Glass" }, { id: "handle", name: "Handle" }, { id: "price", name: "Your door" },
];
type Lists = { styles: boolean; colours: boolean; designs: boolean; decorating: boolean; sizing: boolean };
const SHORT: Lists = { styles: false, colours: false, designs: false, decorating: false, sizing: false };
type LastStyles = Partial<Record<DoorMaterial, string>>;

const MATERIALS: Record<DoorMaterial, { name: string; points: string[] }> = {
  steel: { name: "Steel", points: ["Best value", "Strong, with a smooth painted finish", "A hard hit can dent it"] },
  fiberglass: { name: "Fiberglass", points: ["Looks like real wood, or painted", "Won't dent, rust or rot", "Best in strong sun and rain"] },
};

/** Everything the steps list for the door on screen. */
function offeredFor(pipe: PipelineCatalog, shown: WalkChoices, selection: PipelineSelection, lists: Lists) {
  const style = styleOf(shown.style);
  const layout = configurationFor(pipe, shown.layout, shown.transom);
  const sides = layout?.sidelites ?? 0;
  const styles = stylesFor(pipe, shown);
  const materials = (["steel", "fiberglass"] as const).filter((key) => styles.some((item) => item.material === key));
  const material = style?.material ?? materials[0];
  const inMaterial = styles.filter((item) => item.material === material);
  const looks = LOOKS.filter((item) => inMaterial.some((styleItem) => styleItem.look === item.key));
  const shownLook = style?.look ?? looks[0]?.key;
  const inLook = plainestFirst(inMaterial.filter((item) => item.look === shownLook), shown.height, shown.width);
  const shownStyles = shortList(inLook, lists.styles, 8, (item) => item.key === style?.key);
  // One style of each look in this material, and the one picked: a first taste beside the material.
  const taste = looks.map((look) => (look.key === shownLook && style ? style : plainestFirst(inMaterial.filter((item) => item.look === look.key), shown.height, shown.width)[0]));

  const glass = shown.glass || { kind: "none" as const, privacy: "clear" as const };
  const doorLit = glass.kind !== "none";
  const kinds = glassKinds(pipe, selection);
  const forDoor = doorLit ? doorDesigns(pipe, selection, glass.kind as Exclude<typeof glass.kind, "none">) : [];
  const forSide = sides ? sideDesigns(pipe, selection) : [];
  const designList: GlassDesign[] = doorLit ? forDoor : forSide;
  const designOn = doorLit ? glass.design : shown.sideGlass?.design;
  const showDesigns = lists.decorating || Boolean(designOn);
  const shownDesigns = shortList(designList, lists.designs, 7, (item) => item.name === designOn);

  const rows = handleRows(pipe, selection.material);
  const pullBars = selection.material ? pipe.materials[selection.material].pull_bars : undefined;
  const lengths = pullBars ? pullBarLengths(pipe, selection) : [];
  return {
    style, layout, sides, styles, materials, material, inMaterial, looks, shownLook, inLook, shownStyles, taste, types: outsideTypes(pipe, style),
    glass, doorLit, anyGlass: doorLit || sides > 0 || Boolean(layout?.transom), kinds, forSide, designList, designOn, showDesigns, shownDesigns, rows, pullBars, lengths,
  };
}
type Offered = ReturnType<typeof offeredFor>;

/**
 * Every choice on a step as the change it makes. The same change is made on a tap and priced for the tag beside it, so a
 * tag always says what the tap will do.
 */
function changesFor(step: StepId, pipe: PipelineCatalog, shown: WalkChoices, offered: Offered, last: LastStyles): Record<string, Partial<WalkChoices>> {
  const out: Record<string, Partial<WalkChoices>> = {};
  const { glass, doorLit, sides, style } = offered;
  const add = (kind: string, key: string | number, patch: Partial<WalkChoices>) => { out[`${kind}:${key}`] = patch; };
  if (step === "size") {
    baseLayouts(pipe).forEach((item) => add("layout", item.key, { layout: item.key, sideliteWidth: undefined, openingWidth: undefined }));
    pipe.heights.forEach((height) => add("height", height.key, { height: height.key, openingWidth: undefined }));
    walkWidths(pipe).forEach((width) => add("width", width, { width, openingWidth: undefined }));
    if (configurationFor(pipe, shown.layout, true)) add("transom", "", { transom: !shown.transom });
  } else if (step === "material" || step === "price") {
    // At the price too: the other material may be what helps with something the customer said.
    offered.materials.forEach((material) => { const twin = materialStyle(pipe, shown, material, last[material]); if (twin) add("material", material, { style: twin.key }); });
    if (step === "material") offered.taste.forEach((item) => add("style", item.key, { style: item.key }));
  } else if (step === "style") {
    offered.shownStyles.forEach((item) => add("style", item.key, { style: item.key }));
  } else if (step === "colour") {
    const now = shown.outside;
    offered.types.forEach((type) => add("type", type, { outside: type === "white" ? { type } : { type, colour: now?.type === type ? now.colour : type === "stained" ? "Teak" : "Black" } }));
    (["match", "black", "white"] as const).forEach((frame) => add("frame", frame, { frame }));
    (["white", "match"] as const).forEach((inside) => add("inside", inside, { inside }));
  } else if (step === "glass") {
    offered.kinds.forEach((kind) => add("kind", kind, { glass: { kind, privacy: glass.privacy } }));
    if (offered.anyGlass) PRIVACIES.forEach((privacy) => add("privacy", privacy, { glass: { kind: glass.kind, privacy, design: undefined }, sideGlass: shown.sideGlass?.design ? shown.sideGlass : undefined }));
    if (doorLit && (sides || offered.layout?.transom)) {
      add("side", "same", { sideGlass: undefined });
      PRIVACIES.forEach((privacy) => add("side", privacy, { sideGlass: { privacy } }));
      if (sides) offered.forSide.forEach((item) => add("side", `d:${item.name}`, { sideGlass: { privacy: glass.privacy, design: item.name } }));
    }
    if (offered.showDesigns) {
      const design = (name?: string): Partial<WalkChoices> => (doorLit ? { glass: { ...glass, design: name } } : { sideGlass: name ? { privacy: shown.sideGlass?.privacy || glass.privacy, design: name } : undefined });
      add("design", "", design());
      offered.shownDesigns.forEach((item) => add("design", item.name, design(item.name)));
    }
  } else if (step === "handle" && style) {
    const bar = shown.hardware?.type === "pull_bar" ? shown.hardware : null;
    const { lengths } = offered;
    add("handle", "handleset", { hardware: bar ? undefined : shown.hardware });
    if (offered.pullBars) add("handle", "pull_bar", { hardware: bar || { type: "pull_bar", length: lengths.includes(48) ? 48 : lengths[0] ?? 36, finish: "black" } });
    if (bar) {
      lengths.forEach((length) => add("bar", length, { hardware: { ...bar, length } }));
      offered.pullBars?.finishes.forEach((finish) => add("finish", finish.key, { hardware: { ...bar, finish: finish.key } }));
    } else {
      offered.rows.forEach((item) => add("row", item.item, { hardware: { type: "handleset", row: item.item, model: item.models?.[0], finish: (item.finishes || []).includes("Black") ? "Black" : item.finishes?.[0] } }));
    }
  }
  return out;
}
const PRIVACIES = Object.keys(PRIVACY_LABELS) as GlassPrivacy[];

// ---------------------------------------------------------------- the walkthrough

export default function DoorWalkthrough({ projectId, change: toChange }: { projectId: string; change?: string }) {
  const [catalog, setCatalog] = useState<DoorCatalog | null>(null);
  const [project, setProject] = useState<CustomerEstimate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("design");
  const [step, setStep] = useState<StepId>("house");
  const [seen, setSeen] = useState<string[]>(["house"]);
  const [choices, setChoices] = useState<WalkChoices>(START_CHOICES);
  const [last, setLast] = useState<LastStyles>({});
  const [view, setView] = useState<View>("home");
  const [houseKey, setHouseKey] = useState(HOUSES[0]?.key ?? "stone");
  const [location, setLocation] = useState("Front entry");
  const [saved, setSaved] = useState<SavedOption[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [showPrices, setShowPrices] = useState(true);
  const [prices, setPrices] = useState<Record<string, DoorPrice>>({});
  const asked = useRef(new Set<string>());
  const [priceError, setPriceError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [big, setBig] = useState(false);
  const [lists, setLists] = useState<Lists>(SHORT);
  const [cares, setCares] = useState<Care[]>([]);
  const { setMode } = useViewMode();
  const [doors, setDoors] = useState<OpenedDoor[]>([]); // those on the estimate, when one of them is to be changed
  const [opened, setOpened] = useState<OpenedDoor | null>(null);
  const changing = opened?.choices ? opened : null;

  useEffect(() => {
    if (!restored) return;
    try {
      const kept: Kept = { choices, saved, location, editing, phase, step, seen, last, house: houseKey, prices: showPrices, ...(changing ? { was: JSON.stringify(changing.door.spec) } : {}) };
      window.sessionStorage.setItem(keptKey(projectId, changing?.door.id), JSON.stringify(kept));
    } catch {
      // Private browsing or a full store: the walkthrough still works, it just won't survive a refresh.
    }
  }, [restored, projectId, changing, choices, saved, location, editing, phase, step, seen, last, houseKey, showPrices]);

  useEffect(() => {
    Promise.all([fetchDoorCatalog(), fetchCustomerEstimate(projectId)])
      .then(([nextCatalog, loaded]) => {
        setCatalog(nextCatalog);
        setProject(loaded);
        // The customer is looking from here on, also once this opens the estimate: no costs until the rep asks for them.
        setMode("customer");
        const home = readHome(projectId);
        setCares(home.cares ?? caresIn(loaded.internal_memo));
        const house = houseFor(home);
        if (house && HOUSES.some((item) => item.key === house)) setHouseKey(house);
        // A door that's on the estimate, opened again: by its id, or the only one there is.
        if (toChange && nextCatalog.pipeline && loaded.doors.length) {
          const all = openDoors(nextCatalog.pipeline, loaded);
          const one = all.find(({ door }) => door.id === toChange) ?? (all.length === 1 ? all[0] : undefined);
          if (!one?.choices) { // which of them, or why not this one
            setDoors(all);
            setOpened(one ?? null);
            return;
          }
          const kept = readKept(projectId, one.door.id);
          const same = kept?.was === JSON.stringify(one.door.spec) ? kept : null;
          setOpened(one);
          setChoices(same?.choices ?? one.choices);
          setLocation(same?.location ?? one.door.location);
          setPhase(same?.phase === "check" ? "check" : "design");
          setStep(STEPS.some((item) => item.id === same?.step) ? same!.step as StepId : "price");
          setSeen(STEPS.map((item) => item.id));
          if (same?.prices === false) setShowPrices(false);
          setRestored(true);
          return;
        }
        // A refresh mid-visit picks up where it was: kept in this browser tab only.
        const kept = readKept(projectId);
        if (kept) {
          setChoices(kept.choices);
          setSaved(kept.saved);
          setLocation(kept.location);
          setEditing(kept.editing);
          setPhase(kept.phase === "check" && kept.saved.length ? "check" : "design");
          if (STEPS.some((item) => item.id === kept.step)) setStep(kept.step as StepId);
          if (Array.isArray(kept.seen)) setSeen(kept.seen);
          if (kept.last) setLast(kept.last);
          if (HOUSES.some((item) => item.key === kept.house)) setHouseKey(kept.house as string);
          if (kept.prices === false) setShowPrices(false);
        } else if (house) { // the windows' designer asked about the home already
          setStep("size");
          setSeen(["house", "size"]);
        }
        setRestored(true);
      })
      .catch((reason) => setLoadError(reason instanceof Error ? reason.message : "Could not load the door catalog or the project."));
  }, [projectId, toChange, setMode]);

  // The home is kept for the windows' designer too. The house is only theirs once its step is done.
  const homeDone = seen.length > 1 && step !== "house";
  useEffect(() => { if (restored) keepHome(projectId, { ...(homeDone ? { house: houseKey, wall: wallFor(houseKey) } : {}), cares }); }, [restored, projectId, homeDone, houseKey, cares]);

  const pipe = catalog?.pipeline || null;
  // The door as it can be made: a pick that no longer fits falls back, the customer's own pick is kept.
  const shown = useMemo(() => (pipe ? settleChoices(pipe, choices) : null), [pipe, choices]);
  const built = useMemo(() => (pipe && shown ? buildSelection(pipe, shown) : null), [pipe, shown]);
  const selection = built?.selection || null;
  const offered = useMemo(() => (pipe && shown && selection ? offeredFor(pipe, shown, selection, lists) : null), [pipe, shown, selection, lists]);
  const changes = useMemo(() => (pipe && shown && offered ? changesFor(step, pipe, shown, offered, last) : {}), [pipe, shown, offered, step, last]);

  // ------------------------------------------------ prices
  // Priced as the estimate will price it. One design is added as a door like any other (bought with the rest), so it is
  // priced with the project. Two or more are door options, the customer picks one: each is priced with the project's
  // windows and the doors on every option, not the other options. So the price here is the one on the estimate.
  const doorOptions = useMemo(() => (project?.tiers || []).filter(isDoorOption), [project]);
  const alwaysIds = useMemo(() => {
    const inOptions = new Set(doorOptions.flatMap((tier) => tier.door_ids || []));
    return (project?.doors || []).map((door) => door.id).filter((id) => !inOptions.has(id) && id !== changing?.door.id);
  }, [project, doorOptions, changing]);
  const designs = phase === "check" ? saved.length : saved.length + (saved.some((option) => option.id === editing) ? 0 : 1);
  const asOptions = designs > 1 || doorOptions.length > 0;

  function specFor(option: WalkChoices): DoorOpeningSpec | null {
    if (!pipe) return null;
    return specFromSelection(pipe, buildSelection(pipe, settleChoices(pipe, option)).selection, location || "Door opening") as DoorOpeningSpec | null;
  }
  const wanted = useMemo(() => {
    const now = new Map<string, DoorOpeningSpec>(); // the door on screen and the saved ones, first
    const beside = new Map<string, DoorOpeningSpec>(); // what this step's other choices would make
    const keys: Record<string, string> = {};
    const add = (id: string, option: WalkChoices, to: Map<string, DoorOpeningSpec>) => {
      const spec = specFor(option);
      if (!spec) return;
      const key = `${asOptions ? "option" : "door"}:${JSON.stringify(spec)}`;
      keys[id] = key;
      if (!now.has(key)) to.set(key, spec);
    };
    if (phase === "design" || changing) add("now", choices, now);
    if (changing?.choices) add("was", changing.choices, now);
    saved.forEach((option) => add(`saved:${option.id}`, option.choices, now));
    if (phase === "design" && showPrices) Object.entries(changes).forEach(([id, patch]) => add(id, { ...choices, ...patch }, beside));
    return { now, beside, keys };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, choices, saved, pipe, location, asOptions, changes, showPrices, changing]);

  useEffect(() => {
    if (!project || !restored) return undefined;
    const missing = [wanted.now, wanted.beside].map((group) => Array.from(group).filter(([key]) => !asked.current.has(key)));
    if (!missing.some((group) => group.length)) return undefined;
    const timer = setTimeout(() => {
      for (const group of missing) {
        if (!group.length) continue;
        group.forEach(([key]) => asked.current.add(key));
        const [[firstKey, door], ...others] = group;
        // A price is kept by what it prices, so one that lands after the door changed is still right.
        compareDoors({
          door,
          options: others.map(([, spec], index) => ({ id: String(index), spec })),
          commercial: { ...project.commercial, presentation_mode: "internal" },
          project_id: projectId,
          with_door_ids: firstKey.startsWith("option:") ? alwaysIds : null,
          without_door_id: changing?.door.id ?? null,
        })
          .then(({ options, ...own }) => {
            setPriceError(null);
            setPrices((current) => ({ ...current, [firstKey]: own, ...Object.fromEntries(options.map((option) => [others[Number(option.id)][0], option])) }));
          })
          .catch((reason) => {
            group.forEach(([key]) => asked.current.delete(key));
            setPriceError(reason instanceof Error ? reason.message : "Could not price this door.");
          });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [wanted, project, projectId, restored, alwaysIds, tries, changing]);

  const priceOf = (id: string): DoorPrice | null => prices[wanted.keys[id]] || null;
  const price = priceOf("now");
  // The last price, shown faint while the next one is worked out.
  const lastPrice = useRef<DoorPrice | null>(null);
  useEffect(() => { if (price?.total != null) lastPrice.current = price; }, [price]);

  /** What a choice would change, in words: what the estimate's total moves by. */
  function added(id: string): string {
    const other = priceOf(id);
    if (!other || !price) return priceError ? "" : "…";
    if (other.total == null) return "Not priced";
    if (price.total == null) return money(other.total);
    return difference(other.project_total != null && price.project_total != null ? other.project_total - price.project_total : other.total - price.total);
  }
  // Sizes this style isn't made in: picking one shows the closest style, and its price.
  const otherStyle = useMemo(() => {
    const now = styleOf(shown?.style)?.name;
    if (!pipe || !now || step !== "size") return new Set<string>();
    return new Set(Object.keys(changes).filter((id) => styleOf(settleChoices(pipe, { ...choices, ...changes[id] }).style)?.name !== now));
  }, [pipe, shown, choices, changes, step]);
  const tag = (id: string, on: boolean, inline = false) => {
    const text = !showPrices ? "" : on ? (inline ? "" : "Picked") : `${added(id)}${otherStyle.has(id) ? "*" : ""}`;
    return text ? <span className={`${inline ? "" : "block"} whitespace-nowrap text-[0.76rem] font-normal tabular-nums ${on ? "text-[#0a5f96]" : "text-[#4d6577]"}`}>{text}</span> : null;
  };
  /** For the tablet's own pickers, which take words only. */
  const inWords = (id: string, text: string, on: boolean) => { const extra = !showPrices || on ? "" : added(id); return extra && extra !== "…" ? `${text} (${extra.toLowerCase()})` : text; };

  // ------------------------------------------------ changing it
  function change(patch: Partial<WalkChoices>) {
    const style = styleOf(patch.style);
    const now = styleOf(shown?.style);
    // Each material remembers its style, so going to steel and back finds the same fiberglass door.
    if (style) setLast((current) => ({ ...current, ...(now ? { [now.material]: now.key } : {}), [style.material]: style.key }));
    setChoices((current) => ({ ...current, ...patch }));
  }
  const pick = (id: string) => { const patch = changes[id]; if (patch) change(patch); };
  function goTo(id: string) {
    setStep(id as StepId);
    setSeen((list) => (list.includes(id) ? list : [...list, id]));
  }

  if (doors.length && pipe && !changing) return <PickDoor projectId={projectId} catalog={pipe} doors={doors} builder={opened} tiers={doorOptions} />;
  if (loadError) return <p className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{loadError}</p>;
  if (!catalog || !pipe || !project || !selection || !built || !shown || !offered) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading the door catalog…</p>;

  const locked = isLockedStatus(project.status);
  const editingIndex = saved.findIndex((option) => option.id === editing);
  const nextLabel = optionName(saved.length);
  const ready = specFromSelection(pipe, selection, location || "Door opening") !== null;
  // The option that is this door, if one is.
  const savedAs = saved.findIndex((option) => JSON.stringify(settleChoices(pipe, option.choices)) === JSON.stringify(shown));

  function startOver() {
    setChoices(START_CHOICES);
    setLast({});
    setSaved([]);
    setEditing(null);
    setPhase("design");
    setLists(SHORT);
    setSeen(["house"]);
    setStep("house");
    setView("home");
  }

  function saveOption() {
    if (!ready || !shown) return;
    const id = newEstimateLineId("door");
    setSaved((current) => [...current, { id, choices: shown }]);
    setEditing(id);
  }

  function updateOption() {
    if (!ready || !shown) return;
    setSaved((current) => current.map((option) => (option.id === editing ? { ...option, choices: shown } : option)));
  }

  function openOption(option: SavedOption) {
    setChoices(option.choices);
    setEditing(option.id);
    setPhase("design");
    goTo("price");
  }

  function removeOption(id: string) {
    setSaved((current) => current.filter((option) => option.id !== id));
    if (editing === id) setEditing(null);
  }

  /** The rep's corrections go on every option: they are the same opening. */
  function setRep(patch: NonNullable<WalkChoices["rep"]>) {
    setSaved((current) => current.map((option) => ({ ...option, choices: { ...option.choices, rep: { ...option.choices.rep, ...patch } } })));
    setChoices((current) => ({ ...current, rep: { ...current.rep, ...patch } }));
  }

  /** The opened door saved back in its place. Doors and options that weren't touched stay exactly as they are. */
  async function saveChange() {
    if (!project || !catalog || !changing || !shown || locked) return;
    setBusy(true);
    setError(null);
    try {
      const spec = specFor(shown);
      if (!spec) throw new Error("This door isn't complete: go back and finish its choices.");
      const current = await fetchCustomerEstimate(projectId);
      const there = current.doors.find((door) => door.id === changing.door.id);
      if (!there || !sameDoor(there.spec as DoorOpeningSpec, changing.door.spec as DoorOpeningSpec)) throw new Error("This door was changed somewhere else since it was opened here. Go back to the estimate and open it again.");
      const next = changedDoor(current, catalog, { door: there, choices: changing.choices }, { spec, location, choices: shown });
      const saving = await updateCustomerEstimate(current.id, estimateToDraft(current, { doors: next.doors, tiers: next.tiers, internal_memo: memoWith(current.internal_memo, cares) }));
      try {
        window.sessionStorage.removeItem(keptKey(projectId, changing.door.id));
        await priceCustomerEstimate(saving.id);
        window.location.href = `/projects/${saving.id}`;
      } catch (reason) {
        setError(`The door is changed on the estimate, but pricing it needs attention: ${reason instanceof Error ? reason.message : "open the project to price it"}.`);
        setBusy(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the door.");
      setBusy(false);
    }
  }

  async function makeEstimate() {
    if (!project || !pipe || locked || !saved.length) return;
    setBusy(true);
    setError(null);
    try {
      const doors: CustomerDoorOpening[] = saved.map((option) => {
        const spec = specFor(option.choices);
        if (!spec) throw new Error(`${optionName(saved.indexOf(option))} isn't complete: open it and finish its choices.`);
        return { id: newEstimateLineId("door"), location, description: describeDoorLine(spec, catalog), spec };
      });
      const assigned = await appendCustomerEstimateLines(projectId, { windows: [], doors });
      let estimate = assigned;
      const existing = (assigned.tiers || []).filter(isDoorOption);
      // Each design is its own door option; doors already on the estimate stay on every option. One design is too when
      // the estimate already offers doors to choose from: a door that is in none of its options would never be priced.
      if (doors.length > 1 || existing.length) {
        const newIds = new Set(doors.map((door) => door.id));
        const names = freshOptionNames((assigned.tiers || []).map((tier) => tier.name), doors.length);
        const tiers = walkthroughTiers(
          existing,
          assigned.doors.map((door) => door.id).filter((id) => !newIds.has(id)),
          doors.map((door, index) => ({ id: door.id, name: names[index], description: optionLine(pipe, saved[index].choices) })),
          () => newEstimateLineId("tier"),
        );
        estimate = await updateCustomerEstimate(assigned.id, estimateToDraft(assigned, { tiers: [...(assigned.tiers || []), ...tiers], internal_memo: memoWith(assigned.internal_memo, cares) }));
      } else if (memoWith(assigned.internal_memo, cares) !== (assigned.internal_memo || "")) {
        // What the customer said matters goes with the estimate, for the office and the CRM.
        estimate = await updateCustomerEstimate(assigned.id, estimateToDraft(assigned, { internal_memo: memoWith(assigned.internal_memo, cares) }));
      }
      try {
        window.sessionStorage.removeItem(keptKey(projectId));
        const priced = await priceCustomerEstimate(estimate.id);
        window.location.href = `/projects/${priced.id}${priced.tiers?.length ? "#options" : ""}`;
      } catch (reason) {
        setError(`The doors are on the estimate, but pricing it needs attention: ${reason instanceof Error ? reason.message : "open the project to price it"}.`);
        setBusy(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the doors to the estimate.");
      setBusy(false);
    }
  }

  const same = Boolean(changing?.choices) && JSON.stringify(shown) === JSON.stringify(settleChoices(pipe, changing!.choices!));
  const agreed = project.commercial.agreed_customer_total;
  if (phase === "check" && (saved.length || changing)) {
    const checking = changing ? [{ id: changing.door.id, choices: shown }] : saved;
    const reread = changing ? changedDoor(project, catalog, changing, { spec: specFor(shown) ?? (changing.door.spec as DoorOpeningSpec), location, choices: shown }).reread : null;
    return (
      <section className="pb-8 text-[#08243a] xl:-mx-12">
        <div aria-hidden="true" className="fixed inset-0 -z-10 bg-[#eaf2f9]" />
        <div className="mb-6 px-1 lg:mb-8">
          <h2 className="text-[2rem] font-bold leading-[1.08] tracking-[-0.02em] text-[#08243a] [text-wrap:balance] sm:text-[2.6rem]">{changing ? "Check it, then save the change" : "Check it, then make the estimate"}</h2>
          <p className="mt-2 max-w-[64ch] text-[1.02rem] leading-relaxed text-[#4d6577]">{changing ? "For the rep: the parts the customer doesn’t choose, as they are on this door. Everything else on the estimate stays as it is." : "For the rep: what the walkthrough decided for the parts the customer doesn’t choose. These go on every option."}</p>
        </div>
        <CheckStep
          catalog={pipe}
          saved={checking}
          priceOf={(option) => priceOf(changing ? "now" : `saved:${option.id}`)}
          location={location}
          onLocation={setLocation}
          onRep={setRep}
          onOpen={changing ? () => setPhase("design") : openOption}
          onBack={() => setPhase("design")}
          onMake={changing ? saveChange : makeEstimate}
          change={changing ? {
            nothing: same && location === changing.door.location,
            notes: [
              reread ? `Its description on the estimate was written by hand and stays: “${reread}”. Read it again after saving.` : "",
              agreed != null ? `This project has an agreed total of ${money(agreed)}. Changing the door doesn’t change it: set a new total on the project page afterwards.` : "",
            ].filter(Boolean),
            was: priceOf("was")?.total ?? null,
          } : undefined}
          busy={busy}
          locked={locked}
          error={error || priceError}
          estimateNames={freshOptionNames((project.tiers || []).map((tier) => tier.name), saved.length)}
          existingOptions={doorOptions.length}
        />
      </section>
    );
  }

  // ------------------------------------------------ what the door is now
  const { style, layout, sides, material, glass, doorLit, anyGlass, kinds, designList, designOn, showDesigns, shownDesigns, forSide, rows, pullBars, lengths } = offered;
  const caption = layout && shown.width ? unbroken(layoutCaption(layout.doors, sides, shown.width, sides ? selection.sidelite_width_in : undefined, layout.transom)) : "";
  const colourText = finishName(shown.outside);
  const house = HOUSES.find((item) => item.key === houseKey) ?? HOUSES[0];
  const outsideDrawing = selectionDrawingProps(pipe, selection, "outside");
  const insideDrawing = selectionDrawingProps(pipe, selection, "inside");
  const pair = layout?.doors === 2;
  const hardware = shown.hardware;
  const handleKind = hardware?.type === "pull_bar" ? "pull_bar" : "handleset";
  const row = hardware?.type === "handleset" ? rows.find((item) => item.item === hardware.row) : rows.find((item) => item.item === selection.standard.handle);
  const finishes = row ? handleFinishes(hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model, row.finishes) : [];
  const sideWord = sides ? (layout?.transom ? "Side glass and above" : "Side glass") : "Glass above";
  const sideValue = shown.sideGlass ? (shown.sideGlass.design ? `d:${shown.sideGlass.design}` : shown.sideGlass.privacy) : doorLit ? "same" : glass.privacy;
  const seeOutside = () => { if (view === "inside") setView("home"); };

  const preview = (large: boolean) => {
    if (view === "home" && house) {
      return large
        ? <div className="aspect-[1.1] w-full max-w-5xl overflow-hidden rounded-xl sm:aspect-[1.3]"><HouseScene house={house} drawing={outsideDrawing} className="h-full w-full" /></div>
        : <HouseScene house={house} drawing={outsideDrawing} labels={sceneLabels()} className="h-full w-full" />;
    }
    const seenInside = view === "inside";
    return (
      <div className={`flex w-full items-center justify-center [&>svg]:h-full [&>svg]:w-full ${large ? "h-[calc(100dvh-8rem)] max-w-4xl rounded-xl p-4" : "h-full px-3 pb-3 pt-14 lg:px-8 lg:pb-10 lg:pt-20"} ${seenInside ? "bg-[#f1ece4]" : "bg-[#e3edf5]"}`}>
        <DoorDrawing {...(seenInside ? insideDrawing : outsideDrawing)} size={640} showDimensions />
      </div>
    );
  };

  const sideWords = () => {
    const part = selection.glass.sidelites[0];
    if (part?.family === "decorative") return part.design || "Decorative";
    const family = part?.family || (selection.glass.transom?.glass === "sandblast_obscure_glass" ? "sandblast" : selection.glass.transom?.glass === "decorative_glass" ? "decorative" : "clear");
    return family === "sandblast" ? "Frosted" : family === "obscure" ? "Textured" : family === "decorative" ? "Decorative" : "Clear";
  };

  // The glass, handle and door named on the picture (where DoorDrawing draws them), each opening its step.
  function sceneLabels(): SceneLabel[] {
    const d = outsideDrawing;
    const size = drawingFrameSize(d);
    const frame = 2;
    const mull = 1.5;
    const sideW = d.sideliteWidth && d.sideliteWidth > 0 ? d.sideliteWidth : 14;
    const transomH = d.transom ? (d.transomHeight && d.transomHeight > 0 ? d.transomHeight : 14) : 0;
    const doorTop = frame + transomH + (d.transom ? mull : 0);
    const slabX = frame + (d.sidelites ? sideW + mull : 0);
    const doorsW = d.doors * d.width;
    const handleRight = d.doors === 1 ? d.hingeSide !== "right" : false;
    const handleX = d.doors === 2 ? slabX + d.width + (d.hingeSide === "right" ? 3 : -3) : handleRight ? slabX + d.width - 3 : slabX + 3;
    const at = (x: number, y: number): [number, number] => [x / size.width, y / size.height];
    const go = (id: StepId) => () => goTo(id);
    const out: SceneLabel[] = [];
    const sideChoice = shown?.sideGlass;
    const glassName = doorLit && glass.design ? glass.design : sides && sideChoice?.design ? sideChoice.design : sides && !doorLit ? sideWords() : PRIVACY_LABELS[glass.privacy].label;
    if (sides) out.push({ key: "glass", text: `${glassName} glass`, at: at(frame + sideW / 2, doorTop + d.heightIn * 0.3), onClick: go("glass") });
    else if (doorLit) out.push({ key: "glass", text: `${glassName} glass`, at: at(slabX + doorsW / 2, doorTop + d.heightIn * 0.3), onClick: go("glass") });
    else if (d.transom) out.push({ key: "glass", text: `${sideWords()} glass`, at: at(frame + (size.width - frame * 2) / 2, frame + transomH / 2), below: true, onClick: go("glass") });
    out.push({ key: "handle", text: hardware?.type === "pull_bar" ? `${hardware.length}" ${pullBars?.finishes.find((item) => item.key === hardware.finish)?.label.toLowerCase() ?? ""} pull bar` : `${selection?.standard.handle_finish || ""} handle set`.trim(), at: at(handleX, doorTop + d.heightIn * 0.5), side: d.doors === 2 || handleRight ? "right" : "left", onClick: go("handle") });
    out.push({ key: "door", text: `${shown?.outside?.type === "white" ? "Factory white" : shown?.outside?.colour ?? ""} ${style?.material ?? ""}`.trim(), at: at(slabX + (d.doors === 2 ? d.width / 2 : doorsW / 2), doorTop + d.heightIn * 0.78), below: true, onClick: go("colour") });
    return out;
  }

  const type = shown.outside?.type ?? "painted";
  const colours: Array<{ name: string; style: React.CSSProperties }> = type === "stained"
    ? [...(pipe.stain_colours || [])].sort((a, b) => {
        const rank = (name: string) => { const at = FIRST_STAINS.indexOf(stainKey("stained", name) || ""); return at < 0 ? 99 : at; };
        return rank(a.name) - rank(b.name);
      }).map((item) => ({ name: item.name, style: { backgroundImage: `url(${stainSwatchUrl(stainKey("stained", item.name))})`, backgroundColor: finishHex("stained", item.name) } }))
    : type === "painted"
      ? [...(pipe.paint_colours || [])].sort((a, b) => {
          const rank = (name: string) => { const at = POPULAR_PAINTS.indexOf(name); return at < 0 ? 99 : at; };
          return rank(a.name) - rank(b.name);
        }).map((item) => ({ name: item.name, style: { background: finishHex("painted", item.name) } }))
      : [];
  const shownColours = shortList(colours, lists.colours, 12, (item) => item.name === shown.outside?.colour);

  const handleText = selection.standard.lock === "pull_bar"
    ? `${selection.standard.pull_bar?.length_in}" pull bar, ${pullBars?.finishes.find((item) => item.key === selection.standard.pull_bar?.finish)?.label.toLowerCase() ?? selection.standard.pull_bar?.finish}`
    : [selection.standard.handle_model || row?.label, selection.standard.handle_finish].filter(Boolean).join(", ");
  const summary: Array<[string, string, StepId]> = [
    ["Material", style ? MATERIALS[style.material].name : "", "material"],
    ["Style", style ? `${LOOKS.find((item) => item.key === style.look)?.name} · ${style.name} (${style.code})` : "", "style"],
    ["Size", `${caption}, ${heightName(shown.height || "")} tall`, "size"],
    ["Outside", `${colourText}${shown.frame === "match" ? "" : `, ${shown.frame} frame`}`, "colour"],
    ["Inside", shown.inside === "match" ? `Same as outside (${colourText.toLowerCase()})` : "White", "colour"],
    ["Glass in the door", doorLit ? `${GLASS_KIND_LABELS[glass.kind]}, ${glass.design || PRIVACY_LABELS[glass.privacy].label.toLowerCase()}` : "No glass", "glass"],
    ...(sides || layout?.transom ? [[sideWord, sideWords(), "glass"] as [string, string, StepId]] : []),
    ["Handle", handleText, "handle"],
    pair ? ["Everyday door", `The ${shown.hinge} one, seen from outside`, "handle"] : ["Handle side", `On the ${shown.hinge === "left" ? "right" : "left"}, seen from outside`, "handle"],
  ];
  const openingWidth = shown.openingWidth;
  const fits = shown.height && openingWidth ? layoutFits(pipe, openingWidth, shown.height) : [];
  const range = shown.height ? sideliteRange(pipe, shown.height) : null;

  const styleCard = (item: DoorStyle, look?: string) => {
    const on = item.key === style?.key;
    const itemKinds = styleKinds(pipe, item, shown.height, shown.width);
    const smooth = smoothStyle(pipe, item);
    const card: WalkChoices = {
      ...shown, style: item.key, layout: baseLayouts(pipe)[0]?.key, transom: false,
      outside: smooth ? (item.material === "steel" ? { type: "white" } : { type: "painted", colour: "Bright White" }) : { type: "stained", colour: "Teak" },
      frame: "match", glass: { kind: itemKinds.includes("none") ? "none" : itemKinds[0] ?? "none", privacy: "clear" }, sideGlass: undefined,
    };
    return (
      <button key={item.key} type="button" aria-pressed={on} onClick={() => { pick(`style:${item.key}`); seeOutside(); }}
        className={`flex w-full min-w-0 flex-col items-stretch justify-start rounded-xl p-2 text-left ${pickClass(on)}`}>
        <span className="flex h-28 w-full items-center justify-center [&>svg]:h-full [&>svg]:w-auto"><ChoiceDrawing catalog={pipe} choices={card} size={112} tone={smooth ? "#e4e8e8" : "#b08a5e"} /></span>
        <span className="mt-2 block text-[0.8rem] font-semibold leading-tight text-[#08243a]">{look || item.name}</span>
        <span className="mt-auto block pt-1">
          {showPrices ? tag(`style:${item.key}`, on) : <Signs count={styleSigns(item, shown.height, shown.width)} className="text-[0.74rem]" />}
          {look ? null : <span className="block text-[0.68rem] text-[#5f7384]">{item.code}{itemKinds.some((kind) => kind !== "none") ? " · glass available" : ""}</span>}
        </span>
      </button>
    );
  };

  const total = price?.total != null ? price.total : null;
  const spare = changing ? null : restSaving(project, price);
  const before = changing ? priceOf("was") : null;
  const windowsIn = windowColours(project);
  const steelCheaper = (() => {
    const of = (key: DoorMaterial) => (key === material ? price : priceOf(`material:${key}`))?.total;
    const [steel, fiberglass] = [of("steel"), of("fiberglass")];
    return steel == null || fiberglass == null || steel < fiberglass;
  })();
  const answers = doorAnswers(steelCheaper ? cares : cares.filter((key) => key !== "price"), {
    material, both: offered.materials.length > 1, line: `${style?.name ?? MATERIALS[material].name}, ${colourText.toLowerCase()}`,
  });
  const whole = price?.project_total != null && total != null && Math.abs(price.project_total - total) >= 0.01 ? price.project_total : null;
  const saveWords = savedAs >= 0 ? `Saved as ${optionName(savedAs)}` : `Save as ${nextLabel}`;
  const tabs: Array<[View, string, IconName]> = [["home", "On a house", "home"], ["plain", "Drawing", "ruler"], ["inside", "Inside", "door"]];

  const body: Record<StepId, { title: string; line?: ReactNode; content: ReactNode }> = {
    house: {
      title: project.customer_name ? `First, ${project.customer_name}’s home` : "First, your home",
      line: "So every picture looks like your house, and we talk about what matters to you.",
      content: (
        <>
          <Part title="Which house looks most like yours?" now="Only the picture changes">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {HOUSES.map((item) => {
              const on = house?.key === item.key;
              return (
                <button key={item.key} type="button" aria-pressed={on} onClick={() => { setHouseKey(item.key); setView("home"); }}
                  className={`overflow-hidden rounded-xl text-left ${pickClass(on)}`}>
                  <span className="pointer-events-none block aspect-[1.2] w-full"><HouseScene house={item} drawing={outsideDrawing} className="h-full w-full" /></span>
                  <span className="flex min-h-11 items-center justify-between gap-2 px-3 text-[0.92rem] font-semibold text-[#08243a]">{item.label}{on ? <Icon name="check" size={17} className="text-[#1b74ae]" /> : null}</span>
                </button>
              );
            })}
          </div>
          </Part>
          <CaresPicker cares={cares} onChange={setCares} />
          {cares.length ? <Note>The choices that help are marked as you go, and the last step shows what the door does about each.</Note> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.house} />
        </>
      ),
    },
    size: {
      title: "How big is the entrance?",
      line: "A starting size is fine. The opening is measured before anything is ordered.",
      content: (
        <>
          <Part title="Doors and side glass" now={caption}>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {baseLayouts(pipe).map((item) => {
                const on = shown.layout === item.key;
                return (
                  <button key={item.key} type="button" aria-pressed={on} aria-label={item.label} onClick={() => pick(`layout:${item.key}`)}
                    className={`flex min-h-[6.5rem] flex-col items-center gap-1 rounded-xl px-1 py-2.5 text-center text-[0.8rem] font-semibold leading-tight text-[#08243a] ${pickClass(on)}`}>
                    <LayoutIcon doors={item.doors} sidelites={item.sidelites} />{LAYOUT_SHORT[item.key] ?? item.label}<span className="mt-auto">{tag(`layout:${item.key}`, on)}</span>
                  </button>
                );
              })}
            </div>
          </Part>
          <Part title="Height">
            <div className="flex flex-wrap gap-2">
              {pipe.heights.map((height) => { const on = shown.height === height.key; return <Pill key={height.key} on={on} onClick={() => pick(`height:${height.key}`)}>{heightName(height.key)} {tag(`height:${height.key}`, on, true)}</Pill>; })}
              {changes["transom:"] ? (
                <Pill on={Boolean(shown.transom)} onClick={() => pick("transom:")}><Icon name={shown.transom ? "check" : "plus"} />Glass above {tag("transom:", Boolean(shown.transom), true)}</Pill>
              ) : null}
            </div>
          </Part>
          <Part title={pair ? "Width of each door" : "Width of the door"}>
            <div className="flex flex-wrap gap-2">
              {walkWidths(pipe).map((width) => { const on = shown.width === width; return <Pill key={width} on={on} onClick={() => pick(`width:${width}`)}>{width}&quot;{width === 42 ? " extra wide" : ""} {tag(`width:${width}`, on, true)}</Pill>; })}
            </div>
            {pair ? <Note>Two {shown.width}&quot; doors that meet in the middle.</Note> : shown.width === 42 ? <Note>Extra wide is a 42&quot; door: easier for furniture and wheelchairs.</Note> : null}
          </Part>
          {sides ? (
            <label className="block">
              <span className="mb-1 block text-[0.92rem] font-bold text-[#08243a]">Each side glass, wide</span>
              <span className="flex max-w-[14rem] items-center rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30">
                <input type="text" inputMode="decimal" value={choices.sideliteWidth ?? ""} placeholder={`${pipe.default_sidelite_width}`}
                  onChange={(event) => { const value = Number(event.target.value.replace(/[^0-9.]/g, "")); change({ sideliteWidth: value > 0 ? value : undefined, openingWidth: undefined }); }}
                  className="min-h-11 w-full min-w-0 rounded-lg bg-transparent px-3 text-base text-[#08243a] placeholder:text-[#5f7384]/70 focus:outline-none" />
                <span className="pr-3 text-sm text-[#4d6577]">in</span>
              </span>
              <span className="mt-1 block"><Note>{range ? `${unbroken(inches(range.low))} to ${unbroken(inches(range.high))}. ` : ""}{choices.sideliteWidth ? "" : `${pipe.default_sidelite_width}" until it's measured.`}</Note></span>
            </label>
          ) : null}
          <div>
            <More open={lists.sizing} onClick={() => setLists((open) => ({ ...open, sizing: !open.sizing }))} all="Know the opening size?" fewer="Hide opening size" />
            {lists.sizing ? (
              <div className="mt-1 rounded-xl bg-[#f1f6fa] p-3.5">
                <Note>Measure the old door frame outside to outside, in inches. The layouts that fill it are listed; the frame is checked before ordering.</Note>
                <label className="mt-2.5 block">
                  <span className="mb-1 block text-[0.8rem] font-semibold text-[#08243a]">Width</span>
                  <span className="flex max-w-[14rem] items-center rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30">
                    <OpeningInput value={openingWidth} onChange={(value) => change({ openingWidth: value })} />
                    <span className="pr-3 text-sm text-[#4d6577]">in</span>
                  </span>
                </label>
                {openingWidth ? (fits.length ? fits.map((fit, index) => {
                  const on = shown.layout === fit.layout && shown.width === fit.width && (fit.sideliteWidth ?? undefined) === (choices.sideliteWidth ?? undefined);
                  return (
                    <div key={`${fit.layout}-${fit.width}`} className={`${index ? "mt-2" : "mt-3"} flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-white px-3 py-2.5 text-sm text-[#08243a]`}>
                      <span className="min-w-0 flex-1 basis-48">{index ? "It also fits " : `An opening ${unbroken(inches(openingWidth))} wide fits `}<b>{unbroken(fit.caption)}</b> (frame about {unbroken(inches(fit.frameWidth))}).</span>
                      {on ? <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1f7a3a]"><Icon name="check" size={14} />Shown</span>
                        : <button type="button" onClick={() => change({ layout: fit.layout, width: fit.width, sideliteWidth: fit.sideliteWidth, openingWidth })} className="min-h-9 rounded-lg bg-[#1b74ae] px-4 text-xs font-bold text-white hover:bg-[#0a5f96]">Use this size</button>}
                    </div>
                  );
                }) : <p className="mt-3 rounded-lg bg-white px-3 py-2.5 text-sm text-[#08243a]">No standard layout fills {unbroken(inches(openingWidth))} at {heightName(shown.height || "")}. Pick the closest; the rep sizes it.</p>) : null}
              </div>
            ) : null}
          </div>
          {otherStyle.size && showPrices ? <Note>* {style?.name} isn&apos;t made in that size, so the price is with the closest style that is.</Note> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.layout} />
        </>
      ),
    },
    material: {
      title: offered.materials.length > 1 ? "Steel or fiberglass?" : `${MATERIALS[material].name} at this size`,
      line: offered.materials.length > 1 ? "Both have an insulated foam core and lock at several points along the edge." : `Only ${MATERIALS[material].name.toLowerCase()} doors are made at this size and layout.`,
      content: (
        <>
          <div className="grid grid-cols-2 items-stretch gap-3 lg:gap-4">
            {offered.materials.map((key) => {
              const on = key === material;
              const own = on ? price : priceOf(`material:${key}`);
              const twin = styleOf(changes[`material:${key}`]?.style);
              const wish = choices.outside;
              const painted = wish?.type === "painted" ? finishHex("painted", wish.colour) : null;
              const stain = wish?.type === "stained" ? wish.colour : "Teak";
              return (
                <ChoiceCard key={key} on={on} onClick={() => { pick(`material:${key}`); seeOutside(); }} title={MATERIALS[key].name} points={MATERIALS[key].points}
                  art={key === "steel" ? <DoorCutaway material="steel" colour={painted || finishHex("painted", "Black")} />
                    : <DoorCutaway material="fiberglass" colour={painted || finishHex("stained", stain)} texture={painted ? undefined : stainSwatchUrl(stainKey("stained", stain)) || undefined} />}
                  note={<>{twin ? `Shown: ${twin.name}` : null}{key === "fiberglass" || steelCheaper ? <Helps cares={cares} id={`material:${key}`} inline /> : null}</>}
                  price={showPrices ? (own?.total != null ? `$${Math.round(own.total).toLocaleString("en-CA")}` : own?.error ? "Not priced" : "…") : undefined} />
              );
            })}
          </div>
          {offered.taste.length > 1 ? (
            <Part title={`${MATERIALS[material].name} looks`} now="More in the next step">
              <div className={`grid gap-2 ${offered.taste.length > 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>{offered.taste.map((item) => styleCard(item, LOOKS.find((look) => look.key === item.look)?.name))}</div>
            </Part>
          ) : null}
          <GoodToKnow tips={GOOD_TO_KNOW.material} />
        </>
      ),
    },
    style: {
      title: "Which style do you like?",
      line: `${offered.inMaterial.length} ${MATERIALS[material].name.toLowerCase()} styles are made at this size.`,
      content: (
        <>
          <div className="flex flex-wrap gap-2">
            {offered.looks.map((item) => (
              <Pill key={item.key} on={offered.shownLook === item.key} onClick={() => {
                const first = plainestFirst(offered.inMaterial.filter((styleItem) => styleItem.look === item.key), shown.height, shown.width)[0];
                if (first) change({ style: first.key });
                setLists((open) => ({ ...open, styles: false }));
                seeOutside();
              }}>{item.name}</Pill>
            ))}
          </div>
          <div className="grid grid-cols-2 items-stretch gap-2 min-[420px]:grid-cols-3 sm:grid-cols-4">{offered.shownStyles.map((item) => styleCard(item))}</div>
          {offered.shownStyles.length < offered.inLook.length || lists.styles ? <More open={lists.styles} onClick={() => setLists((open) => ({ ...open, styles: !open.styles }))} all={`Show all ${offered.inLook.length}`} fewer="Show fewer" /> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.style} />
        </>
      ),
    },
    colour: {
      title: "What colour?",
      line: type === "stained" ? "Every stain is the same price." : type === "painted" ? "Every paint colour is the same price." : "Factory white needs no paint.",
      content: (
        <>
          {offered.types.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {(["stained", "painted", "white"] as const).filter((key) => offered.types.includes(key)).map((key) => (
                <Pill key={key} on={type === key} onClick={() => { if (key === type) return; setLists((open) => ({ ...open, colours: false })); pick(`type:${key}`); seeOutside(); }}>{FINISH_TYPE[key]} {tag(`type:${key}`, type === key, true)}</Pill>
              ))}
            </div>
          ) : null}
          {colours.length ? (
            <div className="grid grid-cols-4 items-start gap-x-3 gap-y-3.5 sm:grid-cols-6">
              {shownColours.map((item) => (
                <Swatch key={item.name} name={item.name} on={shown.outside?.colour === item.name} style={item.style}
                  onClick={() => { change({ outside: { type: type as "painted" | "stained", colour: item.name } }); seeOutside(); }} />
              ))}
            </div>
          ) : null}
          {shownColours.length < colours.length || lists.colours ? <More open={lists.colours} onClick={() => setLists((open) => ({ ...open, colours: !open.colours }))} all={`Show all ${colours.length}`} fewer="Show fewer" /> : null}
          {style && smoothStyle(pipe, style) ? <Note>This door has a smooth surface, so it is painted. Want a wood look? Pick fiberglass and a wood-grain style.</Note> : null}
          {type === "painted" ? <Note>{PAINT_COLOUR_NOTE}</Note> : type === "stained" ? <Note>Colours on screen are approximate: show the customer Palma&apos;s stain samples.</Note> : null}
          <Part title="Frame">
            <div className="flex flex-wrap gap-2">
              {([["match", "Same as the door"], ["black", "Black"], ["white", "White"]] as const).map(([key, text]) => <Pill key={key} on={shown.frame === key} onClick={() => { pick(`frame:${key}`); seeOutside(); }}>{text} {tag(`frame:${key}`, shown.frame === key, true)}{key !== "match" && windowsIn.includes(key) ? <Matches text="Like the windows" onDark={shown.frame === key} /> : null}</Pill>)}
            </div>
          </Part>
          <Part title="Inside of the door">
            <div className="flex flex-wrap gap-2">
              {/* Picking an inside colour turns the door round to show it. */}
              {([["white", "White"], ["match", "Same as outside"]] as const).map(([key, text]) => <Pill key={key} on={shown.inside === key} onClick={() => { pick(`inside:${key}`); setView("inside"); }}>{text} {tag(`inside:${key}`, shown.inside === key, true)}</Pill>)}
            </div>
          </Part>
          <GoodToKnow tips={GOOD_TO_KNOW.colour} />
        </>
      ),
    },
    glass: {
      title: "How much glass?",
      line: "More glass means a brighter hall; less glass, more privacy.",
      content: (
        <>
          {kinds.length > 1 ? (
            <Part title={pair ? "In the doors" : "In the door"}>
              <div className="grid grid-cols-3 items-stretch gap-2 sm:grid-cols-4">
                {kinds.map((kind) => {
                  const on = glass.kind === kind;
                  return (
                    <button key={kind} type="button" aria-pressed={on} onClick={() => { pick(`kind:${kind}`); seeOutside(); }} className={`flex w-full min-w-0 flex-col items-stretch justify-start rounded-xl p-2 text-left ${pickClass(on)}`}>
                      <span className="flex h-28 w-full items-center justify-center [&>svg]:h-full [&>svg]:w-auto"><ChoiceDrawing catalog={pipe} choices={{ ...shown, layout: baseLayouts(pipe)[0]?.key, transom: false, frame: "match", glass: { kind, privacy: glass.privacy }, sideGlass: undefined }} size={112} /></span>
                      <span className="mt-2 block text-[0.8rem] font-semibold leading-tight text-[#08243a]">{GLASS_KIND_LABELS[kind]}</span>
                      <span className="mt-auto block pt-1">{tag(`kind:${kind}`, on)}</span>
                    </button>
                  );
                })}
              </div>
            </Part>
          ) : <Note>{style?.name ?? "This style"} comes as a solid door. Want glass in the door? Try a flat or panel style{sides ? "" : ", or add glass beside the door under Size"}.</Note>}
          {anyGlass ? (
            <Part title={doorLit ? "Type of glass" : sideWord}>
              <div className="grid gap-2 sm:grid-cols-3">
                {PRIVACIES.map((key) => {
                  const on = (doorLit ? glass.privacy : shown.sideGlass?.privacy || glass.privacy) === key;
                  return (
                    <button key={key} type="button" aria-pressed={on} onClick={() => pick(`privacy:${key}`)} className={`flex flex-col justify-start rounded-xl px-3 py-2.5 text-left ${pickClass(on)}`}>
                      <span className="flex w-full items-baseline justify-between gap-2 text-[0.9rem] font-semibold text-[#08243a]">{PRIVACY_LABELS[key].label}{tag(`privacy:${key}`, on, true)}</span>
                      <span className="mt-0.5 block text-[0.78rem] leading-snug text-[#4d6577]">{PRIVACY_LABELS[key].line}</span>
                    </button>
                  );
                })}
              </div>
              {doorLit && (sides || layout?.transom) ? (
                <div className="max-w-sm">
                  <Pick label={sideWord} value={sideValue} onChange={(key) => pick(`side:${key}`)}
                    options={[["same", inWords("side:same", "Same as the door", sideValue === "same")] as [string, string],
                      ...PRIVACIES.map((key) => [key, inWords(`side:${key}`, PRIVACY_LABELS[key].label, sideValue === key)] as [string, string]),
                      ...(sides ? forSide.map((item) => [`d:${item.name}`, inWords(`side:d:${item.name}`, `${item.name} design`, sideValue === `d:${item.name}`)] as [string, string]) : [])]} />
                </div>
              ) : null}
            </Part>
          ) : null}
          {anyGlass && designList.length ? (
            <div className="space-y-2.5">
              <More open={showDesigns} onClick={() => { setLists((open) => ({ ...open, decorating: !showDesigns })); if (designOn) pick("design:"); }} all={`Add a decorative design (${designList.length})`} fewer={designOn ? "Remove the decorative design" : "Hide decorative designs"} />
              {showDesigns ? (
                <>
                  <Note>Only designs made for {doorLit ? "this door and glass size" : "the side glass"} are listed. Privacy is out of 10: higher hides more.</Note>
                  <div className="grid grid-cols-3 items-start gap-2.5 sm:grid-cols-4">
                    <button type="button" aria-pressed={!designOn} onClick={() => { setLists((open) => ({ ...open, decorating: true })); pick("design:"); }} className="flex flex-col items-stretch justify-start text-left">
                      <span className={`flex aspect-[9/14] w-full items-center justify-center rounded-lg border-2 bg-gradient-to-r from-[#cdd3d8] via-white to-[#cdd3d8] text-[0.8rem] font-bold text-[#4d6577] ${!designOn ? "border-[#1b74ae]" : "border-[#cfdce6]"}`}>Plain</span>
                      <span className="mt-1 block text-[0.78rem] leading-tight text-[#08243a]">No design</span>{tag("design:", !designOn)}
                    </button>
                    {shownDesigns.map((item) => {
                      const on = designOn === item.name;
                      const src = glassDesignSrc(glassDesignKey(item.name));
                      return (
                        <button key={item.key} type="button" aria-pressed={on} onClick={() => { pick(`design:${item.name}`); seeOutside(); }} className="flex w-full flex-col items-stretch justify-start text-left">
                          <span className={`block aspect-[9/14] w-full rounded-lg border-2 bg-cover bg-top ${on ? "border-[#1b74ae]" : "border-[#cfdce6]"}`} style={src ? { backgroundImage: `url(${src})` } : { background: "#e3edf5" }} />
                          <span className={`mt-1 block text-[0.78rem] leading-tight text-[#08243a] ${on ? "font-bold" : ""}`}>{item.name}</span>
                          {tag(`design:${item.name}`, on)}
                          <span className="block text-[0.7rem] text-[#5f7384]">Privacy {item.privacy}</span>
                        </button>
                      );
                    })}
                  </div>
                  {designList.length > shownDesigns.length || lists.designs ? <More open={lists.designs} onClick={() => setLists((open) => ({ ...open, designs: !open.designs }))} all={`Show all ${designList.length} designs`} fewer="Show fewer designs" /> : null}
                  {doorLit && designOn && sides && !shown.sideGlass ? (
                    forSide.some((item) => item.name === designOn) ? <Note>The side glass gets {designOn} too; change it in {sideWord.toLowerCase()} above.</Note> : <Note>{designOn} isn&apos;t made for the side glass, so it stays {PRIVACY_LABELS[glass.privacy].label.toLowerCase()}.</Note>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
          {(doorLit || sides > 0) && !designList.length ? <Note>Decorative glass designs aren&apos;t made for {doorLit ? "this glass size" : "the side glass at this height"}.</Note> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.glass} />
        </>
      ),
    },
    handle: {
      title: pullBars ? "Handle set or pull bar?" : "Which handle?",
      line: "Either way the door locks at several points along its edge, so it closes tighter and is harder to force.",
      content: (
        <>
          {pullBars ? (
            <div className="grid grid-cols-2 gap-3">
              {([["handleset", "Handle set", "A lever to open and a key to lock"], ["pull_bar", "Pull bar", "A long bar to pull, with its own lock"]] as const).map(([key, title, note]) => (
                <ChoiceCard key={key} on={handleKind === key} title={title} note={note} onClick={() => { if (handleKind !== key) pick(`handle:${key}`); seeOutside(); }}
                  price={showPrices && handleKind !== key ? added(`handle:${key}`) : undefined} />
              ))}
            </div>
          ) : null}
          {handleKind === "handleset" ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                {rows.map((item) => {
                  const on = row?.item === item.item;
                  return (
                    <button key={item.item} type="button" aria-pressed={on} onClick={() => pick(`row:${item.item}`)} className={`flex min-w-0 flex-col items-stretch gap-1 rounded-xl p-2.5 text-left ${pickClass(on)}`}>
                      <HandleThumbs models={item.models || []} />
                      <span className="text-[0.84rem] font-semibold leading-tight text-[#08243a]">{item.label.replace(/^\[NEW\]\s*/, "").replace(/\s*\((?:Black|Satin|Active)[^)]*\)\s*$/, "")}</span>
                      {showPrices ? tag(`row:${item.item}`, on) : <Signs count={handleSigns(item)} className="text-[0.74rem]" />}
                    </button>
                  );
                })}
              </div>
              {row && (row.models?.length ?? 0) > 1 ? (
                <Part title="Shape" now="Same price">
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {(row.models || []).map((model) => {
                      const on = sameHandle(hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model, model);
                      return (
                        <button key={model} type="button" aria-pressed={on} onClick={() => change({ hardware: { type: "handleset", row: row.item, model, finish: hardware?.type === "handleset" ? hardware.finish : undefined } })}
                          className={`flex flex-col items-stretch rounded-xl p-2 text-left ${pickClass(on)}`}>
                          <HandleImage model={model} />
                          <span className="mt-1 text-[0.76rem] font-semibold leading-tight text-[#08243a]">{handlePhoto(model)?.name ?? model}</span>
                        </button>
                      );
                    })}
                  </div>
                </Part>
              ) : null}
              {row && finishes.length ? (
                <div className="flex flex-wrap gap-2">
                  {finishes.map((finish) => {
                    const on = (hardware?.type === "handleset" ? hardware.finish : selection.standard.handle_finish) === finish;
                    return <Pill key={finish} on={on} onClick={() => change({ hardware: { type: "handleset", row: row.item, model: hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model || row.models?.[0], finish } })}>{finish === "Satin Nickel" ? "Satin nickel (stainless look)" : finish}</Pill>;
                  })}
                </div>
              ) : null}
            </>
          ) : null}
          {hardware?.type === "pull_bar" && pullBars ? (
            <>
              <Part title={pair ? "Length, both doors" : "Length"}>
                <div className="flex flex-wrap gap-2">{lengths.map((length) => <Pill key={length} on={hardware.length === length} onClick={() => pick(`bar:${length}`)}>{length}&quot; ({Math.round((length / 12) * 10) / 10} ft) {tag(`bar:${length}`, hardware.length === length, true)}</Pill>)}</div>
              </Part>
              <Part title="Bar colour">
                <div className="flex flex-wrap gap-2">{pullBars.finishes.map((finish) => <Pill key={finish.key} on={hardware.finish === finish.key} onClick={() => pick(`finish:${finish.key}`)}>{finish.key === "satin" ? "Satin (stainless look)" : finish.label} {tag(`finish:${finish.key}`, hardware.finish === finish.key, true)}</Pill>)}</div>
              </Part>
            </>
          ) : null}
          <Part title={pair ? "Everyday door" : "Which side is the handle on?"} now="Seen from outside">
            <div className="flex flex-wrap gap-2">
              {(pair ? [["left", "Left door"], ["right", "Right door"]] as const : [["right", "On the left"], ["left", "On the right"]] as const).map(([key, text]) => <Pill key={key} on={shown.hinge === key} onClick={() => change({ hinge: key })}>{text}</Pill>)}
            </div>
          </Part>
          <GoodToKnow tips={GOOD_TO_KNOW.handle} />
        </>
      ),
    },
    price: {
      title: changing ? (same ? "The door on the estimate" : "Your changed door, installed") : editing && savedAs >= 0 ? `${optionName(savedAs)}, installed` : "Your door, installed",
      line: changing ? (same ? "Pick what to change below, or tap a step above. The price moves with it." : "Save it to put this door in place of the one on the estimate.") : "Save each door the customer likes, then make the estimate with them side by side.",
      content: (
        <>
          <div className="rounded-xl bg-[#08243a] p-5 text-white lg:p-6">
            <p className={`text-[2.4rem] font-bold leading-none tracking-tight tabular-nums ${total == null ? "opacity-60" : ""}`}>{total != null ? money(total) : price?.error || priceError ? "Not priced" : "Pricing…"}</p>
            {price?.error || priceError ? <p className="mt-2 text-sm text-[#ffd5a8]">{price?.error || priceError}{price?.error ? " Open the full door builder to price it." : ""}</p> : null}
            {total != null ? <p className="mt-2 text-[0.9rem] text-[#b9d3e6]">{money(price?.subtotal)} + {money(price?.hst)} tax. The door, its frame and hardware, and professional installation.</p> : null}
            {whole != null ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">With everything else on this estimate: <b className="text-white">{money(whole)}</b></p> : null}
            {spare ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">Done as one job, the rest of the estimate costs <b className="text-white">{money(spare)}</b> less than on its own.</p> : null}
            {changing && !same && before?.total != null && total != null ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">It was {money(before.total)}. {Math.abs((before.project_total != null && price?.project_total != null ? price.project_total - before.project_total : total - before.total)) < 0.5 ? "The estimate stays the same." : <>This changes the estimate by <b className="text-white">{difference(before.project_total != null && price?.project_total != null ? price.project_total - before.project_total : total - before.total)}</b>.</>}</p> : null}
            {changing ? (same ? null : (
              <div className="mt-4"><button type="button" onClick={() => setChoices(changing.choices!)} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Put it back as it was</button></div>
            )) : <div className="mt-4 flex flex-wrap gap-2.5">
              <button type="button" onClick={saveOption} disabled={!ready || savedAs >= 0}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-[0.92rem] font-bold text-[#08243a] hover:bg-[#e8f0f6] disabled:bg-white/15 disabled:text-white">
                <Icon name={savedAs >= 0 ? "check" : "plus"} size={17} />{saveWords}
              </button>
              {editingIndex >= 0 && savedAs < 0 ? <button type="button" onClick={updateOption} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Update {optionName(editingIndex)}</button> : null}
              {savedAs >= 0 ? <button type="button" onClick={() => goTo("material")} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Try another door</button> : null}
            </div>}
          </div>
          <Answers answers={answers} cost={showPrices ? (key) => added(key) || null : undefined} onAct={(key) => { pick(key); seeOutside(); }} />
          {saved.length ? (
            <Part title={saved.length > 1 ? "Saved, side by side" : "Saved"}>
              <div className={`grid items-stretch gap-3 ${saved.length > 2 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
                {saved.map((option, index) => {
                  const own = priceOf(`saved:${option.id}`);
                  const settled = settleChoices(pipe, option.choices);
                  const on = index === savedAs;
                  return (
                    <div key={option.id} className={`relative flex flex-col rounded-xl p-3 ${pickClass(on)}`}>
                      <button type="button" onClick={() => openOption(option)} className="flex flex-1 flex-col text-left">
                        <span className="flex h-36 w-full items-center justify-center rounded-lg bg-[#e3edf5] p-2 [&>svg]:h-full [&>svg]:w-auto"><ChoiceDrawing catalog={pipe} choices={settled} size={130} /></span>
                        <span className="mt-2 block font-bold text-[#08243a]">{optionName(index)}</span>
                        <span className="block text-[0.8rem] leading-snug text-[#4d6577]">{MATERIALS[styleOf(settled.style)?.material ?? "steel"].name}. {optionLine(pipe, option.choices)}</span>
                        <span className="mt-auto block pt-1.5 text-[1.05rem] font-bold tabular-nums text-[#08243a]">{own?.total != null ? money(own.total) : own?.error ? "Not priced" : "…"}</span>
                      </button>
                      <button type="button" className="absolute right-1.5 top-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/85 text-[#4d6577] hover:text-[#b42318]" onClick={() => removeOption(option.id)} aria-label={`Remove ${optionName(index)}`}><Icon name="close" size={15} /></button>
                    </div>
                  );
                })}
              </div>
            </Part>
          ) : null}
          <Part title="What you picked">
            <dl className="divide-y divide-[#e3ebf2] rounded-xl border border-[#dfe9f1]">
              {summary.map(([term, value, where]) => (
                <div key={term} className="flex items-baseline gap-3 px-3.5 py-2 text-[0.88rem]">
                  <dt className="w-32 shrink-0 text-[#4d6577]">{term}</dt><dd className="min-w-0 flex-1 font-semibold text-[#08243a]">{value}</dd>
                  <button type="button" onClick={() => goTo(where)} aria-label={`Change: ${term}`} className="min-h-8 text-[0.82rem] font-semibold text-[#0a5f96] hover:underline">Change</button>
                </div>
              ))}
            </dl>
          </Part>
        </>
      ),
    },
  };

  const last$ = lastPrice.current;
  return (
    <>
      <DesignerShell
        label="Design a door" steps={STEPS} step={step} seen={seen} onStep={goTo} exit={`/projects/${projectId}`}
        title={body[step].title} line={body[step].line}
        menu={[
          ...(changing ? [{ text: "Check and save the change", onClick: () => setPhase("check") }, ...(same ? [] : [{ text: "Put it back as it was", onClick: () => setChoices(changing.choices!) }])]
            : saved.length ? [{ text: "Check and make the estimate", onClick: () => setPhase("check") }] : []),
          { text: showPrices ? "Hide prices beside the choices" : "Show prices beside the choices", onClick: () => setShowPrices(!showPrices) },
          { text: "Design the windows", href: `/windows/walkthrough?projectId=${projectId}` },
          changing ? { text: "Design another door", href: `/doors/walkthrough?projectId=${projectId}` }
            : { text: "Start over", onClick: () => { if (window.confirm("Start over? The designs here are cleared (nothing is on the estimate yet).")) startOver(); } },
        ]}
        picture={(
          <>
            {preview(false)}
            <div className="pointer-events-none absolute left-2 right-2 top-2 flex items-start justify-between gap-3 lg:left-4 lg:right-4 lg:top-4">
              <div role="group" aria-label="Show the door" className="pointer-events-auto flex rounded-full bg-white/85 p-0.5 shadow-[0_2px_10px_rgba(8,36,58,0.2)] backdrop-blur-md">
                {tabs.map(([key, text, icon]) => {
                  const on = view === key;
                  return (
                    <button key={key} type="button" aria-pressed={on} onClick={() => setView(key)}
                      className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[0.78rem] font-semibold transition-colors lg:px-3.5 lg:text-[0.82rem] ${on ? "bg-[#08243a] text-white" : "text-[#08243a] hover:bg-white"}`}>
                      <Icon name={icon} className="max-sm:hidden" />{text}
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={() => setBig(true)} aria-label="Enlarge the door" className="pointer-events-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/85 text-[#08243a] shadow-[0_2px_10px_rgba(8,36,58,0.2)] hover:bg-white"><Icon name="enlarge" size={16} /></button>
            </div>
            <p className="pointer-events-none absolute bottom-3 left-3 right-3 hidden lg:bottom-4 lg:left-4 lg:block">
              <span className="inline-block max-w-full truncate rounded-full bg-[#08243a]/80 px-4 py-2 text-[0.82rem] font-semibold text-white backdrop-blur-md">{style?.name}, {colourText.toLowerCase()} · {caption}</span>
            </p>
          </>
        )}
        price={total != null ? money(total) : price?.error || priceError ? "Not priced" : last$?.total != null ? <span className="opacity-50">{money(last$.total)}</span> : "Pricing…"}
        priceNote={priceError ? <button type="button" className="font-semibold text-[#b42318] underline" onClick={() => setTries((n) => n + 1)}>{priceError} Try again</button>
          : price?.error ? price.error
            : `${MATERIALS[material].name} door, installed, tax included`}
        action={step !== "price" ? undefined : changing ? { text: "Save the change", onClick: () => setPhase("check"), disabled: !ready || same } : savedAs < 0 && saved.length ? { text: saveWords, onClick: saveOption, disabled: !ready }
          : { text: "Make the estimate", onClick: () => { if (!saved.length) saveOption(); setPhase("check"); }, disabled: !ready }}
      >
        {built.notes.length ? <div className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">{built.notes.map((note) => <p key={note}>{note}</p>)}</div> : null}
        {body[step].content}
      </DesignerShell>

      {big ? (
        <div role="dialog" aria-modal="true" aria-label={style?.name || "Your door"} onClick={() => setBig(false)}
          className="fixed inset-0 z-[100] flex flex-col bg-[#08243a]/95 px-4 pb-4 pt-4 backdrop-blur-sm">
          <div className="flex items-start justify-between gap-3 text-white">
            <div className="min-w-0">
              <p className="text-lg font-bold leading-tight">{style?.name ?? "Your door"}</p>
              <p className="text-sm text-white/75">{colourText}, {caption}</p>
            </div>
            <button type="button" onClick={() => setBig(false)} aria-label="Close" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"><Icon name="close" size={22} /></button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center pt-3">
            <div className="flex max-h-full w-full items-center justify-center" onClick={(event) => event.stopPropagation()}>{preview(true)}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Which door to change, when there are several; or why this one opens in the full builder. */
function PickDoor({ projectId, catalog, doors, builder, tiers }: { projectId: string; catalog: PipelineCatalog; doors: OpenedDoor[]; builder: OpenedDoor | null; tiers: EstimateTier[] }) {
  const shown = builder ? [builder] : doors;
  return (
    <section className="pb-8 text-[#08243a] xl:-mx-12">
      <div aria-hidden="true" className="fixed inset-0 -z-10 bg-[#eaf2f9]" />
      <div className="mb-6 px-1">
        <h2 className="text-[2rem] font-bold leading-[1.08] tracking-[-0.02em] text-[#08243a] [text-wrap:balance] sm:text-[2.6rem]">{builder ? "This door opens in the door builder" : "Which door do you want to change?"}</h2>
        <p className="mt-2 max-w-[64ch] text-[1.02rem] leading-relaxed text-[#4d6577]">{builder ? "It has something this designer doesn’t ask about, like a keypad, a cut-down size or an older style. The door builder keeps every part of it." : "It opens as it is on the estimate. The other doors stay the same."}</p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map(({ door, choices }) => {
          const spec = door.spec as DoorOpeningSpec;
          const names = tiers.filter((tier) => (tier.door_ids || []).includes(door.id)).map((tier) => tier.name);
          return (
            <li key={door.id}>
              <a href={choices ? `/doors/walkthrough?projectId=${projectId}&change=${encodeURIComponent(door.id)}` : `/doors?projectId=${projectId}&editDoors=1&editDoorId=${encodeURIComponent(door.id)}`}
                className="flex h-full flex-col rounded-2xl bg-white p-4 shadow-[0_10px_30px_rgba(8,36,58,0.08)] ring-1 ring-[#dfe9f1] hover:ring-2 hover:ring-[#248fd0]">
                <span className="flex h-44 items-center justify-center rounded-xl bg-[#e3edf5] p-3 [&>svg]:h-full [&>svg]:w-auto">{spec.pipeline ? <DoorDrawing {...selectionDrawingProps(catalog, spec.pipeline as PipelineSelection, "outside")} size={160} showDimensions={false} /> : <Icon name="door" size={40} />}</span>
                <span className="mt-3 font-bold">{door.location || "Door"}{names.length ? <span className="font-normal text-[#4d6577]"> · {names.join(", ")}</span> : null}</span>
                <span className="mt-0.5 text-[0.85rem] leading-snug text-[#4d6577]">{choices ? optionLine(catalog, choices) : door.description}</span>
                <span className="mt-auto pt-3 text-[0.88rem] font-bold text-[#0a5f96]">{choices ? "Change this door" : "Open it in the door builder"}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[0.9rem] font-semibold text-[#0a5f96]">
        <a href={`/doors/walkthrough?projectId=${projectId}`} className="hover:underline">Design another door instead</a>
        <a href={`/projects/${projectId}`} className="hover:underline">Back to the estimate</a>
      </p>
    </section>
  );
}

/** The opening width box: typed freely, kept as a number once it is one. */
function OpeningInput({ value, onChange }: { value?: number; onChange: (value: number | undefined) => void }) {
  const [text, setText] = useState(value ? String(value) : "");
  return (
    <input type="text" inputMode="decimal" value={text} placeholder="e.g. 60.5"
      onChange={(event) => { const next = event.target.value.replace(/[^0-9.]/g, "").slice(0, 6); setText(next); const number = Number(next); onChange(number >= 20 && number <= 200 ? number : undefined); }}
      className="min-h-11 w-full min-w-0 rounded-lg bg-transparent px-3 text-base text-[#08243a] placeholder:text-[#5f7384]/70 focus:outline-none" />
  );
}

// ---------------------------------------------------------------- the rep's check

function CheckStep({ catalog, saved, priceOf, location, onLocation, onRep, onOpen, onBack, onMake, busy, locked, error, existingOptions, estimateNames, change }: {
  catalog: PipelineCatalog; saved: SavedOption[]; priceOf: (option: SavedOption) => DoorPrice | null; location: string; onLocation: (value: string) => void;
  onRep: (patch: NonNullable<WalkChoices["rep"]>) => void; onOpen: (option: SavedOption) => void; onBack: () => void; onMake: () => void; busy: boolean; locked: boolean;
  error: string | null; existingOptions: number; estimateNames: string[];
  /** A door on the estimate that was opened again: nothing new is added. */
  change?: { nothing: boolean; notes: string[]; was: number | null };
}) {
  const one = saved.length === 1 && !existingOptions;
  const first = buildSelection(catalog, settleChoices(catalog, saved[0].choices)).selection;
  const rep = saved[0].choices.rep || {};
  const depths = frameDepths(catalog, first);
  const sillChoices = sills(catalog, first);
  const group = (label: string, options: Array<[string, string]>, value: string, onChange: (key: string) => void) => (
    <div>
      <p className="mb-1.5 text-[0.8rem] font-semibold text-[#08243a]">{label}</p>
      <div className="flex flex-wrap gap-1.5">{options.map(([key, text]) => <Pill key={key} on={value === key} onClick={() => onChange(key)}>{text}</Pill>)}</div>
    </div>
  );
  return (
    <div className="bg-white shadow-[0_18px_50px_rgba(8,36,58,0.12)] lg:rounded-2xl">
      <div className="grid gap-8 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:px-8 lg:py-8">
        <div className="space-y-7">
          <Step id="check-where" n={1} title="Where is it">
            <label className="block rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30">
              <input className="min-h-11 w-full rounded-lg bg-transparent px-3 text-base text-[#08243a] focus:outline-none" value={location} onChange={(event) => onLocation(event.target.value)} aria-label="Where is it" />
            </label>
          </Step>
          <Step id="check-frame" n={2} title="Frame and trim" now={saved.length > 1 ? "On every option" : undefined}>
            {group("Frame depth", depths.map((depth) => [depth.key, depth.label]), first.frame_depth || "", (frame_depth) => onRep({ frame_depth }))}
            {catalog.brickmoulds?.length ? group("Brickmould", catalog.brickmoulds.map((item) => [item.key, item.label]), rep.brickmould || first.standard.brickmould || "", (brickmould) => onRep({ brickmould: brickmould as PipelineSelection["standard"]["brickmould"] })) : null}
            {group("Sill", sillChoices.map((item) => [item.key, item.label]), first.standard.sill || "", (sill) => onRep({ sill }))}
            {catalog.hinges?.length ? group("Hinges", catalog.hinges.map((item) => [item.key, item.label]), first.standard.hinges || "", (hinges) => onRep({ hinges: hinges as PipelineSelection["standard"]["hinges"] })) : null}
          </Step>
        </div>
        <Step id="check-options" n={3} title={saved.length > 1 ? `${saved.length} options` : "The door"}>
          <div className="space-y-3">
            {saved.map((option, index) => {
              const settled = settleChoices(catalog, option.choices);
              const built = buildSelection(catalog, settled);
              const own = priceOf(option);
              return (
                <div key={option.id} className="flex flex-col gap-4 rounded-xl border border-[#dfe9f1] p-4 sm:flex-row">
                  <div className="shrink-0 rounded-lg bg-[#e3edf5] p-2"><ChoiceDrawing catalog={catalog} choices={settled} size={120} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      {change || one ? <p className="font-bold text-[#08243a]">{optionLine(catalog, settled)}</p> : <p className="font-bold text-[#08243a]">{optionName(index)} <span className="font-normal text-[#4d6577]">· {optionLine(catalog, settled)}</span></p>}
                      <p className="text-lg font-bold text-[#08243a]">{own?.total != null ? money(own.total) : own?.error ? <span className="text-sm text-[#b42318]">Not priced</span> : "…"}</p>
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[0.8rem] leading-snug text-[#4d6577]">
                      {walkAssumptions(catalog, settled, built.selection).map((line) => <li key={line}>{line}</li>)}
                      {built.notes.map((line) => <li key={line} className="text-[#7a4a00]">{line}</li>)}
                    </ul>
                    <button type="button" className="mt-2 text-[0.85rem] font-semibold text-[#0a5f96] hover:underline" onClick={() => onOpen(option)}>{change || one ? "Change this door" : "Change this option"}</button>
                  </div>
                </div>
              );
            })}
          </div>
        </Step>
      </div>
      <div className="space-y-3 px-5 pb-6 lg:px-8">
        <p className="text-[0.8rem] leading-snug text-[#4d6577]">
          {change ? (change.nothing ? "Nothing is different from the estimate yet." : change.was != null ? `It was ${money(change.was)} on the estimate, at today’s prices.` : "") : saved.length > 1 || existingOptions ? `${saved.length > 1 ? "Each design becomes a door option" : "The door becomes another door option"} the customer chooses between${existingOptions || estimateNames[0] !== optionName(0) ? `, on the estimate as ${estimateNames.join(" and ")} (it has ${existingOptions} door option${existingOptions === 1 ? "" : "s"} already)` : ""}.` : "The door is added to the estimate."} Open any door in the full builder afterwards for extras.
        </p>
        {locked ? <p className="w-full rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">This estimate is finalized: make a revision on the project page to {change ? "change" : "add"} doors.</p> : null}
        {change?.notes.map((note) => <p key={note} className="w-full rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">{note}</p>)}
      </div>
      <div className={CHECK_BAR}>
        <CheckPrice totals={saved.map((option) => priceOf(option)?.total ?? null)} />
        <button type="button" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#1b74ae] px-6 text-sm font-bold text-white hover:bg-[#0a5f96] disabled:opacity-60" onClick={onMake} disabled={busy || locked || change?.nothing}>
          {change ? (busy ? "Saving the change…" : "Save the change") : busy ? "Making the estimate…" : saved.length > 1 ? `Make estimate with ${saved.length} door options` : "Make estimate"}<Icon name="arrow" size={16} />
        </button>
        <button type="button" className="text-[0.85rem] font-semibold text-[#0a5f96] hover:underline" onClick={onBack}>Back to designing</button>
        {error ? <p className="w-full text-sm font-bold text-[#b42318]" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}
