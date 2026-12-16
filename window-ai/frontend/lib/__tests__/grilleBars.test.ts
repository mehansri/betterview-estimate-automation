import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WindowUnitDrawing, { FRAME_SWATCHES, frameColourFor, grilleColourFor } from "@/components/WindowUnitDrawing";
import { drawnGrilles, grilleBarPositions } from "@/lib/grilleBars";
import { layoutFromLegacySpec, type LayoutNode } from "@/lib/windowLayout";

(globalThis as unknown as { React: typeof React }).React = React; // the components use the classic JSX runtime

const draw = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(WindowUnitDrawing, { size: 128, showIndexes: false, ...props } as never));
const grid = (across: number, down: number, style = "colonial", colour = "white") => ({ style, colour, across, down, squares: across * down });
const TRIO: LayoutNode = { split: "cols", sizes: ["1/4", "1/2", "1/4"], children: [{ op: "casement", hinge: "left" }, { op: "fixed" }, { op: "casement", hinge: "right" }] };

/** Squares drawn in each section: bars across and down, plus one. */
function squaresIn(svg: string) {
  return Array.from(svg.matchAll(/<g data-grilles="[^"]*"[^>]*><path d="([^"]*)"/g), ([, path]) => [(path.match(/V/g) || []).length + 1, (path.match(/H/g) || []).length + 1]);
}

describe("grilles on the flat drawing", () => {
  it("reads a spec's grilles like services/windowcity/layout.py drawn_grilles", () => {
    expect(drawnGrilles(grid(2, 3, "SDL", "Two-Tone"))).toEqual({ across: 2, down: 3, style: "sdl", colour: "two-tone" });
    expect(drawnGrilles({ squares: 4, across: 2, down: 2 })).toEqual({ across: 2, down: 2, style: "colonial", colour: "white" });
    for (const none of [null, undefined, {}, { across: 2, down: 2 }, { squares: 8 }, { squares: 4, across: "two", down: 2 }]) expect(drawnGrilles(none)).toBeNull();
  });

  it("places the bars, leaving the middle to a meeting rail", () => {
    expect(grilleBarPositions(4, 10, 40)).toEqual([20, 30, 40]);
    expect(grilleBarPositions(4, 10, 40, true)).toEqual([20, 40]);
    expect(grilleBarPositions(3, 0, 30, true)).toEqual([10, 20]);
    expect(grilleBarPositions(1, 0, 30)).toEqual([]);
  });

  it("draws one grid in every section, and a section's own instead where it has one", () => {
    expect(squaresIn(draw({ layout: TRIO, width: 96, height: 60, grilles: grid(2, 3) }))).toEqual([[2, 3], [2, 3], [2, 3]]);
    const own = { ...TRIO, children: TRIO.children.map((child, index) => (index === 1 ? { ...child, grilles: grid(4, 4) } : child)) };
    expect(squaresIn(draw({ layout: own, width: 96, height: 60, grilles: grid(2, 4) }))).toEqual([[2, 4], [4, 4], [2, 4]]);
    expect(squaresIn(draw({ layout: own, width: 96, height: 60 }))).toEqual([[4, 4]]);
  });

  it("draws the squares saved with the estimate", () => {
    const section = { index: 1, x: 0, y: 0, width: 36, height: 48, op: "casement", hinge: "left" };
    const geometry = (grilles?: unknown) => ({ width: 36, height: 48, exterior_colour: "black", sections: [{ ...section, ...(grilles ? { grilles } : {}) }] });
    const colonial = draw({ geometry: geometry({ across: 2, down: 4, style: "colonial", colour: "white" }) });
    expect(squaresIn(colonial)).toEqual([[2, 4]]);
    expect(colonial).toContain(`stroke="${FRAME_SWATCHES.white.fill}"`);
    expect(colonial.indexOf("data-grilles")).toBeLessThan(colonial.indexOf("stroke-dasharray")); // under the swing lines
    expect(squaresIn(draw({ geometry: geometry({ across: 3, down: 3, style: "sdl", colour: "two-tone" }) }))).toEqual([[3, 3]]);
  });

  it("leaves a window without grilles as it was", () => {
    const plain = draw({ layout: TRIO, width: 96, height: 60 });
    expect(plain).not.toContain("data-grilles");
    expect(draw({ layout: TRIO, width: 96, height: 60, grilles: {} })).toBe(plain);
  });

  it("colours the bars as seen from outside", () => {
    expect(grilleColourFor("white", "black")).toBe(frameColourFor("white"));
    expect(grilleColourFor("two-tone", "dark bronze")).toBe(frameColourFor("dark bronze"));
    expect(grilleColourFor("brass", "white").fill).toBe("#c9a43c");
  });

  it("draws a saved line's grilles before it is priced", () => {
    const shown = (spec: Record<string, unknown>) => squaresIn(draw({ ...layoutFromLegacySpec(spec)! }));
    expect(shown({ type: "window", style: "WC-175", width: 36, height: 48, grilles: grid(3, 3) })).toEqual([[3, 3]]);
    expect(shown({ type: "unit", width: 96, height: 60, layout: TRIO, grilles: grid(2, 2) })).toEqual([[2, 2], [2, 2], [2, 2]]);
    const lites = [{ style: "WC-175", width: 30, height: 60, grilles: grid(2, 4) }, { style: "WC-100", width: 30, height: 60 }];
    expect(shown({ type: "combination", layout: { cols: 2, rows: 1 }, lites })).toEqual([[2, 4]]);
  });
});
