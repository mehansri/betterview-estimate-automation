import { describe, expect, it } from "vitest";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { glassRecord, isTwoSashWindow } from "@/lib/productOptions";
import type { QuoteLineInput } from "@/lib/api";

// Window City prices frost per sash on hung windows and sliders (Cantor, order 125401063).
describe("frost or tint on one sash", () => {
  it("is offered on hung windows and sliders only", () => {
    expect(isTwoSashWindow({ op: "single_hung" })).toBe(true);
    expect(isTwoSashWindow({ op: "double_slider" })).toBe(true);
    expect(isTwoSashWindow({ op: "casement", hinge: "left" })).toBe(false);
    expect(isTwoSashWindow({ split: "cols", sizes: ["*", "*"], children: [{ op: "single_hung" }, { op: "fixed" }] })).toBe(false);
  });

  it("is recorded only with a frost or tint", () => {
    expect(glassRecord({ frost_tint: true, tint: "frosted", tint_one_sash: true })).toEqual({ tint: "frosted", tint_one_sash: true });
    expect(glassRecord({ frost_tint: false, tint_one_sash: true })).toEqual({});
  });

  it("is worded like the printed estimate", () => {
    const spec = {
      type: "unit", series: "classic", width: 20, height: 36, colour_ext: "white", layout: { op: "single_hung" },
      glazing: { loe180: true, gas: "argon", frost_tint: true, tint: "frosted", tint_one_sash: true },
    } as unknown as QuoteLineInput;
    expect(describeWindowSpec(spec)).toContain("Frosted glass on one sash");
  });
});
