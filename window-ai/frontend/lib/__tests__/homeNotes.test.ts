import { describe, expect, it } from "vitest";
import { CARES, caresIn, doorAnswers, doorFrameColours, helpsWith, houseFor, memoWith, restSaving, toggleCare, wallFor, windowAnswers, windowColours } from "@/lib/homeNotes";
import { mainWindow, newWindow, usualType } from "@/lib/windowWalkthrough";

const DOUBLE = { triple: false, coat: "std" as const, laminated: [], line: "Classic frame, white outside", lowest: true };

describe("what both designers know about the home", () => {
  it("keeps what matters as one line of the staff memo, and reads it back", () => {
    const all = CARES.map((item) => item.key);
    expect(caresIn(memoWith("", all))).toEqual(all);
    const memo = memoWith("Balance by cheque\nGate code is with the customer", ["noise", "cold"]);
    expect(memo).toBe("Balance by cheque\nGate code is with the customer\nWhat matters to them: cold rooms or drafts, street noise.");
    // Said again, changed, or taken back: the rep's own words never move.
    expect(memoWith(memo, ["cold", "noise"])).toBe(memo);
    expect(memoWith(memo, ["price"])).toBe("Balance by cheque\nGate code is with the customer\nWhat matters to them: a good price.");
    expect(memoWith(memo, [])).toBe("Balance by cheque\nGate code is with the customer");
    expect(memoWith("Balance by cheque", [])).toBe("Balance by cheque");
    expect(caresIn("Balance by cheque, street noise")).toEqual([]);
    expect(caresIn(null)).toEqual([]);
  });

  it("carries the house from one designer to the other, and back", () => {
    for (const wall of ["brick", "stone", "stucco", "dark"] as const) expect(wallFor(houseFor({ wall })!)).toBe(wall);
    // The house picked with the doors stays, until the wall is changed with the windows.
    expect(houseFor({ house: "modern", wall: "stone" })).toBe("modern");
    expect(houseFor({ house: "modern", wall: "brick" })).toBe("brick");
    expect(houseFor({})).toBeNull();
  });

  it("marks only what helps with something the customer said", () => {
    expect(helpsWith([], ["cold", "damp"])).toBeNull();
    expect(helpsWith(["price"], ["cold", "damp"])).toBeNull();
    expect(helpsWith(["damp"], ["cold", "damp"])).toBe("Helps with wet glass");
    expect(toggleCare(["price"], "cold")).toEqual(["cold", "price"]);
    expect(toggleCare(["cold", "price"], "cold")).toEqual(["price"]);
  });

  it("answers each thing once, with what would help when the windows don't yet", () => {
    const open = windowAnswers(["cold", "damp", "noise", "price"], DOUBLE);
    expect(open.map((item) => [item.cares, item.done, item.act?.key])).toEqual([
      [["cold", "damp"], false, "panes:triple"], [["noise"], false, "windows"], [["price"], true, undefined],
    ]);
    const done = windowAnswers(["cold", "damp", "noise", "safe", "price"], { ...DOUBLE, triple: true, laminated: ["the living room"], lowest: false });
    expect(done.map((item) => [item.cares, item.done])).toEqual([[["cold", "damp"], true], [["noise", "safe"], true], [["price"], false]]);
    expect(windowAnswers(["price"], { ...DOUBLE, lowest: null })).toEqual([]); // nothing is said about a price not known yet
    expect(doorAnswers(["cold", "safe", "noise", "price"], { material: "fiberglass", both: true, line: "" }).map((item) => [item.cares, item.act?.key])).toEqual([[["cold", "safe"], undefined], [["price"], "material:steel"]]);
    expect(doorAnswers(["price", "sun"], { material: "fiberglass", both: false, line: "" }).map((item) => item.cares)).toEqual([["sun"]]);
  });

  it("finds the colours round the doors and of the windows", () => {
    const door = (colours: unknown) => ({ spec: { pipeline: { colours } } });
    expect(doorFrameColours([
      door({ exterior: { type: "stained", colour: "Teak" }, frame: { mode: "split", exterior: { type: "painted", colour: "Black" } } }),
      door({ exterior: { type: "white" }, frame: { mode: "match", exterior: null } }),
      { spec: { material: "steel" } },
    ])).toEqual(["black", "white"]);
    expect(windowColours({ windows: [{ spec: {} }, { spec: { colour_ext: "black" } }], tiers: [{ window_overrides: { colour_ext: "dark bronze" } }, { window_overrides: {} }] })).toEqual(["white", "black", "dark bronze"]);
  });

  it("says what one job saves only when both prices are the estimate's own", () => {
    const own = { total: 8560.74, project_total: 16351.6 };
    const pricing = { totals: { total: 8026.97 } };
    expect(restSaving({ pricing }, own)).toBe(236.11);
    expect(restSaving({ pricing, tiers: [{}] }, own)).toBeNull();
    expect(restSaving({ pricing, commercial: { agreed_customer_total: 15000 } }, own)).toBeNull();
    expect(restSaving({ pricing: null }, own)).toBeNull();
    expect(restSaving({ pricing }, { total: 8560.74, project_total: 16587.71 })).toBeNull(); // the rest costs the same
  });

  it("starts each room with its usual window, and shows the house on its biggest", () => {
    expect(["Living room", "Kitchen", "Bathroom", "Bedroom 2", "Primary bedroom", "Stairs"].map(usualType)).toEqual(["three", "slider", "awning", "casement", "twin", "picture"]);
    const windows = [newWindow("a", "awning", "Bathroom"), newWindow("b", "three", "Living room"), newWindow("c", "casement", "Office")];
    expect(mainWindow(windows).id).toBe("b");
    expect(mainWindow([windows[0]]).id).toBe("a");
  });
});
