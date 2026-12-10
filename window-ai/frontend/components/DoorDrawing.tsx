"use client";

import { useId } from "react";
import type { DoorDrawingGeometry } from "@/lib/api";
import { palmaHex } from "@/lib/palmaColours";
import { fmtInches } from "@/lib/windowLayout";
import { glassDesignSrc } from "@/lib/doorGlass";
import { brightness, GROOVE_IN, INLAY_IN, insetPanel, panelOutline, panelTop, SLOT_IN, TAPER_IN, withoutGlass, type FaceElement, type FacePanel } from "@/lib/doorFaces";

/**
 * Elevation drawing of an entrance door opening, viewed from outside: frame,
 * sidelites, transom, slab(s) with their panel style and glass lite, hinges,
 * handle and sill. Everything is in inches so glass sizes like 22x36 land
 * where they would on the real slab.
 */

// Swatches for colour names saved before the Palma lists (lib/palmaColours.ts).
const PAINT_HEX: Record<string, string> = {
  white: "#f8fafc",
  "factory white": "#f8fafc",
  black: "#1f2328",
  "iron ore": "#3d3f42",
  charcoal: "#36454f",
  "commercial brown": "#4b3621",
  sandtone: "#c9b48a",
  "forest green": "#244a33",
  "barn red": "#7c231c",
  navy: "#1f2a44",
};
const STAIN_HEX: Record<string, string> = {
  "light oak": "#c8a165",
  honey: "#b8792f",
  "medium oak": "#9a6a36",
  walnut: "#5d3a1a",
  mahogany: "#6b2e1f",
  espresso: "#3b2a20",
  ebony: "#2a211c",
};

export function finishHex(type?: string, colour?: string): string {
  const key = (colour || "").trim().toLowerCase();
  if (type === "white" || !type) return PAINT_HEX.white;
  const palma = palmaHex(type, colour);
  if (palma) return palma;
  if (type === "stained") return STAIN_HEX[key] || STAIN_HEX["medium oak"];
  if (PAINT_HEX[key]) return PAINT_HEX[key];
  if (!key) return "#64748b";
  // Unknown custom colour: a stable muted tone so the drawing still reads.
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return `hsl(${hash} 25% 40%)`;
}

function shade(hex: string, amount: number) {
  if (!hex.startsWith("#")) return hex;
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => Math.max(0, Math.min(255, ((value >> shift) & 255) + amount));
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

/** `design`: a decorative design's picture key (config/door_glass.json, lib/doorGlass.ts). */
type GlassSpec = { size?: string; family?: string; design?: string } | null;

/** Glass you see through (clear, and clear glass with grilles, SDL bars or a vent): a hint of sky and garden behind it. */
const SEE_THROUGH = new Set(["clear", "grills", "sdl", "vented"]);

/** Laid into a photo of a house: `glass` is the picture of what that photo's own glass reflects. */
type DoorPhoto = { glass?: string };

type Lite = { x: number; y: number; w: number; h: number; shape: "rect" | "half" | "oval" | "camber" };

/** Palma's "22x10 half moon"; a camber top's rise; a short lite across the top (pipeline.py HALF_MOON_RATIO etc.). */
const HALF_MOON_RATIO = 10 / 22;
const CAMBER_RISE_IN = 1.2;

/** Inches from the slab's top to its highest panel, groove or strip: the blank top band a top lite sits in (pipeline.py face_top). */
export function faceTop(elements: FaceElement[] | null | undefined, slabH: number): number | undefined {
  const tops = (elements || []).map((element) => ("y1" in element ? Math.min(element.y1, element.y2) : "y" in element ? element.y : 1));
  return tops.length ? Math.min(...tops) * slabH : undefined;
}

/** What glass lines up with on a slab's full face (pipeline.py glass_layout): its blank top band and panel column centres, inches. */
export type GlassLayout = { band?: number | null; columns?: number[] | null; row?: [number, number] | null; next?: number | null };

export function glassLayout(elements: FaceElement[] | null | undefined, slabW: number, slabH: number): GlassLayout {
  const panels = (elements || []).filter((element) => element.t === "p") as FacePanel[];
  // Column centres side by side; centres within an inch of each other are one column (pipeline.py panel_columns).
  const columns: number[] = [];
  for (const centre of panels.map((panel) => (panel.x + panel.w / 2) * slabW).sort((a, b) => a - b)) {
    if (!columns.length || centre - columns[columns.length - 1] > 1) columns.push(Math.round(centre * 10) / 10);
  }
  const band = faceTop(elements, slabH);
  const first = panels.filter((panel) => band !== undefined && Math.abs(panel.y * slabH - band) < 0.5).map((panel) => (panel.y + panel.h) * slabH);
  const row: [number, number] | null = first.length && band !== undefined ? [band, Math.max(...first)] : null;
  const below = (elements || []).map((element) => ("y1" in element ? Math.min(element.y1, element.y2) : "y" in element ? element.y : 1) * slabH)
    .filter((top, i) => row && top > row[1] && ((elements || [])[i].t === "p" || "y1" in (elements || [])[i]));
  return { band: band ?? null, columns, row, next: below.length ? Math.min(...below) : null };
}

/**
 * Where a lite at the top of a slab sits (pipeline.py _top_lite_y): centred in the clear band above the panels when it fits
 * with its moulding (4 Panel BT's half moon, a 3/4 lite's glass); else centred on the top row of panels it replaces when it
 * stays clear of the next row (6-panel's 22x10); else the usual place.
 */
function topLiteY(h: number, layout: GlassLayout, fallback: number) {
  const band = layout.band;
  if (band !== null && band !== undefined && band - (h + 2 * 1.1) >= 2) return (band - h) / 2;
  const row = layout.row, below = layout.next;
  if (row && below !== null && below !== undefined) {
    const y = (row[0] + row[1]) / 2 - h / 2;
    if (y >= 1.5 && y + h + 1.1 + 1 <= below) return y;
  }
  return fallback;
}

/** The frame showing round direct-set glass, inches (as competitor renders: the glass fills the sidelite). */
const DIRECT_SET_INSET_IN = 0.9;

/** A direct-glazed (direct-set) glass size: "up to 27.5\"", "10\"-14\"". */
export function isDirectSet(size: string | undefined | null) {
  const text = (size || "").toLowerCase();
  return text.includes("up to") || /\d+(\.\d+)?"-/.test(text);
}

/** A Palma stain's swatch photo (config/door_stains, copied to public/door-stains), grain running up the door. */
export function stainSwatchUrl(stain?: string | null) {
  return stain && /^[a-z-]+$/.test(stain) ? `/door-stains/${stain}.jpg` : null;
}

/**
 * Inches of door one stain photo spans across (STAIN_TILE_IN in estimate_documents.py, the website's door builder).
 * Palma's photos are small (300 px), so each is stretched only along the grain (the full drawing height) and
 * repeats across every 16", every other copy mirrored so the joins match. One photo across 42" made the grain
 * coarse and blotchy.
 */
const STAIN_TILE_IN = 16;

/** Parse "22x36", "08x36 (x2)", "22x12 (x4)", "Half-Moon", "Oval 3/4" into lites on a slab. */
export function glassLites(size: string | undefined, slabW: number, slabH: number, sidelite = false, layout: GlassLayout = {}): Lite[] {
  if (!size) return [];
  const text = size.toLowerCase();
  if (text.includes("half")) {
    const w = Math.min(22, slabW - 8);
    const h = w * HALF_MOON_RATIO;
    return [{ x: (slabW - w) / 2, y: topLiteY(h, layout, 8), w, h, shape: "half" }];
  }
  if (text.includes("oval")) {
    const w = Math.min(20, slabW - 10);
    return [{ x: (slabW - w) / 2, y: 8, w, h: slabH * 0.55, shape: "oval" }];
  }
  if (isDirectSet(text)) {
    // Direct-glazed sidelite: glass fills the panel inside a thin surround (DIRECT_SET_INSET_IN in pipeline.py).
    return [{ x: DIRECT_SET_INSET_IN, y: DIRECT_SET_INSET_IN, w: slabW - 2 * DIRECT_SET_INSET_IN, h: slabH - 2 * DIRECT_SET_INSET_IN, shape: "rect" }];
  }
  const match = text.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/);
  if (!match) return [];
  let w = Math.min(parseFloat(match[1]), slabW - 5);
  let h = Math.min(parseFloat(match[2]), slabH - 10);
  const count = Number(text.match(/\(x(\d)\)/)?.[1] || 1);
  if (sidelite) w = Math.min(w, slabW - 4);
  const top = h >= slabH - 20 ? (slabH - h) / 2 : Math.max(6, slabH * 0.1);
  if (count <= 1) return [{ x: (slabW - w) / 2, y: topLiteY(h, layout, top), w, h, shape: text.includes("camber") ? "camber" : "rect" }];
  const columns = layout.columns || [];
  if (w < 12 && count === 2 && columns.length === 2 && columns[1] - columns[0] >= w + 3 && columns.every((c) => c >= w / 2 + 2 && c <= slabW - w / 2 - 2)) {
    // A pair of narrow lites over a door's two panel columns (6-panel's 08x36 (x2)), each centred on its column.
    const y = topLiteY(h, layout, top);
    return columns.map((c) => ({ x: c - w / 2, y, w, h, shape: "rect" as const }));
  }
  if (w < 12 && count * w + (count - 1) * 3 <= slabW - 8) {
    // Narrow lites side by side (08x36 (x2), 07x64 (x2)).
    const gap = 3;
    const total = count * w + (count - 1) * gap;
    const y = topLiteY(h, layout, top);
    return Array.from({ length: count }, (_, i) => ({ x: (slabW - total) / 2 + i * (w + gap), y, w, h, shape: "rect" as const }));
  }
  if (w < 12) {
    // Small lites that don't fit across (08x08 (x4), 08x06 (x6)): one above another, centred, like a ladder.
    const gap = Math.min(3, Math.max((slabH - 16 - count * h) / Math.max(count - 1, 1), 1));
    const lh = Math.min(h, (slabH - 16 - gap * (count - 1)) / count);
    return Array.from({ length: count }, (_, i) => ({ x: (slabW - w) / 2, y: top + i * (lh + gap), w, h: lh, shape: "rect" as const }));
  }
  // Stacked lites (22x12 (x4), 08x08 (x5)).
  const gap = 2.5;
  h = Math.min(h, (slabH - 16 - gap * (count - 1)) / count);
  w = Math.min(w, slabW - 5);
  return Array.from({ length: count }, (_, i) => ({ x: (slabW - w) / 2, y: top + i * (h + gap), w, h, shape: "rect" as const }));
}

