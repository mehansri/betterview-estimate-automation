import type { LayoutNode } from "@/lib/windowLayout";

/** Mirrors services/windowcity/layout.py patio_layout (viewed from outside). */

export type SlidingOperation = "XO" | "OX" | "OXXO";

export const SLIDING_FALLBACK = [
  { nominal_ft: 5, panels: 2, frame_width: 59.625, frame_height: 79.5, operations: ["XO", "OX"], triple: true, tint: true },
  { nominal_ft: 6, panels: 2, frame_width: 71.625, frame_height: 79.5, operations: ["XO", "OX"], triple: true, tint: true },
  { nominal_ft: 8, panels: 2, frame_width: 95.625, frame_height: 79.5, operations: ["XO", "OX"], triple: false, tint: false },
  { nominal_ft: 10, panels: 4, frame_width: 118.375, frame_height: 79.5, operations: ["OXXO"], triple: true, tint: true },
  { nominal_ft: 12, panels: 4, frame_width: 142.375, frame_height: 79.5, operations: ["OXXO"], triple: true, tint: true },
  { nominal_ft: 16, panels: 4, frame_width: 190.375, frame_height: 79.5, operations: ["OXXO"], triple: false, tint: false },
];

export function slidingPanels(operation: string): LayoutNode {
  const panels: Record<string, LayoutNode[]> = {
    XO: [{ op: "single_slider", hinge: "left" }, { op: "fixed" }],
    OX: [{ op: "fixed" }, { op: "single_slider", hinge: "right" }],
    OXXO: [{ op: "fixed" }, { op: "single_slider", hinge: "right" }, { op: "single_slider", hinge: "left" }, { op: "fixed" }],
  };
  const children = panels[operation] || panels.XO;
  return { split: "cols", sizes: children.map(() => "*"), children };
}

/** Half the steel joint between a door and its transom (services/windowcity/config.json transom_joint_in). */
export const TRANSOM_HALF_JOINT_IN = 0.5162;

export type SlidingRow = (typeof SLIDING_FALLBACK)[number];

export function panelsFor(operation: string): number {
  return String(operation).toUpperCase() === "OXXO" ? 4 : 2;
}

/** The standard door a custom width is priced as: the next standard width up with as many panels (quote.py patio_size). */
export function slidingRowFor(rows: SlidingRow[], width: number, panels: number): SlidingRow | undefined {
  const same = rows.filter((row) => row.panels === panels).sort((a, b) => a.frame_width - b.frame_width);
  return same.find((row) => width <= row.frame_width + 1e-6) || same[same.length - 1];
}

/** A door with a fixed transom above it. */
export function withTransom(door: LayoutNode, transom: number): LayoutNode {
  return { split: "rows", sizes: [transom, "*"], children: [{ op: "fixed" }, door] };
}

/**
 * A patio line as a drawing, viewed from outside -- mirrors layout.py patio_layout. A custom door's width and
 * height are the whole frame, transom included; a standard door grows by the transom and half the joint.
 */
export function patioDrawing(spec: Record<string, unknown>, rows: SlidingRow[] = SLIDING_FALLBACK): { layout: LayoutNode; width: number; height: number } | null {
  const width = Number(spec.width);
  const height = Number(spec.height);
  const sized = width > 0 && height > 0;
  if (spec.type === "patio_lite") return sized ? { layout: { op: "fixed" }, width, height } : null;
  if (spec.type === "patio_swing") return sized ? { layout: swingPanels(String(spec.kind || "single"), String(spec.hinge || "left")), width, height } : null;
  if (spec.type !== "patio_sliding") return null;
  const transom = Number(spec.transom_height) > 0 ? Number(spec.transom_height) : 0;
  let drawn: { door: LayoutNode; width: number; height: number };
  if (sized) {
    drawn = { door: slidingPanels(String(spec.operation || "XO").toUpperCase()), width, height };
  } else {
    const row = rows.find((item) => item.nominal_ft === Number(spec.nominal_ft));
    if (!row) return null;
    const operation = String(spec.operation || row.operations[0]).toUpperCase();
    drawn = { door: slidingPanels(operation), width: row.frame_width, height: row.frame_height + (transom ? transom + TRANSOM_HALF_JOINT_IN : 0) };
  }
  return { layout: transom ? withTransom(drawn.door, transom) : drawn.door, width: drawn.width, height: drawn.height };
}

export function swingPanels(kind: string, hinge: string): LayoutNode {
  if (kind === "double") return { split: "cols", sizes: ["*", "*"], children: [{ op: "casement", hinge: "left" }, { op: "casement", hinge: "right" }] };
  return { op: "casement", hinge: hinge === "right" ? "right" : "left" };
}

export const OPERATION_TEXT: Record<string, string> = {
  XO: "XO · left panel slides",
  OX: "OX · right panel slides",
  OXXO: "OXXO · centre panels slide",
};
