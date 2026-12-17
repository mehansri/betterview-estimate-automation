"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/walkthrough/controls";
import type { SceneView, WindowScene } from "@/components/windowDesigner/windowScene";
import {
  colourOf, type Design, type FrameId, frameName, frameOf, nextMove, type Panes, PANES, type Safety, SAFETY, samplesOf, sampleOn, type Tint, typeOf,
} from "@/components/windowDesigner/windowOptions";
import { glassText, layersOf, MARKS, sectionOf } from "@/components/windowDesigner/windowSections";

/**
 * The window in 3D, as on the website (Betterview components/guides/WindowDesigner.jsx): in a house wall from outside
 * or inside, opened with a tap, its frame cut through, the frames side by side, and its glass up close. Labels on the
 * picture can be tapped to choose what they name. Without a graphics card it is `flat` (a drawing) instead.
 */

export type StageView = SceneView;
export const VIEWS: Array<[StageView, string]> = [["outside", "Outside"], ["inside", "Inside"], ["cut", "Cutaway"], ["line", "Compare"], ["see", "Glass"]];
export const GLASS_VIEWS: Array<[StageView, string, IconName]> = [["see", "How dark?", "sun"], ["layers", "Layers", "layers"], ["brk", "If it breaks", "hammer"]];
export const isGlassView = (view: StageView) => GLASS_VIEWS.some(([key]) => key === view);

export const BREAK_SHORT: Record<Safety, string> = { std: "Long, sharp pieces.", temp: "Small pieces instead of sharp ones.", lam: "A film inside holds it together." };
const ARROWS = [["#f2b01e", "Sunlight"], ["#8a4fd6", "UV (fades floors)"], ["#d8452a", "Your room’s heat"]] as const;

/** The cutaway's numbered parts: [key, name, what it does]. */
export function frameMarks(frame: FrameId, panes: Panes): Array<[string, string, string]> {
  return sectionOf(frame, panes).marks.map(([key]) => [key, MARKS[key][0], key === "glass" ? glassText(frame, panes) : `${key === "colour" ? `${frameOf(frame).facts[0]}. ` : ""}${MARKS[key][1]}`]);
}

let slow: boolean | null = null;
/** True when the 3D would be drawn without a graphics card, or not at all. */
function noGraphicsCard(): boolean {
  if (slow !== null) return slow;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    const named = gl?.getExtension("WEBGL_debug_renderer_info");
    slow = !gl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    gl?.getExtension("WEBGL_lose_context")?.loseContext(); // only a few can be open at once
  } catch {
    slow = false;
  }
  return slow;
}

const PILLS = "pointer-events-auto flex rounded-full bg-white/85 p-0.5 shadow-[0_2px_10px_rgba(8,36,58,0.2)] backdrop-blur-md";
const PILL = "pointer-events-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white/85 font-semibold text-[#08243a] shadow-[0_2px_10px_rgba(8,36,58,0.2)] backdrop-blur-md hover:bg-white";

type Props = {
  design: Design;
  view: StageView;
  onView: (view: StageView) => void;
  /** The frames the Compare view lines up, the chosen one among them. */
  line: FrameId[];
  onFrame: (frame: FrameId) => void;
  onPanes: (panes: Panes) => void;
  onTint: (tint: Tint) => void;
  onSafety: (safe: Safety) => void;
  /** What the picture shows, in the caption under it. */
  title: string;
  note: string;
  /** The same window as a drawing, for a computer that can't show the 3D. */
  flat: ReactNode;
  /** A window the 3D has no model of: from outside and inside it's the drawing. The close-ups are the same for any window. */
  drawn?: boolean;
};

