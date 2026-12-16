// Types for the website's windowSections.js (copied by utils/sync_window_designer.py): the frames cut through.
import type { Design, FrameId, Panes } from "./windowOptions";

export type SectionPart = { m: string; pts: Array<[number, number]>; holes: Array<[number, number, number, number]> };
export type Section = { id: FrameId; depth: number; g: { panes: Array<[number, number]> }; floor: number; parts: SectionPart[]; marks: Array<[string, ...unknown[]]> };

export const MARKS: Record<string, [string, string]>;
export function sectionOf(id: FrameId, panes: Panes, kind?: Partial<Design>): Section & { g: { panes: Array<[number, number]> } };
export function glassText(frame: FrameId, panes: Panes): string;
/** The glass pulled apart, from outside to the room: [key, name, what it does]. */
export function layersOf(d: Design): Array<[string, string, string]>;
