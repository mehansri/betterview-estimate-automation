import { describe, expect, it } from "vitest";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { activeGlass, temperedChoices, temperedFor, temperedSides, WINDOW_GLASS } from "@/lib/productOptions";

const glazing = { loe180: true, gas: "argon" };
const layout = { split: "rows" as const, sizes: [40, 20], children: [{ op: "casement" as const, hinge: "left" as const }, { op: "fixed" as const, glazing: { tempered: 2 } }] };
const unit = { type: "unit" as const, series: "classic", width: 60, height: 60, colour_ext: "white", glazing, layout };

// Same cases as test_tempered_glass_on_one_section_charges_that_section_only (services/descriptions.py).
describe("tempered glass", () => {
  it("says which section is tempered, once", () => {
    expect(describeWindowSpec(unit)).toContain("Casement (left) 60 x 40, Fixed 60 x 20 tempered glass (both sides)");
    const whole = describeWindowSpec({ ...unit, glazing: { ...glazing, tempered: 2 } });
    expect(whole).toContain("LoE 180 - Tempered glass (both sides) - argon gas");
    expect(whole.match(/empered/g)).toHaveLength(1);
    expect(describeWindowSpec({ ...unit, width: 30, layout: { op: "fixed", glazing: { tempered: 1 } } })).toContain("30 x 60 in - Tempered glass (one side)");
  });

  it("is not said of patio doors, whose glass already is", () => {
    expect(describeWindowSpec({ type: "patio_sliding", nominal_ft: 6, glazing: { tempered: 2 } })).not.toContain("empered");
  });

  it("reads back 0, 1, 2 or 3 panes and leaves the glass package as it was", () => {
    expect([undefined, true, "2", 1, 3, 4].map(temperedSides)).toEqual([0, 0, 2, 1, 3, 0]);
    expect(activeGlass(WINDOW_GLASS, { ...WINDOW_GLASS[0].patch, tempered: 2 } as never)?.id).toBe(WINDOW_GLASS[0].id);
  });

  // An imported Window City triple tempered on every pane (Tempered/Tempered/Tempered) keeps all three.
  it("offers and keeps all three panes on triple glass only", () => {
    expect(temperedChoices(true).map((choice) => choice.id)).toEqual([0, 1, 2, 3]);
    expect(temperedChoices(false).map((choice) => choice.id)).toEqual([0, 1, 2]);
    expect([temperedFor(3, true), temperedFor(3, false), temperedFor(1, false)]).toEqual([3, 2, 1]);
    expect(describeWindowSpec({ ...unit, glazing: { ...glazing, triple: true, gas: "90/5", tempered: 3 } })).toContain("Tempered glass (all three panes)");
  });
});
