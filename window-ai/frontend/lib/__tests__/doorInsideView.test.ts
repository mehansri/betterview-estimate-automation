import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DoorDrawing from "@/components/DoorDrawing";

(globalThis as unknown as { React: typeof React }).React = React; // the components use the classic JSX runtime

const door = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(DoorDrawing, {
  doors: 1, sidelites: 0, transom: false, width: 36, heightIn: 80, slabColour: "#1f2328", frameColour: "#1f2328", lock: "multipoint", ...extra,
} as never));

describe("door handle side and inside view", () => {
  it("draws the outside without hinges, and the inside mirrored with hinges and a thumb turn", () => {
    const outside = door({});
    const inside = door({ inside: true });
    expect(outside).not.toContain("scale(-1 1)\"><rect x=\"-1.5\"");
    expect(inside).toContain("translate(40 0) scale(-1 1)");
    // Three hinges, and no brickmould, from inside.
    expect((inside.match(/height="4" rx="0.2"/g) || []).length).toBe(3);
    expect((outside.match(/height="4" rx="0.2"/g) || []).length).toBe(0);
    expect(inside).not.toContain('x="-1.5" y="-1.5"');
    expect(inside).toContain('fill="#cfd4d8"');
  });

  it("moves the handle to the left edge when the hinges are on the right", () => {
    const plateX = (svg: string) => Number(svg.match(/<rect x="([\d.]+)" y="[\d.]+" width="1.6" height="11"/)![1]);
    expect(plateX(door({ hingeSide: "left" }))).toBeGreaterThan(30);
    expect(plateX(door({ hingeSide: "right" }))).toBeLessThan(10);
  });

  it("mirrors the design and glass of a door hinged on the right and of a double's right-hand door", () => {
    // Palma's faces are drawn with the handle on the right; Linea's slots sit on the hinge side (x 0.13-0.49).
    const face = [{ t: "slot", x: 0.13, y: 0.5, w: 0.36 }];
    const mirrors = (svg: string) => svg.match(/<g transform="translate\(([\d.]+) 0\) scale\(-1 1\)">/g) || [];
    expect(mirrors(door({ face, hingeSide: "left" }))).toHaveLength(0);
    // A single hinged right: its slab (x 2 to 38) mirrored about its middle.
    expect(mirrors(door({ face, hingeSide: "right" }))).toEqual(['<g transform="translate(40 0) scale(-1 1)">']);
    // A pair: the left door as drawn, the right one (x 38 to 74) mirrored, whichever is the everyday door.
    for (const hingeSide of ["left", "right"]) expect(mirrors(door({ face, doors: 2, hingeSide }))).toEqual(['<g transform="translate(112 0) scale(-1 1)">']);
  });
});

describe("door on a house", () => {
  it("has the website's entrance photo for doors with sidelites", async () => {
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const scenes = (await import("../doorScenes.json")).default as Array<{ src: string; sidelites: number[]; box: number[] }>;
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) {
      expect(existsSync(join(__dirname, "../../public", scene.src))).toBe(true);
      expect(scene.box).toHaveLength(4);
      expect(scene.sidelites.every((count) => count >= 1)).toBe(true);
    }
  });

  it("stretches a fitted door to fill the opening, without labels", () => {
    const svg = door({ fit: true, showDimensions: true });
    expect(svg).toContain('preserveAspectRatio="none"');
    expect(svg).toContain('viewBox="0 0 40 83.5"');
    expect(svg).not.toContain("<text");
  });
});

describe("top lites on blank-top slabs", () => {
  it("puts 4 Panel BT's half moon above its four panels, as the PDF does", async () => {
    const { doorFace } = await import("@/lib/doorFaces");
    const { faceTop, glassLites } = await import("@/components/DoorDrawing");
    const face = doorFace("steel", "4-panel-bt")!.elements;
    const band = faceTop(face, 80)!;
    expect(band).toBeCloseTo(16.8);
    const [half] = glassLites("Half-Moon", 36, 80, false, { band });
    expect([half.w, half.h, half.shape]).toEqual([22, 10, "half"]);
    expect(half.y).toBeCloseTo(3.4);
    expect(glassLites("22x10 Camber", 36, 80, false, { band })[0].shape).toBe("camber");
    const svg = door({ face, doorGlass: { size: "Half-Moon", family: "clear" }, slabColour: "#f8fafc", frameColour: "#f8fafc" });
    // Four raised panels: each has its four bevel faces.
    expect((svg.match(/<polygon/g) || []).length).toBeGreaterThanOrEqual(4 * 6);
  });
});

describe("every model's glass, screen and PDF alike", () => {
  it("places glass exactly as the server does (tests/test_door_drawing_accuracy.py keeps doorLites.expected.json current)", async () => {
    const expected = (await import("./doorLites.expected.json")).default as unknown as Record<string, Array<[number, number, number, number, string]>>;
    const { doorFace } = await import("@/lib/doorFaces");
    const { glassLayout, glassLites } = await import("@/components/DoorDrawing");
    const round = (value: number) => Math.round(value * 100) / 100;
    for (const [key, lites] of Object.entries(expected)) {
      const [material, model, h, w, ...rest] = key.split("/");
      const size = rest.join("/");
      const face = doorFace(material, model)?.elements ?? null;
      const got = glassLites(size, Number(w), Number(h), false, glassLayout(face, Number(w), Number(h)));
      expect(got.length, key).toBe(lites.length);
      // Within a hundredth: Python rounds halves to even (14.125 -> 14.12), JavaScript up.
      got.forEach((lite, i) => {
        const [x, y, lw, lh, shape] = lites[i];
        expect(lite.shape, key).toBe(shape);
        [[lite.x, x], [lite.y, y], [lite.w, lw], [lite.h, lh]].forEach(([mine, theirs]) => expect(Math.abs(round(mine as number) - (theirs as number)), key).toBeLessThan(0.011));
      });
    }
  });
});

describe("a door on a photo of a house", () => {
  const lit = { sidelites: 2, sideliteGlass: [{ size: 'up to 27.5"', family: "clear" }, { size: 'up to 27.5"', family: "clear" }] };

  it("shows the photo's own reflection in clear glass, and no reflection in frosted glass", () => {
    const onHouse = door({ ...lit, fit: true, photo: { glass: "/door-openings/stone-glass.webp" } });
    expect((onHouse.match(/stone-glass\.webp/g) || []).length).toBe(2);
    const frosted = lit.sideliteGlass.map((part) => ({ ...part, family: "sandblast" }));
    expect(door({ ...lit, sideliteGlass: frosted, fit: true, photo: { glass: "/door-openings/stone-glass.webp" } })).not.toContain("stone-glass.webp");
  });

  it("leaves the plain drawing, which the estimate uses, as it was", () => {
    const plain = door(lit);
    expect(plain).not.toContain("<image");
    // The white line inside the edge of the glass belongs to the drawing only.
    expect(plain).toContain('stroke="#ffffff"');
    expect(door({ ...lit, fit: true, photo: {} })).not.toContain('stroke="#ffffff"');
  });
});
