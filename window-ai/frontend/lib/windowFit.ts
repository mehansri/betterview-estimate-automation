/**
 * Does it fit? The size rules pricing applies (services/windowcity/quote.py _check_limits), on the
 * screen, before anything is priced: every window screen asks here, so none can offer a size the
 * quote then refuses. The rules come with the catalog (each style's `limits`, engine.style_limits),
 * and tests/test_window_fit.py writes the cases this file must answer exactly as pricing does
 * (lib/__tests__/windowFit.fixture.json).
 *
 * The server's /api/quotes/fit gives the same answer for a whole window, with every other window
 * type, glass and package graded and fixes that divide the opening; this is the quick one for each
 * section as it is typed.
 */

export type FitStatus = "fits" | "note" | "custom" | "no";

/** Worst first is last: a window is as good as its worst section. */
export const FIT_RANK: Record<FitStatus, number> = { fits: 0, note: 1, custom: 2, no: 3 };
export const usable = (status: FitStatus) => status === "fits" || status === "note";
export const worst = (statuses: FitStatus[]): FitStatus =>
  statuses.reduce<FitStatus>((a, b) => (FIT_RANK[b] > FIT_RANK[a] ? b : a), "fits");

type Pair = [number | null, number | null];

export type StyleLimits = {
  casement?: boolean;
  /** Better View's own cap on casement sashes (72"). */
  casement_max_h?: number;
  /** Triple casements past the printed width are built to this with a warranty. */
  triple_warn_w?: number;
  /** The largest made in one frame (WC-175 72 x 72) ... */
  max?: Pair;
  /** ... and up to this, made on request at Window City's price (a custom quote). */
  custom_up_to?: [number, number];
  /** Past these Cantor asks before taking the size (awnings, single hungs). */
  prompt_max?: Pair;
  prompt_min?: Pair;
  /** Past the printed size there is no warranty, though Cantor takes it (single hung). */
  no_warranty_past_printed?: boolean;
  /** Triple glass over this many square feet needs the factory's OK. */
  triple_max_sqft?: number;
  even_inch?: boolean;
};

export type FitStyle = {
  code: string;
  name?: string;
  size_ranges?: Array<{ label?: string | null; ranges: Array<{ min: number; max: number }> }>;
  limits?: StyleLimits;
};

export type SectionFit = { status: FitStatus; reason: string | null };
export type SizeRange = { minW: number; maxW: number; minH: number; maxH: number };

const EPS = 1e-6;
const SIZE_TOLERANCE = 1 / 32;

const fmt = (value: number) => {
  const whole = Math.floor(value + EPS);
  const eighths = Math.round((value - whole) * 8);
  if (eighths === 0) return `${whole}`;
  if (eighths === 8) return `${whole + 1}`;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(eighths, 8);
  return `${whole ? `${whole} ` : ""}${eighths / g}/${8 / g}`;
};
const size = (w: number, h: number) => `${fmt(w)}" × ${fmt(h)}"`;
const nameOf = (style: FitStyle) => `${style.code}${style.name ? ` ${titleCase(style.name)}` : ""}`;
const titleCase = (text: string) => text.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** The printed row pricing reads: the first with ranges for this pane count. */
function printedRow(style: FitStyle, triple: boolean) {
  return (style.size_ranges || []).find((row) => row.ranges.length && triple !== (row.label || "").toLowerCase().startsWith("double"));
}

const billedInches = (value: number, limits: StyleLimits) => (limits.even_inch ? Math.ceil((value - SIZE_TOLERANCE) / 2) * 2 : value);

/**
 * One section (or a one-section window) at this size, as pricing grades it. `brickmouldIn` is how far
 * the brickmould grows the frame on each side (it counts toward the triple-glass area).
 */
export function sectionFit(style: FitStyle | undefined, width: number, height: number, triple: boolean,
  options: { brickmouldIn?: number; label?: string } = {}): SectionFit {
  if (!style || !(width > 0) || !(height > 0)) return { status: "fits", reason: null };
  const limits = style.limits || {};
  const at = size(width, height);
  // Reps see the model ("WC-100 Casement"); customers see a plain name ("casement").
  const label = options.label || nameOf(style);
  const sizeFit = sizeLimits(style, limits, width, height, triple, at, label);
  if (sizeFit.status === "no") return sizeFit;
  const bm = options.brickmouldIn ?? 0;
  if (triple && limits.triple_max_sqft) {
    const sqft = Math.max(billedInches(width + 2 * bm, limits) * billedInches(height + 2 * bm, limits) / 144, 6);
    if (sqft > limits.triple_max_sqft) {
      return { status: "no", reason: `The ${label} at ${at} is over ${fmt(limits.triple_max_sqft)} sq ft of triple glass and needs the factory's OK` };
    }
  }
  return sizeFit;
}

