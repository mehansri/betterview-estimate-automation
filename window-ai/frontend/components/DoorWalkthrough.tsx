"use client";

import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import DoorDrawing, { drawingFrameSize, finishHex, stainSwatchUrl } from "@/components/DoorDrawing";
import { HandleImage, HandleThumbs, sameHandle } from "@/components/DoorHandlePicker";
import HouseScene, { HOUSES, type SceneLabel } from "@/components/HouseScene";
import { money } from "@/components/configurator/parts";
import { PAINT_COLOUR_NOTE } from "@/components/estimate/DoorOpeningCard";
import { isDoorOption } from "@/components/estimate/OptionTiersCard";
import { selectionDrawingProps } from "@/components/selectionDrawing";
import {
  appendCustomerEstimateLines,
  type CommercialSettings,
  type CustomerDoorOpening,
  type CustomerEstimate,
  type DoorCatalog,
  type DoorOpeningSpec,
  type DoorProjectResponse,
  fetchCustomerEstimate,
  fetchDoorCatalog,
  isLockedStatus,
  priceCustomerEstimate,
  quoteDoors,
  updateCustomerEstimate,
} from "@/lib/api";
import { glassDesignKey, glassDesignSrc } from "@/lib/doorGlass";
import { handleFinishes, handlePhoto } from "@/lib/doorHandles";
import { frameDepths, type PipelineCatalog, type PipelineSelection, pullBarLengths, sills, specFromSelection } from "@/lib/doorPipeline";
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
  optionLine,
  optionName,
  outsideTypes,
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
import { stainKey } from "@/lib/palmaColours";
import { describeDoorLine } from "@/lib/productDescriptions";
import { estimateToDraft, newEstimateLineId } from "@/lib/quoteHandoff";

/**
 * Designing an entry door with the customer at the home visit: the website's "Build your door" (Betterview
 * components/guides/DoorBuilder.jsx) with the same page, picture and controls: the door on a house (or drawn to
 * scale, or from inside) stays in view while the numbered choices scroll past, and every tap redraws it. Unlike the
 * website, the choices are Palma's real rows for this size, the price is exact (shown in "Your door", under the
 * builder; while designing, styles and handles compare with $ signs), each design is saved as an option (A, B, C…),
 * and the rep checks what was assumed before making the estimate.
 *
 * The door is the configurator's own selection (lib/doorWalkthrough.ts buildSelection), so it prices, draws and
 * prints exactly as a door built in /doors, and the rep can open it there afterwards for anything not asked here.
 */

type Phase = "design" | "check";
type View = "home" | "plain" | "inside";
type SavedOption = { id: string; choices: WalkChoices };
type Kept = { choices: WalkChoices; saved: SavedOption[]; location: string; editing: string | null; phase: Phase };
type Quote = { key: string; response?: DoorProjectResponse; error?: string };

const keptKey = (projectId: string) => `door-walkthrough:${projectId}`;

function readKept(projectId: string): Kept | null {
  try {
    const raw = window.sessionStorage.getItem(keptKey(projectId));
    const kept = raw ? (JSON.parse(raw) as Kept & { step?: string }) : null;
    if (!kept || !kept.choices || !Array.isArray(kept.saved)) return null;
    return { ...kept, phase: kept.phase === "check" || kept.step === "check" ? "check" : "design" };
  } catch {
    return null;
  }
}

// The website builder's lists, in its order: the paints most people ask for, and the stains shown first.
const POPULAR_PAINTS = ["Black", "Iron Ore", "Graphite", "Slate", "Dover Gray", "Pebble", "Cashmere", "Bright White",
  "Espresso", "Commercial Brown", "Sandstone", "Midnight Surf", "Wedgewood Blue", "Forest Green", "Burgundy", "Red"];
const FIRST_STAINS = ["teak", "rustic-cherry", "white-oak", "dark-walnut", "charcoal-grey", "english-oak", "driftwood", "red-mahogany", "timber-grey", "bleached-oak"];
const GROUP_SIGNS: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 };
const LAYOUT_SHORT: Record<string, string> = { single: "Door only", single_1sl: "Glass one side", single_2sl: "Glass both sides", double: "Double door", double_2sl: "Double + glass" };
const MATERIAL_NOTE = { steel: "Strong, best value, painted.", fiberglass: "Looks like wood; can be stained or painted. Always a multipoint lock." } as const;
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

/** This design's own price: the first opening quoted (the others are the doors on every option). */
function doorPrice(response: DoorProjectResponse): { subtotal: number; hst: number; total: number } | null {
  const opening = response.openings[0];
  return opening ? { subtotal: opening.sell, hst: opening.hst, total: opening.customer_total } : null;
}

/** "Black paint", "Teak stain", "Factory white". */
function finishName(outside: WalkChoices["outside"]) {
  if (!outside) return "";
  if (outside.type === "white") return "Factory white";
  return `${outside.colour} ${outside.type === "stained" ? "stain" : "paint"}`;
}

/** The plainest style first, as the website lists each look. */
function plainestFirst(list: DoorStyle[], height?: string, width?: number) {
  return [...list].sort((a, b) => styleSigns(a, height, width) - styleSigns(b, height, width) || a.name.length - b.name.length);
}

// ---------------------------------------------------------------- the website builder's controls

const ICONS = {
  check: ["M20 6 9 17l-5-5"],
  plus: ["M5 12h14", "M12 5v14"],
  down: ["m6 9 6 6 6-6"],
  up: ["m18 15-6-6-6 6"],
  home: ["M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"],
  ruler: ["M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z", "m14.5 12.5 2-2", "m11.5 9.5 2-2", "m8.5 6.5 2-2", "m17.5 15.5 2-2"],
  door: ["M11 20H2", "M11 4.562v16.157a1 1 0 0 0 1.242.97L19 20V5.562a2 2 0 0 0-1.515-1.94l-4-1A2 2 0 0 0 11 4.561z", "M11 4H8a2 2 0 0 0-2 2v14", "M14 12h.01", "M22 20h-3"],
  enlarge: ["M15 3h6v6", "M9 21H3v-6", "m21 3-7 7", "m3 21 7-7"],
  arrow: ["M5 12h14", "m12 5 7 7-7 7"],
  close: ["M18 6 6 18", "m6 6 12 12"],
} as const;