export default function WindowStage({ design, view, onView, line, onFrame, onPanes, onTint, onSafety, title, note, flat, drawn }: Props) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const scene = useRef<WindowScene | null>(null);
  const labels = useRef<Record<string, HTMLElement | null>>({});
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [move, setMove] = useState(0); // 0 shut, 1 open
  const [mark, setMark] = useState<string | null>(null);
  const [hint, setHint] = useState(true);
  const [big, setBig] = useState(false);

  const cutting = view === "cut";
  const comparing = view === "line";
  const glassy = isGlassView(view);
  const close = cutting || comparing || glassy;
  const plan = Boolean(drawn) && !close;
  const next = plan ? null : nextMove(design, move);
  const frame = frameOf(design.frame);
  const type = typeOf(design.type);

  // A tap on the picture opens the window. Close up, where nothing opens, it makes the picture bigger.
  const onTap = useRef<() => void>(() => undefined);
  onTap.current = () => {
    if (close || drawn) setBig(true);
    else setMove((now) => nextMove(design, now)?.[1] ?? 0);
  };

  useEffect(() => {
    if (noGraphicsCard()) { setFailed(true); return undefined; }
    let live = true;
    const onDraw = (points: Array<{ key: string; x: number; y: number }>) => points.forEach(({ key, x, y }) => {
      const el = labels.current[key];
      if (el) { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`; el.style.visibility = "visible"; }
    });
    import("@/components/windowDesigner/windowScene").then(({ createWindowScene }) => {
      if (!live || !canvas.current) return;
      scene.current = createWindowScene(canvas.current, { onDraw });
      scene.current.tap(() => onTap.current());
      setReady(true);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; scene.current?.dispose(); scene.current = null; setReady(false); };
  }, []);

  // The scene redraws only for a window that looks different, not whenever the page does.
  const key = JSON.stringify(design);
  const frames = line.join(" ");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) scene.current?.set(design, line); }, [ready, key, frames]);
  useEffect(() => { if (ready) scene.current?.view(view); }, [ready, view]);
  useEffect(() => { if (ready) scene.current?.open(move); }, [ready, move]);
  useEffect(() => { if (ready) scene.current?.roam(big); }, [ready, big]);
  useEffect(() => { setMove(0); }, [design.type]);
  useEffect(() => { setMark(null); }, [view, design.frame, design.panes]);

  // Keeps what the picture shows clear of the buttons over it.
  useEffect(() => {
    const box = layer.current;
    if (!ready || !box) return undefined;
    const fit = () => {
      const all = box.getBoundingClientRect();
      const room = { top: 0, bottom: 0 };
      if (big || close || all.width < 640) {
        (big ? box : root.current ?? box).querySelectorAll("[data-clear]").forEach((el) => {
          const r = el.getBoundingClientRect();
          if (!r.height || r.top >= all.bottom) return; // hidden, or under the picture
          if (r.top + r.bottom < all.top + all.bottom) room.top = Math.max(room.top, r.bottom - all.top + 8);
          else room.bottom = Math.max(room.bottom, all.bottom - r.top + 8);
        });
      }
      scene.current?.pad(Math.round(room.top), Math.round(room.bottom));
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();
    return () => watch.disconnect();
  }, [ready, big, close, view]);

  useEffect(() => {
    if (!big) return undefined;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setBig(false); };
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = overflow; window.removeEventListener("keydown", key); };
  }, [big]);

  const marks = useMemo(() => frameMarks(design.frame, design.panes), [design.frame, design.panes]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layers = useMemo(() => layersOf(design), [key]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const samples = useMemo(() => samplesOf(design), [key]);
  const numbered = cutting ? marks : view === "layers" ? layers : [];
  const told = numbered.find(([name]) => name === mark);

  const safeName = SAFETY.find(([name]) => name === design.safe)?.[1].toLowerCase();
  const said: [ReactNode, ReactNode] = told ? [told[1], told[2]]
    : comparing ? ["The outside faces, compared", `All to the same scale. ${big ? "Drag to turn, or tap a name." : "Tap the picture to make it bigger."} Simplified drawing.`]
      : cutting ? [frameName(frame), "Drag to turn it, or tap a number. Simplified drawing."]
        : view === "see" ? ["Daylight each one lets in", `Low-E hardly darkens the view; a tint does${design.panes === "triple" ? " (shown on triple glass)" : ""}. Tap one to choose it. Screens vary, so show a sample.`]
          : view === "layers" ? ["The glass, pulled apart", <span key="arrows">{ARROWS.map(([colour, text]) => (
            <span key={text} className="mr-3 inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#08243a]">
              <svg width="18" height="8" viewBox="0 0 18 8" aria-hidden="true" className="shrink-0"><path d="M0 4h12" stroke={colour} strokeWidth="2.6" /><path d="M10 0l8 4-8 4z" fill={colour} /></svg>{text}
            </span>
          ))}Tap a number. Not to scale.</span>]
            : view === "brk" ? [`If it breaks: ${safeName}`, `${BREAK_SHORT[design.safe]} Until then, all three look nearly the same.`]
              : [title, note];

  const chip = (on: boolean) => `pointer-events-auto absolute left-0 top-0 whitespace-nowrap rounded-md px-2 py-1 text-center text-[0.74rem] font-bold leading-tight shadow-[0_1px_5px_rgba(8,36,58,0.25)] lg:px-3 lg:text-[0.85rem] ${on ? "bg-[#248fd0] text-white" : "bg-white/95 text-[#08243a]"}`;
  const tag = (name: string) => ({ ref: (el: HTMLElement | null) => { labels.current[name] = el; }, style: { visibility: "hidden" as const } });
  const tab = `inline-flex items-center whitespace-nowrap rounded-full font-semibold ${big ? "min-h-10 px-2.5 text-[0.84rem] sm:px-4" : "min-h-8 px-1.5 text-[0.76rem] min-[380px]:px-2 sm:px-3 sm:text-[0.78rem] lg:min-h-9 lg:px-2.5 xl:px-4"}`;

  const views = (
    <div role="group" aria-label="Show the window from" className={PILLS}>
      {VIEWS.map(([name, text]) => {
        const on = view === name || (name === "see" && glassy);
        return <button key={name} type="button" aria-pressed={on} onClick={() => onView(name)} className={`${tab} ${on ? "bg-[#08243a] text-white" : "text-[#08243a] hover:bg-white"}`}>{text}</button>;
      })}
    </div>
  );
  const glassViews = glassy ? (
    <div role="group" aria-label="Show the glass" className={PILLS}>
      {big ? null : <button type="button" aria-label="Back to the window" onClick={() => onView("outside")} className={`${tab} text-[#08243a] hover:bg-white lg:hidden`}><Icon name="back" size={17} /></button>}
      {GLASS_VIEWS.map(([name, text]) => <button key={name} type="button" aria-pressed={view === name} onClick={() => onView(name)} className={`${tab} ${view === name ? "bg-[#248fd0] text-white" : "text-[#08243a] hover:bg-white"}`}>{text}</button>)}
    </div>
  ) : null;
  const opener = next && !close ? (
    <button type="button" onClick={() => setMove(next[1])} className={`${PILL} ${big ? "min-h-11 px-5 text-[0.9rem]" : "min-h-9 px-3.5 text-[0.78rem] lg:min-h-10 lg:px-4"}`}>{next[0]}</button>
  ) : null;

  const overlay = ready && close ? (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {comparing ? line.map((id) => (
        <button key={`name-${id}`} type="button" {...tag(`name-${id}`)} aria-pressed={id === design.frame} onClick={() => onFrame(id)} className={chip(id === design.frame)}>{frameOf(id).name}</button>
      )) : view === "see" ? samples.map((sample) => {
        const on = sample.key === sampleOn(design);
        const inside = <>{sample.name}<span className="block font-normal">{sample.light}%</span></>;
        const small = "max-[389px]:!px-1 max-[389px]:!text-[0.68rem]";
        if (sample.key === "old") return <span key="see-old" {...tag("see-old")} className={`${chip(false)} ${small}`}>{inside}</span>;
        return <button key={`see-${sample.key}`} type="button" {...tag(`see-${sample.key}`)} aria-pressed={on} onClick={() => (PANES.some(([name]) => name === sample.key) ? onPanes(sample.key as Panes) : onTint(sample.key as Tint))} className={`${chip(on)} ${small}`}>{inside}</button>;
      }) : view === "brk" ? SAFETY.map(([name, text]) => (
        <button key={`brk-${name}`} type="button" {...tag(`brk-${name}`)} aria-pressed={design.safe === name} onClick={() => onSafety(name)} className={chip(design.safe === name)}>{text}</button>
      )) : (
        <>
          {(cutting ? [[`deep-${design.frame}`, frame.deep]] : [["side-out", "Outside"], ["side-in", "Your room"]]).map(([name, text]) => (
            <span key={name} {...tag(name)} className="absolute left-0 top-0 whitespace-nowrap rounded-md bg-white/90 px-2 py-0.5 text-[0.74rem] font-bold text-[#08243a] shadow-[0_1px_5px_rgba(8,36,58,0.2)]">{text}</span>
          ))}
          {numbered.map(([name, text], index) => (
            <button key={name} type="button" {...tag(name)} aria-label={text} aria-pressed={mark === name} onClick={() => setMark(mark === name ? null : name)}
              className={`pointer-events-auto absolute left-0 top-0 flex items-center justify-center rounded-full border-2 border-white font-bold ${big ? "h-8 w-8 text-[0.9rem]" : "h-7 w-7 text-[0.8rem] max-sm:h-6 max-sm:w-6 max-sm:text-[0.72rem]"} text-white shadow-[0_2px_8px_rgba(8,36,58,0.45)] before:absolute before:-inset-2 ${mark === name ? "bg-[#248fd0]" : "bg-[#08243a] hover:bg-[#1b74ae]"}`}>{index + 1}</button>
          ))}
        </>
      )}
    </div>
  ) : null;

  return (
    <div ref={root} className="relative flex h-full w-full flex-col bg-white">
      <div className="relative min-h-0 flex-1 bg-[#d8dfe3]">
        <div ref={layer} {...(big ? { role: "dialog", "aria-modal": true, "aria-label": "The window, full screen" } : {})} className={big ? "fixed inset-0 z-[100] touch-none bg-[#d8dfe3]" : "absolute inset-0"}>
          {/* Behind the picture, which is see-through until its first drawing. */}
          {failed ? null : <p role="status" className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-[#08243a]">{ready ? <span aria-hidden="true">Building the window…</span> : "Building the window…"}</p>}
          {failed ? <div className="flex h-full w-full items-center justify-center bg-[#e3edf5] p-6">{flat}</div> : (
            <canvas ref={canvas} role="img" aria-label={`3D preview: ${type.name} window, ${frameName(frame).toLowerCase()}, ${colourOf(design.out).name.toLowerCase()} outside`} onPointerDown={() => setHint(false)}
              className={`relative block h-full w-full cursor-grab select-none transition-opacity duration-500 ${big ? "touch-none" : "touch-pan-y"} ${ready ? "opacity-100" : "opacity-0"}`} />
          )}
          {plan && !failed ? <div className="absolute inset-0 flex items-center justify-center bg-[#e3edf5] p-6 pt-16">{flat}</div> : null}
          {overlay}
          {ready && big ? (
            <>
              <div data-clear className="pointer-events-none absolute left-3 right-[4.25rem] top-3 z-10">
                <div aria-live="polite" className="w-fit max-w-[30rem] rounded-xl bg-white/85 px-3.5 py-2 shadow-[0_2px_10px_rgba(8,36,58,0.2)] backdrop-blur-md">
                  <p className="text-[0.98rem] font-bold leading-tight text-[#08243a]">{said[0]}</p>
                  <p className="mt-0.5 text-[0.82rem] leading-snug text-[#4d6577]">{said[1]}</p>
                </div>
              </div>
              <button type="button" onClick={() => setBig(false)} autoFocus aria-label="Close the full-screen picture" className="absolute right-3 top-3 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#08243a] text-white shadow-[0_2px_10px_rgba(8,36,58,0.35)] hover:bg-[#12395a]"><Icon name="close" size={22} /></button>
              <div data-clear className="pointer-events-none absolute inset-x-2 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 flex flex-wrap-reverse items-center justify-center gap-2">{views}{glassViews}{opener}</div>
            </>
          ) : ready ? (
            <>
              <div data-clear className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-1.5 lg:inset-x-4 lg:top-4">
                <div className="flex flex-col items-start gap-2"><div className={glassy ? "max-lg:hidden" : ""}>{views}</div>{glassViews}</div>
                <div className="flex items-center gap-2">
                  <div className="max-lg:hidden">{opener}</div>
                  <button type="button" onClick={() => setBig(true)} aria-label="Make the picture bigger" className={`${PILL} h-9 w-9 shrink-0 justify-center lg:h-10 lg:w-10`}><Icon name="enlarge" size={17} /></button>
                </div>
              </div>
              <div className="absolute bottom-2 right-2 lg:hidden">{opener}</div>
              {hint && !close && !plan ? <p className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-[#08243a]/80 px-4 py-2 text-[0.8rem] font-semibold text-white lg:hidden"><Icon name="hand" />Drag to look around</p> : null}
            </>
          ) : null}
        </div>
      </div>
      {/* What the picture shows. Up close it explains itself: over the picture on computers, under it on phones. */}
      {big ? null : close ? (
        <div data-clear aria-live="polite" className="shrink-0 px-4 py-1.5 lg:absolute lg:bottom-4 lg:left-4 lg:max-w-[min(28rem,calc(100%-2rem))] lg:rounded-xl lg:bg-white/90 lg:px-4 lg:py-2.5 lg:shadow-[0_2px_10px_rgba(8,36,58,0.2)]">
          <p className="truncate text-[0.88rem] font-bold leading-tight text-[#08243a] lg:text-[0.95rem]">{said[0]}</p>
          <p className={`text-[0.78rem] leading-snug text-[#4d6577] lg:text-[0.82rem] ${told ? "" : "max-lg:line-clamp-2"}`}>{said[1]}</p>
        </div>
      ) : (
        <p className="pointer-events-none absolute bottom-4 left-4 right-4 hidden lg:block">
          <span className="inline-block max-w-full truncate rounded-full bg-[#08243a]/80 px-4 py-2 text-[0.82rem] font-semibold text-white backdrop-blur-md">{said[0]} · {said[1]}</span>
        </p>
      )}
    </div>
  );
}
