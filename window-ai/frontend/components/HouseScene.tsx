"use client";

import { useEffect, useRef, useState } from "react";
import DoorDrawing, { drawingFrameSize, type DoorDrawingProps } from "@/components/DoorDrawing";
import openings from "@/lib/doorOpenings.json";

/**
 * The door on a real house, to scale: the website builder's "On a house" view (Betterview components/guides/
 * doorScene.js, with its photos in public/door-openings and lib/doorOpenings.json). The photo is pulled apart at its
 * door: the walls on each side keep their size and only the strip between them stretches, so the opening is as wide
 * as the door being designed. The door is our own drawing (DoorDrawing `fit`), laid into the opening in the photo's light.
 * For the screen only: the estimate PDF shows the drawing, never a house.
 */

type Stop = [number, string, number];
export type House = {
  key: string;
  label: string;
  about: string;
  src: string;
  wall: string;
  w: number;
  h: number;
  /** The door's opening in the photo: x, y, width, height (pixels). */
  opening: [number, number, number, number];
  /** The rows of the photo worth showing, top and bottom. */
  view: [number, number];
  /** The share of the spare width shown on the door's left. */
  lean: number;
  behind: string;
  lights?: { src: string; w: number; h: number; y: number; every: number };
  front?: { src: string; x: number; y: number; w: number; h: number };
  light: Array<{ from: "top" | "right"; stops: Stop[] }>;
  multiply?: string;
  /** What clear glass in the door shows: a street reflected, in this photo's light. */
  glass: string;
  credit?: string;
};

export const HOUSES = openings as House[];

type Layout = { opening: [number, number, number, number]; view: [number, number, number, number] };

/** What to show of `house` for a door `ratio` wide per unit high, in a box of shape `aspect` (width over height). */
function sceneLayout(house: House, ratio: number, aspect: number): Layout & { total: number } {
  const [ox, oy, ow, oh] = house.opening;
  const width = ratio * oh;
  const total = house.w - ow + width;
  const [from, to] = house.view;
  // Never wider than the photo, but always the whole door: a very wide, low box gets a plain edge instead.
  const vw = Math.max(Math.min((to - from) * aspect, total), width + oh * 0.1, oh * 1.04 * aspect);
  const vh = vw / aspect;
  const spare = vw - width;
  const x = vw > total ? (total - vw) / 2 : Math.min(Math.max(ox - spare * house.lean, 0), total - vw);
  const slack = to - from - vh;
  const above = (oy - from) / Math.max(to - from - oh, 1);
  const y = slack >= 0 ? from + slack * above : from + slack / 2;
  return { opening: [ox, oy, width, oh], view: [x, y, vw, vh], total };
}

/** The shape (width over height) of a box on screen. */
function useBoxShape(fallback: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [shape, setShape] = useState(fallback);
  const [pixels, setPixels] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => { if (el.clientHeight) { setShape(Math.round((el.clientWidth / el.clientHeight) * 100) / 100); setPixels(el.clientWidth); } });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, shape, pixels] as const;
}

/** A slice of the photo, x `sx` to `sx + sw`, drawn at x `x`, `w` wide (stretched when they differ). */
function Piece({ house, sx, sw, x, w }: { house: House; sx: number; sw: number; x: number; w: number }) {
  return (
    <svg x={x} y={0} width={w} height={house.h} viewBox={`${sx} 0 ${sw} ${house.h}`} preserveAspectRatio="none">
      <image href={house.src} width={house.w} height={house.h} preserveAspectRatio="none" />
    </svg>
  );
}

/**
 * A label on the picture, as the website's: a dot on the part (`at`, fractions of the door's frame) and its name
 * above or below it, or beside it for the handle (`side`). Computers only, where they leave enough of the door to see.
 */
export type SceneLabel = { key: string; text: string; at: [number, number]; side?: "left" | "right"; below?: boolean; onClick?: () => void };

/**
 * Every house's photos, fetched once in the background: an SVG image keeps showing its old picture until a new one
 * has loaded, so switching houses on a slow connection showed the last house behind the new door opening.
 */
let preloaded = false;
function usePreloadHouses() {
  useEffect(() => {
    if (preloaded || typeof window === "undefined") return;
    preloaded = true;
    for (const item of HOUSES) for (const src of [item.src, item.glass, item.lights?.src, item.front?.src]) if (src) new window.Image().src = src;
  }, []);
}

/** The door on `house`; a new house is a new picture (keyed), so the last house's photo never shows under it. */
export default function HouseScene(props: { house: House; drawing: Omit<DoorDrawingProps, "size">; labels?: SceneLabel[]; className?: string }) {
  usePreloadHouses();
  return <Scene key={props.house.key} {...props} />;
}

