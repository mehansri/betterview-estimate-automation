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
