import { describe, expect, it } from "vitest";

import type { UsualSetup } from "@/lib/api";
import { setupOptions, startFromUsual, usualLine, usualParts } from "@/lib/usualSetup";

const PLAIN = { colour_ext: "white", colour_int: "white", loe180: true, i89: false, gas: "argon", triple: false, brickmould: false, wood_jamb: true, jamb_depth: '5 1/2"', unit_series: "classic", width: 30 };

const USUAL: UsualSetup = {
  setup: { unit_series: "heritage_maximum", colour_ext: "black", colour_int: "white", glazing: { loe180: true, i89: false, triple: true, gas: "90/5" }, brickmould: true, wood_jamb: true, jamb_depth: '6 1/4"' },
  summary: 'Heritage Maximum, black, triple, argon-krypton, brickmould, 6 1/4" jamb',
  fallback: false,
  based_on: { windows: 120, estimates: 14 },
  shares: {},
};

describe("the usual setup", () => {
  it("starts an untouched draft from it, frame line included", () => {
    const next = startFromUsual(PLAIN, PLAIN, USUAL, { extra: { unit_series: USUAL.setup.unit_series } });
    expect(next).toMatchObject({ colour_ext: "black", triple: true, gas: "90/5", brickmould: true, jamb_depth: '6 1/4"', unit_series: "heritage_maximum", width: 30 });
  });

  it("leaves a draft someone already changed", () => {
    expect(startFromUsual({ ...PLAIN, colour_ext: "charcoal" }, PLAIN, USUAL)).toBeNull();
    expect(startFromUsual({ ...PLAIN, unit_series: "heritage" }, PLAIN, USUAL, { extra: { unit_series: "heritage_maximum" } })).toBeNull();
    expect(startFromUsual(PLAIN, PLAIN, null)).toBeNull();
  });

  it("names argon-krypton as the measure sheet does", () => {
    expect(setupOptions(USUAL.setup, ["argon", "50/50", "krypton"]).gas).toBe("50/50");
    expect(setupOptions(USUAL.setup, ["argon", "90/5", "krypton"]).gas).toBe("90/5");
  });

  it("says where the start came from", () => {
    expect(usualLine(USUAL)).toBe('Starts as your usual setup: Heritage Maximum, black, triple, argon-krypton, brickmould, 6 1/4" jamb. Read from 120 windows on 14 past estimates.');
    expect(usualLine({ ...USUAL, fallback: true, summary: "Classic" })).toMatch(/^Starts as the Good package: Classic\. Too few/);
    expect(usualLine(USUAL, { short: true })).toBe("Started as your usual setup, read from 120 windows on 14 past estimates.");
    expect(usualParts(USUAL)).toEqual({ headline: "Started from your usual setup", summary: USUAL.summary, why: "Read from 120 windows on 14 past estimates." });
    expect(usualParts({ ...USUAL, fallback: true }).headline).toBe("Started from the Good package");
  });
});