function panelRects(model: string, slabW: number, slabH: number, lites: Lite[]) {
  const label = model.toLowerCase();
  const inset = 4;
  const glassBottom = lites.length ? Math.max(...lites.map((lite) => lite.y + lite.h)) : 0;
  const top = lites.length ? glassBottom + 4 : inset + 2;
  const available = slabH - top - inset - 2;
  if (/flush|contemporary|plank|grooved|teak/.test(label) || available < 10) return [];
  let cols = 2;
  let rows = /6-panel|6 panel|6-lite/.test(label) ? 3 : /4-panel|4 panel/.test(label) ? 2 : /3.?panel|craftsman/.test(label) ? 3 : /2.?panel|london|orleans|soho|sydney|victoria|shaker/.test(label) ? 1 : 2;
  if (/3.?panel|craftsman|shaker|era|tao|oso|vog|linea/.test(label)) cols = 1;
  if (lites.length) rows = Math.max(1, Math.min(rows, Math.round(available / 22)));
  const gap = 3;
  const w = (slabW - inset * 2 - gap * (cols - 1)) / cols;
  const h = (available - gap * (rows - 1)) / rows;
  const rects = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) rects.push({ x: inset + c * (w + gap), y: top + r * (h + gap), w, h });
  return rects;
}

function GlassFill({ id, family }: { id: string; family?: string }) {
  const frosted = family === "sandblast" || family === "obscure";
  return (
    <defs>
      {/* Glass as competitor renders draw it: white in the middle, soft grey at the edges (frosted glass flatter and paler). */}
      <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
        {(frosted ? GLASS_FROSTED_STOPS : GLASS_STOPS).map(([offset, colour]) => <stop key={offset} offset={offset} stopColor={colour} />)}
      </linearGradient>
      <linearGradient id={`${id}-satin`} x1="0" y1="0" x2="0" y2="1">
        {GLASS_FADE_STOPS.map(([offset, opacity]) => <stop key={offset} offset={offset} stopColor="#b9c0c6" stopOpacity={opacity} />)}
      </linearGradient>
      {/* Clear glass: sky over a garden, as the website's door builder draws it (GLASS_VIEW_STOPS in estimate_documents.py). */}
      <linearGradient id={`${id}-view`} x1="0" y1="0" x2="0" y2="1">
        {GLASS_VIEW_STOPS.map(([offset, colour]) => <stop key={offset} offset={offset} stopColor={colour} />)}
      </linearGradient>
      <pattern id={`${id}-deco`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="4" height="4" fill={`url(#${id}-g)`} />
        <line x1="0" y1="0" x2="0" y2="4" stroke="#0369a1" strokeWidth="0.5" opacity="0.55" />
      </pattern>
      <pattern id={`${id}-blinds`} width="2" height="2" patternUnits="userSpaceOnUse">
        <rect width="2" height="2" fill={`url(#${id}-g)`} />
        <line x1="0" y1="1.6" x2="2" y2="1.6" stroke="#f8fafc" strokeWidth="0.7" />
      </pattern>
    </defs>
  );
}

/** Glass colours across a pane, and the grey fade at its top and bottom (GLASS_* in estimate_documents.py). */
const GLASS_STOPS: Array<[number, string]> = [[0, "#cdd3d8"], [0.2, "#eef1f3"], [0.5, "#ffffff"], [0.8, "#eef1f3"], [1, "#cdd3d8"]];
const GLASS_FROSTED_STOPS: Array<[number, string]> = [[0, "#dfe3e7"], [0.5, "#f4f6f8"], [1, "#dfe3e7"]];
const GLASS_FADE_STOPS: Array<[number, number]> = [[0, 0.55], [0.08, 0], [0.92, 0], [1, 0.55]];
const GLASS_VIEW_STOPS: Array<[number, string]> = [[0, "#cfe3f2"], [0.62, "#eef4f8"], [0.63, "#b9c7b4"], [1, "#93a68f"]];
/** Obscure (textured) glass: fine vertical reeds, inches apart (REED_IN in estimate_documents.py). */
const REED_IN = 0.75;

/** The moulded frame round a glass insert, the lattice spacing and border of decorative glass (as estimate_documents.py). */
const GLASS_FRAME_IN = 1.1;
const GLASS_LATTICE_IN = 4;
const GLASS_BORDER_IN = 1.2;

/** Decorative glass: both diagonals every `spacing` inches across a pane's box (the pane's clip path trims them). */
function latticeLines(x0: number, y0: number, w: number, h: number, spacing: number) {
  const out: Array<[number, number, number, number]> = [];
  for (const direction of [1, -1]) {
    const corners = [y0 - direction * x0, y0 + h - direction * x0, y0 - direction * (x0 + w), y0 + h - direction * (x0 + w)];
    for (let c = Math.floor(Math.min(...corners) / spacing) * spacing; c <= Math.max(...corners); c += spacing) {
      out.push([x0 - w, direction * (x0 - w) + c, x0 + 2 * w, direction * (x0 + 2 * w) + c]);
    }
  }
  return out;
}

function LiteShape({ lite, id, family, design, ox, oy, slabColour, framed = true, wood = false, photo }: { lite: Lite; id: string; family?: string; design?: string; ox: number; oy: number; slabColour: string; framed?: boolean; wood?: boolean; photo?: DoorPhoto }) {
  const picture = (family === "decorative" || family === "specialty") ? glassDesignSrc(design) : null;
  const seeThrough = SEE_THROUGH.has(family || "");
  const fill = family === "blinds" ? `url(#${id}-blinds)` : seeThrough ? `url(#${id}-view)` : `url(#${id}-g)`;
  const x = ox + lite.x;
  const y = oy + lite.y;
  const common = photo ? { fill } : { fill, stroke: "#9aa3ab", strokeWidth: 0.3 };
  const grid = family === "grills" || family === "sdl";
  const dark = brightness(slabColour) < 0.35;
  const clip = `${id}-clip-${Math.round(x * 10)}-${Math.round(y * 10)}`;
  const shape = (inflate: number, props: Record<string, unknown>) => lite.shape === "half"
    ? <path d={`M${x - inflate} ${y + lite.h + inflate} a${lite.w / 2 + inflate} ${lite.h + inflate} 0 0 1 ${lite.w + 2 * inflate} 0 z`} {...props} />
    : lite.shape === "camber"
      // A camber top: straight sides, the top arching up CAMBER_RISE_IN in the middle.
      ? <path d={`M${x - inflate} ${y + lite.h + inflate} L${x - inflate} ${y + CAMBER_RISE_IN - inflate} Q${x + lite.w / 2} ${y - CAMBER_RISE_IN - inflate * 2} ${x + lite.w + inflate} ${y + CAMBER_RISE_IN - inflate} L${x + lite.w + inflate} ${y + lite.h + inflate} Z`} {...props} />
    : lite.shape === "oval"
      ? <ellipse cx={x + lite.w / 2} cy={y + lite.h / 2} rx={lite.w / 2 + inflate} ry={lite.h / 2 + inflate} {...props} />
      : <rect x={x - inflate} y={y - inflate} width={lite.w + 2 * inflate} height={lite.h + 2 * inflate} {...props} />;
  const pattern = "#0369a1";
  return (
    <g>
      {/* The moulded frame round an insert, a shade off the slab (see-through over a stain, so the grain runs on). */}
      {framed ? shape(GLASS_FRAME_IN, { ...tint(slabColour, dark ? 26 : -16, wood), stroke: "#000", strokeOpacity: 0.35, strokeWidth: 0.25 }) : null}
      <defs><clipPath id={clip}>{shape(0, {})}</clipPath></defs>
      {shape(0, common)}
      <g clipPath={`url(#${clip})`}>
        {photo?.glass && seeThrough ? (
          // Clear glass on a house shows what the photo's own glass reflects; glass above the door shows its sky.
          <image href={photo.glass} x={x} y={y} width={lite.w} height={lite.h} preserveAspectRatio={`xMidY${lite.w > lite.h ? "Min" : "Mid"} slice`} />
        ) : null}
        {picture ? (
          // Trimlite's own picture of the design, fitted to the glass (Trimlite redraws a design for each size);
          // a narrow strip shows the middle of it, as the website's door builder does.
          <image href={picture} x={x} y={y} width={lite.w} height={lite.h} preserveAspectRatio={lite.w / lite.h < 0.22 ? "xMidYMid slice" : "none"} />
        ) : null}
        {family === "obscure" ? (
          // Textured glass: fine vertical reeds over the pane.
          <g stroke="#9fb0bd" strokeOpacity={0.55} strokeWidth={0.22}>
            {Array.from({ length: Math.max(0, Math.floor((lite.w - 0.4) / REED_IN)) }, (_, i) => <line key={i} x1={x + 0.4 + i * REED_IN} y1={y} x2={x + 0.4 + i * REED_IN} y2={y + lite.h} />)}
          </g>
        ) : null}
        {(lite.shape === "rect" || lite.shape === "camber") && family !== "blinds" ? (
          // A soft grey fade at the top and bottom (not on see-through glass), and a light bead inside the edge (as the PDF's pane()).
          <>
            {seeThrough || picture ? null : <rect x={x} y={y} width={lite.w} height={lite.h} fill={`url(#${id}-satin)`} />}
            {photo ? null : <rect x={x + 0.25} y={y + 0.25} width={Math.max(lite.w - 0.5, 0)} height={Math.max(lite.h - 0.5, 0)} fill="none" stroke="#ffffff" strokeOpacity={0.7} strokeWidth={0.15} />}
          </>
        ) : null}
        {(family === "decorative" || family === "specialty") && !picture && lite.shape !== "half" ? (
          <g stroke={pattern} strokeWidth={0.15} opacity={0.5}>
            {latticeLines(x, y, lite.w, lite.h, GLASS_LATTICE_IN).map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />)}
          </g>
        ) : null}
      </g>
      {(family === "decorative" || family === "specialty") && !picture && lite.shape === "rect" && lite.w > 6 && lite.h > 6 ? (
        <rect x={x + GLASS_BORDER_IN} y={y + GLASS_BORDER_IN} width={lite.w - 2 * GLASS_BORDER_IN} height={lite.h - 2 * GLASS_BORDER_IN} fill="none" stroke={pattern} strokeWidth={0.15} opacity={0.6} />
      ) : null}
      {grid && lite.shape === "rect" ? (
        <g stroke="#f8fafc" strokeWidth={0.8}>
          <line x1={x + lite.w / 2} y1={y} x2={x + lite.w / 2} y2={y + lite.h} />
          {Array.from({ length: Math.max(1, Math.round(lite.h / 12) - 1) }, (_, i) => {
            const ly = y + ((i + 1) * lite.h) / Math.max(2, Math.round(lite.h / 12));
            return <line key={i} x1={x} y1={ly} x2={x + lite.w} y2={ly} />;
          })}
        </g>
      ) : null}
      {family === "vented" && lite.shape === "rect" ? <line x1={x} y1={y + lite.h / 2} x2={x + lite.w} y2={y + lite.h / 2} stroke="#334155" strokeWidth={0.9} /> : null}
      {photo ? (
        // A real pane sits back in its frame: the frame's shadow along its top, and a dark line round it.
        <>
          <rect x={x} y={y} width={lite.w} height={Math.min(1.6, lite.h / 4)} fill="#000" fillOpacity={0.16} clipPath={`url(#${clip})`} />
          {shape(0, { fill: "none", stroke: "#000", strokeOpacity: 0.6, strokeWidth: 0.3 })}
        </>
      ) : null}
    </g>
  );
}

