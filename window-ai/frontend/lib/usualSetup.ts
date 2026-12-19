/**
 * Start a new window from the usual setup: the frame line, colours, glass and trim quoted most on
 * past estimates (services/usual_setup.py), instead of a plain white double-glass window that every
 * estimate then changes the same way.
 *
 * It only replaces a start nobody has touched: if any of these options already differs from the
 * plain start (a favourite, a handoff, a rep's pick), the draft is left alone.
 */
import type { UsualSetup } from "@/lib/api";

/** The options the usual setup sets, as the builder's draft and the measure sheet hold them. */
export type SetupOptions = {
  colour_ext: string;
  colour_int: string;
  loe180: boolean;
  i89: boolean;
  gas: string;
  triple: boolean;
  brickmould: boolean;
  wood_jamb: boolean;
  jamb_depth: string;
};

const KEYS: Array<keyof SetupOptions> = ["colour_ext", "colour_int", "loe180", "i89", "gas", "triple", "brickmould", "wood_jamb", "jamb_depth"];

export function setupOptions(usual: UsualSetup["setup"], gases?: readonly string[]): SetupOptions {
  const gas = usual.glazing.gas;
  return {
    colour_ext: usual.colour_ext,
    colour_int: usual.colour_int,
    loe180: usual.glazing.loe180,
    i89: usual.glazing.i89,
    // The measure sheet names argon-krypton "50/50"; both price as the same fill.
    gas: !gases || gases.includes(gas) ? gas : gas === "90/5" && gases.includes("50/50") ? "50/50" : "argon",
    triple: usual.glazing.triple,
    brickmould: usual.brickmould,
    wood_jamb: usual.wood_jamb,
    jamb_depth: usual.jamb_depth,
  };
}

/** True when none of the usual-setup options has moved from the plain start. */
export function untouched<T extends SetupOptions>(current: T, plain: T, extra: Array<keyof T> = []): boolean {
  return [...KEYS, ...extra].every((key) => current[key] === plain[key]);
}

/** The draft with the usual setup, or null when it should stay as it is. */
export function startFromUsual<T extends SetupOptions>(current: T, plain: T, usual: UsualSetup | null, opts: { gases?: readonly string[]; extra?: Partial<T> } = {}): T | null {
  if (!usual) return null;
  const extraKeys = Object.keys(opts.extra || {}) as Array<keyof T>;
  if (!untouched(current, plain, extraKeys)) return null;
  const next = { ...current, ...setupOptions(usual.setup, opts.gases), ...(opts.extra || {}) };
  return untouched(next, current, extraKeys) ? null : next;
}

/** One line on where the start came from; short leaves out the options (shown beside it). */
export function usualLine(usual: UsualSetup, { short = false } = {}): string {
  if (usual.fallback) return short ? "Started as the Good package: too few past estimates on file to read a usual setup yet." : `Starts as the Good package: ${usual.summary}. Too few past estimates on file to read a usual setup yet.`;
  const { windows, estimates } = usual.based_on;
  const from = `${windows} window${windows === 1 ? "" : "s"} on ${estimates} past estimate${estimates === 1 ? "" : "s"}`;
  return short ? `Started as your usual setup, read from ${from}.` : `Starts as your usual setup: ${usual.summary}. Read from ${from}.`;
}

/** The start in three parts, for a compact line: a headline, the setup, and where it came from (on hover). */
export function usualParts(usual: UsualSetup): { headline: string; summary: string; why: string } {
  const { windows, estimates } = usual.based_on;
  return usual.fallback
    ? { headline: "Started from the Good package", summary: usual.summary, why: "Too few past estimates on file to read a usual setup yet." }
    : { headline: "Started from your usual setup", summary: usual.summary, why: `Read from ${windows} window${windows === 1 ? "" : "s"} on ${estimates} past estimate${estimates === 1 ? "" : "s"}.` };
}
