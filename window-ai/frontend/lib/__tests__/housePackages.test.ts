import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { HousePackage, QuoteCatalog, QuoteLineInput } from "@/lib/api";
import { applyPackageToSpec, draftMatchesPackage, forCustomer, packageDraftPatch, packageEnergyLine, packageGlazing, packageStar, seriesProblem, styleInSeries } from "@/lib/housePackages";
import { brickmouldFor } from "@/lib/productOptions";
import type { LayoutNode } from "@/lib/windowLayout";

const CATALOG = {
  accessories: {
    brickmould: [{ name: '1" brickmould (classic)' }, { name: '1" brickmould (heritage)' }, { name: '2" brickmould (heritage)' }],
  },
  wood_jamb: { default: '5 1/2"', patio_default: '4 1/2"', finish: "primed", depths: [{ name: '4 1/2"', depth_in: 4.5, price_lf: 5 }, { name: '5 1/2"', depth_in: 5.5, price_lf: 6 }, { name: '7 1/2"', depth_in: 7.5, price_lf: 8 }], custom_max_in: 7.5 },
  layout: {
    default_series: "classic",
    operations: [],
    presets: [],
    series: [
      { id: "classic", label: "Classic", operations: ["fixed", "casement", "awning", "slim_fixed", "single_slider", "double_slider", "single_hung", "double_hung"], styles: { casement: "WC-100", awning: "WC-125", slim_fixed: "WC-150", fixed: "WC-175", single_slider: "WC-200", single_hung: "WC-201", double_slider: "WC-250", double_hung: "WC-251" } },
      { id: "heritage_maximum", label: "Heritage Maximum (HC-400 series)", operations: ["fixed", "casement", "awning", "slim_fixed"], styles: { casement: "HC-401", awning: "HC-426", slim_fixed: "HC-451", fixed: "HC-476" } },
    ],
  },
} as unknown as QuoteCatalog;

const TRIPLE = { loe180: true, i89: false, triple: true, gas: "90/5" };
const HERITAGE: HousePackage = {
  id: "heritage_triple", name: "Heritage Maximum triple", role: "House standard", series: "heritage_maximum",
  glazing: TRIPLE, door_glazing: { ...TRIPLE, gas: "argon" }, why: [], includes: [],
  energy: {
    casement: { style: "HC-401", er: 43, u_ip: 0.17, u_si: 0.94, energy_star: "most_efficient" },
    awning: { style: "HC-426", er: 43, u_ip: 0.16, u_si: 0.93, energy_star: "most_efficient" },
    fixed: { style: "HC-476", er: 48, u_ip: 0.15, u_si: 0.84, energy_star: "most_efficient" },
  },
};
const I89 = { loe180: true, i89: true, triple: false, gas: "argon" };
const CLASSIC_I89: HousePackage = {
  id: "classic_i89", name: "Classic double + i89", role: "Economy", series: "classic", glazing: I89, door_glazing: I89, why: [], includes: [],
  energy: {
    casement: { style: "WC-100", er: 36, u_ip: 0.22, u_si: 1.27, energy_star: "qualified" },
    awning: { style: "WC-125", er: 35, u_ip: 0.23, u_si: 1.29, energy_star: "qualified" },
    fixed: { style: "WC-175", er: 41, u_ip: 0.22, u_si: 1.26, energy_star: "most_efficient" },
  },
};

const unit = (layout: LayoutNode, extra: Record<string, unknown> = {}) => ({
  type: "unit", series: "classic", width: 60, height: 48, qty: 1, colour_ext: "jet black",
  glazing: { loe180: true, gas: "argon", tempered: 2, frost_tint: true, tint: "frosted" },
  accessories: [{ kind: "brickmould", name: '1" brickmould (classic)' }, { kind: "wood_jamb", name: '7 1/2"', depth_in: 7.5, finish: "primed" }],
  layout, ...extra,
}) as unknown as QuoteLineInput;

describe("brickmould follows the frame", () => {
  it("takes the heritage profile on Heritage series and HC styles", () => {
    expect(brickmouldFor(CATALOG, "heritage_maximum")).toBe('1" brickmould (heritage)');
    expect(brickmouldFor(CATALOG, "HC-401")).toBe('1" brickmould (heritage)');
    expect(brickmouldFor(CATALOG, "classic")).toBe('1" brickmould (classic)');
    expect(brickmouldFor(CATALOG, "WC-125")).toBe('1" brickmould (classic)');
  });
});

