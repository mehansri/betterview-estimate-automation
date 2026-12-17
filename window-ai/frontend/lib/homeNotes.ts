import type { Wall } from "@/components/windowDesigner/windowOptions";

/**
 * What both designers know about the customer's home: what its walls look like, and what matters to the people in it.
 * The rep asks once, at the start of whichever designer comes first; the other one starts from it.
 *
 * What matters is also written into the estimate's internal memo as one line, so it's there on another device or day,
 * and the CRM gets it with the estimate. The memo is for staff: nothing here prints for the customer.
 */

export type Care = "cold" | "damp" | "noise" | "sun" | "safe" | "looks" | "price";

/** What the customer says (the button), how it reads in the memo, and the tag on a choice that helps with it. */
export const CARES: Array<{ key: Care; name: string; memo: string; tag: string }> = [
  { key: "cold", name: "Cold rooms or drafts", memo: "cold rooms or drafts", tag: "Helps with the cold" },
  { key: "damp", name: "Wet glass in winter", memo: "wet glass in winter", tag: "Helps with wet glass" },
  { key: "noise", name: "Street noise", memo: "street noise", tag: "Helps with noise" },
  { key: "sun", name: "Too much sun", memo: "too much sun", tag: "Helps with the sun" },
  { key: "safe", name: "Security", memo: "security", tag: "Helps with security" },
  { key: "looks", name: "How the house looks", memo: "how the house looks", tag: "" },
  { key: "price", name: "A good price", memo: "a good price", tag: "Lower price" },
];
const careOf = (key: Care) => CARES.find((item) => item.key === key)!;

export type Home = { wall?: Wall; house?: string; cares?: Care[] };

const homeKey = (projectId: string) => `home:${projectId}`;

export function readHome(projectId: string): Home {
  try {
    const kept = JSON.parse(window.localStorage.getItem(homeKey(projectId)) || "null") as Home | null;
    return kept && typeof kept === "object" ? { ...kept, ...(kept.cares ? { cares: knownCares(kept.cares) } : {}) } : {};
  } catch {
    return {};
  }
}

export function keepHome(projectId: string, change: Home) {
  try {
    window.localStorage.setItem(homeKey(projectId), JSON.stringify({ ...readHome(projectId), ...change }));
  } catch {
    // Private browsing or a full store: the other designer asks again.
  }
}

/** In the order they're asked, so the same answers always make the same memo. */
const knownCares = (cares: string[]): Care[] => CARES.filter((item) => cares.includes(item.key)).map((item) => item.key);
export const toggleCare = (cares: Care[], key: Care): Care[] => knownCares(cares.includes(key) ? cares.filter((item) => item !== key) : [...cares, key]);

// The window designer's walls and the door designer's houses are different pictures of the same few kinds of home.
const HOUSE_FOR: Record<Wall, string> = { brick: "brick", stone: "stone", stucco: "stucco", dark: "siding" };
const WALL_FOR: Record<string, Wall> = { brick: "brick", stone: "stone", modern: "stone", stucco: "stucco", siding: "dark", wood: "dark" };
/** The door designer's house for this home: the one picked there, unless the wall was picked since. */
export const houseFor = (home: Home): string | null => (home.house && (!home.wall || WALL_FOR[home.house] === home.wall) ? home.house : home.wall ? HOUSE_FOR[home.wall] : null);
export const wallFor = (house: string): Wall | undefined => WALL_FOR[house];

const MEMO = "What matters to them: ";

/** The memo with the line about what matters added, brought up to date, or taken out when nothing is picked. */
export function memoWith(memo: string | null | undefined, cares: Care[]): string {
  const rest = (memo || "").split("\n").filter((line) => !line.startsWith(MEMO));
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
  return [...rest, ...(cares.length ? [`${MEMO}${knownCares(cares).map((key) => careOf(key).memo).join(", ")}.`] : [])].join("\n");
}

/** What matters, read back from the memo. */
export function caresIn(memo: string | null | undefined): Care[] {
  const line = (memo || "").split("\n").find((item) => item.startsWith(MEMO));
  if (!line) return [];
  const said = line.slice(MEMO.length).replace(/\.\s*$/, "").split(",").map((item) => item.trim().toLowerCase());
  return CARES.filter((item) => said.includes(item.memo)).map((item) => item.key);
}

/** The tag for a choice that helps with these, from those the customer named; the first one named if it helps with several. */
export function helpsWith(cares: Care[], with_: Care[]): string | null {
  const found = with_.find((key) => cares.includes(key));
  return found ? careOf(found).tag : null;
}
export const careName = (key: Care) => careOf(key).name;

// ---------------------------------------------------------------- the windows and the door going together

type Colour = { type?: string; colour?: string };
const named = (side: Colour | undefined) => (!side ? "" : side.type === "white" || side.colour === "Bright White" ? "white" : (side.colour || "").toLowerCase());

/** The colour round the doors already on the estimate, seen from outside: their frame's, as the windows' is a frame colour too. */
export function doorFrameColours(doors: Array<{ spec: unknown }>): string[] {
  const found = doors.map(({ spec }) => {
    const colours = (spec as { pipeline?: { colours?: { exterior?: Colour; frame?: { mode?: string; exterior?: Colour } } } } | null)?.pipeline?.colours;
    return named(colours?.frame?.mode === "split" ? colours.frame.exterior : colours?.exterior);
  });
  return Array.from(new Set(found.filter(Boolean)));
}

/** The outside colours of the windows on the estimate, as quoted first and then in its options. */
export function windowColours(estimate: { windows: Array<{ spec: unknown }>; tiers?: Array<{ window_overrides?: unknown }> | null }): string[] {
  const of = (value: unknown) => String((value as { colour_ext?: string | null } | null)?.colour_ext || "").toLowerCase();
  return Array.from(new Set([...estimate.windows.map((line) => of(line.spec) || "white"), ...(estimate.tiers || []).map((tier) => of(tier.window_overrides))].filter(Boolean)));
}

