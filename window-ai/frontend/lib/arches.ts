/**
 * Arched and round windows: a section's `shape`, how it is named and drawn. Mirrors services/windowcity/arches.py
 * (labels and outlines; lib/__tests__/arches.test.ts and tests/test_arches.py hold both to arches.fixture.json).
 * Every shaped window is made in one product, HC-151, whatever the unit's collection.
 */
import type { LayoutLeaf, LayoutNode, LayoutPreset } from "@/lib/windowLayout";

export type SectionShape = {
  family: string;
  /** The price book's name, as services/windowcity/catalog.py shape_charge finds it. */
  name: string;
  /** Straight sides below the curve of an extended shape, inches. The order and the drawing need it; pricing doesn't. */
  legs_in?: number;
  /** The tall side of a quarter round, from outside (right when unset). */
  high?: "left" | "right";
};

export const ARCH_STYLE = "HC-151";

/** `key` is what the CRM calls it (its src/domain/window-price-check.ts ARCH_SHAPES). */
export const ARCHES: Array<{ key: string; name: string; label: string; width: number; height: number }> = [
  { key: "half_round", name: "half round", label: "Half round arch", width: 48, height: 24 },
  { key: "extended_half_round", name: "extended half round", label: "Half round arch with straight sides", width: 48, height: 60 },
  { key: "eyebrow", name: "eyebrow", label: "Eyebrow arch", width: 48, height: 16 },
  { key: "extended_eyebrow", name: "extended seg", label: "Eyebrow arch with straight sides", width: 48, height: 60 },
  { key: "quarter_round", name: "quarter round", label: "Quarter round", width: 36, height: 36 },
  { key: "extended_quarter_round", name: "extended quarter round", label: "Quarter round with straight sides", width: 36, height: 60 },
  { key: "ellipse", name: "ellipse", label: "Elliptical arch", width: 60, height: 24 },
  { key: "extended_ellipse", name: "extended ellipse", label: "Elliptical arch with straight sides", width: 48, height: 60 },
  { key: "gothic", name: "gothic", label: "Gothic arch", width: 48, height: 48 },
  { key: "extended_gothic", name: "extended gothic", label: "Gothic arch with straight sides", width: 48, height: 70 },
  { key: "round", name: "round", label: "Round", width: 36, height: 36 },
  { key: "oval", name: "oval", label: "Oval", width: 30, height: 48 },
];

export function shapeOf(node: unknown): SectionShape | null {
  const shape = node && typeof node === "object" ? (node as { shape?: SectionShape }).shape : null;
  return shape && typeof shape === "object" && shape.name ? shape : null;
}

/** One spelling for a shape's name; the price book writes "Extended Segement" and "Segment | Eyebrow". */
export function shapeKey(shape: SectionShape): string {
  const name = String(shape.name).trim().toLowerCase().replace("ext. ", "extended ");
  if (name.startsWith("extended seg")) return "extended eyebrow";
  return name.startsWith("segment") ? "eyebrow" : name;
}

const keyOf = (arch: { name: string }) => shapeKey({ family: "architectural", name: arch.name });

export function shapeLabel(shape: SectionShape): string {
  const name = shapeKey(shape);
  return ARCHES.find((arch) => keyOf(arch) === name)?.label || name.slice(0, 1).toUpperCase() + name.slice(1);
}

/** The section an arch is: a slim fixed in the product they are all made in. */
export function archLeaf(key: string): LayoutLeaf | null {
  const arch = ARCHES.find((item) => item.key === key);
  return arch ? { op: "slim_fixed", style: ARCH_STYLE, shape: { family: "architectural", name: arch.name } } : null;
}

const STEPS = 32;

function riseOf(name: string, w: number, h: number, legs: number | undefined): number {
  if (!name.startsWith("extended ")) return h;
  const base = name.slice("extended ".length);
  if (base === "half round") return Math.min(w / 2, h);
  const given = Number(legs) || 0;
  if (given > 0 && given < h) return h - given;
  if (base === "quarter round") return Math.min(w, h * 0.8);
  return Math.min(w * (base === "eyebrow" ? 0.25 : base === "ellipse" ? 1 / 3 : 0.6), h * 0.6);
}

