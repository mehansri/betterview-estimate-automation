import { describe, expect, it } from "vitest";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { panelsFor, patioDrawing, SLIDING_FALLBACK, slidingRowFor, TRANSOM_HALF_JOINT_IN } from "@/lib/patioLayout";
import type { QuoteLineInput } from "@/lib/api";

// The same strings and sizes as tests/test_door_options_and_insights.py (backend), except the
// screen writes "argon gas" where the printed estimate writes "Argon gas", as it always has.
const LOE = { loe180: true, gas: "argon" };

describe("custom doors, transoms and sidelites: wording", () => {
  it("names a sidelite and a transom ordered on their own", () => {
    const sidelite = { type: "patio_lite", kind: "sidelite", width: 42, height: 79.5, colour_ext: "white", glazing: LOE } as QuoteLineInput;
    const transom = { ...sidelite, kind: "transom", width: 72, height: 14, colour_ext: "jet black" } as QuoteLineInput;
    expect(describeWindowSpec(sidelite)).toBe("Patio door sidelite - 42 x 79.5 in - Exterior colour: white - LoE 180 - argon gas");
    expect(describeWindowSpec(transom)).toBe("Patio door transom - 72 x 14 in - Exterior colour: jet black - LoE 180 - argon gas");
  });

  it("reads a custom door with every option in full", () => {
    const spec = {
      type: "patio_sliding", operation: "OX", width: 70, height: 94, colour_ext: "white",
      glazing: { ...LOE, laminated: true, blinds: true }, security_bar: true, handle: "classic-14", grilles: { style: "prairie" },
    } as QuoteLineInput;
    expect(describeWindowSpec(spec)).toBe(
      "Sliding patio door - 70 x 94 in - OX - Exterior colour: white - LoE 180 - Laminated glass - Blinds between the glass - argon gas - Prairie grilles - Security bar - Classic-14 handle",
    );
  });

  it("names custom paint after the grilles", () => {
    const spec = {
      type: "patio_sliding", nominal_ft: 6, operation: "OX", colour_ext: "white", glazing: LOE,
      accessories: [{ kind: "brickmould", name: "Brickmould EP326 installed" }],
      custom_paint_exterior: true, custom_paint_brickmould: true, kick_lock: true,
    } as QuoteLineInput;
    expect(describeWindowSpec(spec)).toBe(
      "Sliding patio door - 6 ft - OX - Exterior colour: white - LoE 180 - argon gas - Brickmould EP326 installed - Custom painted exterior - Painted brickmould - Kick lock",
    );
  });

  it("gives a standard door's transom height", () => {
    const spec = { type: "patio_sliding", nominal_ft: 6, operation: "OX", transom_height: 12, colour_ext: "white", glazing: LOE } as QuoteLineInput;
    expect(describeWindowSpec(spec)).toBe("Sliding patio door - 6 ft - OX - Transom above, 12 in high - Exterior colour: white - LoE 180 - argon gas");
  });
});

describe("custom doors, transoms and sidelites: drawings", () => {
  it("draws a sidelite as one fixed lite", () => {
    expect(patioDrawing({ type: "patio_lite", width: 24, height: 79.5 })).toEqual({ layout: { op: "fixed" }, width: 24, height: 79.5 });
  });

  it("puts a transom above the door and adds half the steel joint", () => {
    const drawn = patioDrawing({ type: "patio_sliding", nominal_ft: 6, operation: "OX", transom_height: 12 });
    expect(drawn?.width).toBeCloseTo(71.625);
    expect(drawn?.height).toBeCloseTo(79.5 + 12 + TRANSOM_HALF_JOINT_IN);
    expect(drawn?.layout).toMatchObject({ split: "rows", sizes: [12, "*"], children: [{ op: "fixed" }, { split: "cols" }] });
  });

  it("draws a custom door at its own size", () => {
    const drawn = patioDrawing({ type: "patio_sliding", operation: "OX", width: 70, height: 94 });
    expect([drawn?.width, drawn?.height]).toEqual([70, 94]);
  });

  it("prices a custom width as the next standard door up with as many panels", () => {
    expect(panelsFor("OXXO")).toBe(4);
    expect(slidingRowFor(SLIDING_FALLBACK, 70, 2)?.nominal_ft).toBe(6);
    expect(slidingRowFor(SLIDING_FALLBACK, 72, 2)?.nominal_ft).toBe(8);   // 72" is past the 6' door's 71 5/8"
  });
});
