"use client";

import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import { money } from "@/components/configurator/parts";
import { isDoorOption, tierIsAsQuoted } from "@/components/estimate/OptionTiersCard";
import { GoodToKnow, Icon, type IconName, Note, Pill, pickClass, Segments, Step, Swatch } from "@/components/walkthrough/controls";
import { GlassCutaway } from "@/components/walkthrough/Cutaways";
import DesignerShell, { ChoiceCard, difference, Part } from "@/components/walkthrough/DesignerShell";
import { Answers, CaresPicker, CHECK_BAR, CheckPrice, Helps, Matches } from "@/components/walkthrough/HomeParts";
import WindowStage, { frameMarks, GLASS_VIEWS, isGlassView, type StageView } from "@/components/walkthrough/WindowStage";
import {
  BREAK_NOTES, COAT_NOTES, Counter, FrameTable, GlassBars, GOOD_TO_KNOW, NumberedList, SectionIcon, SizeBox, TextBox, TINT_NOTES, TypeIcon,
} from "@/components/walkthrough/windowParts";
import MeasureHelp from "@/components/windowDesigner/MeasureHelp";
import {
  coatsFor, colourOf, coloursFor, frameOf, glassOf, insidesFor, OLD_GLASS, PANES, type Safety, SAFETY, SIDES, TINTS, typeOf, type VinylType, type Wall, WALLS,
} from "@/components/windowDesigner/windowOptions";
import { layersOf } from "@/components/windowDesigner/windowSections";
import {
  appendCustomerEstimateLines, compareWindows, type CustomerEstimate, type EstimateTier, fetchCustomerEstimate, fetchQuoteCatalog, type FitFix, fitWindow, isLockedStatus,
  priceCustomerEstimate, type QuoteCatalog, updateCustomerEstimate, type WindowComparison,
} from "@/lib/api";
import { freshOptionNames, optionName } from "@/lib/doorWalkthrough";
import { type Care, caresIn, doorFrameColours, keepHome, memoWith, readHome, restSaving, windowAnswers } from "@/lib/homeNotes";
import { jambDepthOptions } from "@/lib/productOptions";
import { estimateToDraft, newEstimateLineId } from "@/lib/quoteHandoff";
import { useViewMode } from "@/lib/viewMode";
import type { LayoutNode } from "@/lib/windowLayout";
import { fitWords, usable } from "@/lib/windowFit";
import FixChoices, { customerFixLabel, type FixChoice } from "@/components/configurator/FixChoices";
import { notShown, type Opened, openEstimate, savedEstimate, type SavedLook, wordsWith } from "@/lib/windowReopen";
import {
  asUnit, brickmouldInches, countText, countWindows, designFor, exceptionsTo, isMixed, lineFor, type Look, LOOK_FRAMES, LOOK_GRILLES, LOOK_KEYS, type LookFrame, type LookKey, lookLine, lookNotes, mainWindow, mixedLine, newWindow,
  optionLine, optionLineWith, rangeText, settleLook, type SizeRange, sizeRange, sizeText, specFor, START_LOOK, START_TRIM, START_WALL, styleName, THREE_WAYS, tierBetween, typeFit, walkAssumptions, type WalkTrim,
  type WalkWindow, websiteDesign, withLook, usualType,
} from "@/lib/windowWalkthrough";

/**
 * Design the house's windows with the customer: the website's 3D window designer, with the exact price on it. The
 * window fills one side with the rooms under it, and the other side asks one thing at a time (the approved mockup:
 * docs/mockups/mockup-windows.webp). Each window has its room, style and size; one look (frame, colour, glass, grilles)
 * goes on them all, and beside every choice is what it would add to this house, priced as the estimate will price it.
 * The looks the customer likes become the estimate's options.
 *
 * It starts with the home: its walls, so every picture after looks like theirs, and what matters to them. What they say
 * comes back as a tag on the choices that help with it, and beside the price as what the design does about it.
 *
 * On an estimate that has windows, those are the windows it opens (lib/windowReopen.ts): they're changed here, with what
 * that does to the estimate's price, and saved back to the same lines.
 */

type Phase = "design" | "check";
/** `opened`: the estimate these windows were opened from, as it was then. `changed`: something was changed since. */
type Kept = {
  look: Look; windows: WalkWindow[]; active: string; trim: WalkTrim; wall: Wall; saved: SavedLook[]; editing: string | null; phase: Phase; toMeasure: boolean; prices: boolean;
  step?: string; seen?: string[]; opened?: string; changed?: boolean;
};
type Answer = { data?: WindowComparison; error?: string };

type StepId = "windows" | "frame" | "colour" | "glass" | "grilles" | "house" | "price";
// The home first, so the pictures are theirs; the rooms before the look, so a look's price is for this house; the frame
// before the colour, since it decides which colours are made.
const STEPS: Array<{ id: StepId; name: string }> = [
  { id: "house", name: "Home" }, { id: "windows", name: "Windows" }, { id: "frame", name: "Frame" }, { id: "colour", name: "Colour" },
  { id: "glass", name: "Glass" }, { id: "grilles", name: "Grilles" }, { id: "price", name: "Your windows" },
];
/** The picture that explains a step, shown the first time it opens: the frames side by side, the glass taken apart. */
const TEACHING_VIEW: Partial<Record<StepId, StageView>> = { frame: "line", glass: "layers" };
const GRILLE_LINES: Record<Look["grille"], string> = { none: "The clearest view", grid: "Flat bars sealed between the panes", bars: "Raised bars, like an old wood window" };
/** A hint of each wall; the picture shows the real one. */
const WALL_LOOK: Record<Wall, CSSProperties> = {
  brick: { background: "repeating-linear-gradient(0deg, #d8cfc4 0 1px, transparent 1px 9px), repeating-linear-gradient(90deg, #d8cfc4 0 1px, transparent 1px 16px), #9a5a45" },
  stone: { background: "repeating-linear-gradient(0deg, #8d857a 0 1px, transparent 1px 12px), repeating-linear-gradient(90deg, #8d857a 0 1px, transparent 1px 22px), #bdb3a4" },
  stucco: { background: "#f1efe9" },
  dark: { background: "repeating-linear-gradient(0deg, #23292e 0 1px, transparent 1px 9px), #3c444a" },
};

const FIRST_ID = "w1";
const TYPES: VinylType[] = ["picture", "casement", "twin", "three", "awning", "over", "slider", "hung"];
const ROOMS = ["Living room", "Kitchen", "Dining room", "Primary bedroom", "Bedroom 2", "Bedroom 3", "Bathroom", "Family room", "Office", "Stairs", "Basement"];
const WET_OR_STAIRS = /bath|shower|tub|ensuite|stair|landing|door|entry/i;

const keptKey = (projectId: string) => `window-walkthrough:${projectId}`;

function readKept(projectId: string): Kept | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keptKey(projectId)) || "null") as Kept | null;
    if (!kept?.look || !kept.windows?.length || !Array.isArray(kept.saved)) return null;
    const known = [kept.look, ...kept.saved.map((option) => option.look)].every((look) => LOOK_FRAMES.includes(look.frame)) && kept.windows.every((win) => TYPES.includes(win.type));
    return known ? kept : null;
  } catch {
    return null;
  }
}

/** An estimate's windows and options, to tell whether it's still the one that was opened. */
const markOf = (estimate: Pick<CustomerEstimate, "windows" | "tiers">) => JSON.stringify([estimate.windows, estimate.tiers || []]);
/** The id of a look saved only to check the one on screen. It isn't an option, so it goes when there's more to design. */
const CHECKING = "checking";
const sameLook = (a: Look, b: Look) => JSON.stringify(settleLook(a)) === JSON.stringify(settleLook(b));
const energyText = (text?: string) => (text || "").replace(/ - /g, " · ");

/** The first usual room that has no window yet, here or on the estimate. */
function freeRoom(taken: Array<{ location: string }>): string {
  const names = new Set(taken.map((item) => item.location.trim().toLowerCase()));
  return ROOMS.find((room) => !names.has(room.toLowerCase())) || "Window";
}
/** An option that changes every window on the estimate, so also the ones added later. */
const changesEvery = (tier: EstimateTier) => !tierIsAsQuoted({ ...tier, line_groups: [], door_ids: undefined });
/** Still the window the page opened on. */
const untouched = (win: WalkWindow) => { const { id, location } = win; return JSON.stringify(win) === JSON.stringify(newWindow(id, "three", location)); };
/** Nothing but the room was picked for this window yet, so another room can bring its usual style. */
const asStarted = (win: WalkWindow) => JSON.stringify(win) === JSON.stringify(newWindow(win.id, win.type, win.location));

/** The size a window has in another style: one nobody has typed yet follows the style; a real one stays. */
function sizeFor(win: WalkWindow, type: VinylType) {
  const [w, h] = typeOf(win.type).start;
  const start = typeOf(type).start;
  if (win.from || win.shape) return { w: win.w, h: win.h }; // an opened window has its size
  return win.w === w && win.h === h ? { w: start[0], h: start[1] } : { w: win.w, h: win.h };
}

/** A window as it's drawn, in a look. */
function drawingOf(look: Look, item: WalkWindow, trim: WalkTrim, catalog: QuoteCatalog | null): { layout: LayoutNode; colour_ext: string; grilles?: unknown } {
  const spec = asUnit(specFor(look, item, trim, catalog)) as unknown as { layout?: LayoutNode; colour_ext: string; grilles?: unknown };
  return { layout: spec.layout || item.shape?.layout || { op: "fixed" }, colour_ext: spec.colour_ext, grilles: spec.grilles };
}

/** "$206.45 more than the estimate now", or than before where the estimate shows another total: an agreed or an old one. */
function against(change: number, other: boolean) {
  const than = other ? "before" : "the estimate now";
  return Math.abs(change) < 0.5 ? `Same price as ${than}` : `${money(Math.abs(change))} ${change > 0 ? "more" : "less"} than ${than}`;
}


/** A room's name inside a sentence: "the living room", but "Bedroom 2" and "Emma's room". */
const roomName = (name: string) => (ROOMS.includes(name) && !/\d/.test(name) ? `the ${name.toLowerCase()}` : name);

/** The nearest size the style is made in, to the quarter inch. */
function nearest(range: SizeRange, win: Pick<WalkWindow, "w" | "h">) {
  const into = (value: number, low: number, high: number) => (value < low ? Math.ceil(low * 4) / 4 : value > high ? Math.floor(high * 4) / 4 : value);
  return { w: into(win.w, range.minW, range.maxW), h: into(win.h, range.minH, range.maxH) };
}

