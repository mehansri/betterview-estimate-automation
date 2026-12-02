/**
 * Photos and finishes of the multipoint handles, for showing customers the options.
 *
 * The library is config/door_handles.json (Palma's "2025 Entry Door Multi-Point Hardware"
 * sheet, palmadoor.com/brochures); doorHandles.data.json is its copy for the browser, and
 * services/doors/handles.py reads the same file for the estimate PDF. Each photo was taken
 * out of that sheet as-is, on white, square (config/door_handles, copied to public/door-handles).
 * Belcanto and Miami Small are priced in the book but not on the sheet, so they have no photo.
 *
 * Finishes are the sheet's. The price book's own finish list wins where it prints one
 * (Berlin, Roma, Berkeley rows): see handleFinishes.
 */
import data from "./doorHandles.data.json";

export type HandlePhoto = {
  key: string;
  /** The handle as the sheet names it ("Venice (45mm)"). */
  name: string;
  src: string;
  finishes: string[];
  /** Plate size the sheet prints under the photo. */
  plate?: string;
};

const PHOTOS = data.handles as Record<string, Omit<HandlePhoto, "key" | "src">>;

/**
 * The photo key for a handle model, as the pipeline names it or as a rep typed it.
 * Same rules as services/doors/handles.py:handle_photo_key (doorHandles.expected.json checks both).
 */
export function handlePhotoKey(model: string | null | undefined): string | null {
  const text = String(model || "").toLowerCase();
  if (!text.trim()) return null;
  const has = (word: string) => text.includes(word);
  const thirty = /\b30\b/.test(text.replace(/30mm/g, "30 mm"));
  if (has("berlin")) return has("grip") || has("thumb") ? "berlin-gripset" : "berlin-lever-handleset";
  if (has("roma")) return "roma";
  if (has("berkeley")) return "berkeley";
  if (has("capri")) return "capri";
  if (has("venice")) return thirty ? "venice-30" : "venice-45";
  if (has("torino")) return thirty ? "torino-30" : "torino-45";
  if (has("allegro")) return "allegro";
  if (has("verona")) return "verona";
  if (has("miliano")) return has("small") ? "miliano-small" : "miliano";
  if (has("tuscana") || has("tuskana")) return "tuscana-small";
  if (has("ribbon")) return "ribbon";
  if (has("country")) return "country";
  if (has("miami") && !has("small")) {
    if (has("693")) return "miami-693-large";
    if (has("910")) return "miami-910-large";
    if (has("round")) return "miami-round-large";
  }
  return null;
}

/** The public URL of a handle photo, for a key from the library (what the estimate's door lines carry). */
export function handlePhotoSrc(key: string | null | undefined): string | null {
  return key && Object.prototype.hasOwnProperty.call(PHOTOS, key) ? `/door-handles/${key}.jpg` : null;
}

export function handlePhoto(model: string | null | undefined): HandlePhoto | null {
  const key = handlePhotoKey(model);
  return key ? { key, src: `/door-handles/${key}.jpg`, ...PHOTOS[key] } : null;
}

/** Finishes to offer for a model: the price book row's list when it prints one, else the sheet's. */
export function handleFinishes(model: string | null | undefined, rowFinishes: string[] | undefined): string[] {
  if (rowFinishes?.length) return rowFinishes;
  return handlePhoto(model)?.finishes ?? [];
}

/** Every photo key, for tests. */
export const HANDLE_PHOTO_KEYS = Object.keys(PHOTOS);
