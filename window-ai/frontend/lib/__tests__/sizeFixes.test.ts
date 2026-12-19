import { describe, expect, it } from "vitest";
import type { QuoteCatalog } from "../api";
import { layoutFit, presetsThatFit } from "../sizeFixes";
import fixture from "./windowFit.fixture.json";

const catalog = { styles: fixture.styles, layout: fixture.layout } as unknown as QuoteCatalog;
const ids = (list: Array<{ id: string }>) => list.map((item) => item.id);

describe("fixes found on the screen", () => {
  it("grades a layout by its worst section", () => {
    const twin = catalog.layout!.presets.find((preset) => preset.id === "twin_casement")!;
    expect(layoutFit(catalog, "classic", twin.layout, 60, 50, false).status).toBe("fits");
    expect(layoutFit(catalog, "classic", twin.layout, 60, 80, false)).toMatchObject({ status: "no", reason: expect.stringMatching(/taller than 72"/) });
  });

  it("offers layouts made at the size, the window's own type first", () => {
    // A 60" casement is too wide for one sash: two casements, or a casement with a fixed window, are made.
    const wide = presetsThatFit(catalog, "classic", 60, 50, false, "casement");
    expect(wide.length).toBe(2);
    for (const preset of wide) {
      expect(layoutFit(catalog, "classic", preset.layout, 60, 50, false).status).toBe("fits");
      expect(JSON.stringify(preset.layout)).toContain("casement");
    }
    // An 84" tall casement: the sashes must be shorter, so the layouts split it top and bottom.
    const tall = presetsThatFit(catalog, "classic", 36, 84, false, "casement");
    expect(tall.length).toBeGreaterThan(0);
    for (const preset of tall) expect(layoutFit(catalog, "classic", preset.layout, 36, 84, false).status).not.toBe("no");
    // A picture window past what is made in one frame or on request, divided.
    const huge = presetsThatFit(catalog, "classic", 140, 60, false, "fixed", 3);
    expect(ids(huge).length).toBeGreaterThan(0);
    expect(presetsThatFit(null, "classic", 60, 50, false, "casement")).toEqual([]);
  });
});
