import { describe, expect, it } from "vitest";
import { ARCH_PRESETS, ARCHES, archLeaf, heightForWidth, shapeLabel, shapeOutline, trimShape, type SectionShape } from "@/lib/arches";
import { claudeStyleFor, readClaudeHandoff } from "@/lib/claudeHandoff";
import { applyPackageToSpec } from "@/lib/housePackages";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { layoutFromLegacySpec, splitSection, tryResolveLayout, updateLeaf } from "@/lib/windowLayout";
import type { HousePackage, QuoteCatalog, QuoteLineInput } from "@/lib/api";
import cases from "./arches.fixture.json";

const half = archLeaf("half_round")!;

describe("arches", () => {
  it("names and outlines each shape as the PDF does", () => {
    for (const item of cases) {
      const shape = item.shape as SectionShape;
      expect(shapeLabel(shape)).toBe(item.label);
      shapeOutline(shape, item.w, item.h)!.flat().forEach((value, index) => expect(value).toBeCloseTo(item.outline.flat()[index], 2));
    }
    expect(new Set(cases.map((item) => item.label)).size).toBe(ARCHES.length);
  });

  it("goes back to a plain window when another type is picked or it is divided", () => {
    expect(updateLeaf(half, [], { op: "casement", hinge: "left" })).toEqual({ op: "casement", hinge: "left" });
    expect(updateLeaf(half, [], { glazing: { tempered: 2 } })).toMatchObject({ style: "HC-151", shape: half.shape });
    expect(splitSection(half, [], "cols")).toMatchObject({ children: [{ op: "slim_fixed" }, { op: "slim_fixed" }] });
    expect(JSON.stringify(splitSection(half, [], "cols"))).not.toContain("shape");
  });

  it("gives a mulled unit its trim's shape, and none to a single window or a plain unit", () => {
    const over = ARCH_PRESETS.find((item) => item.id === "half_round_over_fixed")!;
    expect(trimShape(over.layout)).toEqual({ shape: { family: "architectural", name: "half round" } });
    expect(trimShape(half)).toEqual({});
    expect(trimShape({ split: "cols", children: [{ op: "fixed" }, { op: "fixed" }] })).toEqual({});
  });

  it("starts every preset at a size its shape can be", () => {
    for (const preset of ARCH_PRESETS) {
      for (const section of tryResolveLayout(preset.layout, preset.width, preset.height).resolved!.sections) {
        const height = section.node.shape && heightForWidth(section.node.shape, section.width);
        if (height) expect(section.height).toBe(height);
      }
    }
  });

  it("opens an imported arch with its shape, and keeps it through a house package", () => {
    const line = { type: "window", style: "HC-151", width: 48, height: 24, shape: half.shape } as unknown as QuoteLineInput;
    expect(layoutFromLegacySpec(line as Record<string, unknown>)!.layout).toEqual(half);
    const series = (id: string, styles: Record<string, string>) => ({ id, label: id, operations: Object.keys(styles), styles });
    const catalog = { accessories: { brickmould: [{ name: '1" brickmould (classic)' }, { name: '1" brickmould (heritage)' }] }, layout: { default_series: "classic", operations: [], presets: [], series: [
      series("classic", { fixed: "WC-175", slim_fixed: "WC-150" }), series("heritage_maximum", { fixed: "HC-476", slim_fixed: "HC-451" }),
    ] } } as unknown as QuoteCatalog;
    const pkg = { id: "h", name: "Heritage", series: "heritage_maximum", glazing: { loe180: true, triple: true, gas: "90/5" }, door_glazing: {}, why: [], includes: [], energy: {} } as unknown as HousePackage;
    const mulled = { split: "rows", sizes: [24, "*"], children: [half, { op: "fixed", style: "WC-175" }] };
    const made = applyPackageToSpec({ type: "unit", series: "classic", width: 48, height: 84, layout: mulled } as unknown as QuoteLineInput, pkg, catalog).spec as unknown as Record<string, unknown>;
    expect(made.layout).toEqual({ ...mulled, children: [half, { op: "fixed" }] });
    expect((applyPackageToSpec(line, pkg, catalog).spec as unknown as Record<string, unknown>).style).toBe("HC-151");
    // An arch on its own is a Heritage frame whatever the house is in.
    const alone = applyPackageToSpec({ type: "unit", series: "classic", width: 48, height: 24, layout: half } as unknown as QuoteLineInput, { ...pkg, series: "classic" }, catalog).spec as unknown as { accessories: unknown[] };
    expect(alone.accessories).toContainEqual({ kind: "brickmould", name: '1" brickmould (heritage)' });
  });

  it("names the arch in the description", () => {
    expect(describeWindowSpec({ type: "unit", series: "classic", width: 48, height: 24, layout: half } as unknown as QuoteLineInput)).toContain("Heritage (HC-100 series) half round arch window");
  });

  it("takes an arch from a Claude draft, and leaves one it doesn't know for the rep", () => {
    const payload = Buffer.from(JSON.stringify({ id: "d1", windows: [{ type: "fixed", width: 48, height: 24, shape: "half_round" }] })).toString("base64url");
    expect(readClaudeHandoff(`#claude=${payload}`)!.windows[0].shape).toBe("half_round");
    expect(claudeStyleFor("fixed", null, "half_round")).toBe("arch:half_round");
    expect(claudeStyleFor("fixed", null, "starburst")).toBe("");
    expect(claudeStyleFor("casement", null, "half_round")).toBe("");
  });
});
