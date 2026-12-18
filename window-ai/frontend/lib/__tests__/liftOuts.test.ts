import { describe, expect, it } from "vitest";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { sectionLabel } from "@/lib/windowLayout";
import type { QuoteLineInput } from "@/lib/api";

// Lift-out sliders (WC-325 / WC-350) and vent latches, as imported from
// Window City orders; worded like services/descriptions.py.
describe("lift-outs and vent latches", () => {
  it("names a lift-out by its style", () => {
    expect(sectionLabel({ op: "single_slider", style: "WC-325" })).toBe("Lift-out single slider");
    expect(sectionLabel({ op: "double_slider", style: "WC-350" })).toBe("Lift-out double slider");
    expect(sectionLabel({ op: "double_slider" })).toBe("Double slider");
    expect(sectionLabel({ op: "single_slider", end_vent: true })).toBe("End-vent slider (XOX)");
  });

  it("words a single window and a section like the printed estimate", () => {
    const single = {
      type: "unit", series: "classic", width: 39, height: 39, colour_ext: "white",
      glazing: { loe180: true, gas: "argon" }, layout: { op: "double_slider", style: "WC-350", vent_latches: true },
    } as unknown as QuoteLineInput;
    const text = describeWindowSpec(single);
    expect(text).toContain("lift-out double slider window");
    expect(text).toContain("Vent latches");

    const mulled = {
      ...single, width: 68, height: 67,
      layout: { split: "rows", sizes: [44.6667, "*"], children: [{ op: "slim_fixed" }, { op: "double_slider", style: "WC-350", vent_latches: true }] },
    } as unknown as QuoteLineInput;
    expect(describeWindowSpec(mulled)).toContain("Lift-out double slider 68 x 22.333 with vent latches");
  });
});