function sizeLimits(style: FitStyle, limits: StyleLimits, w: number, h: number, triple: boolean, at: string, label: string): SectionFit {
  if (limits.casement && limits.casement_max_h && h > limits.casement_max_h + EPS) {
    return { status: "no", reason: `The ${label} isn't made taller than ${fmt(limits.casement_max_h)}" (${at} asked); divide the opening, for example with a fixed window above` };
  }
  if (limits.max) {
    const [maxW, maxH] = limits.max;
    if ((maxW && w > maxW + EPS) || (maxH && h > maxH + EPS)) {
      const up = limits.custom_up_to;
      if (up && w <= up[0] + EPS && h <= up[1] + EPS) {
        return { status: "custom", reason: `The ${label} at ${at} is a custom size: the factory prices it on request, so the price shown is an estimate and the final price follows` };
      }
      const most = up ? size(up[0], up[1]) : [maxW, maxH].filter(Boolean).map((v) => `${fmt(v as number)}"`).join(" × ");
      return { status: "no", reason: `The ${label} isn't made ${at} in one frame (up to ${most}); divide the opening` };
    }
  }
  const prompt = limits.prompt_max || limits.prompt_min;
  if (prompt) {
    const [hiW, hiH] = limits.prompt_max || [null, null];
    const [loW, loH] = limits.prompt_min || [null, null];
    if ((hiW && w > hiW + EPS) || (hiH && h > hiH + EPS)) {
      const most = [hiW, hiH].filter(Boolean).map((v) => `${fmt(v as number)}"`).join(" × ");
      const warranty = limits.no_warranty_past_printed ? ", needs the factory's OK and has no warranty" : " and needs the factory's OK";
      return { status: "no", reason: `The ${label} at ${at} is over the factory's usual limit of ${most}${hiH ? "" : " wide"}${warranty}` };
    }
    if ((loW && w < loW - EPS) || (loH && h < loH - EPS)) {
      return { status: "no", reason: `The ${label} at ${at} is under the factory's usual minimum of ${fmt(loW || 0)}" × ${fmt(loH || 0)}" and needs the factory's OK` };
    }
  }
  const row = printedRow(style, triple);
  if (!row) return { status: "no", reason: `The ${label} has no ${triple ? "triple" : "double"} glass sizes listed` };
  const widths = row.ranges.filter((_, i) => i % 2 === 0);
  const heights = row.ranges.filter((_, i) => i % 2 === 1);
  const wOk = widths.some((r) => r.min <= w && w <= r.max);
  const hOk = heights.some((r) => r.min <= h && h <= r.max);
  if (wOk && hOk) return { status: "fits", reason: null };
  const mostW = Math.max(...widths.map((r) => r.max));
  if (triple && limits.triple_warn_w && hOk && limits.casement && mostW < w && w <= limits.triple_warn_w + EPS
      && widths.some((r, i) => r.min <= mostW && mostW <= r.max && heights[i] && heights[i].min <= h && h <= heights[i].max)) {
    return { status: "note", reason: `The ${label} at ${at} with triple glass is wider than the printed ${fmt(mostW)}"; the factory builds it to ${fmt(limits.triple_warn_w)}" with a warranty, wider has none` };
  }
  const listed = `The ${label} at ${at}${triple ? " with triple glass" : ""} is past the sizes the factory lists`;
  if (prompt) {
    if (limits.no_warranty_past_printed) return { status: "no", reason: `${listed}: it's made, but has no warranty` };
    return { status: "note", reason: `${listed} and needs the factory's OK` };
  }
  return { status: "no", reason: `${listed}; made ${span(widths)} wide × ${span(heights)} tall` };
}

const span = (ranges: Array<{ min: number; max: number }>) =>
  `${fmt(Math.min(...ranges.map((r) => r.min)))}–${fmt(Math.max(...ranges.map((r) => r.max)))}"`;

/**
 * The sizes a style is made in without a custom quote (fits, or fits with a note), as one rectangle:
 * what "Use the nearest size" moves a window into, and the "made X to Y" text.
 */
export function madeRange(style: FitStyle | undefined, triple: boolean): SizeRange | null {
  if (!style) return null;
  const row = printedRow(style, triple);
  if (!row) return null;
  const limits = style.limits || {};
  const widths = row.ranges.filter((_, i) => i % 2 === 0);
  const heights = row.ranges.filter((_, i) => i % 2 === 1);
  let minW = Math.min(...widths.map((r) => r.min));
  let maxW = Math.max(...widths.map((r) => r.max));
  let minH = Math.min(...heights.map((r) => r.min));
  let maxH = Math.max(...heights.map((r) => r.max));
  const [hiW, hiH] = limits.prompt_max || [null, null];
  const [loW, loH] = limits.prompt_min || [null, null];
  const openPast = (limits.prompt_max || limits.prompt_min) && !limits.no_warranty_past_printed;
  if (hiW) maxW = openPast ? hiW : Math.min(maxW, hiW);
  if (hiH) maxH = openPast ? hiH : Math.min(maxH, hiH);
  if (loW) minW = openPast ? loW : Math.max(minW, loW);
  if (loH) minH = openPast ? loH : Math.max(minH, loH);
  if (triple && limits.casement && limits.triple_warn_w) maxW = Math.max(maxW, limits.triple_warn_w);
  if (limits.max) {
    if (limits.max[0]) maxW = Math.min(maxW, limits.max[0]);
    if (limits.max[1]) maxH = Math.min(maxH, limits.max[1]);
  }
  if (limits.casement && limits.casement_max_h) maxH = Math.min(maxH, limits.casement_max_h);
  if (triple && limits.triple_max_sqft) {
    // A triple's area cap shortens the larger side once the other is at its most.
    const most = limits.triple_max_sqft * 144;
    maxW = Math.min(maxW, Math.max(minW, most / Math.max(minH, 1)));
    maxH = Math.min(maxH, Math.max(minH, most / Math.max(minW, 1)));
  }
  return { minW, maxW, minH, maxH };
}