/** A repeatable 0..1 number per index (_hash01() in estimate_documents.py). */
function hash01(index: number) {
  const value = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Wood grain on a stained part: faint, fine, wavy lines about every 1.6" (grain() in estimate_documents.py).
 * Kept close to the stain colour so a flush slab doesn't look grooved.
 */
function Grain({ ox, oy, w, h, slabColour }: { ox: number; oy: number; w: number; h: number; slabColour: string }) {
  const count = Math.floor(w / 1.6);
  const rows: number[] = [];
  for (let y = 0; y < Math.floor(h); y += 4) rows.push(y);
  rows.push(h);
  const stroke = shade(slabColour, brightness(slabColour) < 0.35 ? 6 : -7);
  const lines: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const gx = ((i + 0.5) * w) / Math.max(count, 1) + (hash01(i) - 0.5) * 0.8;
    if (gx <= 0.4 || gx >= w - 0.4) continue;
    lines.push(rows.map((gy) => `${ox + gx + 0.5 * Math.sin(gy / 9 + lines.length * 1.7)},${oy + gy}`).join(" "));
  }
  return <g fill="none" stroke={stroke} strokeWidth={0.07}>{lines.map((points, i) => <polyline key={i} points={points} />)}</g>;
}

/** Oak grain under paint (PAINT_GRAIN_* in estimate_documents.py): lines every ~0.7", broken into streaks. */
const PAINT_GRAIN_SPACING_IN = 0.7;
const PAINT_GRAIN_STROKE_IN = 0.09;
const PAINT_GRAIN_SHADE_LIGHT = -12;
const PAINT_GRAIN_SHADE_DARK = 10;

/**
 * The streaks of a woodgrain fiberglass skin's oak grain, in part inches (paint_grain_lines() in
 * estimate_documents.py): each line broken into 3-11" streaks with 1.5-5.5" gaps, wavy, so a painted
 * slab reads as textured oak rather than flat or grooved.
 */