export default function WindowWalkthrough({ projectId, start }: { projectId: string; start?: string }) {
  const [catalog, setCatalog] = useState<QuoteCatalog | null>(null);
  const [project, setProject] = useState<CustomerEstimate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);

  const [look, setLook] = useState<Look>(START_LOOK);
  const [windows, setWindows] = useState<WalkWindow[]>(() => [newWindow(FIRST_ID)]);
  const [active, setActive] = useState(FIRST_ID);
  const [trim, setTrim] = useState<WalkTrim>(START_TRIM);
  /** "Keep it ENERGY STAR": glass that would leave a window without it can't be picked. */
  const [keepStar, setKeepStar] = useState(false);
  const [starBlocked, setStarBlocked] = useState(false);
  const [wall, setWall] = useState<Wall>(START_WALL);
  const [saved, setSaved] = useState<SavedLook[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("design");
  const [toMeasure, setToMeasure] = useState(true);
  const [prices, setPrices] = useState(true);

  const [step, setStep] = useState<StepId>("house");
  const [seen, setSeen] = useState<string[]>(["house"]);
  const [cares, setCares] = useState<Care[]>([]);
  const { setMode } = useViewMode();
  const [view, setView] = useState<StageView>("outside");
  const [measuring, setMeasuring] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [linkNote, setLinkNote] = useState<string[]>([]);
  const [priceAnswers, setPriceAnswers] = useState<Record<string, Answer>>({}); // by what was asked
  const [latest, setLatest] = useState<{ windows: string; data: WindowComparison } | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [madeId, setMadeId] = useState<string | null>(null); // the estimate, once the windows are on it
  const [opened, setOpened] = useState<Opened | null>(null); // the estimate's own windows, when they are what's on screen
  const [before, setBefore] = useState<number | null>(null); // what the estimate costs as it is

  useEffect(() => {
    Promise.all([fetchQuoteCatalog(), fetchCustomerEstimate(projectId)])
      .then(([nextCatalog, loaded]) => {
        setCatalog(nextCatalog);
        setProject(loaded);
        // The customer is looking from here on, also once this opens the estimate: no costs until the rep asks for them.
        setMode("customer");
        const home = readHome(projectId);
        setCares(home.cares ?? caresIn(loaded.internal_memo));
        if (home.wall) setWall(home.wall);
        const found = start ? null : openEstimate(loaded, nextCatalog);
        const mark = found ? markOf(loaded) : undefined;
        // A refresh mid-visit picks up where it was: kept in this browser tab only. Not once the estimate itself changed
        // since, and a page left untouched before the estimate had windows isn't a visit.
        const last = readKept(projectId);
        const worked = last && (last.saved.length > 0 || last.windows.length > 1 || !untouched(last.windows[0]) || !sameLook(last.look, START_LOOK));
        const kept = last && (last.opened ? last.opened === mark : !found || worked) ? last : null;
        const reopened = kept && !kept.opened ? null : found;
        setOpened(reopened);
        if (kept) {
          setLook(kept.look);
          setWindows(kept.windows);
          setActive(kept.active);
          setTrim(kept.trim);
          setWall(kept.wall);
          setSaved(kept.saved);
          setEditing(kept.editing);
          setPhase(kept.phase === "check" && kept.saved.length ? "check" : "design");
          setToMeasure(kept.toMeasure);
          setPrices(kept.prices);
          if (STEPS.some((item) => item.id === kept.step)) setStep(kept.step as StepId);
          if (Array.isArray(kept.seen)) setSeen(kept.seen);
          if (reopened && kept.changed) setLinkNote(["These are your changes from before. They aren’t saved on the estimate yet."]);
        } else if (reopened) {
          openWindows(reopened, loaded);
          if (home.wall) setSeen(["house", "windows"]);
          if (last?.opened && last.changed) setLinkNote(["The estimate was changed somewhere else since you were here, so these are its windows as they are now."]);
        } else {
          const first = newWindow(FIRST_ID, "three", freeRoom(loaded.windows));
          setWindows([first]);
          if (start) openWebsiteDesign(start, [first]);
          else if (home.wall) { // the door's designer asked about the home already
            setStep("windows");
            setSeen(["house", "windows"]);
          }
        }
        setRestored(true);
      })
      .catch((reason) => setLoadError(reason instanceof Error ? reason.message : "Could not load the price book or the project."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // The home is kept for the door's designer too, and for coming back to this one.
  const asked = seen.includes("house") && step !== "house"; // a wall is only theirs once its step is done
  useEffect(() => { if (restored) keepHome(projectId, { ...(asked ? { wall } : {}), cares }); }, [restored, projectId, asked, wall, cares]);

  /** Something is different from the estimate that was opened. */
  const changed = useMemo(() => Boolean(opened && project) && (
    JSON.stringify([look, windows, saved, trim]) !== JSON.stringify([opened!.look, opened!.windows, opened!.saved, opened!.trim]) || toMeasure !== Boolean(project!.is_preliminary)
  ), [opened, project, look, windows, saved, trim, toMeasure]);

  useEffect(() => {
    if (!restored || madeId) return;
    try {
      const kept: Kept = {
        look, windows, active, trim, wall, saved, editing, phase, toMeasure, prices, step, seen, ...(opened && project ? { opened: markOf(project), changed } : {}),
      };
      window.sessionStorage.setItem(keptKey(projectId), JSON.stringify(kept));
    } catch {
      // Private browsing or a full store: the walkthrough still works, it just won't survive a refresh.
    }
  }, [restored, madeId, projectId, project, opened, changed, look, windows, active, trim, wall, saved, editing, phase, toMeasure, prices, step, seen]);

  // ------------------------------------------------ the price, and what every other choice would cost

  const shown = useMemo(() => settleLook(look), [look]);
  const win = windows.find((item) => item.id === active) || windows[0];

  // Is the window on screen made at its size? The quick answer is here (lib/windowFit, pricing's own rules);
  // when it isn't, the server finds the ways to divide it that are (services/window_fit.py).
  const bmIn = brickmouldInches(trim, shown.frame);
  const winFit = catalog && !win.shape ? typeFit(catalog, shown.frame, win.type, designFor(look, win).design.panes, win.w, win.h, bmIn) : null;
  const fixSpec = winFit && !usable(winFit.status) && catalog ? JSON.stringify(specFor(look, win, trim, catalog)) : null;
  const [found, setFound] = useState<{ spec: string; fixes: FitFix[] } | null>(null);
  useEffect(() => {
    if (!fixSpec) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      fitWindow(JSON.parse(fixSpec), "status").then((fit) => { if (live) setFound({ spec: fixSpec, fixes: fit.fixes }); }).catch(() => undefined);
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [fixSpec]);
  const divisions = found && found.spec === fixSpec ? found.fixes.filter((fix) => fix.kind === "divide") : [];

  // The window on screen is always in sight in the strip, also the one just added at its end.
  const strip = useRef<HTMLUListElement | null>(null);
  useEffect(() => {
    const row = strip.current;
    const card = row?.querySelector<HTMLElement>('[aria-pressed="true"]')?.parentElement;
    const add = row?.lastElementChild as HTMLElement | null;
    if (!row || !card || !add) return undefined;
    const show = () => {
      const left = card.offsetLeft - 16;
      const right = card.offsetLeft + card.offsetWidth - (row.clientWidth - add.offsetWidth - 12);
      if (left < row.scrollLeft || right > row.scrollLeft) row.scrollTo({ left: left < row.scrollLeft ? left : Math.min(left, right), behavior: "smooth" });
    };
    show();
    const turned = new ResizeObserver(show); // a tablet turned round
    turned.observe(row);
    return () => turned.disconnect();
  }, [active, windows.length, step, restored]);

  const request = useMemo(() => {
    if (!catalog || !project) return null;
    const checking = phase === "check" && saved.length > 0;
    const base = checking ? saved[0].look : look;
    const specs = (nextLook: Look, list: WalkWindow[]) => list.map((item) => ({ id: item.id, location: item.location, spec: specFor(nextLook, item, trim, catalog) }));
    const lines = specs(base, windows);
    const options: EstimateTier[] = [];
    const swaps: Array<{ id: string; line_id: string; spec: (typeof lines)[number]["spec"] }> = [];
    const asked = new Set<string>();
    const add = (id: string, nextLook: Look, list: WalkWindow[] = windows) => {
      asked.add(id);
      const tier = tierBetween(lines, specs(nextLook, list), { id, name: id, description: "" });
      if (tier.line_groups?.length && options.length < 40) options.push(tier);
    };
    saved.forEach((option) => add(`saved:${option.id}`, option.look));
    // Beside the saved looks, only what the step on screen offers.
    if (checking) {
      // The saved looks are all it shows.
    } else if (step === "windows") {
      const swap = (patch: Partial<WalkWindow>) => windows.map((item) => (item.id === win.id ? { ...item, ...patch } : item));
      if (win.shape?.kind !== "patio") {
        SAFETY.forEach(([key]) => add(`safe:${key}`, look, swap({ safe: key })));
        add("frosted", look, swap({ frosted: true }));
        if (shown.grille !== "none") add("plain", look, swap({ plain: true }));
      }
      if (!win.shape || win.shape.kind === "layout") {
        TYPES.forEach((type) => {
          asked.add(`type:${type}`);
          if (type !== win.type || win.shape) swaps.push({ id: `type:${type}`, line_id: win.id, spec: specFor(look, { ...win, type, ...sizeFor(win, type), shape: undefined }, trim, catalog) });
        });
      }
    } else if (step === "frame") {
      LOOK_FRAMES.forEach((frame) => add(`frame:${frame}`, withLook(look, { frame })));
    } else if (step === "colour") {
      coloursFor({ frame: shown.frame, type: "picture" }).forEach((colour) => add(`out:${colour.id}`, withLook(look, { out: colour.id })));
      insidesFor({ frame: shown.frame, type: "picture", out: shown.out }).forEach(([key]) => add(`in:${key}`, withLook(look, { in: key === "black" ? "black" : "white" })));
    } else if (step === "glass") {
      PANES.forEach(([key]) => add(`panes:${key}`, withLook(look, { panes: key })));
      coatsFor(shown).forEach(([key]) => add(`coat:${key}`, withLook(look, { coat: key })));
      TINTS.forEach(([key]) => add(`tint:${key}`, withLook(look, { tint: key })));
    } else if (step === "grilles") {
      LOOK_GRILLES.forEach(([key]) => add(`grille:${key}`, withLook(look, { grille: key })));
    } else if (step === "price") {
      THREE_WAYS.forEach((way) => add(`way:${way.key}`, withLook(look, way.change)));
      // What would help with something the customer said.
      add("panes:triple", withLook(look, { panes: "triple" }));
      add("coat:sun", withLook(look, { coat: "sun" }));
    }
    const asDesigned = JSON.stringify(lines);
    return { key: JSON.stringify([asDesigned, options, swaps, tries]), asDesigned, lines, options, swaps, asked };
  }, [catalog, project, phase, saved, look, shown, windows, win, trim, tries, step]);

  /** The opened windows are in what is sent, so the project's own copy of them isn't counted as well. */
  const costContext = useMemo(() => ({ project_id: projectId, scope: "append" as const, ...(opened ? { without_windows: opened.windows.map((item) => item.id) } : {}) }), [projectId, opened]);
  useEffect(() => {
    if (!opened || !project) return undefined;
    const stop = new AbortController();
    compareWindows({
      windows: opened.windows.map((item) => ({ id: item.id, location: item.location, spec: item.from!.line.spec })),
      options: [], commercial: { ...project.commercial, presentation_mode: "internal" }, cost_context: costContext,
    }, stop.signal).then((found) => setBefore(found.project_total ?? found.total)).catch(() => undefined); // no price now: nothing to compare with
    return () => stop.abort();
  }, [opened, project, costContext]);

  const answer = request ? priceAnswers[request.key] : undefined;
  useEffect(() => {
    if (!request || !project) return undefined;
    if (answer) {
      if (answer.data) setLatest({ windows: request.asDesigned, data: answer.data });
      return undefined;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => {
      compareWindows({
        windows: request.lines,
        options: request.options,
        swaps: request.swaps,
        commercial: { ...project.commercial, presentation_mode: "internal" },
        cost_context: costContext,
      }, stop.signal)
        .then((data) => setPriceAnswers((all) => ({ ...all, [request.key]: { data } })))
        .catch((reason) => { if (!stop.signal.aborted) setPriceAnswers((all) => ({ ...all, [request.key]: { error: reason instanceof Error ? reason.message : "Could not price the windows." } })); });
    }, 300);
    return () => { clearTimeout(timer); stop.abort(); };
    // `request.key` is everything that is sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.key, answer, project, projectId]);

  // These windows' own price stays on screen while another step's choices are priced.
  const data = answer?.data;
  const own = data ?? (request && latest?.windows === request.asDesigned ? latest.data : undefined);
  const priceError = answer?.error || own?.error || null;

  /** What a choice costs against the house as designed: its total, or why there is none. */
  function priced(id: string): { total: number | null; project?: number | null; change: string; energy: (lineId: string) => string } | null {
    if (!data || !request?.asked.has(id)) return null;
    const option = data.options.find((item) => item.id === id);
    const ownEnergy = (lineId: string) => data.lines.find((line) => line.id === lineId)?.energy || "";
    // Not sent: it makes exactly the windows on screen.
    if (!option) return { total: data.total, project: data.project_total, change: "Same price", energy: ownEnergy };
    if (option.error || option.total == null || data.total == null || option.kept.length) return { total: null, change: "Not at this size", energy: ownEnergy };
    // With other products on the project, what it adds is the change in the whole project's total: they share the margin.
    const added = option.project_total != null && data.project_total != null ? option.project_total - data.project_total : option.total - data.total;
    return { total: option.total, project: option.project_total, change: difference(added), energy: (lineId) => option.energy[lineId] ?? ownEnergy(lineId) };
  }

  /** Every window (not a patio door) is ENERGY STAR with this choice: true, false, or null until it is priced. */
  function starredWith(id: string): boolean | null {
    const found = priced(id);
    if (!found || found.total == null) return null;
    return windows.filter((item) => item.shape?.kind !== "patio").every((item) => found.energy(item.id).startsWith("ENERGY STAR"));
  }
  /** Picks a glass choice, unless "Keep it ENERGY STAR" is on and it would lose it somewhere. */
  function pickStarred(id: string, then: () => void) {
    if (keepStar && starredWith(id) === false) { setStarBlocked(true); return; }
    setStarBlocked(false);
    then();
  }
  const starTag = (id: string) => {
    const starred = starredWith(id);
    if (starred === null) return null;
    // Only the good news, unless "Keep it ENERGY STAR" is on: then say why a choice is held back.
    if (starred) return <span className="ml-1 inline-block rounded bg-[#0b7a43] px-1.5 py-px align-middle text-[0.66rem] font-bold uppercase tracking-wide text-white">ENERGY STAR</span>;
    return keepStar ? <span className="ml-1 align-middle text-[0.74rem] font-semibold text-[#7a4a00]">not ENERGY STAR</span> : null;
  };

  /** The small price under a choice. Nothing for the one already picked. */
  function cost(id: string, on: boolean, inline = false) {
    if (!prices) return null;
    const text = on ? (inline ? "" : "Picked") : priced(id)?.change ?? "…";
    return text ? <span className={`${inline ? "ml-0.5" : "block"} whitespace-nowrap text-[0.72rem] font-normal tabular-nums ${on ? "text-[#4d6577]" : "opacity-80"}`}>{text}</span> : null;
  }

  // ------------------------------------------------ changing it

  function pick<K extends keyof Look>(key: K, value: Look[K]) {
    setLook((current) => withLook(current, { [key]: value }));
    // The picture follows the choice: to a view that shows it, if this one doesn't.
    const stay: Partial<Record<StageView, Array<keyof Look>>> = { cut: ["frame", "panes", "coat", "tint", "out"], line: ["frame", "out", "panes"], see: ["frame", "panes", "coat", "tint"], layers: ["frame", "panes", "coat", "tint"], brk: ["frame", "panes", "coat", "tint"] };
    if (key === "in") setView("inside");
    else if (stay[view] && !stay[view]?.includes(key)) setView("outside");
  }

  function change(patch: Partial<WalkWindow>) {
    setWindows((list) => list.map((item) => (item.id === win.id ? { ...item, ...patch } : item)));
    if (patch.safe && view !== "brk") setView("brk");
    else if (!patch.safe && view !== "outside" && view !== "inside" && !("location" in patch) && !("qty" in patch)) setView("outside");
  }

  const pickType = (type: VinylType) => change({ type, ...sizeFor(win, type), shape: undefined });

  function goTo(id: string) {
    const to = id as StepId;
    const teaches = seen.includes(id) ? undefined : TEACHING_VIEW[to];
    // The whole house is shown on its main window, not on the last little one that was added.
    if (step === "windows" && to !== "windows" && to !== "house") setActive(mainWindow(windows).id);
    setStep(to);
    setSeen((list) => (list.includes(id) ? list : [...list, id]));
    // The close-up views belong to one step: the frame's and the glass's.
    if (teaches) setView(teaches);
    else if ((isGlassView(view) && to !== "glass") || ((view === "cut" || view === "line") && to !== "frame")) setView("outside");
  }

  const nextRoom = (list = windows) => freeRoom([...list, ...(project?.windows || [])]);

  function addWindow(from?: WalkWindow) {
    const id = newEstimateLineId("window");
    const room = nextRoom();
    const next = from ? { ...from, id, location: room } : newWindow(id, usualType(room), room);
    setWindows((list) => [...list, next]);
    setActive(id);
    setView("outside");
  }

  function removeWindow(id: string) {
    const left = windows.filter((item) => item.id !== id);
    if (!left.length) return;
    setWindows(left);
    if (active === id) setActive(left[0].id);
  }

  function openWebsiteDesign(text: string, list = windows) {
    if (/design\/(entry-)?doors?|[?&]d=/i.test(text)) {
      setLinkNote(["That link is a door design. Open “Design with the customer” on the doors card for it."]);
      return;
    }
    const design = websiteDesign(text);
    if (!design) {
      setLinkNote(["That isn’t a window design from the website. Copy the link from the customer’s design page."]);
      return;
    }
    const { look: nextLook, wall: nextWall, notes, ...shape } = design;
    const replace = list.length === 1 && untouched(list[0]);
    const id = replace ? list[0].id : newEstimateLineId("window");
    const added: WalkWindow = { ...newWindow(id, shape.type, replace ? list[0].location : nextRoom(list)), ...shape };
    setWindows(replace ? [added] : [...list, added]);
    setActive(id);
    setView("outside");
    setLink(null);
    if (opened) {
      setLinkNote([`This is the window from the website, in this house’s look. The website’s: ${lookLine(nextLook)}.`, ...notes]);
      return;
    }
    setLook(nextLook);
    setWall(nextWall);
    setLinkNote(["This is the design from the website. Its look is on every window here.", ...notes]);
  }

  /** The estimate's own windows, as they are on it. */
  function openWindows(from: Opened, estimate: CustomerEstimate) {
    setLook(from.look);
    setWindows(from.windows);
    setActive(from.windows[0].id);
    setTrim(from.trim);
    setSaved(from.saved);
    setEditing(from.saved[0]?.id || null);
    setToMeasure(Boolean(estimate.is_preliminary));
    setPhase("design");
    setView("outside");
    setLinkNote([]);
    setSeen(["windows"]);
    setStep("windows");
  }

  function startOver() {
    if (opened && project) {
      openWindows(opened, project);
      return;
    }
    setLook(START_LOOK);
    setWindows([newWindow(FIRST_ID, "three", nextRoom([]))]);
    setActive(FIRST_ID);
    setTrim(START_TRIM);
    setSaved([]);
    setEditing(null);
    setPhase("design");
    setView("outside");
    setLinkNote([]);
    setSeen(["house"]);
    setStep("house");
  }

  /** What the next options are called, after the ones the estimate and this page have. */
  const newNames = (count: number, kept: SavedLook[]) => (opened ? freshOptionNames([...opened.otherOptions, ...kept.map((option) => option.name || "")], count) : []);
  /** The options as they'd be saved: a name made from an option's colour follows the colour. */
  const tierNames = useMemo(() => new Map(opened && project && saved.length
    ? savedEstimate(project, opened, { windows, saved, trim }, catalog, () => "new").tiers.map((tier) => [tier.id, tier.name]) : []), [opened, project, windows, saved, trim, catalog]);
  const nameAt = (index: number) => tierNames.get(saved[index]?.id) || saved[index]?.name || optionName(index);

  /** Keeps the look on screen as another option. */
  function saveLook() {
    const id = newEstimateLineId("tier");
    setSaved([...saved, { id, look: shown, ...(opened ? { name: newNames(1, saved)[0] } : {}) }]);
    setEditing(id);
  }

  /** Keeps the estimate as it is, and the look on screen beside it, for the customer to choose between. */
  function keepBoth() {
    if (!opened) return;
    const [first, second] = newNames(2, []);
    const id = newEstimateLineId("tier");
    setSaved([{ id: newEstimateLineId("tier"), look: opened.look, name: first }, { id, look: shown, name: second }]);
    setEditing(id);
  }

  /** Makes the change on screen on every saved look: the house in another colour, whichever option they pick. */
  function changeEvery() {
    const from = saved.find((option) => option.id === editing)?.look;
    if (!from) return;
    const picked = LOOK_KEYS.filter((key) => shown[key] !== from[key] || (from.keep?.includes(key) && !shown.keep?.includes(key)));
    const patch = Object.fromEntries(picked.map((key) => [key, shown[key]]));
    setSaved(saved.map((option) => ({ ...option, look: option.id === editing ? shown : settleLook(withLook(option.look, patch)) })));
  }

  /** Puts the look on screen in place of the saved one it started from. */
  function updateLook() {
    setSaved(saved.map((option) => (option.id === editing ? { ...option, look: shown } : option)));
  }

  function saveThreeWays() {
    const ways = THREE_WAYS.map((way): SavedLook => ({ id: newEstimateLineId("tier"), look: settleLook(withLook(look, way.change)) }));
    let next = ways;
    if (opened) {
      // The estimate's own look stays first, so comparing doesn't change what it's quoted as.
      const quoted: SavedLook = saved[0] || { id: newEstimateLineId("tier"), look: opened.look, name: newNames(1, [])[0] };
      const added = ways.filter((way) => !sameLook(way.look, quoted.look));
      const names = newNames(added.length, [quoted]);
      next = [quoted, ...added.map((way, index) => ({ ...way, name: names[index] }))];
    }
    setSaved(next);
    setEditing(next.find((option) => sameLook(option.look, look))?.id || null);
  }

  function removeSaved(id: string) {
    const left = saved.filter((option) => option.id !== id);
    setSaved(left);
    if (editing !== id) return;
    // The one on screen goes, and the first one left comes up in its place.
    setEditing(left[0]?.id || null);
    if (left.length) setLook(left[0].look);
  }

  /** Back from checking to the design. */
  function backToDesign() {
    if (saved[0]?.id === CHECKING) { setSaved([]); setEditing(null); }
    setPhase("design");
    setView("outside");
  }

  function openSaved(option: SavedLook) {
    setLook(option.look);
    setEditing(option.id);
    backToDesign();
  }

  function finish() {
    if (!saved.length) setSaved([{ id: CHECKING, look: shown }]); // one look is enough: nothing to save first
    setError(null);
    setPhase("check");
    window.scrollTo({ top: 0 });
  }

  /** What the saved looks are called on the estimate. An option there that changes nothing is already the first look's. */
  function namesFor(existing: EstimateTier[]): string[] {
    const taken = existing.map((tier) => tier.name);
    const quotedTier = existing.find(tierIsAsQuoted);
    return quotedTier ? [quotedTier.name, ...freshOptionNames(taken, saved.length - 1)] : freshOptionNames(taken, saved.length);
  }

  async function makeEstimate(then: "estimate" | "door") {
    if (!project || !catalog || !saved.length || madeId || isLockedStatus(project.status)) return;
    setBusy(true);
    setError(null);
    let added = false;
    try {
      const ids = windows.map(() => newEstimateLineId("window"));
      const linesIn = (option: Look) => windows.map((item, index) => lineFor(option, item, trim, catalog, ids[index], String(project.windows.length + index + 1)));
      const quoted = linesIn(saved[0].look);
      let estimate = await appendCustomerEstimateLines(projectId, { windows: quoted, doors: [] });
      // From here the windows are on the estimate: never add them twice, and keep nothing for a refresh.
      added = true;
      setMadeId(estimate.id);
      window.sessionStorage.removeItem(keptKey(projectId));
      const patch: { tiers?: EstimateTier[]; is_preliminary?: boolean; internal_memo?: string } = {};
      // What the customer said matters goes with the estimate, for the office and the CRM.
      const memo = memoWith(estimate.internal_memo, cares);
      if (memo !== (estimate.internal_memo || "")) patch.internal_memo = memo;
      // Beside other windows, an option says which rooms its look is for. An option already there has
      // these windows in the first look; one that changes every window on the estimate changes these too.
      const rooms = project.windows.length ? windows.map((item) => item.location) : [];
      const existing = (estimate.tiers || []).map((tier) => (
        !rooms.length || !tier.description || isDoorOption(tier) ? tier
          : { ...tier, description: changesEvery(tier) ? wordsWith(tier, quoted, catalog) : optionLineWith(tier.description, saved[0].look, rooms) }
      ));
      if (existing.length) patch.tiers = existing;
      if (saved.length > 1) {
        // The first look is the estimate as quoted; the others are the changes that turn it into theirs.
        const names = namesFor(existing);
        const others = saved.slice(1).map((option, index) => tierBetween(quoted, linesIn(option.look), {
          id: newEstimateLineId("tier"), name: names[index + 1], description: sentence(optionLine(option.look, rooms)), whole: project.windows.length === 0,
        }));
        const first = existing.some(tierIsAsQuoted) ? [] : [{ id: newEstimateLineId("tier"), name: names[0], description: sentence(optionLine(saved[0].look, rooms)), window_overrides: { glazing: {} }, line_groups: [] }];
        patch.tiers = [...existing, ...first, ...others];
      }
      if (toMeasure && !estimate.is_preliminary) patch.is_preliminary = true;
      if (Object.keys(patch).length) estimate = await updateCustomerEstimate(estimate.id, estimateToDraft(estimate, patch));
      await priceCustomerEstimate(estimate.id);
      window.location.href = then === "door" ? `/doors/walkthrough?projectId=${estimate.id}` : `/projects/${estimate.id}${estimate.tiers?.length ? "#options" : ""}`;
    } catch (reason) {
      const why = reason instanceof Error ? reason.message : "";
      setError(added ? `The windows are on the estimate, but it needs attention: ${why || "open it to price it"}` : why || "Could not add the windows to the estimate.");
      setBusy(false);
    }
  }

  /** The opened windows with their changes, back on the estimate they came from. */
  async function saveChanges(then: "estimate" | "door") {
    if (!opened || !project || !catalog || !saved.length || madeId || isLockedStatus(project.status)) return;
    setBusy(true);
    setError(null);
    let done = false;
    try {
      const current = await fetchCustomerEstimate(projectId);
      if (isLockedStatus(current.status)) throw new Error("This estimate was finalized in the meantime. Make a revision on the project page to change it.");
      if (markOf(current) !== markOf(project)) throw new Error("This estimate’s windows or options were changed somewhere else since you opened it. Reload this page to open them as they are now.");
      const next = savedEstimate(current, opened, { windows, saved, trim }, catalog, () => newEstimateLineId("tier"));
      const estimate = await updateCustomerEstimate(current.id, estimateToDraft(current, { windows: next.windows, tiers: next.tiers, is_preliminary: toMeasure, internal_memo: memoWith(current.internal_memo, cares) }));
      done = true;
      setMadeId(estimate.id);
      window.sessionStorage.removeItem(keptKey(projectId));
      await priceCustomerEstimate(estimate.id);
      window.location.href = then === "door" ? `/doors/walkthrough?projectId=${estimate.id}` : `/projects/${estimate.id}${estimate.tiers?.length ? "#options" : ""}`;
    } catch (reason) {
      const why = reason instanceof Error ? reason.message : "";
      setError(done ? `The changes are saved, but the estimate needs attention: ${why || "open it to price it"}` : why || "Could not save the changes.");
      setBusy(false);
    }
  }

  // ------------------------------------------------ the page

  if (loadError) return <p className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{loadError}</p>;
  if (!catalog || !project || !restored) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading the window designer…</p>;

  const locked = isLockedStatus(project.status);
  const editingIndex = saved.findIndex((option) => option.id === editing);
  /** A window the price book has no such size for. It may still get a price, but it can't be ordered like this. */
  const misfit = (item: WalkWindow) => !item.shape && typeFit(catalog, shown.frame, item.type, designFor(look, item).design.panes, item.w, item.h, bmIn).status === "no";
  const misfits = windows.filter((item) => misfit(item) || own?.lines.some((line) => line.id === item.id && (line.error || line.review.length)));
  /** What a window is called: its room, or its number as on the estimate page. */
  const nameOf = (item: WalkWindow) => {
    const at = project.windows.findIndex((line) => line.id === item.id);
    return item.location.trim() || (item.shape?.kind === "patio" ? "Patio door" : item.shape?.kind === "bay" ? "Bay window" : at >= 0 ? `Window ${at + 1}` : "Window");
  };
  const misfitText = misfits.length ? `${misfits.length === 1 ? `${nameOf(misfits[0])} isn’t` : `${misfits.length} windows aren’t`} made at this size` : "";
  const savedAs = saved.findIndex((option) => sameLook(option.look, look));
  const count = countWindows(windows);
  const plural = countText(windows);
  const touched = opened ? changed : saved.length > 0 || windows.length > 1 || !untouched(windows[0]) || JSON.stringify(look) !== JSON.stringify(START_LOOK);
  const agreed = project.commercial.agreed_customer_total;
  /** What the changes do to the estimate's price. */
  const moved = opened && changed && before != null && own ? (own.project_total ?? own.total ?? before) - before : null;
  /** What the estimate says, where it was priced before today's prices. */
  const stored = project.pricing?.totals.total;
  const old = opened && agreed == null && before != null && stored != null && Math.abs(before - stored) >= 1 ? stored : null;
  const other = agreed != null || old != null;
  const oldNote = old != null ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">This estimate says {money(old)}, and prices have changed since. The same estimate is {money(before)} today: saving changes brings it up to date.</p> : null;
  const undoText = opened ? "Undo all changes" : "Start over";
  const askToStartOver = () => {
    if (window.confirm(opened ? "Undo everything changed here? The windows go back to how they are on the estimate." : "Start over? The windows here are cleared (nothing is on the estimate yet).")) startOver();
  };

  const header = (title: string, line: string) => (
    <div className="mb-6 grid gap-3 px-1 lg:mb-9 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end lg:gap-12">
      <h2 className="text-[2rem] font-bold leading-[1.08] tracking-[-0.02em] text-[#08243a] [text-wrap:balance] sm:text-[2.6rem]">{title}</h2>
      <div>
        <p className="max-w-[56ch] text-[1.02rem] leading-relaxed text-[#4d6577]">{line}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.85rem] font-semibold">
          {touched ? <button type="button" className="text-[#4d6577] hover:text-[#b42318]" onClick={askToStartOver}>{undoText}</button> : null}
          <a href={`/doors/walkthrough?projectId=${projectId}`} className="text-[#0a5f96] hover:underline">Design a door</a>
          <a href={`/projects/${projectId}`} className="text-[#0a5f96] hover:underline">Back to the estimate</a>
        </div>
      </div>
    </div>
  );
  const backdrop = <div aria-hidden="true" className="fixed inset-0 -z-10 bg-[#eaf2f9]" />;

  if (phase === "check" && saved.length) {
    const unsaved = savedAs < 0;
    const windowOptions = (project.tiers || []).filter((tier) => !isDoorOption(tier) && changesEvery(tier));
    const names = opened ? saved.map((_, index) => nameAt(index)) : namesFor(project.tiers || []);
    const renamed = !opened && saved.length > 1 && names.some((name, index) => name !== optionName(index));
    const result = opened ? savedEstimate(project, opened, { windows, saved, trim }, catalog, () => "new") : null;
    const state = (id: string) => {
      const was = project.windows.find((line) => line.id === id);
      return !was ? "New" : JSON.stringify(was) === JSON.stringify(result?.windows.find((line) => line.id === id)) ? "" : "Changed";
    };
    const nothing = Boolean(result) && markOf(result!) === markOf(project) && toMeasure === Boolean(project.is_preliminary);
    const twins = saved.flatMap((option, index) => saved.slice(index + 1).flatMap((other, after) => (sameLook(option.look, other.look) ? [`${nameAt(index)} and ${nameAt(index + 1 + after)}`] : [])));
    const ownTrim = windows.some((item) => item.shape && item.shape.kind !== "layout");
    const knowing = Array.from(new Set(saved.flatMap((option) => walkAssumptions(option.look, windows))));
    const make = opened ? saveChanges : makeEstimate;
    const stuck = busy || locked || Boolean(madeId) || Boolean(priceError);
    return (
      <section className="pb-8 text-[#08243a] xl:-mx-12">
        {backdrop}
        {opened ? header("Check it, then save the changes", "For the rep: what the customer doesn’t choose, and anything the price book wants checked. Windows you didn’t change stay exactly as they are on the estimate.")
          : header("Check it, then make the estimate", "For the rep: what the customer doesn’t choose, and anything the price book wants checked. The trim goes on every window and every option.")}
        <div className="bg-white shadow-[0_18px_50px_rgba(8,36,58,0.12)] lg:rounded-2xl">
          <div className="grid gap-8 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:px-8 lg:py-8">
            <div className="space-y-7">
              <Step id="check-trim" n={1} title="Trim" now={opened ? undefined : "On every window"}>
                <Choice label="Wood jamb, primed">
                  {opened ? <Pill on={trim.jamb_depth === null} onClick={() => setTrim({ ...trim, jamb_depth: null })}>As they are</Pill> : null}
                  {jambDepthOptions(catalog).map((depth) => <Pill key={depth.name} on={trim.jamb_depth === depth.name} onClick={() => setTrim({ ...trim, jamb_depth: depth.name })}>{depth.name.replace('"', "″")}</Pill>)}
                  <Pill on={trim.jamb_depth === ""} onClick={() => setTrim({ ...trim, jamb_depth: "" })}>No jamb</Pill>
                </Choice>
                <Choice label="Brickmould outside">
                  {opened ? <Pill on={trim.brickmould === null} onClick={() => setTrim({ ...trim, brickmould: null })}>As they are</Pill> : null}
                  <Pill on={trim.brickmould === false} onClick={() => setTrim({ ...trim, brickmould: false })}>None</Pill>
                  <Pill on={trim.brickmould === true} onClick={() => setTrim({ ...trim, brickmould: true })}>{catalog.accessories.brickmould?.[0]?.name || "Brickmould"}</Pill>
                </Choice>
                {opened && ownTrim ? <Note>Patio doors and bays keep their own trim.</Note> : null}
              </Step>
              <Step id="check-sizes" n={2} title="Sizes">
                <Choice label="Were these measured on site?">
                  <Pill on={toMeasure} onClick={() => setToMeasure(true)}>Not yet</Pill>
                  <Pill on={!toMeasure} onClick={() => setToMeasure(false)}>Yes, measured</Pill>
                </Choice>
                <Note>{toMeasure ? "The estimate prints as preliminary, subject to a site measure." : project.is_preliminary && !opened ? "This project is already marked preliminary; change that on the project page." : "The estimate prints as final sizes."}</Note>
              </Step>
              <Step id="check-know" n={3} title="Worth knowing">
                {knowing.length ? (
                  <ul className="list-disc space-y-1.5 pl-5 text-[0.84rem] leading-snug text-[#4d6577]">
                    {knowing.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                ) : <Note>Nothing new to confirm. What the price book wants checked is on each window.</Note>}
              </Step>
            </div>
            <div className="space-y-7">
              <Step id="check-windows" n={4} title="Windows" now={`${plural}, seen from outside`}>
                <ul className="divide-y divide-[#dfe9f1] rounded-xl border border-[#dfe9f1]">
                  {windows.map((item) => {
                    const report = own?.lines.find((line) => line.id === item.id);
                    const spec = drawingOf(saved[0].look, item, trim, catalog);
                    const now = opened ? state(item.id) : "";
                    const warn = [report?.error || "", ...(report?.review || [])].filter(Boolean);
                    return (
                      <li key={item.id} className="flex gap-4 p-3.5">
                        <span className="flex w-24 shrink-0 items-center justify-center rounded-lg bg-[#e3edf5] p-2"><WindowUnitDrawing layout={spec.layout} width={item.w} height={item.h} grilles={spec.grilles} colour={spec.colour_ext} size={76} showDimensions={false} showIndexes={false} /></span>
                        <div className="min-w-0 flex-1 text-[0.84rem] leading-snug text-[#4d6577]">
                          <p className="text-[0.95rem] font-bold text-[#08243a]">{nameOf(item)}{item.qty > 1 ? ` × ${item.qty}` : ""}{now ? <span className="ml-2 rounded-full bg-[#e3f0f9] px-2 py-0.5 align-middle text-[0.72rem] font-bold text-[#0a5f96]">{now}</span> : null}</p>
                          <p>{styleName(item)}, {sizeText(item)}{extras(item)}</p>
                          {warn.map((line) => <p key={line} className="mt-1 font-semibold text-[#b42318]">{line}</p>)}
                          {(report?.advice || []).map((line) => <p key={line} className="mt-1 text-[#7a4a00]">{line}</p>)}
                          <button type="button" className="mt-1 font-semibold text-[#0a5f96] hover:underline" onClick={() => { setActive(item.id); backToDesign(); goTo("windows"); }}>Change</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {result?.removed.length ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">Taken off the estimate: {result.removed.join(", ")}.</p> : null}
                {result?.reread.length ? (
                  <div className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">
                    <p>These words on the estimate aren’t rewritten. Read them again after saving:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">{result.reread.map((item, index) => <li key={index}><b>{item.name}:</b> {item.words}</li>)}</ul>
                  </div>
                ) : null}
                {opened?.stays.length ? <p className="text-[0.84rem] leading-snug text-[#4d6577]">Not opened here, so unchanged: {opened.stays.map((item) => `${item.location} (${item.why})`).join("; ")}. The window builder can change {opened.stays.length > 1 ? "them" : "it"}.</p> : null}
              </Step>
              <Step id="check-options" n={5} title={saved.length > 1 ? "Options" : "The look"} now={saved.length > 1 ? "The customer picks one" : undefined}>
                <ul className="space-y-2.5">
                  {saved.map((option, index) => {
                    const found = priced(`saved:${option.id}`);
                    const notes = exceptionsTo(option.look, windows);
                    return (
                      <li key={option.id} className="rounded-xl border border-[#dfe9f1] p-3.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="min-w-0 flex-1 basis-56 text-[0.9rem] leading-snug text-[#4d6577]">{saved.length > 1 ? <b className="text-[#08243a]">{nameAt(index)} · </b> : null}{sentence(lookLine(option.look))}{renamed ? <span className="block text-[0.8rem]">{names[index]} on the estimate</span> : null}</p>
                          <p className="text-lg font-bold tabular-nums text-[#08243a]">{found ? (found.total == null ? <span className="text-sm text-[#b42318]">Not priced</span> : money(found.total)) : "…"}</p>
                        </div>
                        {found?.project != null ? <p className="text-right text-[0.8rem] tabular-nums text-[#4d6577]">Whole project with these: {money(found.project)}</p> : null}
                        {notes.map((item) => <p key={item.id} className="mt-1 text-[0.8rem] leading-snug text-[#7a4a00]">{item.location}: {item.notes.join(" ")}</p>)}
                        <p className="mt-1.5 flex gap-4 text-[0.84rem] font-semibold">
                          <button type="button" className="text-[#0a5f96] hover:underline" onClick={() => { openSaved(option); goTo("frame"); }}>Change this look</button>
                          {saved.length > 1 ? <button type="button" className="text-[#4d6577] hover:text-[#b42318]" onClick={() => removeSaved(option.id)}>Remove</button> : null}
                        </p>
                      </li>
                    );
                  })}
                </ul>
                {twins.length ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">{twins.join("; ")} are the same look now. Change one of them or remove it.</p> : null}
                {unsaved ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">The last look on screen ({lookLine(look)}) isn’t saved, so it won’t be on the estimate. <button type="button" className="font-bold underline" onClick={saveLook}>Add it as an option</button>{editingIndex >= 0 ? <> or <button type="button" className="font-bold underline" onClick={updateLook}>put it in place of {nameAt(editingIndex)}</button></> : null}</p> : null}
                {priceError ? <PriceProblem text={priceError} onRetry={answer?.error ? () => setTries(tries + 1) : undefined} /> : null}
              </Step>
            </div>
          </div>
          <div className="space-y-3 px-5 pb-6 lg:px-8">
            {oldNote ? <div className="w-full">{oldNote}</div> : null}
            {opened ? <p className="w-full text-[0.8rem] leading-snug text-[#4d6577]">
              {nothing ? "Nothing is different from the estimate yet. " : ""}Any window opens in the full builder afterwards.
              {opened.otherOptions.length ? ` The estimate’s other options (${opened.otherOptions.join(", ")}) stay, and change these windows the way they did.` : ""}
            </p> : <p className="w-full text-[0.8rem] leading-snug text-[#4d6577]">
              Any window opens in the full builder afterwards.
              {saved.length > 1 && (project.tiers || []).some(isDoorOption) ? " This estimate already has door options: on its page, pick which doors go with each window option, or they’ll all be counted." : ""}
              {saved.length > 1 && project.windows.length ? ` The ${project.windows.length} window line${project.windows.length === 1 ? "" : "s"} already on it stay${project.windows.length === 1 ? "s" : ""} the same in these options.` : ""}
              {windowOptions.length ? ` Its options so far (${windowOptions.map((tier) => tier.name).join(", ")}) will change these windows too.` : ""}
            </p>}
            {agreed != null ? <p className="w-full rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">This project has an agreed total of {money(agreed)}. {opened ? "Changing the windows doesn’t change it" : "Adding windows doesn’t raise it"}: set a new total on the project page afterwards.</p> : null}
            {locked ? <p className="w-full rounded-lg bg-[#fff6e5] px-3 py-2.5 text-sm text-[#7a4a00]">This estimate is finalized: make a revision on the project page to {opened ? "change" : "add"} windows.</p> : null}
          </div>
          <div className={CHECK_BAR}>
            {opened && own && before != null ? <p className="w-full text-[0.95rem] text-[#4d6577]">{agreed != null ? "At regular prices, before the changes" : old != null ? "Before the changes, at today’s prices" : "The estimate now"}: <b className="tabular-nums text-[#08243a]">{money(before)}</b>. With these changes: <b className="tabular-nums text-[#08243a]">{money(own.project_total ?? own.total ?? 0)}</b>{moved != null && Math.abs(moved) >= 0.5 ? ` (${difference(moved)})` : ""}.</p> : null}
            {opened ? null : <CheckPrice totals={saved.map((option) => priced(`saved:${option.id}`)?.total ?? null)} />}
            <button type="button" onClick={() => make("estimate")} disabled={stuck || nothing}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#1b74ae] px-6 text-sm font-bold text-white hover:bg-[#0a5f96] disabled:opacity-60">
              {opened ? (busy ? "Saving the changes…" : "Save the changes") : busy ? "Making the estimate…" : saved.length > 1 ? `Make estimate with ${saved.length} options` : "Make estimate"}<Icon name="arrow" size={16} />
            </button>
            <button type="button" onClick={() => make("door")} disabled={stuck || nothing}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-[#cfdce6] bg-white px-6 text-sm font-bold text-[#08243a] hover:border-[#248fd0] disabled:opacity-40"><Icon name="door" size={16} />{opened ? "Save, then design a door" : "Make it, then design a door"}</button>
            <button type="button" className="text-[0.85rem] font-semibold text-[#0a5f96] hover:underline" onClick={backToDesign}>Back to designing</button>
            {error ? <p className="w-full text-sm font-bold text-[#b42318]" role="alert">{error}{madeId ? <a href={`/projects/${madeId}`} className="ml-2 underline">Open the estimate</a> : null}</p> : null}
          </div>
        </div>
      </section>
    );
  }

  // ------------------------------------------------ what is on screen now
  const fresh = step === "house" && !touched; // no window has been chosen yet, so there is no price to show
  const taken = [...windows, ...project.windows].map((item) => item.location.trim().toLowerCase());
  const roomChips = ROOMS.filter((room) => !taken.includes(room.toLowerCase())).slice(0, 6);
  const doorColours = doorFrameColours(project.doors);
  const { design, notes: windowNotes } = designFor(look, win, wall);
  const type = typeOf(win.type);
  const frame = frameOf(shown.frame);
  const outName = colourOf(shown.out).name;
  const range = win.shape ? null : sizeRange(catalog, shown.frame, win.type, design.panes, win.safe);
  const fixed = range ? nearest(range, win) : null;
  const nearer = fixed && (fixed.w !== win.w || fixed.h !== win.h) ? fixed : null;
  const report = own?.lines.find((line) => line.id === win.id);
  const energy = energyText(report?.energy);
  const plainWindow = { ...win, safe: "std" as const, frosted: false };
  const glassDesign = designFor(look, plainWindow, wall).design;
  const drawn = (option: Look, item: WalkWindow) => drawingOf(option, item, trim, catalog);
  const inBuilder = win.shape && win.shape.kind !== "layout"; // a bay or a patio door: its style and size aren't changed here
  const unseen = notShown(win, look);
  const several = unseen.length > 1 || unseen[0] === "grilles";
  /** Nothing is picked for every window where the opened ones differ. */
  const mixed = (key: LookKey) => isMixed(look, key);
  const differ = (key: LookKey) => {
    const line = mixedLine(look, windows, key);
    return line ? <p className="rounded-lg bg-[#eef5fb] px-3 py-2.5 text-[0.84rem] leading-snug text-[#24435a]">Not all the same now. {line} They stay like that until you pick one for them all.</p> : null;
  };
  const flatSpec = drawn(look, win);
  const notStarred = own ? windows.filter((item) => item.shape?.kind !== "patio" && !(own.lines.find((line) => line.id === item.id)?.energy || "").startsWith("ENERGY STAR")) : [];
  const starFix = coatsFor(shown).find(([key]) => key !== shown.coat && starredWith(`coat:${key}`))
    || (shown.panes !== "triple" && starredWith("panes:triple") ? (["triple", "Triple"] as const) : undefined);
  const starButton = notStarred.length && starFix ? (
    <button type="button" className="font-bold underline" onClick={() => { setStarBlocked(false); if (starFix[0] === "triple") pick("panes", "triple"); else pick("coat", starFix[0] as typeof shown.coat); }}>
      {starFix[0] === "triple" ? "Use triple glass" : `Use ${String(starFix[1]).toLowerCase()}`}
    </button>
  ) : null;
  const starNote = starBlocked || notStarred.length ? (
    <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">
      {starBlocked ? "That glass would leave a window without ENERGY STAR. " : ""}
      {notStarred.length ? `${notStarred.length === 1 ? `${nameOf(notStarred[0])} isn’t` : `${notStarred.length} windows aren’t`} ENERGY STAR with this glass. ` : ""}
      {starButton}
    </p>
  ) : null;
  // With the switch off, one quiet line and the one-tap way to get it.
  const starHint = !keepStar && starButton ? (
    <p className="text-[0.84rem] leading-snug text-[#4d6577]">Not ENERGY STAR with this glass. {starButton}</p>
  ) : null;
  const houseNotes = lookNotes(look);
  const others = exceptionsTo(look, windows).filter((item) => item.id !== win.id);
  // The three ways quote one window's certified rating: one that has a rating in most of them.
  const ratings = (item: WalkWindow) => THREE_WAYS.filter((way) => priced(`way:${way.key}`)?.energy(item.id)).length;
  const rated = windows.reduce((best, item) => (ratings(item) > ratings(best) ? item : best), win);
  const total = own?.total ?? null;
  const whole = own?.project_total != null && total != null && Math.abs(own.project_total - total) >= 0.01 ? own.project_total : null;
  const colours = coloursFor({ frame: shown.frame, type: "picture" });
  const insides = insidesFor({ frame: shown.frame, type: "picture", out: shown.out });
  const everyone = count > 1 ? (plural.includes("door") ? `On the ${plural.replace("and a ", "and the ")}.` : `On all ${plural}.`) : opened ? "On this window, and any you add." : "On every window you add.";
  const spare = opened ? null : restSaving(project, own);
  const pricesSay = prices ? " Prices are what each choice adds to the whole job, with tax." : "";
  const saveWords = savedAs >= 0 ? `Saved as ${nameAt(savedAs)}` : `Save as ${opened ? newNames(1, saved)[0] : optionName(saved.length)}`;
  /** Another look on an estimate without options: it goes on the estimate, or beside it to choose between. */
  const another = opened && !saved.length;
  const otherLook = Boolean(opened) && !sameLook(look, opened!.look);

  const laminated = windows.filter((item) => item.safe === "lam").map((item) => roomName(nameOf(item)));
  const goodWay = priced("way:good")?.total;
  const answers = windowAnswers(cares, {
    triple: shown.panes === "triple" && !mixed("panes"), coat: mixed("coat") ? "std" : shown.coat, laminated,
    line: `${frame.name} frame, ${outName.toLowerCase()} outside`, lowest: total == null || goodWay == null ? null : total <= goodWay + 0.5,
  });
  function act(key: string) {
    if (key === "windows") goTo("windows");
    else if (key === "way:good") { setLook(withLook(look, THREE_WAYS[0].change)); setEditing(null); }
    else if (key === "panes:triple") pick("panes", "triple");
    else if (key === "coat:sun") pick("coat", "sun");
  }

  const roomCards = (
    <ul ref={strip} className={`relative flex shrink-0 gap-2 overflow-x-auto border-t border-[#dfe9f1] bg-white pl-3 pt-2 [scrollbar-width:thin] lg:gap-3 lg:pl-4 lg:pt-3 ${step === "windows" || step === "price" ? "" : "max-lg:hidden"}`} aria-label="The windows">
      {windows.map((item) => {
        const on = item.id === win.id;
        const wrong = misfits.includes(item);
        const spec = drawn(look, item);
        return (
          <li key={item.id} className="shrink-0 pb-2 lg:pb-3">
            <button type="button" aria-pressed={on} onClick={() => { setActive(item.id); if (view !== "inside") setView("outside"); }}
              className={`flex h-full items-center gap-2 rounded-xl border p-1.5 text-left lg:w-[9.5rem] lg:flex-col lg:items-stretch lg:gap-1.5 lg:p-2 ${on ? "border-[#1b74ae] bg-[#f3f8fc] shadow-[inset_0_0_0_1px_#1b74ae]" : "border-[#d5e2ec] bg-white hover:border-[#248fd0]"}`}>
              <span className="flex h-10 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#dfe8ef] max-lg:[&>*]:scale-[0.6] lg:h-[4.25rem] lg:w-full"><WindowUnitDrawing layout={spec.layout} width={item.w} height={item.h} grilles={spec.grilles} colour={spec.colour_ext} size={58} showDimensions={false} showIndexes={false} /></span>
              <span className="min-w-0 pr-1.5 lg:pr-0">
                <span className="block max-w-[8rem] truncate text-[0.84rem] font-bold leading-tight text-[#08243a]">{nameOf(item)}{item.qty > 1 ? ` × ${item.qty}` : ""}</span>
                <span className={`block max-w-[8.5rem] truncate text-[0.74rem] ${wrong ? "font-semibold text-[#b42318]" : "text-[#4d6577]"}`}>{wrong ? "Check the size" : sizeText(item)}</span>
              </span>
            </button>
          </li>
        );
      })}
      {/* Stays in reach however many windows there are. */}
      <li className="!sticky right-0 shrink-0 bg-white pb-2 pl-1 pr-3 shadow-[-12px_0_12px_-8px_rgba(8,36,58,0.12)] lg:pb-3 lg:pr-4">
        <button type="button" onClick={() => { addWindow(); goTo("windows"); }} className="flex h-full min-h-12 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-dashed border-[#9cc4de] px-3 text-[0.84rem] font-bold text-[#0a5f96] hover:bg-[#eef5fb] lg:w-[6.5rem] lg:flex-col lg:whitespace-normal lg:text-center lg:leading-tight"><Icon name="plus" size={18} />Add a window</button>
      </li>
    </ul>
  );

  const pickCard = (on: boolean) => `flex h-full w-full min-w-0 flex-col items-center rounded-xl px-1.5 py-2.5 text-center text-[0.82rem] font-semibold leading-tight text-[#08243a] ${pickClass(on)}`;

  const body: Record<StepId, { title: string; line?: ReactNode; content: ReactNode }> = {
    windows: {
      title: opened && win.from ? "Anything to change on these windows?" : win.location ? `Which window for ${roomName(win.location)}?` : "Which kind of window?",
      line: opened && win.from ? "These are the windows on the estimate. Pick one under the picture to change its size, style or glass, or go on to the colours and glass of the whole house."
        : "Pick a style and a rough size for each room. Every window is measured before it’s ordered.",
      content: (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <TextBox label="Room" value={win.location} onChange={(location) => change({ location })} list="walk-rooms" />
            <Counter label="How many" value={win.qty} onChange={(qty) => change({ qty })} />
          </div>
          <datalist id="walk-rooms">{ROOMS.map((room) => <option key={room} value={room} />)}</datalist>
          {win.from ? null : (
            <div className="-mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Pick the room">
              {roomChips.map((room) => (
                <button key={room} type="button" onClick={() => change({ location: room, ...(asStarted(win) ? { type: usualType(room), ...sizeFor(win, usualType(room)) } : {}) })}
                  className="min-h-9 rounded-full border border-[#cfdce6] bg-white px-3 text-[0.8rem] font-semibold text-[#24435a] hover:border-[#248fd0]">{room}</button>
              ))}
            </div>
          )}
          {inBuilder ? <Note><b className="text-[#08243a]">{styleName(win)}, {sizeText(win)}.</b> Its colours and glass follow the house. Its style and size are changed in the window builder: Edit, on the estimate.</Note> : <Part title="Style" now={styleName(win)}>
            <div className="grid grid-cols-4 items-stretch gap-2" role="group" aria-label="Window style">
              {TYPES.map((key) => {
                const on = win.type === key && !win.shape;
                const size = sizeFor(win, key);
                const fit = typeFit(catalog, shown.frame, key, designFor(look, { ...win, type: key, shape: undefined }).design.panes, size.w, size.h, bmIn);
                const made = usable(fit.status);
                return (
                  <button key={key} type="button" aria-pressed={on} onClick={() => pickType(key)} className={pickCard(on)} title={fit.reason ? Object.values(fitWords(fit.status, fit.reason) || {}).join(". ") : undefined}>
                    <span className={`flex h-11 items-center justify-center ${made || fit.status === "custom" ? "" : "opacity-40"}`}><TypeIcon type={key} /></span>
                    <span className="mt-1.5">{typeOf(key).name}</span>
                    <span className="mt-auto pt-1">{made ? cost(`type:${key}`, on) : fit.status === "custom" ? <span className="block text-[0.72rem] font-normal text-[#24435a]">Custom price</span> : <span className="block text-[0.72rem] font-normal text-[#7a4a00]">Not this size</span>}</span>
                  </button>
                );
              })}
            </div>
            <Note>{win.shape ? "This window has its own layout, so it’s shown as a drawing. Picking a style here replaces it." : type.line}{prices && !win.shape && !win.from && win.w === type.start[0] && win.h === type.start[1] ? " Prices here are for each style in its usual size, until you type yours." : ""}</Note>
            {cares.includes("cold") && !win.shape ? <Note>For cold rooms: windows that crank shut, like casements and awnings, seal the tightest.</Note> : null}
            {type.side && !win.shape ? <Segments label="Which side opens" options={SIDES} value={win.side} onChange={(side) => change({ side })} /> : null}
          </Part>}
          {inBuilder ? null : <Part title="Size" now={range ? `Made ${rangeText(range)}` : undefined}>
            <div className="grid grid-cols-2 gap-2">
              <SizeBox key={`w-${win.id}`} label="Width" value={win.w} onChange={(w) => change({ w })} />
              <SizeBox key={`h-${win.id}`} label="Height" value={win.h} onChange={(h) => change({ h })} />
            </div>
            {winFit && !usable(winFit.status) ? (() => {
              // A headline, one plain sentence, then the ways it is made, drawn (lib/windowFit fitWords).
              const words = fitWords(winFit.status, winFit.reason);
              const custom = winFit.status === "custom";
              const choices: FixChoice[] = [
                ...divisions.map((fix) => {
                  const name = customerFixLabel(fix.label);
                  const layout = fix.spec.layout as LayoutNode;
                  return { key: fix.label, label: name, layout, width: win.w, height: win.h, onPick: () => change({ shape: { kind: "layout", name, layout } }) };
                }),
                ...(nearer ? [{ key: "nearer", label: `Make it ${sizeText(nearer)}`, width: nearer.w, height: nearer.h, onPick: () => change(nearer) }] : []),
              ];
              return (
                <div className={`rounded-xl px-3.5 py-3 ${custom ? "bg-[#eef5fb] text-[#24435a]" : "bg-[#fff6e5] text-[#7a4a00]"}`} role="status">
                  <p className="flex items-center gap-1.5 text-[0.95rem] font-bold"><Icon name={custom ? "info" : "alert"} size={17} />{words?.title}</p>
                  {words?.detail ? <p className="mt-0.5 text-[0.84rem] leading-snug">{words.detail}</p> : null}
                  {choices.length ? (
                    <>
                      <p className="mb-1.5 mt-3 text-[0.8rem] font-bold">{custom ? "Or pick one that's made:" : "Pick one instead:"}</p>
                      <FixChoices look="walk" choices={choices} label={custom ? "Or make it" : "Make it"} />
                    </>
                  ) : null}
                </div>
              );
            })() : winFit?.status === "note" ? (() => {
              const words = fitWords(winFit.status, winFit.reason);
              return <Note><b className="text-[#08243a]">{words?.title}.</b> {words?.detail}</Note>;
            })() : report && (report.error || report.review.length) ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">{[report.error, ...report.review].filter(Boolean).join(" ")}</p> : null}
            <button type="button" aria-expanded={measuring} onClick={() => setMeasuring(!measuring)} className="inline-flex min-h-9 items-center gap-1.5 text-[0.84rem] font-semibold text-[#0a5f96] hover:underline"><Icon name="ruler" />How to measure</button>
            {measuring ? <MeasureHelp kind="window" /> : null}
          </Part>}
          {inBuilder && report && (report.error || report.review.length) ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">{[report.error, ...report.review].filter(Boolean).join(" ")}</p> : null}
          {win.shape?.kind === "patio" ? windowNotes.map((note) => <Note key={note}><b>{note}</b></Note>) : <Part title="Glass for this window only">
            <div className="flex flex-wrap gap-2">
              {SAFETY.map(([key, text]) => <Pill key={key} on={win.safe === key} onClick={() => change({ safe: key, ...(key === "lam" ? { frosted: false } : {}) })}>{text}{cost(`safe:${key}`, win.safe === key, true)}<Helps cares={cares} id={`safe:${key}`} inline /></Pill>)}
              {win.safe === "lam" ? null : <Pill on={win.frosted} onClick={() => change({ frosted: !win.frosted })}><Icon name={win.frosted ? "check" : "plus"} />Frosted{cost("frosted", win.frosted, true)}</Pill>}
              {shown.grille === "none" ? null : <Pill on={win.plain} onClick={() => change({ plain: !win.plain })}><Icon name={win.plain ? "check" : "plus"} />No grilles here{cost("plain", win.plain, true)}</Pill>}
            </div>
            {win.safe !== "std" ? <Note>{BREAK_NOTES[win.safe]}</Note> : WET_OR_STAIRS.test(win.location) ? <Note>Beside a tub, a shower, stairs or a door, the code often asks for safety glass. <button type="button" className="font-bold text-[#0a5f96] underline" onClick={() => change({ safe: "temp" })}>Use tempered</button></Note> : null}
            {windowNotes.map((note) => <Note key={note}><b>{note}</b></Note>)}
          </Part>}
          {unseen.length ? <Note>Its {unseen.join(" and ")} on the estimate {several ? "aren’t" : "isn’t"} exactly what’s shown here. {several ? "They stay as they are unless you change them." : "It stays as it is unless you change it."}</Note> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => addWindow()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#eaf2f9] px-5 text-[0.88rem] font-bold text-[#0a5f96] hover:bg-[#dbe8f2]"><Icon name="plus" size={16} />Add a window</button>
            <button type="button" onClick={() => addWindow(win)} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#c3d6e4] bg-white px-5 text-[0.88rem] font-bold text-[#08243a] hover:border-[#248fd0]">Copy this one</button>
            {windows.length > 1 ? <button type="button" onClick={() => removeWindow(win.id)} className="inline-flex min-h-11 items-center justify-center rounded-full px-4 text-[0.88rem] font-semibold text-[#4d6577] hover:text-[#b42318]">Remove it</button> : null}
          </div>
          <GoodToKnow tips={GOOD_TO_KNOW.windows} />
        </>
      ),
    },
    frame: {
      title: "Which frame?",
      line: `${everyone}${pricesSay}`,
      content: (
        <>
          <div className="grid grid-cols-3 items-stretch gap-2 lg:gap-3">
            {LOOK_FRAMES.map((id) => (
              <button key={id} type="button" aria-pressed={shown.frame === id && !mixed("frame")} onClick={() => pick("frame", id)} className={pickCard(shown.frame === id && !mixed("frame"))}>
                <SectionIcon id={id} /><span className="mt-2 text-[0.95rem] font-bold">{frameOf(id).name}</span><span className="text-[0.76rem] font-normal text-[#4d6577]">{frameOf(id).deep}</span><span className="mt-auto pt-1.5">{cost(`frame:${id}`, shown.frame === id && !mixed("frame"))}<Helps cares={cares} id={`frame:${id}`} /></span>
              </button>
            ))}
          </div>
          {differ("frame")}
          <div className="rounded-xl bg-[#f1f7fb] px-4 py-3">
            <p className="text-[0.95rem] font-bold text-[#08243a]">{frame.name}: {frame.line.charAt(0).toLowerCase() + frame.line.slice(1)}</p>
            <ul className="mt-1.5 space-y-1">
              {frame.good.map((good) => <li key={good} className="flex gap-2 text-[0.88rem] leading-snug text-[#24435a]"><Icon name="check" size={16} className="mt-0.5 text-[#1f7a3a]" />{good.replace(/, with an energy rating of \d+/, "")}</li>)}
            </ul>
            {frame.good.some((good) => good.endsWith("*")) ? <p className="mt-1.5 text-[0.76rem] text-[#4d6577]">* The maker’s figure.</p> : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <ViewButton on={view === "line"} onClick={() => setView(view === "line" ? "outside" : "line")} icon="layers">Compare the frames</ViewButton>
            <ViewButton on={view === "cut"} onClick={() => setView(view === "cut" ? "outside" : "cut")} icon="scissors">Cut it open</ViewButton>
          </div>
          {view === "line" ? <FrameTable frames={LOOK_FRAMES} picked={shown.frame} /> : null}
          {view === "cut" ? <NumberedList items={frameMarks(design.frame, design.panes)} /> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.frame} />
        </>
      ),
    },
    colour: {
      title: "What colour outside?",
      line: `${everyone}${pricesSay}`,
      content: (
        <>
          <div className="grid grid-cols-4 items-start gap-x-3 gap-y-3.5 sm:grid-cols-6">
            {colours.map((colour) => (
              <div key={colour.id} className="text-center">
                <Swatch on={shown.out === colour.id && !mixed("out")} onClick={() => pick("out", colour.id)} name={colour.name} style={{ backgroundColor: colour.hex, ...(colour.img ? { backgroundImage: `url(${colour.img})` } : {}) }} />
                <span className="text-[#4d6577]">{cost(`out:${colour.id}`, shown.out === colour.id && !mixed("out"))}</span>
                {doorColours.includes(colour.name.toLowerCase()) ? <Matches text="Like the door" /> : null}
              </div>
            ))}
          </div>
          {differ("out")}
          <Part title="Inside">
            <div className="flex flex-wrap gap-2">
              {insides.map(([key, text]) => <Pill key={key} on={shown.in === key && !mixed("in")} onClick={() => pick("in", key === "black" ? "black" : "white")}>{text}{cost(`in:${key}`, shown.in === key && !mixed("in"), true)}</Pill>)}
            </div>
            {differ("in")}
            {insides.length > 1 ? null : <Note>With {outName.toLowerCase()} outside, the inside is white too.</Note>}
          </Part>
          <GoodToKnow tips={GOOD_TO_KNOW.colour} />
        </>
      ),
    },
    glass: {
      title: "Double or triple glass?",
      line: "Both come with a Low-E coating and argon gas between the panes.",
      content: (
        <>
          <div className="grid grid-cols-2 items-stretch gap-3 lg:gap-4">
            {PANES.map(([key, text]) => {
              const facts = glassOf(designFor(withLook(look, { panes: key }), plainWindow, wall).design);
              const on = shown.panes === key && !mixed("panes");
              return (
                <ChoiceCard key={key} on={on} onClick={() => pickStarred(`panes:${key}`, () => pick("panes", key))} title={text} art={<GlassCutaway panes={key} frame={colourOf(shown.out).hex} />}
                  points={[key === "triple" ? "The warmest glass to sit beside" : "Right for most homes", `${facts.feels} °C beside the glass when it’s −18 °C out`, `Loses ${facts.lost}% of the heat old glass does`]}
                  note={<><Helps cares={cares} id={`panes:${key}`} inline />{starTag(`panes:${key}`)}</>}
                  price={prices && !on ? priced(`panes:${key}`)?.change ?? "…" : undefined} />
              );
            })}
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#cfe3d6] bg-[#f3faf5] px-3.5 py-2.5">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0b7a43]" checked={keepStar} onChange={(event) => { setKeepStar(event.target.checked); setStarBlocked(false); }} />
            <span>
              <span className="flex items-center gap-1.5 text-[0.9rem] font-bold text-[#0b5a32]"><Icon name="leaf" size={16} />Keep it ENERGY STAR</span>
              <span className="block text-[0.8rem] leading-snug text-[#3f6b52]">Only offers glass that keeps every window ENERGY STAR certified.</span>
            </span>
          </label>
          {keepStar ? starNote : starHint}
          {differ("panes")}
          <div className="grid grid-cols-3 gap-2">
            {GLASS_VIEWS.map(([key, text, icon]) => <ViewButton key={key} on={view === key} onClick={() => setView(view === key ? "outside" : key)} icon={icon}>{text}</ViewButton>)}
          </div>
          {view === "layers" ? <NumberedList items={layersOf(design)} /> : null}
          <Part title="Low-E coating" now="Invisible, in every window">
            <div className="flex flex-wrap gap-2">{coatsFor(shown).map(([key, text]) => <Pill key={key} on={shown.coat === key && !mixed("coat")} onClick={() => pickStarred(`coat:${key}`, () => pick("coat", key))}>{text}{cost(`coat:${key}`, shown.coat === key && !mixed("coat"), true)}{starTag(`coat:${key}`)}<Helps cares={cares} id={`coat:${key}`} inline /></Pill>)}</div>
            {differ("coat")}
            <Note>{COAT_NOTES[shown.coat]}</Note>
          </Part>
          <Part title="Tint">
            <div className="flex flex-wrap gap-2">{TINTS.map(([key, text]) => <Pill key={key} on={shown.tint === key && !mixed("tint")} onClick={() => pickStarred(`tint:${key}`, () => pick("tint", key))}>{text}{cost(`tint:${key}`, shown.tint === key && !mixed("tint"), true)}{starredWith(`tint:${key}`) === false ? starTag(`tint:${key}`) : null /* only with the switch on */}</Pill>)}</div>
            {differ("tint")}
            {TINT_NOTES[shown.tint] ? <Note>{TINT_NOTES[shown.tint]}</Note> : null}
          </Part>
          <GlassBars design={glassDesign} />
          {energy ? <Note>Certified rating of the window for {roomName(win.location) || "this room"}: <b className="text-[#08243a]">{energy}</b>. A higher ER and a lower U-factor keep more heat in.</Note> : own ? <Note>No certified rating is on file for this exact window, so the estimate won’t print one.</Note> : null}
          <GoodToKnow tips={GOOD_TO_KNOW.glass} />
        </>
      ),
    },
    grilles: {
      title: "Any grilles?",
      line: `Bars that divide the glass into squares.${pricesSay}`,
      content: (
        <>
          <div className="grid grid-cols-3 items-stretch gap-2 lg:gap-3">
            {LOOK_GRILLES.map(([key, text]) => {
              const on = shown.grille === key && !mixed("grille");
              const spec = drawn(withLook(look, { grille: key }), { ...win, plain: false });
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => pick("grille", key)} className={pickCard(on)}>
                  <span className="flex h-28 w-full items-center justify-center rounded-lg bg-[#dfe8ef] p-2"><WindowUnitDrawing layout={spec.layout} width={win.w} height={win.h} grilles={spec.grilles} colour={spec.colour_ext} size={110} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-[0.95rem] font-bold">{text}</span>
                  <span className="mt-0.5 text-[0.76rem] font-normal leading-snug text-[#4d6577]">{GRILLE_LINES[key]}</span>
                  <span className="mt-auto pt-1.5">{cost(`grille:${key}`, on)}</span>
                </button>
              );
            })}
          </div>
          {differ("grille")}
          <GoodToKnow tips={GOOD_TO_KNOW.grilles} />
        </>
      ),
    },
    house: {
      title: project.customer_name ? `First, ${project.customer_name}’s home` : "First, your home",
      line: "So every picture looks like your house, and we talk about what matters to you.",
      content: (
        <>
        <Part title="What are the walls like?" now="Only the picture changes">
        <div className="grid grid-cols-2 gap-3">
          {WALLS.map(([key, text]) => (
            <button key={key} type="button" aria-pressed={wall === key} onClick={() => { setWall(key); if (view !== "outside") setView("outside"); }} className={`flex min-h-16 items-center justify-between gap-2 rounded-xl px-4 text-left text-[0.95rem] font-semibold text-[#08243a] ${pickClass(wall === key)}`}>
              <span className="flex items-center gap-3"><span aria-hidden="true" className="h-9 w-12 rounded-md ring-1 ring-black/10" style={WALL_LOOK[key]} />{text}</span>{wall === key ? <Icon name="check" size={18} className="text-[#1b74ae]" /> : null}
            </button>
          ))}
        </div>
        </Part>
        <CaresPicker cares={cares} onChange={setCares} />
        {cares.length ? <Note>The choices that help are marked as you go, and the last step shows what the windows do about each.</Note> : null}
        </>
      ),
    },
    price: {
      title: editing && savedAs >= 0 ? `${nameAt(savedAs)}, installed` : `Your ${count > 1 ? plural : "window"}, installed`,
      line: sentence(lookLine(look)),
      content: (
        <>
          <div className="rounded-xl bg-[#08243a] p-5 text-white lg:p-6">
            <p className={`text-[2.4rem] font-bold leading-none tracking-tight tabular-nums ${total == null ? "opacity-60" : ""}`}>{total != null ? money(total) : priceError ? "Not priced" : "Pricing…"}</p>
            {priceError ? <p className="mt-2 text-sm text-[#ffd5a8]" role="alert">{priceError}{answer?.error ? <button type="button" className="ml-2 font-bold underline" onClick={() => setTries(tries + 1)}>Try again</button> : null}</p> : null}
            {total != null ? <p className="mt-2 text-[0.9rem] text-[#b9d3e6]">{money(own?.subtotal)} + {money(own?.hst)} tax. The windows and professional installation.</p> : null}
            {whole != null ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">With everything else on this estimate: <b className="text-white">{money(whole)}</b></p> : null}
            {spare ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">Done as one job, the rest of the estimate costs <b className="text-white">{money(spare)}</b> less than on its own.</p> : null}
            {moved != null && before != null ? <p className="mt-1 text-[0.9rem] font-bold text-white">{against(moved, other)} ({money(before)}).</p> : null}
            {opened && agreed != null ? <p className="mt-1 text-[0.9rem] text-[#b9d3e6]">These are regular prices. The agreed total on this estimate is <b className="text-white">{money(agreed)}</b>.</p> : null}
            {misfitText ? <p className="mt-2 text-[0.9rem] font-bold text-[#ffd5a8]">{misfitText}.</p> : null}
            {others.map((item) => <p key={item.id} className="mt-2 text-[0.86rem] text-[#ffd5a8]">{nameOf(windows.find((one) => one.id === item.id)!)}: {item.notes.join(" ")}</p>)}
            <div className="mt-4 flex flex-wrap gap-2.5">
              {another ? (
                <>
                  {changed ? null : <p className="w-full text-[0.9rem] text-[#b9d3e6]">This is the estimate as it is. Pick another frame, colour or glass to see what it changes.</p>}
                  <button type="button" onClick={changed ? finish : () => goTo("frame")} disabled={Boolean(priceError)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-[0.92rem] font-bold text-[#08243a] hover:bg-[#e8f0f6] disabled:opacity-60"><Icon name={changed ? "check" : "layers"} size={17} />{changed ? "Put it on the estimate" : "Try another look"}</button>
                  {otherLook ? <button type="button" onClick={keepBoth} disabled={Boolean(priceError)} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Keep both as options</button> : null}
                </>
              ) : <button type="button" onClick={saveLook} disabled={savedAs >= 0 || Boolean(priceError)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-[0.92rem] font-bold text-[#08243a] hover:bg-[#e8f0f6] disabled:bg-white/15 disabled:text-white"><Icon name={savedAs >= 0 ? "check" : "plus"} size={17} />{saveWords}</button>}
              {editingIndex >= 0 && savedAs < 0 ? <button type="button" onClick={updateLook} disabled={Boolean(priceError)} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Update {nameAt(editingIndex)}</button> : null}
              {editingIndex >= 0 && savedAs < 0 && saved.length > 1 ? <button type="button" onClick={changeEvery} disabled={Boolean(priceError)} title="Makes the change you just made on every saved option" className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Change every option</button> : null}
              {savedAs >= 0 ? <button type="button" onClick={() => goTo("frame")} className="inline-flex min-h-12 items-center rounded-full border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">Try another look</button> : null}
            </div>
          </div>
          <Answers answers={answers} cost={prices ? (key) => priced(key)?.change ?? null : undefined} onAct={act} />
          {saved.length ? (
            <Part title={saved.length > 1 ? "Saved, side by side" : "Saved"}>
              <div className={`grid items-stretch gap-3 ${saved.length > 2 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
                {saved.map((option, index) => {
                  const found = priced(`saved:${option.id}`);
                  const spec = drawn(option.look, win);
                  return (
                    <div key={option.id} className={`relative flex flex-col rounded-xl p-3 ${pickClass(index === savedAs)}`}>
                      <button type="button" onClick={() => openSaved(option)} className="flex flex-1 flex-col text-left">
                        <span className="flex h-28 w-full items-center justify-center rounded-lg bg-[#dfe8ef] p-2"><WindowUnitDrawing layout={spec.layout} width={win.w} height={win.h} grilles={spec.grilles} colour={spec.colour_ext} size={110} showDimensions={false} showIndexes={false} /></span>
                        <span className="mt-2 block font-bold text-[#08243a]">{nameAt(index)}</span>
                        <span className="block text-[0.8rem] leading-snug text-[#4d6577]">{sentence(lookLine(option.look))}</span>
                        <span className="mt-auto block pt-1.5 text-[1.05rem] font-bold tabular-nums text-[#08243a]">{found ? (found.total == null ? "Not at these sizes" : money(found.total)) : "…"}</span>
                      </button>
                      <button type="button" className="absolute right-1.5 top-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/85 text-[#4d6577] hover:text-[#b42318]" onClick={() => removeSaved(option.id)} aria-label={`Remove ${nameAt(index)}`}><Icon name="close" size={15} /></button>
                    </div>
                  );
                })}
              </div>
            </Part>
          ) : null}
          <Part title="Three ways to do the house" now="Same windows and colours">
            <ul className="space-y-2">
              {THREE_WAYS.map((way) => {
                const wayLook = withLook(look, way.change);
                const glass = glassOf(designFor(wayLook, plainWindow).design);
                const found = priced(`way:${way.key}`);
                const on = sameLook(wayLook, look);
                const rating = energyText(found?.energy(rated.id));
                // One badge and two plain facts; the certified rating (ER, U-factor) is on hover.
                const star = rating?.startsWith("ENERGY STAR Most Efficient") ? "Most Efficient" : rating?.startsWith("ENERGY STAR") ? "ENERGY STAR" : null;
                const chip = "inline-flex items-center gap-1 rounded-full bg-[#eef3f7] px-2 py-0.5 text-[0.74rem] font-semibold text-[#24435a]";
                return (
                  <li key={way.key}>
                    <button type="button" aria-pressed={on} onClick={() => { setLook(wayLook); setEditing(null); }} title={rating || undefined} className={`flex w-full items-start justify-between gap-4 rounded-xl p-3.5 text-left ${pickClass(on)}`}>
                      <span className="min-w-0">
                        <span className="block text-[1rem] font-bold text-[#08243a]">{way.name} <span className="text-[0.88rem] font-semibold text-[#24435a]">· {way.line}</span></span>
                        <span className="mt-0.5 block text-[0.84rem] leading-snug text-[#4d6577]">{way.why}</span>
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {star ? <span className="inline-flex items-center gap-1 rounded-full bg-[#0b7a43] px-2 py-0.5 text-[0.7rem] font-bold uppercase tracking-wide text-white"><Icon name="leaf" size={12} />{star}</span> : null}
                          <span className={chip}>Feels {glass.feels} °C by the glass on a −18 °C night</span>
                          <span className={chip}><Icon name="sun" size={12} />{glass.light}% daylight</span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-[1.1rem] font-bold tabular-nums text-[#08243a]">{found ? (found.total == null ? <span className="text-sm text-[#7a4a00]">Not at these sizes</span> : money(found.total)) : "…"}</span>
                        {on ? <span className="block text-[0.76rem] font-semibold text-[#0a5f96]">On screen</span> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button type="button" onClick={() => { if (!saved.length || window.confirm(opened ? `Replace the other options with these? ${nameAt(0)} stays as the estimate.` : "Replace the saved options with these three?")) saveThreeWays(); }} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#248fd0] px-5 text-[0.88rem] font-bold text-[#0a5f96] hover:bg-[#eef5fb]"><Icon name="plus" size={16} />{opened ? "Save these as options beside the estimate" : "Save all three as options"}</button>
            <Note>Old double glass is {OLD_GLASS.feels} °C to sit beside at −18 °C. Glass figures are typical, for the glass alone; the certified rating is for the window in {roomName(rated.location) || "the room on screen"}.</Note>
          </Part>
          <Part title="The windows" now={plural}>
            <ul className="divide-y divide-[#e3ebf2] rounded-xl border border-[#dfe9f1]">
              {windows.map((item) => (
                <li key={item.id} className="flex items-baseline gap-3 px-3.5 py-2 text-[0.88rem]">
                  <span className="w-32 shrink-0 truncate font-semibold text-[#08243a]">{nameOf(item)}{item.qty > 1 ? ` × ${item.qty}` : ""}</span>
                  <span className="min-w-0 flex-1 text-[#4d6577]">{styleName(item)}, {sizeText(item)}{extras(item)}</span>
                  <button type="button" onClick={() => { setActive(item.id); goTo("windows"); }} aria-label={`Change the ${item.location || "window"}`} className="min-h-8 text-[0.82rem] font-semibold text-[#0a5f96] hover:underline">Change</button>
                </li>
              ))}
            </ul>
          </Part>
        </>
      ),
    },
  };

  return (
    <DesignerShell
      label={opened ? "Change the windows" : "Design the windows"} steps={STEPS} step={step} seen={seen} onStep={goTo} exit={`/projects/${projectId}`}
      title={body[step].title} line={body[step].line}
      menu={[
        ...(opened ? (changed ? [{ text: "Check and save the changes", onClick: finish }] : []) : saved.length ? [{ text: "Check and make the estimate", onClick: finish }] : []),
        { text: prices ? "Hide prices beside the choices" : "Show prices beside the choices", onClick: () => setPrices(!prices) },
        { text: "Open a website design", onClick: () => { setLink(""); setLinkNote([]); } },
        { text: "Design a door", href: `/doors/walkthrough?projectId=${projectId}` },
        ...(touched ? [{ text: undoText, onClick: askToStartOver }] : []),
      ]}
      picture={(
        <WindowStage
          design={design}
          view={view}
          onView={setView}
          line={LOOK_FRAMES}
          onFrame={(id) => pick("frame", id as LookFrame)}
          onPanes={(key) => pick("panes", key)}
          onTint={(key) => pick("tint", key)}
          onSafety={(safe) => change({ safe })}
          title={nameOf(win)}
          drawn={Boolean(win.shape)}
          note={`${styleName(win)}, ${sizeText(win)} · ${win.shape?.kind === "patio" ? "" : `${frameOf(design.frame).name}, `}${colourOf(design.out).name.toLowerCase()} outside${win.frosted && win.safe !== "lam" ? " · frosted glass isn’t shown here" : ""}`}
          flat={<WindowUnitDrawing layout={flatSpec.layout} width={win.w} height={win.h} grilles={flatSpec.grilles} colour={flatSpec.colour_ext} size={420} showIndexes={false} />}
        />
      )}
      foot={fresh ? undefined : roomCards}
      price={fresh ? "Let’s start" : total != null ? money(total) : priceError ? "Not priced" : latest?.data.total != null ? <span className="opacity-50">{money(latest.data.total)}</span> : "Pricing…"}
      priceNote={fresh ? "The price shows from the first window on." : priceError ? <span className="font-semibold text-[#b42318]">{priceError}{answer?.error ? <button type="button" className="ml-1.5 underline" onClick={() => setTries(tries + 1)}>Try again</button> : null}</span>
        : misfitText ? <span className="font-semibold text-[#b42318]">{misfitText}</span> : `${plural}, installed, tax included${moved != null ? `. ${against(moved, other)}` : opened && agreed != null ? ". Regular price, not the agreed total" : ""}`}
      action={step !== "price" ? undefined
        : savedAs < 0 && saved.length ? (opened && editingIndex >= 0 ? { text: `Update ${nameAt(editingIndex)}`, onClick: updateLook, disabled: Boolean(priceError) } : { text: saveWords, onClick: saveLook, disabled: Boolean(priceError) })
          : { text: opened ? "Check the changes" : "Make the estimate", onClick: finish, disabled: Boolean(priceError) }}
    >
      {step === "windows" || step === "price" ? oldNote : null}
      {opened && locked ? <p className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">This estimate is finalized. You can look and compare here; to save changes, make a revision on the project page first.</p> : null}
      {link !== null ? (
        <form className="flex flex-wrap items-end gap-2 rounded-xl bg-[#f1f7fb] p-3" onSubmit={(event) => { event.preventDefault(); openWebsiteDesign(link); }}>
          <div className="min-w-0 flex-1 basis-60"><TextBox label="Link to the customer’s design on betterview.ca" value={link} onChange={setLink} /></div>
          <button type="submit" disabled={!link.trim()} className="min-h-12 rounded-full bg-[#1b74ae] px-5 text-sm font-bold text-white hover:bg-[#0a5f96] disabled:opacity-50">Open it</button>
          <button type="button" onClick={() => setLink(null)} className="min-h-12 px-2 text-sm font-semibold text-[#4d6577] hover:text-[#08243a]">Cancel</button>
        </form>
      ) : null}
      {linkNote.length ? (
        <div className="flex items-start justify-between gap-3 rounded-lg bg-[#eef5fb] px-4 py-3 text-sm text-[#08243a]" role="status">
          <div>{linkNote.map((note) => <p key={note}>{note}</p>)}</div>
          <button type="button" onClick={() => setLinkNote([])} aria-label="Dismiss" className="text-[#4d6577] hover:text-[#08243a]"><Icon name="close" size={16} /></button>
        </div>
      ) : null}
      {houseNotes.length && step !== "windows" ? <div className="rounded-lg bg-[#fff6e5] px-3 py-2.5 text-[0.84rem] leading-snug text-[#7a4a00]">{houseNotes.map((note) => <p key={note}>{note}</p>)}</div> : null}
      {body[step].content}
    </DesignerShell>
  );
}

// ---------------------------------------------------------------- small pieces

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** ", tempered, frosted": what this window has of its own. */
function extras(win: WalkWindow): string {
  const safety: Record<Safety, string> = { std: "", temp: ", tempered", lam: ", laminated" };
  return `${safety[win.safe]}${win.frosted && win.safe !== "lam" ? ", frosted" : ""}${win.plain ? ", no grilles" : ""}`;
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-[0.8rem] font-semibold text-[#4d6577]">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function ViewButton({ on, onClick, icon, children }: { on: boolean; onClick: () => void; icon: IconName; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[#248fd0] px-1.5 text-[0.84rem] font-bold leading-tight ${on ? "bg-[#248fd0] text-white" : "bg-white text-[#0a5f96] hover:bg-[#eef5fb]"}`}>
      <Icon name={icon} className="max-sm:hidden" />{children}
    </button>
  );
}

function PriceProblem({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <p className="mt-1 text-sm font-bold text-[#b42318]" role="alert">{text.endsWith(".") ? text : `${text}.`}{onRetry ? <button type="button" className="ml-2 underline" onClick={onRetry}>Try again</button> : null}</p>
  );
}