function Scene({ house, drawing, labels = [], className = "" }: { house: House; drawing: Omit<DoorDrawingProps, "size">; labels?: SceneLabel[]; className?: string }) {
  const [ref, shape, pixels] = useBoxShape(1.2);
  const frame = drawingFrameSize(drawing);
  const layout = sceneLayout(house, frame.width / frame.height, shape);
  const [vx, vy, vw, vh] = layout.view;
  const [ox, oy, width, oh] = layout.opening;
  const right = house.opening[0] + house.opening[2];
  const viewBox = layout.view.map((n) => Math.round(n * 100) / 100).join(" ");
  const lights = house.lights ? Math.max(1, Math.round(width / house.lights.every)) : 0;
  const ends = { top: [0, 0, 0, 1], right: [1, 0, 0, 0] } as const;
  const place = { x: ox, y: oy, width, height: oh };
  return (
    <div ref={ref} className={`relative overflow-hidden ${className}`} style={{ backgroundColor: house.behind }}>
      <svg className="absolute inset-0 h-full w-full" viewBox={viewBox} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect x={vx - 10} y={vy - 10} width={vw + 20} height={vh + 20} fill={house.behind} />
        {/* The middle first, a little wider than its gap, so no line shows where the pieces meet. */}
        <Piece house={house} sx={house.opening[0]} sw={house.opening[2]} x={ox - 2} w={width + 4} />
        <Piece house={house} sx={0} sw={house.opening[0]} x={0} w={house.opening[0]} />
        <Piece house={house} sx={right} sw={house.w - right} x={ox + width} w={house.w - right} />
        {house.lights ? Array.from({ length: lights }, (_, i) => (
          <image key={i} href={house.lights!.src} x={ox + (width * (i + 0.5)) / lights - house.lights!.w / 2} y={house.lights!.y} width={house.lights!.w} height={house.lights!.h} />
        )) : null}
      </svg>
      <div className="absolute" style={{ left: `${((ox - vx) / vw) * 100}%`, top: `${((oy - vy) / vh) * 100}%`, width: `${(width / vw) * 100}%`, height: `${(oh / vh) * 100}%` }}>
        <DoorDrawing {...drawing} fit photo={{ glass: house.glass }} showDimensions={false} />
      </div>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={viewBox} preserveAspectRatio="xMidYMid slice" role="img" aria-label={`The door on ${house.about}`}>
        <defs>
          {house.light.map(({ from, stops }, i) => {
            const [x1, y1, x2, y2] = ends[from];
            return (
              <linearGradient key={i} id={`house-${house.key}-l${i}`} x1={x1} y1={y1} x2={x2} y2={y2}>
                {stops.map(([at, colour, opacity]) => <stop key={at} offset={at} stopColor={colour} stopOpacity={opacity} />)}
              </linearGradient>
            );
          })}
        </defs>
        {house.multiply ? <rect {...place} fill={house.multiply} style={{ mixBlendMode: "multiply" }} /> : null}
        {house.light.map((_, i) => <rect key={i} {...place} fill={`url(#house-${house.key}-l${i})`} />)}
        {house.front ? <image href={house.front.src} x={house.front.x} y={house.front.y} width={house.front.w} height={house.front.h} /> : null}
      </svg>
      {labels.map((label) => {
        const x = ((ox + width * label.at[0] - vx) / vw) * 100;
        const y = ((oy + oh * label.at[1] - vy) / vh) * 100;
        const beside = Boolean(label.side);
        // A label on the right that would run off the picture goes on the left.
        const toRight = label.side === "right" && !(pixels && (x / 100) * pixels + 24 + label.text.length * 7.2 + 24 > pixels);
        return (
          <span key={label.key} className="pointer-events-none absolute hidden lg:block" style={{ left: `${x}%`, top: `${y}%` }}>
            <span className={`absolute bg-white ${beside ? `h-px w-6 ${toRight ? "left-0" : "right-0"}` : `h-6 w-px ${label.below ? "top-0" : "bottom-0"}`}`} />
            <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(8,36,58,0.35)]" />
            <button type="button" onClick={label.onClick}
              className={`pointer-events-auto absolute max-w-none whitespace-nowrap rounded-md bg-white/90 px-2.5 py-1.5 text-[0.78rem] font-semibold leading-none text-[#08243a] shadow-[0_2px_8px_rgba(8,36,58,0.22)] backdrop-blur-sm hover:bg-white ${
                beside ? `-translate-y-1/2 ${toRight ? "left-6" : "right-6"}` : `-translate-x-1/2 ${label.below ? "top-6" : "bottom-6"}`}`}>{label.text}</button>
          </span>
        );
      })}
    </div>
  );
}