function Icon({ name, size = 15, className = "" }: { name: keyof typeof ICONS; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      {ICONS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

/** A box with a line round it that is picked or not: the builder's one button style, in a few shapes. */
const pickClass = (on: boolean) => `border transition-colors ${on ? "border-[#08243a] bg-[#eef5fb] shadow-[inset_0_0_0_1px_#08243a]" : "border-[#cfdce6] bg-white hover:border-[#248fd0]"}`;

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-[0.85rem] font-semibold leading-tight transition-colors ${
        on ? "border-[#08243a] bg-[#08243a] text-white" : "border-[#cfdce6] bg-white text-[#08243a] hover:border-[#248fd0]"}`}>
      {children}
    </button>
  );
}

/** Two or three choices in one bar. */
function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: Array<[T, string]>; value: T; onChange: (key: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg bg-[#e8f0f6] p-1">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={`min-h-9 flex-1 rounded-md px-3 text-[0.85rem] font-semibold transition-colors ${value === key ? "bg-white text-[#08243a] shadow-[0_1px_3px_rgba(8,36,58,0.18)]" : "text-[#4d6577] hover:text-[#08243a]"}`}>{text}</button>
      ))}
    </div>
  );
}

/** A labelled drop-down: the tablet's own picker, with the label inside the box. */
function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (key: string) => void; options: Array<[string, string]> }) {
  return (
    <label className="relative block min-w-0 rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30 hover:border-[#248fd0]">
      <span className="pointer-events-none absolute left-3 top-1.5 text-[0.72rem] text-[#4d6577]">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}
        className="block h-[3.25rem] w-full cursor-pointer appearance-none truncate rounded-lg border-0 bg-transparent bg-none pb-1 pl-3 pr-8 pt-5 text-base font-semibold leading-tight text-[#08243a] outline-none sm:text-[0.88rem]">
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      <Icon name="down" size={16} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#4d6577]" />
    </label>
  );
}

/** One colour: a swatch with its name underneath. */
function Swatch({ on, onClick, name, style }: { on: boolean; onClick: () => void; name: string; style: React.CSSProperties }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="group flex w-full flex-col items-stretch justify-start text-center">
      <span className={`block aspect-[1.7] w-full rounded-md bg-cover bg-center ring-offset-2 ring-offset-white ${on ? "ring-2 ring-[#1b74ae]" : "ring-1 ring-black/10 group-hover:ring-2 group-hover:ring-[#9cc4de]"}`} style={style} />
      <span className={`mt-1.5 block text-[0.72rem] leading-tight ${on ? "font-bold text-[#08243a]" : "text-[#33526a]"}`}>{name}</span>
    </button>
  );
}

function Step({ id, n, title, now, tips, children }: { id: string; n: number; title: string; now?: ReactNode; tips?: readonly string[]; children: ReactNode }) {
  return (
    <fieldset id={id} className="min-w-0 scroll-mt-4">
      <legend className="float-left mb-2.5 flex w-full items-baseline justify-between gap-3">
        <span className="shrink-0 text-[1.02rem] font-bold text-[#08243a]">{n}. {title}</span>
        {now ? <span className="truncate text-[0.8rem] text-[#4d6577]">{now}</span> : null}
      </legend>
      <div className="clear-both space-y-2.5">
        {children}
        {tips?.length ? <GoodToKnow tips={tips} /> : null}
      </div>
    </fieldset>
  );
}

/** A step's "Good to know": a few plain points the rep opens when the customer asks. Closed until then. */
function GoodToKnow({ tips }: { tips: readonly string[] }) {
  return (
    <details className="group rounded-lg bg-[#eef5fb] text-[0.82rem] leading-snug text-[#08243a] open:pb-2.5">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 font-bold text-[#0a5f96] [&::-webkit-details-marker]:hidden">
        Good to know
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <ul className="space-y-1.5 px-3">
        {tips.map((tip) => <li key={tip} className="relative pl-3.5 before:absolute before:left-0 before:top-[0.5em] before:h-1.5 before:w-1.5 before:rounded-full before:bg-[#248fd0]">{tip}</li>)}
      </ul>
    </details>
  );
}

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
  style: [
    "Fiberglass looks like wood, can be stained or painted, and won't dent or rust. Steel is strong and the best value, and is painted.",
    "$ signs compare the styles at this size. The exact price, installed, is under the builder.",
    "Only styles Palma makes in the size picked are shown: change the size and the list changes.",
  ],
  colour: [
    "Stain shows the wood grain through the colour; paint gives one solid colour. Paint costs a little less than stain.",
    "The inside can be a different colour from the outside. White inside goes with most interior trim.",
    "The frame can match the door or contrast with it: a black frame is popular on modern homes.",
    "Colours on screen are approximate, so check the final choice against Palma's samples.",
  ],
  glass: [
    "More glass means a brighter hall; less glass, more privacy.",
    "Clear glass shows the view. Textured and frosted glass still let the light in but blur what's behind them.",
    "Decorative designs are rated for privacy out of 10: the higher the number, the more it hides.",
    "The glass beside the door can be plainer than the door's, for privacy where people walk past.",
  ],
  handle: [
    "Every door here locks at several points along its edge (a multipoint lock), so it closes tighter and is harder to force.",
    "A handle set has a lever to open and a key to lock. A pull bar is a long bar to pull the door open, with its own lock.",
    "The handle side is as seen from outside; the hinges are on the other edge, and the door opens inward.",
    "A keypad or smart lock is added in the full door builder afterwards.",
  ],
} as const;

const Note = ({ children }: { children: ReactNode }) => <p className="text-[0.8rem] leading-snug text-[#4d6577]">{children}</p>;

/** "Show all 16" under a short list. */
function More({ open, onClick, all, fewer }: { open: boolean; onClick: () => void; all: string; fewer: string }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="inline-flex min-h-9 items-center gap-1 text-[0.85rem] font-semibold text-[#0a5f96] hover:underline">
      {open ? fewer : all}<Icon name={open ? "up" : "down"} />
    </button>
  );
}

/** $ signs, as the website shows them: green, one to four. */
function Signs({ count, className = "" }: { count: number; className?: string }) {
  return <span className={`font-bold text-[#1f7a3a] ${className}`} title="Compared with our other doors: $ is the lowest price">{"$".repeat(count)}</span>;
}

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

// ---------------------------------------------------------------- the walkthrough

export default function DoorWalkthrough({ projectId }: { projectId: string }) {
  const [catalog, setCatalog] = useState<DoorCatalog | null>(null);
  const [project, setProject] = useState<CustomerEstimate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("design");
  const [choices, setChoices] = useState<WalkChoices>(START_CHOICES);
  const [view, setView] = useState<View>("home");
  const [houseKey, setHouseKey] = useState(HOUSES[0]?.key ?? "stone");
  const [location, setLocation] = useState("Front entry");
  const [saved, setSaved] = useState<SavedOption[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [big, setBig] = useState(false);
  const [lists, setLists] = useState({ styles: false, colours: false, designs: false, decorating: false, sizing: false });
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const builderRef = useRef<HTMLDivElement | null>(null);
  const [onScreen, setOnScreen] = useState({ builder: false, summary: false });

  useEffect(() => {
    if (!restored) return;
    try {
      window.sessionStorage.setItem(keptKey(projectId), JSON.stringify({ choices, saved, location, editing, phase }));
    } catch {
      // Private browsing or a full store: the walkthrough still works, it just won't survive a refresh.
    }
  }, [restored, projectId, choices, saved, location, editing, phase]);

  useEffect(() => {
    Promise.all([fetchDoorCatalog(), fetchCustomerEstimate(projectId)])
      .then(([nextCatalog, loaded]) => {
        setCatalog(nextCatalog);
        setProject(loaded);
        // A refresh mid-visit picks up where it was: kept in this browser tab only.
        const kept = readKept(projectId);
        if (kept) {
          setChoices(kept.choices);
          setSaved(kept.saved);
          setLocation(kept.location);
          setEditing(kept.editing);
          setPhase(kept.phase);
        }
        setRestored(true);
      })
      .catch((reason) => setLoadError(reason instanceof Error ? reason.message : "Could not load the door catalog or the project."));
  }, [projectId]);

  // The phone and tablet bar shows while the builder is on screen and the price isn't.
  useEffect(() => {
    const builder = builderRef.current;
    const summary = summaryRef.current;
    if (!builder || !summary || typeof IntersectionObserver === "undefined") return undefined;
    const watch = new IntersectionObserver((entries) => {
      setOnScreen((prev) => entries.reduce((next, entry) => ({ ...next, [entry.target === builder ? "builder" : "summary"]: entry.isIntersecting }), prev));
    });
    watch.observe(builder);
    watch.observe(summary);
    return () => watch.disconnect();
  }, [catalog, phase]);

  const pipe = catalog?.pipeline || null;
  // The door as it can be made: a pick that no longer fits falls back, the customer's own pick is kept.
  const shown = useMemo(() => (pipe ? settleChoices(pipe, choices) : null), [pipe, choices]);
  const built = useMemo(() => (pipe && shown ? buildSelection(pipe, shown) : null), [pipe, shown]);
  const selection = built?.selection || null;

  const commercial: CommercialSettings | undefined = project ? { ...project.commercial, presentation_mode: "internal" } : undefined;
  // Priced as the estimate will price it. One design is added as a door like any other (bought with the rest), so it is
  // priced with the project. Two or more are door options, the customer picks one: each is priced with the project's
  // windows and the doors on every option, not the other options. So the price under the builder is the one on the estimate.
  const alwaysSpecs = useMemo(() => {
    if (!project) return [] as DoorOpeningSpec[];
    const inOptions = new Set((project.tiers || []).filter(isDoorOption).flatMap((tier) => tier.door_ids || []));
    return project.doors.filter((door) => !inOptions.has(door.id)).map((door) => door.spec as DoorOpeningSpec);
  }, [project]);
  const designs = phase === "check" ? saved.length : saved.length + (saved.some((option) => option.id === editing) ? 0 : 1);
  const asOptions = designs > 1;

  function specFor(option: WalkChoices): DoorOpeningSpec | null {
    if (!pipe) return null;
    return specFromSelection(pipe, buildSelection(pipe, settleChoices(pipe, option)).selection, location || "Door opening") as DoorOpeningSpec | null;
  }
  const quoteKey = (spec: DoorOpeningSpec) => `${asOptions ? "option" : "door"}:${JSON.stringify(spec)}`;

  const wanted = useMemo(() => {
    const list: Array<{ key: string; spec: DoorOpeningSpec }> = [];
    const add = (option: WalkChoices) => { const spec = specFor(option); if (spec) list.push({ key: quoteKey(spec), spec }); };
    if (phase === "design") add(choices);
    saved.forEach((option) => add(option.choices));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, choices, saved, pipe, location, asOptions]);

  useEffect(() => {
    if (!commercial) return;
    const missing = wanted.filter((item) => !quotes[item.key]);
    if (!missing.length) return;
    const timer = setTimeout(() => {
      for (const item of missing) {
        setQuotes((current) => ({ ...current, [item.key]: { key: item.key } }));
        const request = item.key.startsWith("option:")
          ? quoteDoors([item.spec, ...alwaysSpecs], commercial, { project_id: projectId, scope: "replace_doors" })
          : quoteDoors([item.spec], commercial, { project_id: projectId, scope: "append" });
        // A price is kept by what it prices, so one that lands after the door changed is still right.
        request
          .then((response) => setQuotes((current) => ({ ...current, [item.key]: { key: item.key, response } })))
          .catch((reason) => setQuotes((current) => ({ ...current, [item.key]: { key: item.key, error: reason instanceof Error ? reason.message : "Could not price this door." } })));
      }
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, project]);

  function quoteOf(option: WalkChoices): Quote | null {
    const spec = specFor(option);
    return spec ? quotes[quoteKey(spec)] || null : null;
  }

  function change(patch: Partial<WalkChoices>) {
    setChoices((current) => ({ ...current, ...patch }));
  }

  if (loadError) return <p className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{loadError}</p>;
  if (!catalog || !pipe || !project || !selection || !built || !shown) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading the door catalog…</p>;

  const locked = isLockedStatus(project.status);
  const editingIndex = saved.findIndex((option) => option.id === editing);
  const optionLabel = optionName(editingIndex >= 0 ? editingIndex : saved.length);
  const ready = specFromSelection(pipe, selection, location || "Door opening") !== null;
  const isSaved = editingIndex >= 0 && JSON.stringify(settleChoices(pipe, saved[editingIndex].choices)) === JSON.stringify(shown);
  const sameAs = saved.findIndex((option) => option.id !== editing && JSON.stringify(settleChoices(pipe, option.choices)) === JSON.stringify(shown));

  const scrollTo = (el: HTMLElement | null) => el?.scrollIntoView({ behavior: "smooth", block: "start" });

  function startOver() {
    setChoices(START_CHOICES);
    setSaved([]);
    setEditing(null);
    setPhase("design");
    window.scrollTo({ top: 0 });
  }

  function saveOption() {
    if (!ready || !shown) return;
    if (editing && saved.some((option) => option.id === editing)) {
      setSaved((current) => current.map((option) => (option.id === editing ? { ...option, choices: shown } : option)));
    } else {
      const id = newEstimateLineId("door");
      setSaved((current) => [...current, { id, choices: shown }]);
      setEditing(id);
    }
  }

  function designAnother() {
    setEditing(null);
    scrollTo(document.getElementById("build-style"));
  }

  function openOption(option: SavedOption) {
    setChoices(option.choices);
    setEditing(option.id);
    setPhase("design");
    setTimeout(() => scrollTo(builderRef.current), 0);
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
      if (doors.length > 1) {
        // Each design is its own door option; doors already on the estimate stay on every option.
        const newIds = new Set(doors.map((door) => door.id));
        const existing = (assigned.tiers || []).filter(isDoorOption);
        const names = freshOptionNames((assigned.tiers || []).map((tier) => tier.name), doors.length);
        const tiers = walkthroughTiers(
          existing,
          assigned.doors.map((door) => door.id).filter((id) => !newIds.has(id)),
          doors.map((door, index) => ({ id: door.id, name: names[index], description: optionLine(pipe, saved[index].choices) })),
          () => newEstimateLineId("tier"),
        );
        estimate = await updateCustomerEstimate(assigned.id, estimateToDraft(assigned, { tiers: [...(assigned.tiers || []), ...tiers] }));
      }
      try {
        window.sessionStorage.removeItem(keptKey(projectId));
        const priced = await priceCustomerEstimate(estimate.id);
        window.location.href = `/projects/${priced.id}`;
      } catch (reason) {
        setError(`The doors are on the estimate, but pricing it needs attention: ${reason instanceof Error ? reason.message : "open the project to price it"}.`);
        setBusy(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the doors to the estimate.");
      setBusy(false);
    }
  }

  const header = (title: string, line: string) => (
    <div className="mb-6 grid gap-3 px-1 lg:mb-9 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end lg:gap-12">
      <h2 className="text-[2rem] font-bold leading-[1.08] tracking-[-0.02em] text-[#08243a] [text-wrap:balance] sm:text-[2.6rem]">{title}</h2>
      <div>
        <p className="max-w-[56ch] text-[1.02rem] leading-relaxed text-[#4d6577]">{line}</p>
        <div className="mt-2 flex gap-4 text-[0.85rem] font-semibold">
          {saved.length || JSON.stringify(choices) !== JSON.stringify(START_CHOICES) ? (
            <button type="button" className="text-[#4d6577] hover:text-[#b42318]" onClick={() => { if (window.confirm("Start over? The designs here are cleared (nothing is on the estimate yet).")) startOver(); }}>Start over</button>
          ) : null}
          <a href={`/projects/${projectId}`} className="text-[#0a5f96] hover:underline">Back to the estimate</a>
        </div>
      </div>
    </div>
  );

  const backdrop = <div aria-hidden="true" className="fixed inset-0 -z-10 bg-[#eaf2f9]" />;

  if (phase === "check" && saved.length) {
    return (
      <section className="pb-8 text-[#08243a] xl:-mx-12">
        {backdrop}
        {header("Check it, then make the estimate", "For the rep: what the walkthrough decided for the parts the customer doesn't choose. These go on every option.")}
        <CheckStep
          catalog={pipe}
          saved={saved}
          quoteOf={quoteOf}
          location={location}
          onLocation={setLocation}
          onRep={setRep}
          onOpen={openOption}
          onBack={() => setPhase("design")}
          onMake={makeEstimate}
          busy={busy}
          locked={locked}
          error={error}
          estimateNames={freshOptionNames((project.tiers || []).map((tier) => tier.name), saved.length)}
          existingOptions={(project.tiers || []).filter(isDoorOption).length}
        />
      </section>
    );
  }

  // ------------------------------------------------ what the door is now
  const style = styleOf(shown.style);
  const layout = configurationFor(pipe, shown.layout, shown.transom);
  const sides = layout?.sidelites ?? 0;
  const caption = layout && shown.width ? unbroken(layoutCaption(layout.doors, sides, shown.width, sides ? selection.sidelite_width_in : undefined, layout.transom)) : "";
  const signs = style ? styleSigns(style, shown.height, shown.width) : 1;
  const colourText = finishName(shown.outside);
  const house = HOUSES.find((item) => item.key === houseKey) ?? HOUSES[0];
  const outsideDrawing = selectionDrawingProps(pipe, selection, "outside");
  const insideDrawing = selectionDrawingProps(pipe, selection, "inside");
  const preview = (large: boolean) => {
    if (view === "home" && house) {
      return large
        ? <div className="aspect-[1.1] w-full max-w-5xl overflow-hidden rounded-xl sm:aspect-[1.3]"><HouseScene house={house} drawing={outsideDrawing} className="h-full w-full" /></div>
        : <HouseScene house={house} drawing={outsideDrawing} labels={sceneLabels()} className="h-full w-full" />;
    }
    const seenInside = view === "inside";
    return (
      <div className={`flex w-full items-center justify-center [&>svg]:h-full [&>svg]:w-full ${large ? "h-[calc(100dvh-8rem)] max-w-4xl rounded-xl p-4" : "h-full px-3 pb-2 pt-14 lg:px-8 lg:pb-14 lg:pt-16"} ${seenInside ? "bg-[#f1ece4]" : "bg-[#e3edf5]"}`}>
        <DoorDrawing {...(seenInside ? insideDrawing : outsideDrawing)} size={640} showDimensions />
      </div>
    );
  };
  const sideChoice = shown.sideGlass;
  const doorColourName = shown.outside?.type === "white" ? "Factory white" : shown.outside?.colour ?? "";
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
    const go = (id: string) => () => scrollTo(document.getElementById(id));
    const out: SceneLabel[] = [];
    const glassName = doorLit && glass.design ? glass.design : sides && sideChoice?.design ? sideChoice.design : sides && !doorLit ? sideWords() : PRIVACY_LABELS[glass.privacy].label;
    if (sides) out.push({ key: "glass", text: `${glassName} glass`, at: at(frame + sideW / 2, doorTop + d.heightIn * 0.3), onClick: go("build-glass") });
    else if (doorLit) out.push({ key: "glass", text: `${glassName} glass`, at: at(slabX + doorsW / 2, doorTop + d.heightIn * 0.3), onClick: go("build-glass") });
    else if (d.transom) out.push({ key: "glass", text: `${sideWords()} glass`, at: at(frame + (size.width - frame * 2) / 2, frame + transomH / 2), below: true, onClick: go("build-glass") });
    out.push({ key: "handle", text: hardware?.type === "pull_bar" ? `${hardware.length}" ${pullBars?.finishes.find((item) => item.key === hardware.finish)?.label.toLowerCase() ?? ""} pull bar` : `${selection?.standard.handle_finish || ""} handle set`.trim(), at: at(handleX, doorTop + d.heightIn * 0.5), side: d.doors === 2 || handleRight ? "right" : "left", onClick: go("build-handle") });
    out.push({ key: "door", text: `${doorColourName} ${style?.material ?? ""}`.trim(), at: at(slabX + (d.doors === 2 ? d.width / 2 : doorsW / 2), doorTop + d.heightIn * 0.78), below: true, onClick: go("build-colour") });
    return out;
  }
  const tabs: Array<[View, string, keyof typeof ICONS]> = [["home", "On a house", "home"], ["plain", "Drawing", "ruler"], ["inside", "Inside", "door"]];
  const seeOutside = () => { if (view === "inside") setView("home"); };

  // ------------------------------------------------ the choices
  const styles = stylesFor(pipe, shown);
  const materials = (["fiberglass", "steel"] as const).filter((material) => styles.some((item) => item.material === material));
  const material = style?.material ?? materials[0];
  const inMaterial = styles.filter((item) => item.material === material);
  const looks = LOOKS.filter((item) => inMaterial.some((styleItem) => styleItem.look === item.key));
  const shownLook = style?.look ?? looks[0]?.key;
  const inLook = plainestFirst(inMaterial.filter((item) => item.look === shownLook), shown.height, shown.width);
  const shownStyles = shortList(inLook, lists.styles, 8, (item) => item.key === style?.key);
  const pickStyle = (list: DoorStyle[]) => { const first = plainestFirst(list, shown.height, shown.width)[0]; if (first) change({ style: first.key }); };

  const types = outsideTypes(pipe, style);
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
  const shownColours = shortList(colours, lists.colours, 10, (item) => item.name === shown.outside?.colour);

  const kinds = glassKinds(pipe, selection);
  const glass = shown.glass || { kind: "none" as const, privacy: "clear" as const };
  const doorLit = glass.kind !== "none";
  const anyGlass = doorLit || sides > 0 || Boolean(layout?.transom);
  const sideWord = sides ? (layout?.transom ? "Side glass and above" : "Side glass") : "Glass above";
  const forDoor = doorLit ? doorDesigns(pipe, selection, glass.kind as Exclude<typeof glass.kind, "none">) : [];
  const forSide = sides ? sideDesigns(pipe, selection) : [];
  const designList: GlassDesign[] = doorLit ? forDoor : forSide;
  const designOn = doorLit ? glass.design : shown.sideGlass?.design;
  const showDesigns = lists.decorating || Boolean(designOn);
  const shownDesigns = shortList(designList, lists.designs, 7, (item) => item.name === designOn);
  const sideValue = shown.sideGlass ? (shown.sideGlass.design ? `d:${shown.sideGlass.design}` : shown.sideGlass.privacy) : doorLit ? "same" : glass.privacy;
  const pickDesign = (name?: string) => {
    if (doorLit) change({ glass: { ...glass, design: name } });
    else change({ sideGlass: name ? { privacy: shown.sideGlass?.privacy || glass.privacy, design: name } : undefined });
  };

  const rows = handleRows(pipe, selection.material);
  const pullBars = selection.material ? pipe.materials[selection.material].pull_bars : undefined;
  const hardware = shown.hardware;
  const handleKind = hardware?.type === "pull_bar" ? "pull_bar" : "handleset";
  const row = hardware?.type === "handleset" ? rows.find((item) => item.item === hardware.row) : rows.find((item) => item.item === selection.standard.handle);
  const finishes = row ? handleFinishes(hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model, row.finishes) : [];
  const lengths = pullBars ? pullBarLengths(pipe, selection) : [];
  const pair = layout?.doors === 2;
  const handleText = selection.standard.lock === "pull_bar"
    ? `${selection.standard.pull_bar?.length_in}" pull bar, ${pullBars?.finishes.find((item) => item.key === selection.standard.pull_bar?.finish)?.label.toLowerCase() ?? selection.standard.pull_bar?.finish}`
    : [selection.standard.handle_model || row?.label, selection.standard.handle_finish].filter(Boolean).join(", ");

  const sideWords = () => {
    const part = selection.glass.sidelites[0];
    if (part?.family === "decorative") return part.design || "Decorative";
    const family = part?.family || (selection.glass.transom?.glass === "sandblast_obscure_glass" ? "sandblast" : selection.glass.transom?.glass === "decorative_glass" ? "decorative" : "clear");
    return family === "sandblast" ? "Frosted" : family === "obscure" ? "Textured" : family === "decorative" ? "Decorative" : "Clear";
  };
  const summary: Array<[string, string]> = [
    ["Layout", `${caption}, ${heightName(shown.height || "")} tall`],
    ["Style", style ? `${LOOKS.find((item) => item.key === style.look)?.name} · ${style.name} (${style.material}, ${style.code})` : ""],
    ["Colour", `${colourText}${shown.frame === "match" ? "" : `, ${shown.frame} frame`}`],
    ["Inside colour", shown.inside === "match" ? `Same as outside (${colourText.toLowerCase()})` : "White"],
    ["Glass in the door", doorLit ? `${GLASS_KIND_LABELS[glass.kind]}, ${glass.design || PRIVACY_LABELS[glass.privacy].label.toLowerCase()}` : "No glass"],
    ...(sides || layout?.transom ? [[sideWord, sideWords()] as [string, string]] : []),
    ["Handle", handleText],
    pair ? ["Everyday door", `The ${shown.hinge} one, seen from outside`] : ["Handle side", `On the ${shown.hinge === "left" ? "right" : "left"} seen from outside (hinges on the ${shown.hinge})`],
  ];
  const current = quoteOf(choices);
  const price = current?.response ? doorPrice(current.response) : null;
  const showBar = Boolean(onScreen.builder && !onScreen.summary);
  const openingWidth = shown.openingWidth;
  const fits = shown.height && openingWidth ? layoutFits(pipe, openingWidth, shown.height) : [];
  const range = shown.height ? sideliteRange(pipe, shown.height) : null;

  return (
    <section className="pb-24 text-[#08243a] lg:pb-8 xl:-mx-12">
      {backdrop}
      {header(project.customer_name ? `See ${project.customer_name}'s door before you buy it` : "See your door before you buy it", "Pick a house, layout, style, glass and handle. The door is drawn to scale, and only styles Palma makes at this size are shown. The exact price is under the builder.")}

      {saved.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 px-1">
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#0a5f96]">Options</span>
          {saved.map((option, index) => {
            const quote = quoteOf(option.choices);
            const on = option.id === editing;
            return (
              <span key={option.id} className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-[0.85rem] ${pickClass(on)}`}>
                <button type="button" className="font-bold text-[#08243a] hover:underline" onClick={() => openOption(option)}>{optionName(index)}</button>
                <span className="text-[#4d6577]">{optionLine(pipe, option.choices)}</span>
                {quote?.response ? <span className="font-semibold">{money(doorPrice(quote.response)?.total)}</span> : null}
                <button type="button" className="text-[#4d6577] hover:text-[#b42318]" onClick={() => removeOption(option.id)} aria-label={`Remove ${optionName(index)}`}><Icon name="close" size={14} /></button>
              </span>
            );
          })}
        </div>
      ) : null}

      <div ref={builderRef} className="grid grid-cols-[minmax(0,1fr)] bg-white shadow-[0_18px_50px_rgba(8,36,58,0.12)] lg:grid-cols-[minmax(0,1.5fr)_minmax(23.5rem,1fr)] lg:rounded-2xl"
        style={{ ["--door-phone-h" as string]: "min(36svh, 19rem)", ["--door-tablet-h" as string]: "min(46svh, 60vw)" }}>
        {/* The door stays in view while the choices scroll past, on tablets too ([position:sticky]: the app's
            small-screen rule turns the .sticky class off). */}
        <div className="[position:sticky] top-0 z-[35] self-start bg-white shadow-[0_6px_14px_rgba(8,36,58,0.1)] [--door-preview-h:var(--door-phone-h)] sm:[--door-preview-h:var(--door-tablet-h)] lg:top-4 lg:z-20 lg:rounded-l-2xl lg:shadow-none lg:[--door-preview-h:min(clamp(26rem,calc(100svh-7.5rem),44rem),92cqw)] [container-type:inline-size]">
          <div className="relative h-[var(--door-preview-h)] w-full overflow-hidden lg:rounded-tl-2xl">
            {preview(false)}
            <div className="pointer-events-none absolute left-2 right-2 top-2 flex items-start justify-between gap-3 lg:left-4 lg:right-4 lg:top-4">
              <div role="group" aria-label="Show the door" className="pointer-events-auto flex rounded-full bg-white/80 p-0.5 shadow-[0_2px_10px_rgba(8,36,58,0.2)] backdrop-blur-md">
                {tabs.map(([key, text, icon]) => {
                  const on = view === key;
                  return (
                    <button key={key} type="button" aria-pressed={on} onClick={() => setView(key)}
                      className={`inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[0.76rem] font-semibold transition-colors lg:min-h-9 lg:px-3.5 lg:text-[0.8rem] ${on ? "bg-[#08243a] text-white" : "text-[#08243a] hover:bg-white"}`}>
                      <Icon name={icon} className="max-sm:hidden" />{text}
                    </button>
                  );
                })}
              </div>
              <p className="hidden rounded-lg bg-[#08243a]/70 px-3 py-2 text-[0.8rem] font-medium leading-tight text-white backdrop-blur-md xl:block">{caption} · Drawn to scale</p>
            </div>
            <button type="button" onClick={() => setBig(true)} aria-label="Enlarge the door" className="absolute bottom-2 right-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/75 lg:bottom-4 lg:right-4">
              <Icon name="enlarge" size={16} />
            </button>
          </div>
          <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-2 lg:px-6 lg:py-4">
            {style ? (
              <div className="min-w-0">
                <p className="truncate text-base font-bold leading-tight text-[#08243a] lg:text-lg">{style.name} <Signs count={signs} className="ml-1" /></p>
                <p className="truncate text-[0.82rem] leading-snug text-[#4d6577]">{colourText}<span className="max-lg:hidden">, {caption}, model {style.code}</span></p>
              </div>
            ) : <span />}
            {editing ? <span className="shrink-0 rounded-lg bg-[#eef5fb] px-3 py-1.5 text-[0.8rem] font-bold text-[#08243a]">{optionLabel}</span> : null}
          </div>
        </div>

        <div className="flex min-w-0 flex-col lg:border-l lg:border-[#dfe9f1]">
          <div className="space-y-7 px-5 py-6 lg:px-6">
            {built.notes.length ? (
              <div className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">
                {built.notes.map((note) => <p key={note}>{note}</p>)}
              </div>
            ) : null}

            <Step id="build-house" n={1} title="House" tips={GOOD_TO_KNOW.house}>
              <div className="grid grid-cols-3 gap-2">
                {HOUSES.map((item) => {
                  const on = view === "home" && house?.key === item.key;
                  return (
                    <button key={item.key} type="button" aria-pressed={on} onClick={() => { setHouseKey(item.key); setView("home"); }}
                      className={`flex min-h-12 items-center gap-2.5 rounded-lg p-1.5 text-left text-[0.88rem] font-semibold text-[#08243a] ${pickClass(on)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.wall} alt="" width={36} height={36} className="h-9 w-9 rounded-md" />{item.label}
                    </button>
                  );
                })}
              </div>
              <Note>Pick the house most like the customer&apos;s, so they see the door against a similar wall.</Note>
            </Step>

            <Step id="build-layout" n={2} title="Size and layout" tips={GOOD_TO_KNOW.layout} now={caption}>
              <div className="grid grid-cols-5 gap-1.5">
                {baseLayouts(pipe).map((item) => (
                  <button key={item.key} type="button" aria-pressed={shown.layout === item.key} aria-label={item.label} onClick={() => change({ layout: item.key, sideliteWidth: undefined, openingWidth: undefined })}
                    className={`flex min-h-[4.5rem] flex-col items-center justify-start gap-1 rounded-lg px-0.5 py-1.5 text-center text-[0.72rem] font-semibold leading-tight text-[#08243a] ${pickClass(shown.layout === item.key)}`}>
                    <LayoutIcon doors={item.doors} sidelites={item.sidelites} />{LAYOUT_SHORT[item.key] ?? item.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pipe.heights.map((height) => <Pill key={height.key} on={shown.height === height.key} onClick={() => change({ height: height.key, openingWidth: undefined })}>{heightName(height.key)}</Pill>)}
                {configurationFor(pipe, shown.layout, true) ? (
                  <Pill on={Boolean(shown.transom)} onClick={() => change({ transom: !shown.transom })}><Icon name={shown.transom ? "check" : "plus"} />Glass above</Pill>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {walkWidths(pipe).map((width) => <Pill key={width} on={shown.width === width} onClick={() => change({ width, openingWidth: undefined })}>{width}&quot;{width === 42 ? " extra wide" : ""}</Pill>)}
              </div>
              {pair ? <Note>Two {shown.width}&quot; doors that meet in the middle. A double door costs more than one door in the same style: the $ signs only compare the styles.</Note> : shown.width === 42 ? <Note>Extra wide is a 42&quot; door: easier for furniture and wheelchairs.</Note> : null}
              {sides ? (
                <label className="block">
                  <span className="mb-1 block text-[0.8rem] font-semibold text-[#08243a]">Each side glass, wide</span>
                  <span className="flex max-w-[14rem] items-center rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30">
                    <input type="text" inputMode="decimal" value={choices.sideliteWidth ?? ""} placeholder={`${pipe.default_sidelite_width}`}
                      onChange={(event) => { const value = Number(event.target.value.replace(/[^0-9.]/g, "")); change({ sideliteWidth: value > 0 ? value : undefined, openingWidth: undefined }); }}
                      className="min-h-11 w-full min-w-0 rounded-lg bg-transparent px-3 text-base text-[#08243a] placeholder:text-[#5f7384]/70 focus:outline-none" />
                    <span className="pr-3 text-sm text-[#4d6577]">in</span>
                  </span>
                  <span className="mt-1 block"><Note>{range ? `${unbroken(inches(range.low))} to ${unbroken(inches(range.high))}. ` : ""}{choices.sideliteWidth ? "" : `${pipe.default_sidelite_width}" until it's measured.`}</Note></span>
                </label>
              ) : null}
              <More open={lists.sizing} onClick={() => setLists((open) => ({ ...open, sizing: !open.sizing }))} all="Know the opening size?" fewer="Hide opening size" />
              {lists.sizing ? (
                <div className="rounded-xl bg-[#f1f6fa] p-3.5">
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
            </Step>

            <Step id="build-style" n={3} title="Door style" tips={GOOD_TO_KNOW.style} now={`${styles.length} styles at this size`}>
              {materials.length > 1 ? (
                <Segments label="Door material" options={materials.map((key) => [key, key === "steel" ? "Steel" : "Fiberglass"] as [typeof key, string])} value={material}
                  onChange={(key) => pickStyle(styles.filter((item) => item.material === key && item.look === shownLook).length ? styles.filter((item) => item.material === key && item.look === shownLook) : styles.filter((item) => item.material === key))} />
              ) : null}
              <Note>{material ? MATERIAL_NOTE[material] : ""}</Note>
              <div className="flex flex-wrap gap-1.5">
                {looks.map((item) => <Pill key={item.key} on={shownLook === item.key} onClick={() => { pickStyle(inMaterial.filter((styleItem) => styleItem.look === item.key)); setLists((open) => ({ ...open, styles: false })); seeOutside(); }}>{item.name}</Pill>)}
              </div>
              <div className="grid grid-cols-4 items-stretch gap-1.5">
                {shownStyles.map((item) => {
                  const on = item.key === style?.key;
                  const itemKinds = styleKinds(pipe, item, shown.height, shown.width);
                  const card: WalkChoices = {
                    ...shown, style: item.key, layout: baseLayouts(pipe)[0]?.key, transom: false,
                    outside: smoothStyle(pipe, item) ? (item.material === "steel" ? { type: "white" } : { type: "painted", colour: "Bright White" }) : { type: "stained", colour: "Teak" },
                    frame: "match", glass: { kind: itemKinds.includes("none") ? "none" : itemKinds[0] ?? "none", privacy: "clear" }, sideGlass: undefined,
                  };
                  return (
                    <button key={item.key} type="button" aria-pressed={on} onClick={() => { change({ style: item.key }); seeOutside(); }}
                      className={`flex w-full min-w-0 flex-col items-stretch justify-start rounded-lg p-1.5 text-left ${pickClass(on)}`}>
                      <span className="flex h-24 w-full items-center justify-center [&>svg]:h-full [&>svg]:w-auto"><ChoiceDrawing catalog={pipe} choices={card} size={96} tone={smoothStyle(pipe, item) ? "#eef0ee" : "#b08a5e"} /></span>
                      <span className="mt-1.5 block text-[0.74rem] font-semibold leading-tight text-[#08243a]">{item.name}</span>
                      <span className="mt-auto block pt-0.5 text-[0.74rem]"><Signs count={styleSigns(item, shown.height, shown.width)} />
                        {itemKinds.some((kind) => kind !== "none") ? <span className="ml-1 text-[0.68rem] font-normal text-[#0a5f96]">+ glass</span> : null}
                        <span className="block text-[0.64rem] font-normal text-[#4d6577]">{item.code}</span></span>
                    </button>
                  );
                })}
              </div>
              {shownStyles.length < inLook.length || lists.styles ? <More open={lists.styles} onClick={() => setLists((open) => ({ ...open, styles: !open.styles }))} all={`Show all ${inLook.length}`} fewer="Show fewer" /> : null}
            </Step>

            <Step id="build-colour" n={4} title="Colour" tips={GOOD_TO_KNOW.colour} now={colourText}>
              {types.length > 1 ? (
                <Segments label="Finish" options={(["stained", "painted", "white"] as const).filter((key) => types.includes(key)).map((key) => [key, FINISH_TYPE[key]] as [typeof key, string])} value={type}
                  onChange={(next) => { if (next === type) return; setLists((open) => ({ ...open, colours: false })); change({ outside: next === "white" ? { type: "white" } : { type: next, colour: next === "stained" ? "Teak" : "Black" } }); seeOutside(); }} />
              ) : null}
              {style && smoothStyle(pipe, style) ? <Note>This door has a smooth surface, so it is painted. Want a wood look? Pick fiberglass and a wood-grain style.</Note> : null}
              {colours.length ? (
                <div className="grid grid-cols-5 items-start gap-x-2.5 gap-y-3 pt-0.5">
                  {shownColours.map((item) => (
                    <Swatch key={item.name} name={item.name} on={shown.outside?.colour === item.name} style={item.style}
                      onClick={() => { change({ outside: { type: type as "painted" | "stained", colour: item.name } }); seeOutside(); }} />
                  ))}
                </div>
              ) : null}
              {shownColours.length < colours.length || lists.colours ? <More open={lists.colours} onClick={() => setLists((open) => ({ ...open, colours: !open.colours }))} all={`Show all ${colours.length}`} fewer="Show fewer" /> : null}
              {type === "painted" ? <Note>{PAINT_COLOUR_NOTE}</Note> : type === "stained" ? <Note>Colours on screen are approximate: show the customer Palma&apos;s stain samples.</Note> : null}
              <div className="grid grid-cols-2 gap-2">
                <Pick label="Frame" value={shown.frame || "match"} onChange={(key) => { change({ frame: key as WalkChoices["frame"] }); seeOutside(); }} options={[["match", "Same as the door"], ["black", "Black"], ["white", "White"]]} />
                {/* Picking an inside colour turns the door round to show it. */}
                <Pick label="Inside of the door" value={shown.inside || "white"} onChange={(key) => { change({ inside: key as WalkChoices["inside"] }); setView("inside"); }} options={[["white", "White"], ["match", "Same as outside"]]} />
              </div>
            </Step>

            <Step id="build-glass" n={5} title="Glass" tips={GOOD_TO_KNOW.glass}>
              {kinds.length > 1 || anyGlass ? (
                <div className="grid grid-cols-2 gap-2">
                  {kinds.length > 1 ? (
                    <Pick label={pair ? "In the doors" : "In the door"} value={glass.kind} options={kinds.map((kind) => [kind, GLASS_KIND_LABELS[kind]])}
                      onChange={(kind) => { change({ glass: { kind: kind as typeof glass.kind, privacy: glass.privacy } }); seeOutside(); }} />
                  ) : null}
                  {anyGlass ? (
                    <Pick label="Type of glass" value={glass.privacy} options={(Object.keys(PRIVACY_LABELS) as GlassPrivacy[]).map((key) => [key, PRIVACY_LABELS[key].label])}
                      onChange={(privacy) => change({ glass: { kind: glass.kind, privacy: privacy as GlassPrivacy, design: undefined }, sideGlass: shown.sideGlass?.design ? shown.sideGlass : undefined })} />
                  ) : null}
                  {sides || layout?.transom ? (
                    <Pick label={sideWord} value={sideValue}
                      options={[...(doorLit ? [["same", "Same as the door"] as [string, string]] : []), ...(Object.keys(PRIVACY_LABELS) as GlassPrivacy[]).map((key) => [key, PRIVACY_LABELS[key].label] as [string, string]), ...(doorLit && sides ? forSide.map((item) => [`d:${item.name}`, `${item.name} (decorative)`] as [string, string]) : [])]}
                      onChange={(key) => change({ sideGlass: key === "same" ? undefined : key.startsWith("d:") ? { privacy: glass.privacy, design: key.slice(2) } : { privacy: key as GlassPrivacy } })} />
                  ) : null}
                </div>
              ) : null}
              {anyGlass ? <Note>{PRIVACY_LABELS[glass.privacy].label}: {PRIVACY_LABELS[glass.privacy].line.charAt(0).toLowerCase() + PRIVACY_LABELS[glass.privacy].line.slice(1)}.</Note> : null}
              {kinds.length > 1 ? null : <Note>{style?.name ?? "This style"} comes as a solid door. Want glass in the door? Try a flat or panel style{sides ? "" : ", or add glass beside the door in step 2"}.</Note>}
              {anyGlass && designList.length ? (
                <>
                  <More open={showDesigns} onClick={() => { setLists((open) => ({ ...open, decorating: !showDesigns })); if (designOn) pickDesign(undefined); }} all={`Add a decorative design (${designList.length})`} fewer={designOn ? "Remove the decorative design" : "Hide decorative designs"} />
                  {showDesigns ? (
                    <>
                      <Note>Only designs made for {doorLit ? "this door and glass size" : "the side glass"} are listed. Privacy is out of 10: higher hides more. $ compares the designs with each other.</Note>
                      <div className="grid grid-cols-4 items-start gap-2">
                        <button type="button" aria-pressed={!designOn} onClick={() => { setLists((open) => ({ ...open, decorating: true })); pickDesign(undefined); }} className="flex flex-col items-stretch justify-start text-left">
                          <span className={`flex aspect-[9/14] w-full items-center justify-center rounded-lg border-2 bg-gradient-to-r from-[#cdd3d8] via-white to-[#cdd3d8] text-[0.72rem] font-bold text-[#4d6577] ${!designOn ? "border-[#1b74ae]" : "border-[#cfdce6]"}`}>Plain</span>
                          <span className="mt-1 block text-[0.72rem] leading-tight text-[#08243a]">No design</span>
                          <span className="block text-[0.68rem] font-bold text-[#1f7a3a]">Lowest price</span>
                        </button>
                        {shownDesigns.map((item) => {
                          const on = designOn === item.name;
                          const src = glassDesignSrc(glassDesignKey(item.name));
                          return (
                            <button key={item.key} type="button" aria-pressed={on} onClick={() => { pickDesign(item.name); seeOutside(); }} className="flex w-full flex-col items-stretch justify-start text-left">
                              <span className={`block aspect-[9/14] w-full rounded-lg border-2 bg-cover bg-top ${on ? "border-[#1b74ae]" : "border-[#cfdce6]"}`} style={src ? { backgroundImage: `url(${src})` } : { background: "#e3edf5" }} />
                              <span className={`mt-1 block text-[0.72rem] leading-tight text-[#08243a] ${on ? "font-bold" : ""}`}>{item.name}</span>
                              <span className="block text-[0.68rem] text-[#4d6577]"><Signs count={GROUP_SIGNS[item.group] ?? 1} /> · privacy {item.privacy}</span>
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
                </>
              ) : null}
              {(doorLit || sides > 0) && !designList.length ? <Note>Decorative glass designs aren&apos;t made for {doorLit ? "this glass size" : "the side glass at this height"}.</Note> : null}
            </Step>

            <Step id="build-handle" n={6} title="Handle" tips={GOOD_TO_KNOW.handle} now={handleText}>
              {pullBars ? (
                <Segments label="Handle set or pull bar" options={[["handleset", "Handle set"], ["pull_bar", "Pull bar"]]} value={handleKind}
                  onChange={(key) => { change({ hardware: key === "pull_bar" ? { type: "pull_bar", length: lengths.includes(48) ? 48 : lengths[0] ?? 36, finish: "black" } : undefined }); seeOutside(); }} />
              ) : null}
              {handleKind === "handleset" ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {rows.map((item) => {
                      const on = row?.item === item.item;
                      return (
                        <button key={item.item} type="button" aria-pressed={on} onClick={() => change({ hardware: { type: "handleset", row: item.item, model: item.models?.[0], finish: (item.finishes || []).includes("Black") ? "Black" : item.finishes?.[0] } })}
                          className={`flex min-w-0 flex-col items-stretch gap-1 rounded-lg p-2 text-left ${pickClass(on)}`}>
                          <HandleThumbs models={item.models || []} />
                          <span className="text-[0.8rem] font-semibold leading-tight text-[#08243a]">{item.label.replace(/^\[NEW\]\s*/, "").replace(/\s*\((?:Black|Satin|Active)[^)]*\)\s*$/, "")}</span>
                          <Signs count={handleSigns(item)} className="text-[0.74rem]" />
                        </button>
                      );
                    })}
                  </div>
                  {row && (row.models?.length ?? 0) > 1 ? (
                    <div className="grid grid-cols-4 gap-2">
                      {(row.models || []).map((model) => {
                        const on = sameHandle(hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model, model);
                        return (
                          <button key={model} type="button" aria-pressed={on} onClick={() => change({ hardware: { type: "handleset", row: row.item, model, finish: hardware?.type === "handleset" ? hardware.finish : undefined } })}
                            className={`flex flex-col items-stretch rounded-lg p-1.5 text-left ${pickClass(on)}`}>
                            <HandleImage model={model} />
                            <span className="mt-1 text-[0.7rem] font-semibold leading-tight text-[#08243a]">{handlePhoto(model)?.name ?? model}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {row && finishes.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {finishes.map((finish) => {
                        const on = (hardware?.type === "handleset" ? hardware.finish : selection.standard.handle_finish) === finish;
                        return <Pill key={finish} on={on} onClick={() => change({ hardware: { type: "handleset", row: row.item, model: hardware?.type === "handleset" ? hardware.model : selection.standard.handle_model || row.models?.[0], finish } })}>{finish === "Satin Nickel" ? "Satin nickel (stainless look)" : finish}</Pill>;
                      })}
                    </div>
                  ) : null}
                </>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                {hardware?.type === "pull_bar" && pullBars ? (
                  <>
                    <Pick label={pair ? "Pull bar, both doors" : "Pull bar"} value={String(hardware.length)} onChange={(key) => change({ hardware: { ...hardware, length: Number(key) } })} options={lengths.map((length) => [String(length), `${length}" (${Math.round(length / 12)} ft) bar`])} />
                    <Pick label="Bar colour" value={hardware.finish} onChange={(finish) => change({ hardware: { ...hardware, finish } })} options={pullBars.finishes.map((finish) => [finish.key, finish.key === "satin" ? "Satin (stainless look)" : finish.label])} />
                  </>
                ) : null}
                <Pick label={pair ? "Everyday door" : "Handle side"} value={shown.hinge || "left"} onChange={(key) => change({ hinge: key as "left" | "right" })}
                  options={pair ? [["left", "Left door"], ["right", "Right door"]] : [["left", "On the right"], ["right", "On the left"]]} />
              </div>
              <Note>Sides are as seen from outside.</Note>
            </Step>
          </div>

          {/* Computers: the way to the price is always in reach. Phones and tablets have the bar at the bottom of the screen. */}
          <div className="sticky bottom-0 z-10 mt-auto hidden items-center justify-between gap-4 rounded-br-2xl border-t border-[#dfe9f1] bg-[#f6fafd]/95 px-6 py-4 backdrop-blur lg:flex">
            <div className="min-w-0">
              <p className="truncate text-[1.02rem] font-bold text-[#08243a]">Like this door?</p>
              <p className="truncate text-[0.82rem] text-[#4d6577]">Exact price, installed</p>
            </div>
            <button type="button" onClick={() => scrollTo(summaryRef.current)}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-[#1b74ae] px-5 text-[0.92rem] font-bold text-white hover:bg-[#0a5f96]">
              See the price<Icon name="arrow" size={17} />
            </button>
          </div>
        </div>
      </div>

      <div ref={summaryRef} className="mt-0 scroll-mt-4 bg-[#08243a] p-5 sm:p-7 lg:mt-8 lg:rounded-2xl lg:p-8">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#8fd0ff]">{editing ? optionLabel : "Your door"}</p>
        <ul className="mt-2 grid gap-x-8 gap-y-1 text-base text-[#d8e7f2] sm:grid-cols-2">
          {summary.map(([term, value]) => <li key={term}><span className="text-[#8fd0ff]">{term}:</span> {value}</li>)}
        </ul>
        <div className="mt-5 rounded-lg bg-white p-4 sm:p-5">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#0a5f96]">Your price, installed</p>
          {price ? (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
              <span className="text-4xl font-bold tracking-tight text-[#08243a]">{money(price.total)}</span>
              <span className="text-sm text-[#5f7384]">{money(price.subtotal)} + {money(price.hst)} tax</span>
            </div>
          ) : current?.error ? <p className="mt-1 text-sm font-bold text-[#b42318]">{current.error} Open the full door builder to price it.</p> : <p className="mt-1 text-sm text-[#5f7384]">Pricing…</p>}
          {built.notes.length ? <div className="mt-2 text-sm text-[#7a4a00]">{built.notes.map((note) => <p key={note}>{note}</p>)}</div> : null}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button type="button" onClick={saveOption} disabled={!ready || isSaved || sameAs >= 0}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#1b74ae] px-6 text-sm font-bold text-white hover:bg-[#0a5f96] disabled:opacity-60">
              <Icon name={isSaved ? "check" : "plus"} size={17} />
              {isSaved ? `Saved as ${optionLabel}` : sameAs >= 0 ? `Same as ${optionName(sameAs)}: change something first` : editingIndex >= 0 ? `Update ${optionLabel}` : `Save as ${optionLabel}`}
            </button>
            <button type="button" onClick={designAnother} disabled={!saved.length}
              className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#cfdce6] px-6 text-sm font-bold text-[#08243a] hover:border-[#248fd0] disabled:opacity-40">Design another option</button>
            <button type="button" onClick={() => { setPhase("check"); window.scrollTo({ top: 0 }); }} disabled={!saved.length}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-[#cfdce6] px-6 text-sm font-bold text-[#08243a] hover:border-[#248fd0] disabled:opacity-40">Done: rep check<Icon name="arrow" size={16} /></button>
          </div>
        </div>
        <p className="mt-4 text-sm text-[#d8e7f2]/80">
          $ signs compare the doors with each other; the price here is exact, with installation and tax. Save each design the customer likes as an option, then the rep checks the frame and trim and makes the estimate.
        </p>
      </div>

      {/* Phones and tablets: the price from anywhere in the builder. */}
      <div aria-hidden={!showBar} className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#08243a] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 transition-transform duration-200 lg:hidden ${showBar ? "translate-y-0" : "pointer-events-none translate-y-full"}`}>
        <div className="mx-auto flex max-w-xl items-center gap-3">
          <div className="min-w-0 flex-1 text-white">
            <p className="truncate text-sm font-bold">{style?.name} <span className="font-normal text-[#8fd0ff]">{"$".repeat(signs)}</span></p>
            <p className="truncate text-xs text-white/70">{colourText}, {caption}</p>
          </div>
          <button type="button" onClick={() => scrollTo(summaryRef.current)} tabIndex={showBar ? 0 : -1}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[4px] bg-[#248fd0] px-4 text-sm font-bold text-white">
            See the price<Icon name="arrow" size={16} />
          </button>
        </div>
      </div>

      {big ? (
        <div role="dialog" aria-modal="true" aria-label={style?.name || "Your door"} onClick={() => setBig(false)}
          className="fixed inset-0 z-[100] flex flex-col bg-[#08243a]/95 px-4 pb-4 pt-4 backdrop-blur-sm">
          <div className="flex items-start justify-between gap-3 text-white">
            <div className="min-w-0">
              <p className="text-lg font-bold leading-tight">{style?.name ?? "Your door"}</p>
              <p className="text-sm text-white/75">{colourText} · {"$".repeat(signs)}</p>
            </div>
            <button type="button" onClick={() => setBig(false)} aria-label="Close" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"><Icon name="close" size={22} /></button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center pt-3">
            <div className="flex max-h-full w-full items-center justify-center" onClick={(event) => event.stopPropagation()}>{preview(true)}</div>
          </div>
        </div>
      ) : null}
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

function CheckStep({ catalog, saved, quoteOf, location, onLocation, onRep, onOpen, onBack, onMake, busy, locked, error, existingOptions, estimateNames }: {
  catalog: PipelineCatalog; saved: SavedOption[]; quoteOf: (choices: WalkChoices) => Quote | null; location: string; onLocation: (value: string) => void;
  onRep: (patch: NonNullable<WalkChoices["rep"]>) => void; onOpen: (option: SavedOption) => void; onBack: () => void; onMake: () => void; busy: boolean; locked: boolean;
  error: string | null; existingOptions: number; estimateNames: string[];
}) {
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
          <Step id="check-frame" n={2} title="Frame and trim" now="On every option">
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
              const quote = quoteOf(option.choices);
              return (
                <div key={option.id} className="flex flex-col gap-4 rounded-xl border border-[#dfe9f1] p-4 sm:flex-row">
                  <div className="shrink-0 rounded-lg bg-[#e3edf5] p-2"><ChoiceDrawing catalog={catalog} choices={settled} size={120} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-bold text-[#08243a]">{optionName(index)} <span className="font-normal text-[#4d6577]">· {optionLine(catalog, settled)}</span></p>
                      <p className="text-lg font-bold text-[#08243a]">{quote?.response ? money(doorPrice(quote.response)?.total) : quote?.error ? <span className="text-sm text-[#b42318]">Not priced</span> : "…"}</p>
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[0.8rem] leading-snug text-[#4d6577]">
                      {walkAssumptions(catalog, settled, built.selection).map((line) => <li key={line}>{line}</li>)}
                      {built.notes.map((line) => <li key={line} className="text-[#7a4a00]">{line}</li>)}
                    </ul>
                    <button type="button" className="mt-2 text-[0.85rem] font-semibold text-[#0a5f96] hover:underline" onClick={() => onOpen(option)}>Change this option</button>
                  </div>
                </div>
              );
            })}
          </div>
        </Step>
      </div>
      <div className="flex flex-wrap items-center gap-4 rounded-b-2xl border-t border-[#dfe9f1] bg-[#f6fafd] px-5 py-4 lg:px-8">
        <button type="button" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#1b74ae] px-6 text-sm font-bold text-white hover:bg-[#0a5f96] disabled:opacity-60" onClick={onMake} disabled={busy || locked}>
          {busy ? "Making the estimate…" : saved.length > 1 ? `Make estimate with ${saved.length} door options` : "Make estimate"}<Icon name="arrow" size={16} />
        </button>
        <button type="button" className="text-[0.85rem] font-semibold text-[#0a5f96] hover:underline" onClick={onBack}>Back to designing</button>
        <p className="min-w-0 flex-1 basis-64 text-[0.8rem] leading-snug text-[#4d6577]">
          {saved.length > 1 ? `Each design becomes a door option the customer chooses between${existingOptions || estimateNames[0] !== optionName(0) ? `, on the estimate as ${estimateNames.join(" and ")} (it has ${existingOptions} door option${existingOptions === 1 ? "" : "s"} already)` : ""}.` : "The door is added to the estimate."} Open any door in the full builder afterwards for extras.
        </p>
        {locked ? <p className="w-full rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">This estimate is finalized: make a revision on the project page to add doors.</p> : null}
        {error ? <p className="w-full text-sm font-bold text-[#b42318]" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}
