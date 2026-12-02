/**
 * Decorative glass designs drawn as Trimlite's own picture of the design.
 *
 * The library is config/door_glass.json (the 17 designs the website's door builder shows);
 * doorGlass.data.json is its copy for the browser, and services/doors/pipeline.py:_glass_ref
 * puts the same key on estimate drawings. Pictures: public/door-glass/<key>.jpg.
 */
import data from "./doorGlass.data.json";

const DESIGNS = data.designs as Record<string, { name: string; group: string }>;
const BY_NAME = Object.fromEntries(Object.entries(DESIGNS).map(([key, item]) => [item.name.toLowerCase(), key]));

/** The picture key for a decorative design the rep picked ("Riverton" -> "riverton"), or undefined. */
export function glassDesignKey(name: string | null | undefined): string | undefined {
  return BY_NAME[String(name || "").trim().toLowerCase()];
}

/** The public URL of a design's picture, for a key from the library. */
export function glassDesignSrc(key: string | null | undefined): string | null {
  return key && Object.prototype.hasOwnProperty.call(DESIGNS, key) ? `/door-glass/${key}.jpg` : null;
}

/** Every design key, for tests. */
export const GLASS_DESIGN_KEYS = Object.keys(DESIGNS);