/**
 * What the rest of the estimate costs less for being one job with the product on screen (they share the job's margin,
 * services/customer_estimates.py). Only where both prices are the estimate's own: no options, no agreed total.
 */
export function restSaving(estimate: { tiers?: unknown[] | null; commercial?: { agreed_customer_total?: number | null } | null; pricing?: { totals?: { total?: number | null } | null } | null },
  own: { total: number | null; project_total: number | null } | null | undefined): number | null {
  const before = estimate.pricing?.totals?.total;
  if (estimate.tiers?.length || estimate.commercial?.agreed_customer_total != null || before == null || own?.total == null || own.project_total == null) return null;
  const less = Math.round((before - (own.project_total - own.total)) * 100) / 100;
  return less >= 25 ? less : null;
}

// ---------------------------------------------------------------- what the windows do about it

/** What a choice is good for. Only what the designer already says about it (windowParts.tsx, windowOptions.js, windowSections.js). */
export const HELPS: Record<string, Care[]> = {
  "frame:v83": ["price"], "frame:v114": ["cold"],
  "panes:double": ["price"], "panes:triple": ["cold", "damp", "noise"],
  "coat:sun": ["sun"], "coat:warm": ["cold"],
  "safe:lam": ["noise", "safe", "sun"],
  "material:steel": ["price"], "material:fiberglass": ["sun"],
};

/** What was asked for, and what the design does about it. `act`: a choice that would help more, or the step to make it on. */
export type HomeAnswer = { cares: Care[]; done: boolean; text: string; act?: { key: string; text: string } };

/** "the living room", "the kitchen and Bedroom 2", "4 rooms". */
const roomsText = (rooms: string[]) => (rooms.length > 3 ? `${rooms.length} rooms` : rooms.length > 1 ? `${rooms.slice(0, -1).join(", ")} and ${rooms[rooms.length - 1]}` : rooms[0] || "one window");

/** Answers that say the same thing are one answer: triple glass is for the cold and for the wet glass. */
function together(list: HomeAnswer[]): HomeAnswer[] {
  const out: HomeAnswer[] = [];
  for (const item of list) {
    const same = out.find((other) => other.text === item.text && other.done === item.done);
    if (same) same.cares.push(...item.cares);
    else out.push({ ...item, cares: [...item.cares] });
  }
  return out;
}

export function windowAnswers(cares: Care[], design: {
  triple: boolean; coat: "std" | "sun" | "warm"; laminated: string[]; line: string; lowest: boolean | null;
}): HomeAnswer[] {
  const { triple, coat, laminated, line, lowest } = design;
  const TRIPLE: HomeAnswer = triple ? { cares: [], done: true, text: "Triple glass: warmer to sit beside, and less condensation in winter." }
    : { cares: [], done: false, text: "Triple glass is warmer to sit beside and shows less condensation in winter.", act: { key: "panes:triple", text: "Use triple glass" } };
  return together(knownCares(cares).flatMap((care): HomeAnswer[] => {
    if (care === "cold" && !triple && coat === "warm") return [{ cares: [care], done: true, text: "The extra-warm coating brings double glass closer to triple." }];
    if (care === "cold" || care === "damp") return [{ ...TRIPLE, cares: [care] }];
    if (care === "noise" || care === "safe") {
      if (laminated.length) return [{ cares: [care], done: true, text: `Laminated glass in ${roomsText(laminated)}: quieter, and harder to break in.` }];
      if (care === "noise" && triple) return [{ cares: [care], done: true, text: "Triple glass is quieter than double." }];
      return [{ cares: [care], done: false, text: "Laminated glass is quieter and harder to break in. Put it where it matters: by the street, or near the ground.", act: { key: "windows", text: "Pick the windows" } }];
    }
    if (care === "sun") return [coat === "sun" ? { cares: [care], done: true, text: "Sun control turns away about a third more of the sun’s heat." }
      : { cares: [care], done: false, text: "Sun control turns away about a third more of the sun’s heat. Good for big windows that face south or west.", act: { key: "coat:sun", text: "Use sun control" } }];
    if (care === "looks") return [{ cares: [care], done: true, text: `${line}.` }];
    return lowest === null ? [] : [lowest ? { cares: [care], done: true, text: "This is the lowest price of the three ways below." }
      : { cares: [care], done: false, text: "The Good way below has the lowest price for these windows.", act: { key: "way:good", text: "See the Good way" } }];
  }));
}

export function doorAnswers(cares: Care[], door: { material: "steel" | "fiberglass"; both: boolean; line: string }): HomeAnswer[] {
  return together(knownCares(cares).flatMap((care): HomeAnswer[] => {
    if (care === "cold" || care === "safe") return [{ cares: [care], done: true, text: "An insulated foam core, and a lock at several points along the edge: it closes tighter and is harder to force." }];
    if (care === "sun") return door.material === "fiberglass" ? [{ cares: [care], done: true, text: "Fiberglass is the best in strong sun and rain." }]
      : door.both ? [{ cares: [care], done: false, text: "Fiberglass is the best in strong sun and rain.", act: { key: "material:fiberglass", text: "See it in fiberglass" } }] : [];
    if (care === "price") return door.material === "steel" ? [{ cares: [care], done: true, text: "Steel is the best value." }]
      : door.both ? [{ cares: [care], done: false, text: "Steel is the best value.", act: { key: "material:steel", text: "See it in steel" } }] : [];
    if (care === "looks") return [{ cares: [care], done: true, text: `${door.line}.` }];
    return [];
  }));
}