export function paintGrainLines(w: number, h: number): Array<Array<[number, number]>> {
  const count = Math.floor(w / PAINT_GRAIN_SPACING_IN);
  const out: Array<Array<[number, number]>> = [];
  for (let i = 0; i < count; i += 1) {
    const gx = ((i + 0.5) * w) / count + (hash01(i + 500) - 0.5) * 0.5;
    if (gx <= 0.3 || gx >= w - 0.3) continue;
    let y = hash01(i * 7 + 1) * 6;
    for (let k = 0; y < h; k += 1) {
      const seed = i * 31 + k * 2;
      const end = Math.min(h, y + 3 + hash01(seed) * 8);
      const points: Array<[number, number]> = [];
      for (let gy = y; ; gy = Math.min(end, gy + 1)) {
        points.push([gx + 0.2 * Math.sin(gy / 2.6 + i * 1.3) + 0.3 * Math.sin(gy / 11 + i), gy]);
        if (gy >= end) break;
      }
      out.push(points);
      y = end + 1.5 + hash01(seed + 1) * 4;
    }
  }
  return out;
}

/** A painted woodgrain fiberglass part: its oak grain showing through the paint. */
function PaintGrain({ ox, oy, w, h, slabColour }: { ox: number; oy: number; w: number; h: number; slabColour: string }) {
  const stroke = shade(slabColour, brightness(slabColour) < 0.35 ? PAINT_GRAIN_SHADE_DARK : PAINT_GRAIN_SHADE_LIGHT);
  return (
    <g fill="none" stroke={stroke} strokeWidth={PAINT_GRAIN_STROKE_IN} strokeLinecap="round">
      {paintGrainLines(w, h).map((points, i) => <polyline key={i} points={points.map(([x, y]) => `${ox + x},${oy + y}`).join(" ")} />)}
    </g>
  );
}

/**
 * A brushed stainless inlay strip set into the slab (stainless() in estimate_documents.py's _draw_face):
 * a soft shadow under it, a darker edge, the brushed body, a bright line toward the light (top or left)
 * and a duller one on the far side, ends rounded.
 */
export const INLAY_LAYERS: Array<{ colour: string; opacity: number; width: number; offset: number }> = [
  { colour: "#000000", opacity: 0.2, width: INLAY_IN + 0.1, offset: 0.14 },
  { colour: "#6b7280", opacity: 1, width: INLAY_IN + 0.12, offset: 0 },
  { colour: "#c3c8ce", opacity: 1, width: INLAY_IN, offset: 0 },
  { colour: "#8b929a", opacity: 1, width: INLAY_IN * 0.18, offset: INLAY_IN * 0.3 },
  { colour: "#f8fafc", opacity: 1, width: INLAY_IN * 0.38, offset: -INLAY_IN * 0.16 },
];