/** The shape's outline in a w × h box, y down from the top, or null when it is drawn as its box. */
export function shapeOutline(shape: SectionShape | null | undefined, w: number, h: number): Array<[number, number]> | null {
  const name = shape ? shapeKey(shape) : "";
  if (!shape || !(w > 0) || !(h > 0) || !ARCHES.some((arch) => keyOf(arch) === name)) return null;
  const a = w / 2;
  if (name === "round" || name === "oval") {
    return Array.from({ length: 2 * STEPS }, (_, i) => [a - a * Math.cos((Math.PI * i) / STEPS), h / 2 - (h / 2) * Math.sin((Math.PI * i) / STEPS)]);
  }
  const rise = riseOf(name, w, h, shape.legs_in);
  const base = name.replace("extended ", "");
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= STEPS; i += 1) {
    const x = a - a * Math.cos((Math.PI * i) / STEPS);
    const edge = Math.min(x, w - x);
    let up: number;
    if (base === "quarter round") {
      const across = shape.high === "left" ? x : w - x;
      up = rise * Math.sqrt(Math.max(1 - (across / w) ** 2, 0));
    } else if (base === "eyebrow" && rise < a) {
      const r = (a * a + rise * rise) / (2 * rise);
      up = Math.sqrt(Math.max(r * r - (x - a) ** 2, 0)) - (r - rise);
    } else if (base === "gothic") {
      const r = (a * a + rise * rise) / (2 * a);
      up = rise >= a ? Math.sqrt(Math.max(r * r - (r - edge) ** 2, 0)) : rise * (edge / a) ** 0.6;
    } else {
      up = rise * Math.sqrt(Math.max(1 - ((x - a) / a) ** 2, 0));
    }
    points.push([x, rise - Math.min(Math.max(up, 0), rise)]);
  }
  return [...points, [w, h], [0, h]];
}

/** The height a shape has at this width, when its width decides it. */
export function heightForWidth(shape: SectionShape, width: number): number | null {
  const name = shapeKey(shape);
  if (name === "half round") return width / 2;
  return name === "round" || name === "quarter round" ? width : null;
}

export const hasLegs = (shape: SectionShape) => shapeKey(shape).startsWith("extended ") && shapeKey(shape) !== "extended half round";
export const hasHighSide = (shape: SectionShape) => shapeKey(shape).endsWith("quarter round");

/** The series a unit's frame is really in: an arch on its own is a Heritage frame, so it takes the Heritage brickmould. */
export const frameSeries = (layout: LayoutNode | null | undefined, series: string) => (shapeOf(layout) ? "heritage" : series);

/** Starting points with an arch, for the Layout step. */
export const ARCH_PRESETS: LayoutPreset[] = [
  ...["half_round", "extended_half_round", "eyebrow", "round"].map((key) => {
    const arch = ARCHES.find((item) => item.key === key)!;
    return { id: key, code: null, label: arch.label, panels: 1, width: arch.width, height: arch.height, layout: archLeaf(key)! };
  }),
  { id: "half_round_over_fixed", code: null, label: "Half round over fixed", panels: 2, width: 48, height: 84,
    layout: { split: "rows", sizes: [24, "*"], children: [archLeaf("half_round")!, { op: "fixed" }] } },
  { id: "eyebrow_over_fixed", code: null, label: "Eyebrow over fixed", panels: 2, width: 48, height: 72,
    layout: { split: "rows", sizes: [16, "*"], children: [archLeaf("eyebrow")!, { op: "fixed" }] } },
];

/**
 * The shape a mulled unit's trim bends round: that of its arched section, which has the frame's own charge.
 * Brickmould and jambs are priced on the whole unit, so the line has to say it (quote.py _shaped_trim).
 */
export function trimShape(layout: LayoutNode | null | undefined): { shape?: SectionShape } {
  if (!layout || !("split" in layout)) return {};
  const find = (node: LayoutNode): SectionShape | null => ("split" in node ? node.children.map(find).find(Boolean) ?? null : shapeOf(node));
  const shape = find(layout);
  return shape ? { shape: { family: shape.family, name: shape.name } } : {};
}