/** Custom sizes a style is made in on request (WC-175 up to 96 x 70), or null. */
export function customRange(style: FitStyle | undefined): SizeRange | null {
  const up = style?.limits?.custom_up_to;
  const max = style?.limits?.max;
  if (!up || !max) return null;
  return { minW: 0, maxW: up[0], minH: 0, maxH: up[1] };
}

/** The worst of several answers (a window is as good as its worst section), with its reason. */
export function worstFit(fits: SectionFit[]): SectionFit {
  return fits.reduce<SectionFit>((a, b) => (FIT_RANK[b.status] > FIT_RANK[a.status] ? b : a), { status: "fits", reason: null });
}

/** A short tag for a choice that isn't simply made at this size, or "" (for option lists and cards). */
export const fitTag = (status: FitStatus) => (status === "no" ? "Not this size" : status === "custom" ? "Custom price" : status === "note" ? "Check first" : "");

/** A size answer in plain words: a short headline and one sentence, for people who don't read price books. */
/** "Too tall for one WC-100 Casement" → "too tall for one WC-100 Casement": model codes keep their case. */
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export type FitWords = { title: string; detail: string };

/**
 * Turns a size reason (lib/windowFit or services/customer_estimates.friendly_reason: both word them alike)
 * into a headline like "Too tall for one casement" and one plain sentence. Unknown wording keeps the reason.
 */
export function fitWords(status: FitStatus, reason: string | null | undefined): FitWords | null {
  const text = (reason || "").trim().replace(/\.$/, "");
  if (!text && status === "fits") return null;
  const name = text.match(/^The (.+?) (?:at |isn't |has no )/)?.[1] || "window";
  const inch = (value: string) => value.replace(/"/g, "″");
  let m: RegExpMatchArray | null;
  if ((m = text.match(/isn't made taller than ([\d ./]+)"/))) return { title: `Too tall for one ${name}`, detail: `Made up to ${m[1]}″ tall, so the opening needs to be split into two windows.` };
  if ((m = text.match(/in one frame \(up to ([^)]+)\)/))) return { title: "Too big for one frame", detail: `Made up to ${inch(m[1])} in one piece, so the opening needs to be split.` };
  if (/is a custom size/.test(text)) return { title: "Custom size", detail: "The factory prices this size on request, so this price is an estimate." };
  if ((m = text.match(/over ([\d.]+) sq ft of triple glass/))) return { title: "Too big for triple glass", detail: `Triple glass over ${m[1]} sq ft needs the factory's OK. Double glass, or splitting the opening, avoids that.` };
  if ((m = text.match(/with triple glass is wider than the printed [\d ./]+"; the factory builds it to ([\d ./]+)"/))) return { title: "Wide for triple glass", detail: `Made up to ${m[1]}″ wide with a warranty; wider has none.` };
  if (/no warranty/.test(text) && !/usual limit/.test(text)) return { title: "No warranty at this size", detail: "It can be made, but the factory doesn't warranty it this big." };
  if ((m = text.match(/over the factory's usual limit of (.+?)(, needs| and needs|$)/))) return { title: `Bigger than the factory usually makes`, detail: `Usually made up to ${inch(m[1])}${/no warranty/.test(text) ? "; bigger has no warranty" : ""}. Bigger needs the factory's OK.` };
  if ((m = text.match(/under the factory's usual minimum of (.+?) and needs/))) return { title: "Smaller than the factory usually makes", detail: `Usually made from ${inch(m[1])}. Smaller needs the factory's OK.` };
  if (/past the sizes the factory lists and needs/.test(text)) return { title: "Needs the factory's OK", detail: "Outside the sizes in the price book. It's often made, but the factory checks first." };
  if ((m = text.match(/past the sizes the factory lists; made (.+) wide × (.+) tall/))) return { title: "Not made at this size", detail: `Made ${inch(m[1])} wide and ${inch(m[2])} tall.` };
  if ((m = text.match(/has no (triple|double) glass sizes listed/))) return { title: `Not made with ${m[1]} glass`, detail: "Pick the other glass, or another style." };
  if (/isn't made this large/.test(text)) return { title: "Too big to make", detail: "Split the opening into smaller windows." };
  const title = status === "no" ? "Not made at this size" : status === "custom" ? "Custom size" : "Worth checking";
  return { title, detail: text ? `${text}.` : "" };
}
