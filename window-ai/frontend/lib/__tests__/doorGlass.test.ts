import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tint } from "@/components/DoorDrawing";
import { GLASS_DESIGN_KEYS, glassDesignKey, glassDesignSrc } from "@/lib/doorGlass";
import data from "../doorGlass.data.json";

describe("door drawing accuracy", () => {
  it("reads the same glass design library as the server", () => {
    const config = JSON.parse(readFileSync(join(__dirname, "../../../config/door_glass.json"), "utf8"));
    expect(data).toEqual(config);
    expect(GLASS_DESIGN_KEYS).toHaveLength(17);
  });

  it("names a design's picture as the rep picked it, and serves only library pictures", () => {
    expect(glassDesignKey("Riverton")).toBe("riverton");
    expect(glassDesignKey(" canterbury ")).toBe("canterbury");
    expect(glassDesignKey("Allure")).toBeUndefined();
    expect(glassDesignSrc("riverton")).toBe("/door-glass/riverton.jpg");
    expect(glassDesignSrc("../x")).toBeNull();
    expect(glassDesignSrc("toString")).toBeNull();
  });

  it("tints panels over a stain see-through, so the grain shows", () => {
    expect(tint("#3e2517", -14, false).fill).toMatch(/^rgb/);
    expect(tint("#3e2517", 0, true)).toEqual({ fill: "none" });
    const light = tint("#3e2517", 42, true);
    const dark = tint("#3e2517", -42, true);
    expect(light.fill).toBe("#fff");
    expect(dark.fill).toBe("#000");
    expect(light.fillOpacity).toBeGreaterThan(0);
    expect(dark.fillOpacity).toBeLessThanOrEqual(0.85);
  });
});