describe("house packages", () => {
  it("move a unit to the package's series, glass and trim, keeping what belongs to the opening", () => {
    const moved = applyPackageToSpec(unit({ split: "cols", children: [{ op: "fixed" }, { op: "casement", hinge: "left" }] }), HERITAGE, CATALOG);
    const spec = moved.spec as unknown as Record<string, unknown>;
    expect(spec.series).toBe("heritage_maximum");
    expect(spec.colour_ext).toBe("jet black");
    expect(spec.glazing).toEqual({ tempered: 2, frost_tint: true, tint: "frosted", loe180: true, i89: false, triple: true, gas: "90/5" });
    // The measured 7 1/2" jamb stays; the 1" brickmould becomes the heritage profile.
    expect(spec.accessories).toEqual([
      { kind: "brickmould", name: '1" brickmould (heritage)' },
      { kind: "wood_jamb", name: '7 1/2"', depth_in: 7.5, finish: "primed" },
    ]);
  });

  it("adds the house trim to a line that has none", () => {
    const bare = { ...(unit({ op: "awning" }) as unknown as Record<string, unknown>), accessories: [] } as unknown as QuoteLineInput;
    const spec = applyPackageToSpec(bare, CLASSIC_I89, CATALOG).spec as unknown as Record<string, unknown>;
    expect(spec.accessories).toEqual([
      { kind: "brickmould", name: '1" brickmould (classic)' },
      { kind: "wood_jamb", name: '5 1/2"', depth_in: 5.5, finish: "primed" },
    ]);
  });

  it("skip a line the package's series doesn't make", () => {
    const slider = unit({ op: "single_slider", hinge: "left" });
    expect(seriesProblem({ op: "single_slider" }, "heritage_maximum", CATALOG)).toMatch(/single slider/);
    expect(applyPackageToSpec(slider, HERITAGE, CATALOG).skipped).toMatch(/Heritage Maximum makes no single slider/);
    expect(applyPackageToSpec(slider, CLASSIC_I89, CATALOG).spec).toBeTruthy();
  });

  it("restyle single windows and keep a wider brickmould someone picked", () => {
    const window = { type: "window", style: "WC-125", width: 40, height: 30, glazing: { loe180: true, gas: "argon" }, accessories: [{ kind: "brickmould", name: '2" brickmould (heritage)' }] } as unknown as QuoteLineInput;
    const spec = applyPackageToSpec(window, HERITAGE, CATALOG).spec as unknown as Record<string, unknown>;
    expect(spec.style).toBe("HC-426");
    expect((spec.accessories as Array<Record<string, unknown>>)[0]).toEqual({ kind: "brickmould", name: '2" brickmould (heritage)' });
    expect(styleInSeries("WC-200", "heritage_maximum", CATALOG)).toBeNull();
  });

  it("put patio doors on the door glass with EP326 brickmould, kick lock and a 4 1/2 primed jamb", () => {
    const door = { type: "patio_sliding", nominal_ft: 6, operation: "XO", glazing: { loe180: true, gas: "argon", blinds: true }, accessories: [] } as unknown as QuoteLineInput;
    const spec = applyPackageToSpec(door, HERITAGE, CATALOG).spec as unknown as Record<string, unknown>;
    expect(spec.glazing).toEqual({ loe180: true, i89: false, triple: true, gas: "argon" }); // no blinds in a triple
    expect(spec.kick_lock).toBe(true);
    expect(spec.accessories).toEqual([
      { kind: "brickmould", name: "Brickmould EP326 installed" },
      { kind: "wood_jamb", name: '4 1/2"', depth_in: 4.5, finish: "primed" },
    ]);
    expect(packageGlazing({ blinds: true }, I89, true)).toEqual({ blinds: true, ...I89 });
  });

  it("set the draft and recognise it afterwards", () => {
    const draft = {
      type: "unit", style: "WC-100", unit_series: "classic", layout: { op: "casement", hinge: "left" } as LayoutNode,
      loe180: true, i89: false, triple: false, gas: "argon", tri_pane_lami: false, coating: "neat", blinds: false,
      brickmould: false, wood_jamb: false, jamb_depth: '7 1/2"', jamb_primed: false, kick_lock: false,
    };
    const result = packageDraftPatch(draft, HERITAGE, CATALOG);
    expect(result.patch).toMatchObject({ unit_series: "heritage_maximum", triple: true, gas: "90/5", coating: "", brickmould: true, wood_jamb: true, jamb_depth: '5 1/2"', jamb_primed: true });
    expect(draftMatchesPackage({ ...draft, ...result.patch }, HERITAGE)).toBe(true);
    expect(draftMatchesPackage({ ...draft, ...result.patch }, CLASSIC_I89)).toBe(false);
    expect(packageDraftPatch({ ...draft, layout: { op: "double_hung" } }, HERITAGE, CATALOG).problem).toMatch(/double hung/);
  });

  it("never name the maker to a customer", () => {
    expect(forCustomer("A Heritage triple must be the 1 3/8\" unit; Cantor refuses a thinner one in this frame."))
      .toBe("A Heritage triple must be the 1 3/8\" unit; the factory won't make a thinner one in this frame.");
    expect(forCustomer("Triple casements are printed to 32\" wide; Window City builds them to 36\" with warranty."))
      .toBe("Triple casements are printed to 32\" wide; the factory builds them to 36\" with warranty.");
    const config = JSON.parse(readFileSync(resolve(__dirname, "../../../services/windowcity/config.json"), "utf8"));
    for (const pkg of config.house_packages.packages) {
      for (const reason of pkg.why) expect(forCustomer(reason)).not.toMatch(/Window City|Cantor/);
    }
  });

  it("say the ratings the way a rep reads them", () => {
    expect(packageEnergyLine(HERITAGE)).toBe("Casement ER 43 (U 0.17) · Awning ER 43 (U 0.16) · Fixed ER 48 (U 0.15) — ENERGY STAR Most Efficient");
    expect(packageEnergyLine(CLASSIC_I89)).toMatch(/ENERGY STAR: casement Qualified, awning Qualified, fixed Most Efficient$/);
    // One badge per package: Most Efficient only when every style is.
    expect(packageStar(HERITAGE)).toBe("most_efficient");
    expect(packageStar(CLASSIC_I89)).toBe("qualified");
    expect(packageStar({ ...CLASSIC_I89, energy: { ...CLASSIC_I89.energy, awning: { ...CLASSIC_I89.energy.awning!, energy_star: null } } })).toBeNull();
  });
});