function StainlessInlay({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  const across = Math.abs(y2 - y1) < Math.abs(x2 - x1);
  return (
    <g strokeLinecap="round">
      {INLAY_LAYERS.map(({ colour, opacity, width, offset }, i) => {
        const [dx, dy] = across ? [0, offset] : [offset, 0];
        return <line key={i} x1={x1 + dx} y1={y1 + dy} x2={x2 + dx} y2={y2 + dy} stroke={colour} strokeOpacity={opacity} strokeWidth={width} />;
      })}
    </g>
  );
}

export type DoorDrawingProps = {
  doors: number;
  sidelites: number;
  transom: boolean;
  width: number;
  heightIn: number;
  model?: string;
  /** The slab's face from lib/doorFaces.ts (doorFace(...).elements); without it the drawing guesses generic panels from the model name. */
  face?: FaceElement[] | null;
  doorGlass?: GlassSpec;
  sideliteGlass?: Array<GlassSpec | null>;
  transomGlass?: string;
  slabColour: string;
  frameColour: string;
  lock?: "double_bore" | "multipoint" | "pull_bar";
  /** Pull bar length in inches; drawn to scale when the lock is a pull bar. */
  pullBarIn?: number;
  /** Each sidelite's width in inches (default 14"). */
  sideliteWidth?: number;
  /** The transom glass height in inches (default 14"). */
  transomHeight?: number;
  size?: number;
  showDimensions?: boolean;
  heightLabel?: string;
  /** Sidelite width and transom height to label (only sizes the rep set; an assumed size gets no dimension line). */
  sideliteLabelIn?: number | null;
  transomLabelIn?: number | null;
  /** Each sidelite's own panels (sidelite_face / sideliteFace()); absent on snapshots priced before them. */
  sideliteFaces?: Array<FaceElement[] | null>;
  /** Stained finishes: draw a wood grain. */
  grain?: boolean;
  /** A painted (or white) woodgrain fiberglass skin: its oak grain drawn showing through the paint. */
  paintGrain?: boolean;
  /** A Palma standard stain on the slab (and sidelites), drawn with its swatch photo instead of grain lines. */
  stain?: string | null;
  /** The frame's Palma stain when it is stained. */
  frameStain?: string | null;
  /** Hinges seen from outside; a double door's active (everyday) leaf is on that side. Default left. */
  hingeSide?: "left" | "right";
  /**
   * Seen from inside the house: everything left-right reversed, the hinges showing (our entry doors swing in)
   * and the inside of the lock (a thumb turn instead of the key). Pass the inside colours as slabColour,
   * stain, frameColour and frameStain; there is no brickmould inside.
   */
  inside?: boolean;
  /**
   * Crop to the outside of the frame and stretch to fill the box exactly: for laying the door into a photo's
   * opening, where it must cover the door that is there (the website builder's `fit`). No brickmould or labels.
   */
  fit?: boolean;
  /**
   * Draw the door as part of a photo (the website builder's `inPhoto`): clear glass reflects the photo's own street
   * instead of a drawn sky, panes sit back in shadow, grooves are shadows and a pull bar's shadow falls beside it.
   */
  photo?: DoorPhoto;
  /** The glass layout saved with a drawing (geometry.glass_layout); without it, worked out from `face`. */
  glassLayout?: GlassLayout;
};

/** 10.5 -> 10-1/2" (as the custom door estimates and the PDF's _inch_label write sizes). */
function inchLabel(value: number): string {
  return `${fmtInches(value).replace(" ", "-")}"`;
}

/** The outside of the frame, inches (what `fit` stretches to its box): for sizing a photo's opening to the door. */
export function drawingFrameSize({ doors, sidelites, transom, width, heightIn, sideliteWidth, transomHeight }: Pick<DoorDrawingProps, "doors" | "sidelites" | "transom" | "width" | "heightIn" | "sideliteWidth" | "transomHeight">): { width: number; height: number } {
  const frame = 2;
  const mull = 1.5;
  const sideW = sideliteWidth && sideliteWidth > 0 ? sideliteWidth : 14;
  const transomH = transom ? (transomHeight && transomHeight > 0 ? transomHeight : 14) : 0;
  return {
    width: doors * width + sidelites * sideW + sidelites * mull + frame * 2,
    height: heightIn + transomH + (transom ? mull : 0) + frame + 1.5,
  };
}

export default function DoorDrawing({ doors, sidelites, transom, width, heightIn, model = "", face, doorGlass, sideliteGlass = [], transomGlass, slabColour, frameColour, lock, pullBarIn, sideliteWidth, transomHeight, size = 360, showDimensions = true, heightLabel, sideliteLabelIn, transomLabelIn, sideliteFaces, grain = false, paintGrain = false, stain, frameStain, hingeSide = "left", inside = false, fit = false, photo, glassLayout: savedLayout }: DoorDrawingProps) {
  const frame = 2;
  const mull = 1.5;
  const sideW = sideliteWidth && sideliteWidth > 0 ? sideliteWidth : 14;
  const transomH = transom ? (transomHeight && transomHeight > 0 ? transomHeight : 14) : 0;
  const leftSidelites = sidelites === 2 ? 1 : sidelites;
  const rightSidelites = sidelites === 2 ? 1 : 0;
  const innerW = doors * width + sidelites * sideW + sidelites * mull;
  const totalW = innerW + frame * 2;
  const totalH = heightIn + transomH + (transom ? mull : 0) + frame + 1.5;
  const pad = showDimensions ? 9 : 2;
  // Several drawings share a page (model cards, estimates): keep gradient ids unique.
  const id = `door${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const scale = size / Math.max(totalW + pad * 2, totalH + pad * 2);
  const doorTop = frame + transomH + (transom ? mull : 0);
  const trim = shade(frameColour, -25);
  const slabWood = stainSwatchUrl(stain);
  const frameWood = stainSwatchUrl(frameStain);
  const slabFill = slabWood ? `url(#${id}-wood)` : slabColour;
  const frameFill = frameWood ? `url(#${id}-fwood)` : frameColour;
  const soft = { stroke: "#000", strokeOpacity: 0.35, strokeWidth: 0.3 };
  // A double's active leaf: the left one when its hinges are on the left (seen from outside).
  const activeLeaf = doors === 2 && hingeSide === "right" ? 1 : 0;
  // Seen from inside, x runs the other way: the drawing is mirrored and the labels follow it.
  const seenX = (x: number) => (inside ? totalW - x : x);

  const parts: Array<{ kind: "sidelite" | "door"; x: number; w: number; index: number }> = [];
  let cursor = frame;
  for (let i = 0; i < leftSidelites; i += 1) {
    parts.push({ kind: "sidelite", x: cursor, w: sideW, index: i });
    cursor += sideW + mull;
  }
  for (let i = 0; i < doors; i += 1) {
    parts.push({ kind: "door", x: cursor, w: width, index: i });
    cursor += width;
  }
  for (let i = 0; i < rightSidelites; i += 1) {
    cursor += mull;
    parts.push({ kind: "sidelite", x: cursor, w: sideW, index: leftSidelites + i });
    cursor += sideW;
  }

  return (
    <svg viewBox={fit ? `0 0 ${totalW} ${totalH}` : `${-pad} ${-pad} ${totalW + pad * 2} ${totalH + pad * 2}`} width={fit ? "100%" : (totalW + pad * 2) * scale} height={fit ? "100%" : (totalH + pad * 2) * scale}
      preserveAspectRatio={fit ? "none" : undefined} role="img" aria-label="Door elevation">
      <GlassFill id={id} family={doorGlass?.family} />
      <GlassFill id={`${id}-s`} family={sideliteGlass.find(Boolean)?.family} />
      <GlassFill id={`${id}-t`} family={transomGlass?.includes("decorative") || transomGlass?.includes("wrought") ? "decorative" : transomGlass?.includes("sandblast") ? "sandblast" : transomGlass?.includes("grill") || transomGlass?.includes("sdl") ? "grills" : "clear"} />
      <defs>
        {/* Light from the left, a little darker to the right (as competitor renders); frame bars and the pull bar rounded like posts. */}
        <linearGradient id={`${id}-shade`} x1={inside ? "1" : "0"} y1="0" x2={inside ? "0" : "1"} y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity={0.16} /><stop offset="0.45" stopColor="#fff" stopOpacity={0} /><stop offset="0.45" stopColor="#000" stopOpacity={0} /><stop offset="1" stopColor="#000" stopOpacity={0.18} />
        </linearGradient>
        {(["bar", "barh"] as const).map((name) => (
          <linearGradient key={name} id={`${id}-${name}`} x1="0" y1="0" x2={name === "bar" ? "1" : "0"} y2={name === "bar" ? "0" : "1"}>
            <stop offset="0" stopColor="#000" stopOpacity={0.4} /><stop offset="0.45" stopColor="#fff" stopOpacity={0.25} /><stop offset="1" stopColor="#000" stopOpacity={0.45} />
          </linearGradient>
        ))}
        <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" /><stop offset="0.35" stopColor="#2e2e2e" /><stop offset="0.55" stopColor="#121212" /><stop offset="1" stopColor="#000" />
        </linearGradient>
        <linearGradient id={`${id}-sill`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a3a3a" /><stop offset="1" stopColor="#050505" /></linearGradient>
        {/* Palma's stain photos, grain up the door, the same density on every part. */}
        {([["wood", slabWood], ["fwood", frameWood]] as const).map(([name, url]) => url ? (
          <pattern key={name} id={`${id}-${name}`} patternUnits="userSpaceOnUse" x={0} y={-1.5} width={STAIN_TILE_IN * 2} height={totalH + 3}>
            <image href={url} x={0} y={0} width={STAIN_TILE_IN} height={totalH + 3} preserveAspectRatio="none" />
            <image href={url} x={0} y={0} width={STAIN_TILE_IN} height={totalH + 3} preserveAspectRatio="none" transform={`translate(${STAIN_TILE_IN * 2} 0) scale(-1 1)`} />
          </pattern>
        ) : null)}
      </defs>
      <g transform={inside ? `translate(${totalW} 0) scale(-1 1)` : undefined}>
      {/* Brickmould (outside only) + frame */}
      {inside ? null : <rect x={-1.5} y={-1.5} width={totalW + 3} height={totalH + 1.5} rx={0.6} fill={trim} />}
      {frameWood && !inside ? <rect x={-1.5} y={-1.5} width={totalW + 3} height={totalH + 1.5} rx={0.6} fill={frameFill} opacity={0.75} /> : null}
      <rect x={0} y={0} width={totalW} height={totalH} fill={frameFill} {...soft} />
      <rect x={0} y={0} width={totalW} height={totalH} fill={`url(#${id}-shade)`} />
      {transom ? (
        <g>
          <rect x={frame} y={frame} width={innerW} height={transomH} fill={shade(frameColour, -10)} />
          <LiteShape lite={{ x: frame + 2, y: frame + 2, w: innerW - 4, h: transomH - 4, shape: "rect" }} id={`${id}-t`} family={!transomGlass || transomGlass.includes("sandblast") ? "sandblast" : transomGlass.includes("decorative") || transomGlass.includes("wrought") ? "decorative" : transomGlass.includes("grill") || transomGlass.includes("sdl") ? "grills" : "clear"} ox={0} oy={0} slabColour={frameColour} framed={false} photo={photo} />
        </g>
      ) : null}
      {parts.map((part) => {
        if (part.kind === "sidelite") {
          const glass = sideliteGlass[part.index];
          const lites = glass ? glassLites(glass.size, part.w, heightIn, true) : [];
          // Direct-set glass sits in the frame itself: the thin surround is the frame's finish.
          const direct = isDirectSet(glass?.size);
          return (
            <g key={`s${part.index}`}>
              <rect x={part.x} y={doorTop} width={part.w} height={heightIn} fill={direct ? frameFill : slabFill} {...soft} />
              {grain && !(direct ? frameWood : slabWood) ? <Grain ox={part.x} oy={doorTop} w={part.w} h={heightIn} slabColour={direct ? frameColour : slabColour} /> : null}
              {paintGrain && !grain && !direct && !slabWood ? <PaintGrain ox={part.x} oy={doorTop} w={part.w} h={heightIn} slabColour={slabColour} /> : null}
              {sideliteFaces?.[part.index] ? <FaceShapes elements={withoutGlass(sideliteFaces[part.index]!, lites, part.w, heightIn)} ox={part.x} oy={doorTop} slabW={part.w} slabH={heightIn} slabColour={slabColour} wood={!direct && Boolean(slabWood)} inPhoto={Boolean(photo)} /> : null}
              {lites.map((lite, i) => <LiteShape key={i} lite={lite} id={`${id}-s`} family={glass?.family} design={glass?.design} ox={part.x} oy={doorTop} slabColour={slabColour} framed={!direct} wood={Boolean(slabWood)} photo={photo} />)}
              {!lites.length && !sideliteFaces ? <rect x={part.x + 3} y={doorTop + 6} width={part.w - 6} height={heightIn - 12} fill="none" stroke={shade(slabColour, -30)} strokeWidth={0.5} /> : null}
            </g>
          );
        }
        const lites = doorGlass ? glassLites(doorGlass.size, part.w, heightIn, false, savedLayout ?? glassLayout(face, part.w, heightIn)) : [];
        const panels = face ? [] : panelRects(model, part.w, heightIn, lites);
        const hingeLeft = doors === 2 ? part.index === 0 : hingeSide !== "right";
        const handleX = hingeLeft ? part.x + part.w - 3.2 : part.x + 3.2;
        const dummy = doors === 2 && part.index !== activeLeaf;
        // A slab's design and glass are drawn as Palma shows them, with the handle on the right; a door hinged on the
        // right, and a double's right-hand door, are their mirror image, so a pair is symmetric about where the doors
        // meet (doorDrawing.js on the website). The grain, light and handle stay as they are.
        const mirror = hingeLeft ? undefined : `translate(${part.x * 2 + part.w} 0) scale(-1 1)`;
        return (
          <g key={`d${part.index}`}>
            <rect x={part.x} y={doorTop} width={part.w} height={heightIn} fill={slabFill} {...soft} />
            {grain && !slabWood ? <Grain ox={part.x} oy={doorTop} w={part.w} h={heightIn} slabColour={slabColour} /> : null}
            {paintGrain && !grain && !slabWood ? <PaintGrain ox={part.x} oy={doorTop} w={part.w} h={heightIn} slabColour={slabColour} /> : null}
            <g transform={mirror}>
              {panels.map((panel, i) => (
                <g key={i}>
                  <rect x={part.x + panel.x} y={doorTop + panel.y} width={panel.w} height={panel.h} {...tint(slabColour, -12, Boolean(slabWood))} rx={0.5} />
                  <rect x={part.x + panel.x + 1.2} y={doorTop + panel.y + 1.2} width={panel.w - 2.4} height={panel.h - 2.4} {...tint(slabColour, 8, Boolean(slabWood))} rx={0.4} />
                </g>
              ))}
              {face ? <FaceShapes elements={withoutGlass(face, lites, part.w, heightIn)} ox={part.x} oy={doorTop} slabW={part.w} slabH={heightIn} slabColour={slabColour} wood={Boolean(slabWood)} inPhoto={Boolean(photo)} /> : null}
              {lites.map((lite, i) => <LiteShape key={i} lite={lite} id={id} family={doorGlass?.family} design={doorGlass?.design} ox={part.x} oy={doorTop} slabColour={slabColour} wood={Boolean(slabWood)} photo={photo} />)}
            </g>
            <rect x={part.x} y={doorTop} width={part.w} height={heightIn} fill={`url(#${id}-shade)`} />
            {/* Hinges only from inside: our entry doors swing in, so the outside view never shows them. */}
            {inside ? [7, (heightIn - 4) / 2, heightIn - 15].map((fromTop) => (
              <rect key={fromTop} x={hingeLeft ? part.x - 0.4 : part.x + part.w - 0.4} y={doorTop + fromTop} width={0.8} height={4} rx={0.2} fill={`url(#${id}-metal)`} stroke="#000" strokeOpacity={0.3} strokeWidth={0.1} />
            )) : null}
            {lock === "pull_bar" && pullBarIn ? (
              // To scale on the latch side, centred near handle height; a double's inactive leaf carries the dummy bar.
              // Palma's pull bars are "H" type, a bar on both sides; from inside the lock adds a thumb turn beside it.
              <g>
                <PullBar x={handleX} top={doorTop + pullBarTop(pullBarIn, heightIn)} length={Math.min(pullBarIn, heightIn - 8)} id={id} inPhoto={Boolean(photo)} />
                {inside && !dummy ? <ThumbTurn x={hingeLeft ? handleX - 3 : handleX + 3} y={doorTop + heightIn - HANDLE_PLATE[2] + 2} id={id} /> : null}
              </g>
            ) : lock === "multipoint" || lock === "pull_bar" ? (
              // A double's inactive leaf carries the dummy handle, drawn like the active one (no key).
              <HandleSet x={handleX} floor={doorTop + heightIn} leverLeft={hingeLeft} keyed={!dummy} inside={inside} id={id} />
            ) : (
              // Double-bore prep: a knob and a deadbolt above it (hardware by others).
              <g>
                {[[HANDLE_FLOOR_IN - 2.5, 1.2], ...(dummy ? [] : [[HANDLE_FLOOR_IN + 3, 0.8]])].map(([above, r]) => (
                  <g key={above}>
                    <circle cx={handleX - 0.25} cy={doorTop + heightIn - above + 0.3} r={r} fill="#000" fillOpacity={0.3} />
                    <circle cx={handleX} cy={doorTop + heightIn - above} r={r} fill={`url(#${id}-metal)`} stroke="#d9d9d9" strokeOpacity={0.55} strokeWidth={0.12} />
                    {/* From inside, the deadbolt turns by hand. */}
                    {inside && r < 1 ? <rect x={handleX - 0.18} y={doorTop + heightIn - above - 0.6} width={0.36} height={1.2} rx={0.15} fill="#d9d9d9" /> : null}
                  </g>
                ))}
              </g>
            )}
            {doors === 2 && part.index === 1 ? (
              // The astragal: a strip in the door's own colour or stain over the gap where the two doors meet.
              <g>
                <rect x={part.x - ASTRAGAL_IN / 2} y={doorTop} width={ASTRAGAL_IN} height={heightIn} fill={slabFill} stroke="#000" strokeOpacity={0.45} strokeWidth={0.15} />
                <rect x={part.x - ASTRAGAL_IN / 2} y={doorTop} width={ASTRAGAL_IN} height={heightIn} fill={`url(#${id}-bar)`} />
              </g>
            ) : null}
          </g>
        );
      })}
      {/* Jambs, head and mullions shaded like rounded posts. */}
      <g>
        <rect x={0} y={0} width={frame} height={doorTop + heightIn} fill={`url(#${id}-bar)`} />
        <rect x={totalW - frame} y={0} width={frame} height={doorTop + heightIn} fill={`url(#${id}-bar)`} />
        <rect x={0} y={0} width={totalW} height={frame} fill={`url(#${id}-barh)`} />
        {transom ? <rect x={frame} y={frame + transomH} width={innerW} height={mull} fill={`url(#${id}-barh)`} /> : null}
        {mullions(parts).map((x) => <rect key={x} x={x} y={doorTop} width={mull} height={heightIn} fill={`url(#${id}-bar)`} />)}
      </g>
      {/* Sill */}
      <rect x={-1} y={doorTop + heightIn} width={totalW + 2} height={1.5} fill={`url(#${id}-sill)`} />
      </g>
      {showDimensions && !fit ? (
        // Each slab's (and a set sidelite's) width underneath, the door (and a set transom's) height up the left: as _with_dimensions() in services/estimate_documents.py.
        // About 10px whatever the size (a small estimate drawing would otherwise print 6px labels); 3.4" at the builder's size.
        <g fontSize={Math.min(5.5, Math.max(3.4, 10 / scale))} fill="#475569" fontFamily="ui-sans-serif, system-ui" textAnchor="middle">
          {parts.map((part) => (part.kind === "door" || sideliteLabelIn ? (
            <g key={`dim-${part.kind}-${part.index}`}>
              <DimensionLine from={Math.min(seenX(part.x), seenX(part.x + part.w))} to={Math.max(seenX(part.x), seenX(part.x + part.w))} at={totalH + 3.4} horizontal />
              <text x={seenX(part.x + part.w / 2)} y={totalH + 7.8}>{part.kind === "door" ? inchLabel(width) : inchLabel(sideliteLabelIn!)}</text>
            </g>
          ) : null))}
          <DimensionLine from={doorTop} to={doorTop + heightIn} at={-3} />
          <text x={-5} y={doorTop + heightIn / 2} transform={`rotate(-90 ${-5} ${doorTop + heightIn / 2})`}>{heightLabel || inchLabel(heightIn)}</text>
          {transom && transomLabelIn ? (
            <>
              <DimensionLine from={frame} to={frame + transomH} at={-3} />
              <text x={-5} y={frame + transomH / 2} transform={`rotate(-90 ${-5} ${frame + transomH / 2})`}>{inchLabel(transomLabelIn)}</text>
            </>
          ) : null}
        </g>
      ) : null}
    </svg>
  );
}

/**
 * A slab face (lib/doorFaces.ts) in slab inches: raised panels (bevel + field),
 * flat Shaker panels, planks, grooves (recess + highlight), stainless inlays and
 * slots. Edges are lighter than a dark slab and darker than a light one so a
 * black door still shows its design. Mirrors _draw_face() in services/estimate_documents.py.
 */
/** A square raised panel's four bevel faces (top, left, bottom, right) in slab inches, with their tone index. */
function bevelQuads(outer: FacePanel, inner: FacePanel, slabW: number, slabH: number): Array<[Array<[number, number]>, number]> {
  const [ox, oy, ow, oh] = [outer.x * slabW, outer.y * slabH, outer.w * slabW, outer.h * slabH];
  const [ix, iy, iw, ih] = [inner.x * slabW, inner.y * slabH, inner.w * slabW, inner.h * slabH];
  return [
    [[[ox, oy], [ox + ow, oy], [ix + iw, iy], [ix, iy]], 0],
    [[[ox, oy], [ix, iy], [ix, iy + ih], [ox, oy + oh]], 1],
    [[[ox, oy + oh], [ix, iy + ih], [ix + iw, iy + ih], [ox + ow, oy + oh]], 2],
    [[[ox + ow, oy], [ox + ow, oy + oh], [ix + iw, iy + ih], [ix + iw, iy]], 3],
  ];
}

/**
 * A part lighter or darker than the slab by `amount` per channel. On a stained slab (`wood`) it is a
 * see-through white or black over the stain photo, so the grain shows through panels and bevels instead
 * of a flat colour; the strength matches what `shade()` does to the stain's average colour
 * (tint() in estimate_documents.py).
 */
export function tint(slabColour: string, amount: number, wood: boolean): { fill: string; fillOpacity?: number } {
  if (!wood) return { fill: shade(slabColour, amount) };
  if (amount === 0) return { fill: "none" };
  const level = brightness(slabColour) * 255;
  const opacity = amount > 0 ? amount / Math.max(255 - level, 40) : -amount / Math.max(level, 40);
  return { fill: amount > 0 ? "#fff" : "#000", fillOpacity: Math.round(Math.min(opacity, 0.85) * 1000) / 1000 };
}

export function FaceShapes({ elements, ox, oy, slabW, slabH, slabColour, wood = false, inPhoto = false }: { elements: FaceElement[]; ox: number; oy: number; slabW: number; slabH: number; slabColour: string; wood?: boolean; inPhoto?: boolean }) {
  const dark = brightness(slabColour) < 0.35;
  const edge = shade(slabColour, dark ? 45 : -45);
  const bevel = tint(slabColour, dark ? 18 : -14, wood);
  const recess = tint(slabColour, dark ? 8 : -6, wood);
  const ink = tint(slabColour, dark ? 55 : -55, wood);
  const inkLine = shade(slabColour, dark ? 55 : -55);
  const field = tint(slabColour, 0, wood);
  const shine = shade(slabColour, dark ? 22 : 30);
  // Over a stain photo, edges and grooves are see-through dark (or light, on a dark stain) lines, as the
  // website's door builder draws them: a colour worked out from the stain's average read as an orange line.
  const line = (solid: string, light: number, deep: number) => (wood ? { stroke: dark ? "#fff" : "#000", strokeOpacity: dark ? light : deep } : { stroke: solid });
  const edgeLine = line(edge, 0.32, 0.45);
  const shineLine = wood ? { stroke: "#fff", strokeOpacity: 0.18 } : { stroke: shine };
  // On a photo a groove is a shadow with a faint lit edge whatever the colour, as on a real door. A shadow hardly
  // shows on black: its lit edge does.
  const grooveLine = inPhoto ? { stroke: "#000", strokeOpacity: 0.55 } : line(inkLine, 0.32, 0.45);
  const plankLine = inPhoto ? grooveLine : edgeLine;
  const grooveShine = inPhoto ? { stroke: "#fff", strokeOpacity: brightness(slabColour) < 0.25 ? 0.42 : 0.2 } : shineLine;
  const points = (outline: Array<[number, number]>) => outline.map(([x, y]) => `${ox + x},${oy + y}`).join(" ");
  return (
    <g>
      {elements.map((element, i) => {
        if (element.t === "p") {
          const raised = element.s !== "shaker";
          const square = (element.top ?? "square") === "square";
          const inner = insetPanel(element, raised ? 1.4 : 0.6, slabW, slabH);
          const bottom = oy + (inner.y + inner.h) * slabH;
          return (
            <g key={i}>
              {raised && square ? (
                // The bevel lit from the top left: light top and left faces, shaded bottom and right (as _draw_face()).
                <>
                  {bevelQuads(element, inner, slabW, slabH).map(([quad, tone], q) => (
                    <polygon key={q} points={quad.map(([x, y]) => `${ox + x},${oy + y}`).join(" ")} {...tint(slabColour, dark ? [42, 26, -6, 2][tone] : [24, 10, -42, -26][tone], wood)} />
                  ))}
                  <polygon points={points(panelOutline(element, slabW, slabH))} fill="none" {...edgeLine} strokeWidth={0.2} />
                  <polygon points={points(panelOutline(inner, slabW, slabH))} {...tint(slabColour, dark ? 4 : 6, wood)} {...edgeLine} strokeWidth={0.1} />
                </>
              ) : raised ? (
                <>
                  <polygon points={points(panelOutline(element, slabW, slabH))} {...bevel} {...edgeLine} strokeWidth={0.25} />
                  <polygon points={points(panelOutline(inner, slabW, slabH))} {...field} {...edgeLine} strokeWidth={0.12} />
                </>
              ) : (
                <>
                  <polygon points={points(panelOutline(element, slabW, slabH))} {...field} {...edgeLine} strokeWidth={0.3} />
                  <polygon points={points(panelOutline(inner, slabW, slabH))} {...recess} />
                  {square ? (() => {
                    // A recessed field: shadow under the top and left edges, light on the bottom and right.
                    const ix = ox + inner.x * slabW, iy = oy + inner.y * slabH, iw = inner.w * slabW, ih = inner.h * slabH;
                    const dim = wood ? { stroke: "#000", strokeOpacity: 0.3 } : { stroke: shade(slabColour, dark ? -4 : -34) };
                    const glow = wood ? { stroke: "#fff", strokeOpacity: 0.16 } : { stroke: shade(slabColour, dark ? 30 : 18) };
                    return (
                      <>
                        <line x1={ix} y1={iy + 0.2} x2={ix + iw} y2={iy + 0.2} {...dim} strokeWidth={0.4} />
                        <line x1={ix + 0.2} y1={iy} x2={ix + 0.2} y2={iy + ih} {...dim} strokeWidth={0.4} />
                        <line x1={ix} y1={iy + ih - 0.15} x2={ix + iw} y2={iy + ih - 0.15} {...glow} strokeWidth={0.3} />
                        <line x1={ix + iw - 0.15} y1={iy} x2={ix + iw - 0.15} y2={iy + ih} {...glow} strokeWidth={0.3} />
                      </>
                    );
                  })() : null}
                </>
              )}
              {(element.planks ?? []).map((x) => {
                const top = oy + panelTop(inner, x) * slabH;
                return (
                  <g key={x}>
                    <line x1={ox + x * slabW} y1={top} x2={ox + x * slabW} y2={bottom} {...plankLine} strokeWidth={0.25} />
                    <line x1={ox + x * slabW + 0.3} y1={top} x2={ox + x * slabW + 0.3} y2={bottom} {...grooveShine} strokeWidth={0.12} />
                  </g>
                );
              })}
            </g>
          );
        }
        if (element.t === "slot") {
          return <rect key={i} x={ox + element.x * slabW} y={oy + element.y * slabH - SLOT_IN / 2} width={element.w * slabW} height={SLOT_IN} rx={SLOT_IN / 2} {...ink} {...edgeLine} strokeWidth={0.1} />;
        }
        const x1 = ox + element.x1 * slabW, x2 = ox + element.x2 * slabW;
        const y1 = oy + element.y1 * slabH, y2 = oy + element.y2 * slabH;
        if (element.t === "i") return <StainlessInlay key={i} x1={x1} y1={y1} x2={x2} y2={y2} />;
        if (element.taper) {
          const [thick, thin] = TAPER_IN;
          return <polygon key={i} points={`${x1},${y1 - thick / 2} ${x2},${y2 - thin / 2} ${x2},${y2 + thin / 2} ${x1},${y1 + thick / 2}`} {...ink} />;
        }
        const across = Math.abs(y2 - y1) < Math.abs(x2 - x1);
        return (
          <g key={i}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} {...grooveLine} strokeWidth={GROOVE_IN} />
            <line x1={x1 + (across ? 0 : 0.45)} y1={y1 + (across ? 0.45 : 0)} x2={x2 + (across ? 0 : 0.45)} y2={y2 + (across ? 0.45 : 0)} {...grooveShine} strokeWidth={0.15} />
          </g>
        );
      })}
    </g>
  );
}

/** Top of a pull bar, inches below the slab top: centred ~42" off the floor, kept 4" inside the slab. */
export function pullBarTop(length: number, slabHeight: number) {
  const bar = Math.min(length, slabHeight - 8);
  let centre = Math.max(42, bar / 2 + 6);
  if (centre + bar / 2 > slabHeight - 4) centre = slabHeight - 4 - bar / 2;
  return slabHeight - (centre + bar / 2);
}

/** Pull bar width, inches: drawn a little wider than the real 1-1/4" bar so it reads on a dark stain (PULL_BAR_IN in estimate_documents.py). */
/** The astragal between a double's doors, a little wider than the real strip so it reads (estimate_documents.py). */
const ASTRAGAL_IN = 1.4;
const PULL_BAR_IN = 1.6;

/** A metal pull bar with a soft shadow on the slab, its two stand-offs and a light edge (as the PDF). */
function PullBar({ x, top, length, id, inPhoto = false }: { x: number; top: number; length: number; id: string; inPhoto?: boolean }) {
  if (inPhoto) {
    // On a photo, as the website: a square bar standing off the door on two posts, its shadow falling beside it.
    const bar = 1.5, off = 1.1;
    return (
      <g>
        <rect x={x - bar / 2 - off} y={top + off} width={bar} height={length} rx={bar / 5} fill="#000" fillOpacity={0.16} />
        <rect x={x - bar * 0.35 - off} y={top + off} width={bar * 0.7} height={length} rx={bar / 5} fill="#000" fillOpacity={0.22} />
        {[top + 4, top + length - 5].map((y) => <rect key={y} x={x - bar / 2 - off * 0.8} y={y} width={bar} height={1} fill="#0c0c0d" />)}
        <rect x={x - bar / 2} y={top} width={bar} height={length} rx={bar / 8} fill={`url(#${id}-metal)`} />
        <rect x={x + bar * 0.28} y={top} width={bar * 0.16} height={length} fill="#fff" fillOpacity={0.2} />
      </g>
    );
  }
  const w = PULL_BAR_IN;
  return (
    <g>
      <rect x={x - w / 2 - 0.5} y={top + 0.4} width={w} height={length} rx={w / 2} fill="#000" fillOpacity={0.35} />
      {[top + 2.2, top + length - 3.2].map((y) => <rect key={y} x={x - w / 2 - 0.9} y={y} width={0.9} height={1} fill="#3a3a3a" stroke="#cfcfcf" strokeOpacity={0.6} strokeWidth={0.12} />)}
      <rect x={x - w / 2} y={top} width={w} height={length} rx={w / 2} fill={`url(#${id}-metal)`} stroke="#d9d9d9" strokeOpacity={0.55} strokeWidth={0.12} />
      <line x1={x - w * 0.12} y1={top + 0.8} x2={x - w * 0.12} y2={top + length - 0.8} stroke="#fff" strokeOpacity={0.35} strokeWidth={0.15} />
    </g>
  );
}

/** Lever height off the floor, inches (HANDLE_FLOOR_IN in estimate_documents.py, the website's door builder). */
const HANDLE_FLOOR_IN = 37.2;
/** A multipoint handle set's plate, inches: 1.6" wide, 11" tall, its top 44" off the floor. */
const HANDLE_PLATE: [number, number, number] = [1.6, 11, 44];

/**
 * A handle set as the website's door builder draws it: a metal plate with a soft shadow and a light edge
 * (so it shows on a dark door), the lever pointing toward the hinges, and the key cylinder above it.
 */
function HandleSet({ x, floor, leverLeft, keyed, id, inside = false }: { x: number; floor: number; leverLeft: boolean; keyed: boolean; id: string; inside?: boolean }) {
  const [pw, ph, topAbove] = HANDLE_PLATE;
  const top = floor - topAbove;
  const leverY = floor - HANDLE_FLOOR_IN - 0.5;
  return (
    <g>
      <rect x={x - pw / 2 - 0.35} y={top + 0.35} width={pw} height={ph} rx={pw / 3} fill="#000" fillOpacity={0.3} />
      <rect x={x - pw / 2} y={top} width={pw} height={ph} rx={pw / 3} fill={`url(#${id}-metal)`} stroke="#d9d9d9" strokeOpacity={0.5} strokeWidth={0.12} />
      <rect x={leverLeft ? x - 4.4 : x - 0.2} y={leverY} width={4.6} height={1} rx={0.5} fill="#111" stroke="#d9d9d9" strokeOpacity={0.5} strokeWidth={0.1} />
      {keyed && !inside ? <circle cx={x} cy={top + ph * 0.25} r={0.42} fill="#d9d9d9" fillOpacity={0.8} /> : null}
      {keyed && inside ? <ThumbTurn x={x} y={top + ph * 0.25} id={id} /> : null}
    </g>
  );
}

/** The inside of a lock: a thumb turn (a round rose with a small upright bar). */
function ThumbTurn({ x, y, id }: { x: number; y: number; id: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={0.75} fill={`url(#${id}-metal)`} stroke="#d9d9d9" strokeOpacity={0.6} strokeWidth={0.1} />
      <rect x={x - 0.22} y={y - 0.9} width={0.44} height={1.8} rx={0.2} fill="#cfd4d8" />
    </g>
  );
}

/** Left edge of each mullion: between a sidelite and the door next to it. */
function mullions(parts: Array<{ kind: "sidelite" | "door"; x: number; w: number }>) {
  const out: number[] = [];
  parts.forEach((part, i) => {
    const next = parts[i + 1];
    if (next && (part.kind === "sidelite" || next.kind === "sidelite")) out.push(part.x + part.w);
  });
  return out;
}

/** Draw a door from the geometry the server attaches to estimate openings. */
/** A dimension line with end ticks, in drawing inches; vertical lines run down the left at x = at. */
function DimensionLine({ from, to, at, horizontal = false }: { from: number; to: number; at: number; horizontal?: boolean }) {
  const [a, b, tick] = [from + 0.4, to - 0.4, 1.1];
  return horizontal ? (
    <g stroke="#94a3b8" strokeWidth={0.3}>
      <line x1={a} y1={at} x2={b} y2={at} /><line x1={a} y1={at - tick} x2={a} y2={at + tick} /><line x1={b} y1={at - tick} x2={b} y2={at + tick} />
    </g>
  ) : (
    <g stroke="#94a3b8" strokeWidth={0.3}>
      <line x1={at} y1={a} x2={at} y2={b} /><line x1={at - tick} y1={a} x2={at + tick} y2={a} /><line x1={at - tick} y1={b} x2={at + tick} y2={b} />
    </g>
  );
}

/** `dimensions` labels the slab width and height, and the sidelite width / transom height when the rep set them. */
export function DoorGeometryDrawing({ geometry, size = 110, title, dimensions = false }: { geometry: DoorDrawingGeometry; size?: number; title?: string; dimensions?: boolean }) {
  return (
    <span className="inline-block" title={title}>
      <DoorDrawing
        doors={geometry.doors}
        sidelites={geometry.sidelites}
        transom={geometry.transom}
        width={geometry.slab_width ?? geometry.width}
        heightIn={geometry.slab_height ?? geometry.height}
        heightLabel={geometry.height_label}
        model={geometry.model}
        face={geometry.face?.elements}
        doorGlass={geometry.door_glass || null}
        sideliteGlass={geometry.sidelite_glass || []}
        transomGlass={geometry.transom_glass || undefined}
        slabColour={geometry.slab_colour}
        frameColour={geometry.frame_colour}
        lock={geometry.lock || undefined}
        pullBarIn={geometry.pull_bar_in ?? undefined}
        sideliteWidth={geometry.sidelite_width ?? undefined}
        transomHeight={geometry.transom_height ?? undefined}
        size={size}
        showDimensions={dimensions}
        sideliteLabelIn={geometry.sidelite_width_in}
        transomLabelIn={geometry.transom_height_in}
        sideliteFaces={geometry.sidelite_faces ? geometry.sidelite_faces.map((face) => face?.elements ?? null) : undefined}
        grain={Boolean(geometry.grain)}
        paintGrain={Boolean(geometry.paint_grain)}
        stain={geometry.stain}
        frameStain={geometry.frame_stain}
        hingeSide={geometry.hinge_side === "right" ? "right" : "left"}
        // The saved face has the glass-covered panels removed: place the glass as the server did (older drawings: as before).
        glassLayout={geometry.glass_layout ?? {}}
      />
    </span>
  );
}
