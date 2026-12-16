// Types for the website's windowOptions.js (copied by utils/sync_window_designer.py): what its 3D window designer offers.

export type FrameId = "v83" | "v83h" | "v114" | "a60" | "a65";
export type VinylType = "picture" | "casement" | "twin" | "three" | "awning" | "over" | "slider" | "hung";
export type TypeId = VinylType | "fixed" | "tilt" | "pair" | "wings" | "wall";
export type Side = "left" | "right";
export type Panes = "double" | "triple";
export type Coat = "std" | "sun" | "warm";
export type Tint = "clear" | "grey" | "bronze";
export type Safety = "std" | "temp" | "lam";
export type Grille = "none" | "grid" | "prairie" | "bars";
export type Wall = "brick" | "stone" | "stucco" | "dark";

/** One window as the website's designer keeps it. Sizes are in inches. */
export type Design = {
  frame: FrameId; type: TypeId; w: number; h: number; out: string; in: string; panes: Panes; grille: Grille;
  side: Side; wall: Wall; coat: Coat; tint: Tint; safe: Safety;
};
export type Frame = {
  id: FrameId; kind: "vinyl" | "aluminium"; name: string; deep: string; depth: number; line: string; good: string[]; facts: string[];
};
export type WindowType = { id: TypeId; name: string; in: FrameId[]; w: number[]; h: number[]; start: [number, number]; side?: boolean; line: string };
export type Colour = { id: string; name: string; hex: string; kind: "vinyl" | "aluminium"; img?: string };
/** Percent of daylight, sun's heat and fading rays let in, winter heat lost against old glass, and °C beside it. */
export type GlassFigures = { light: number; sun: number; fade: number; lost: number; feels: number };
export type Part = { x0: number; x1: number; y0: number; y1: number; opens: "fixed" | "out" | "in" | "top" | "slide" | "hung"; hinge?: Side };

export const FRAMES: Frame[];
export const FACT_ROWS: string[];
export const TYPES: WindowType[];
export const COLOURS: Colour[];
export const PANES: Array<[Panes, string]>;
export const COATS: Array<[Coat, string]>;
export const TINTS: Array<[Tint, string]>;
export const SAFETY: Array<[Safety, string]>;
export const GRILLES: Array<[Grille, string]>;
export const SIDES: Array<[Side, string]>;
export const WALLS: Array<[Wall, string]>;
export const OLD_GLASS: GlassFigures;

export function frameOf(id: string): Frame;
export function frameName(frame: Frame): string;
export function groupFor(id: FrameId): FrameId[];
export function typeOf(id: string): WindowType;
export function typesFor(frame: FrameId): WindowType[];
export function colourOf(id: string): Colour;
export function coloursFor(d: Pick<Design, "frame" | "type">): Colour[];
export function insidesFor(d: Pick<Design, "frame" | "type" | "out">): Array<[string, string]>;
export function coatsFor(d: Pick<Design, "frame" | "panes">): Array<[Coat, string]>;
export function tintsFor(d: Pick<Design, "frame">): Array<[Tint, string]>;
export function safetyFor(d: Pick<Design, "frame">): Array<[Safety, string]>;
export function glassName(d: Design): string;
export function glassOf(d: Pick<Design, "frame" | "panes" | "coat" | "tint" | "safe">): GlassFigures;
export function samplesOf(d: Design): Array<{ key: string; name: string; light: number; tint: Tint }>;
export function sampleOn(d: Design): string;
export function ratingOf(d: Design): [number, number] | undefined;
export function startFor(material?: string): Design;
export function tidy(d: Design): Design;
export function withChange(d: Design, key: keyof Design, value: unknown): Design;
export function partsOf(d: Pick<Design, "type" | "w" | "h" | "side">): Part[];
export function nextMove(d: Design, state: number): [string, number] | null;
export function encode(d: Design): string;
export function decode(code: string): Design;
