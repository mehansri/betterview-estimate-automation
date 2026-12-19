import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { QuoteCatalog } from "@/lib/api";
import { grilleGrid } from "@/lib/grilleGrid";
import {
  designFor, exceptionsTo, inRange, type Look, lookLine, lookNotes, newWindow, optionLine, optionLineWith, overridesBetween, rangeText, settleLook, sizeRange, specFor, typeFit, START_LOOK, START_TRIM, THREE_WAYS, tierBetween, type WalkWindow, websiteDesign,
} from "@/lib/windowWalkthrough";

const look = (change: Partial<Look> = {}): Look => ({ ...START_LOOK, ...change });
const win = (id: string, type: WalkWindow["type"], change: Partial<WalkWindow> = {}): WalkWindow => ({ ...newWindow(id, type, `Room ${id}`), ...change });

const HOUSE: WalkWindow[] = [
  win("a", "three"), win("b", "casement", { side: "right" }), win("c", "slider"), win("d", "hung", { qty: 2 }), win("e", "over"),
  win("f", "twin", { safe: "temp" }), win("g", "awning", { frosted: true }), win("h", "picture", { safe: "lam" }), win("i", "picture", { plain: true, w: 47.5, h: 59.25 }),
];
const LOOKS: Record<string, Look> = {
  start: look(),
  triple: look({ panes: "triple" }),
  warm: look({ coat: "warm" }),
  sun: look({ panes: "triple", coat: "sun", out: "black", in: "black" }),
  heritage: look({ frame: "v83h", out: "sandstone", grille: "grid" }),
  max: look({ frame: "v114", panes: "triple", out: "black", grille: "bars" }),
  charcoal: look({ out: "charcoal", tint: "grey", grille: "grid" }),
  sandalwood: look({ out: "sandalwood", tint: "bronze", panes: "triple" }),
};

describe("what can be made", () => {
  it("settles a look the frame doesn't come in, and says so", () => {
    expect(settleLook(look({ frame: "v83h", out: "sandalwood" })).out).toBe("sandstone");
    expect(settleLook(look({ frame: "v83h", out: "black", in: "black" })).in).toBe("white");
    expect(settleLook(look({ out: "white", in: "black" })).in).toBe("white");
    expect(settleLook(look({ panes: "triple", coat: "warm" })).coat).toBe("std");
    expect(lookNotes(look({ frame: "v114", out: "sandalwood" }))[0]).toContain("sandstone");
    expect(lookNotes(look())).toEqual([]);
  });

  it("keeps sliders and hung windows in what they're made in", () => {
    const { design, notes } = designFor(look({ frame: "v114", out: "charcoal" }), win("c", "slider"));
    expect([design.frame, design.out]).toEqual(["v83", "black"]);
    expect(notes).toHaveLength(2);
    expect(designFor(look({ out: "black", in: "black" }), win("d", "hung")).design.in).toBe("white");
    expect(exceptionsTo(look({ frame: "v83h" }), HOUSE).map((item) => item.id)).toEqual(["c", "d"]);
  });

  it("makes laminated glass as clear double glass", () => {
    const { design, notes } = designFor(look({ panes: "triple", tint: "grey" }), win("h", "picture", { safe: "lam" }));
    expect([design.panes, design.tint]).toEqual(["double", "clear"]);
    expect(notes).toHaveLength(2);
  });
});

// Window City's December 2026 prices: laminated is a laminated inside pane on double glass, and a tempered triple is
// tempered on all three panes (services/windowcity/quote.py _glass_components).
describe("safety glass on the estimate line", () => {
  const glass = (change: Partial<Look>, made: Partial<WalkWindow>) => specFor(look(change), win("x", "casement", made), START_TRIM, null).glazing as Record<string, unknown>;

  it("prices laminated as double glass with a laminated inside pane, not as triple", () => {
    for (const panes of ["double", "triple"] as const) {
      expect(glass({ panes }, { safe: "lam" })).toEqual(expect.objectContaining({ laminated: true, triple: false, tri_pane_lami: false, gas: "argon" }));
    }
    expect(glass({}, {})).not.toHaveProperty("laminated");
  });

  it("tempers both panes of double glass and all three of triple", () => {
    expect(glass({}, { safe: "temp" }).tempered).toBe(2);
    expect(glass({ panes: "triple" }, { safe: "temp" }).tempered).toBe(3);
  });

  it("takes laminated glass off a line laminated before December 2026 as a whole package", () => {
    const old = { ...specFor(look(), win("h", "picture"), START_TRIM, null), glazing: { loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: true } };
    const plain = specFor(look(), win("h", "picture"), START_TRIM, null);
    expect(overridesBetween(old, plain).glazing).toEqual(expect.objectContaining({ tri_pane_lami: false, triple: false }));
  });
});

describe("the estimate line", () => {
  it("hinges a casement opposite the side it opens from", () => {
    expect(specFor(look(), win("b", "casement", { side: "left" }), START_TRIM, null).layout).toEqual({ op: "casement", hinge: "right" });
    expect(specFor(look(), win("c", "slider", { side: "left" }), START_TRIM, null).layout).toEqual({ op: "single_slider", hinge: "left" });
  });

  it("gives every section the squares the picture shows", () => {
    const spec = specFor(look({ grille: "grid" }), win("a", "three"), START_TRIM, null) as unknown as { layout: { children: Array<{ grilles: { squares: number } }> }; grilles?: unknown };
    expect(spec.grilles).toBeUndefined();
    expect(spec.layout.children.map((child) => child.grilles.squares)).toEqual([8, 16, 8]);
    const twin = specFor(look({ grille: "grid" }), win("f", "twin"), START_TRIM, null) as unknown as { grilles: { squares: number } };
    expect(twin.grilles.squares).toBeGreaterThan(0);
  });

  it("starts with the standard primed jamb", () => {
    expect(specFor(look(), win("a", "three"), START_TRIM, null).accessories).toEqual([expect.objectContaining({ kind: "wood_jamb", finish: "primed" })]);
  });
});

describe("a look as an option", () => {
  const lines = (chosen: Look, windows = HOUSE) => windows.map((item) => ({ id: item.id, spec: specFor(chosen, item, START_TRIM, null) }));

  it("changes nothing when the look is the same", () => {
    expect(tierBetween(lines(look()), lines(look()), { id: "t", name: "", description: "" }).line_groups).toEqual([]);
  });

  it("sends a whole glass package, so the estimate page knows it", () => {
    const [from] = lines(look(), [HOUSE[0]]);
    const [to] = lines(look({ panes: "triple" }), [HOUSE[0]]);
    expect(overridesBetween(from.spec, to.spec)).toEqual({ glazing: { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false } });
  });

  it("puts a change every window shares on the option itself when these are all the windows", () => {
    const windows = [HOUSE[0], HOUSE[1]];
    const tier = tierBetween(lines(look(), windows), lines(look({ out: "black" }), windows), { id: "t", name: "B", description: "", whole: true });
    expect(tier.window_overrides).toEqual({ colour_ext: "black", colour_int: "white", glazing: {} });
    expect(tier.line_groups).toEqual([]);
  });

  // tests/test_window_walkthrough.py applies these options and checks they make, and cost, exactly these windows.
  it("matches the cases the pricing engine is tested with", () => {
    const keys = Object.keys(LOOKS);
    const cases = {
      about: "Written by frontend/lib/__tests__/windowWalkthrough.test.ts (UPDATE_FIXTURES=1 npm test); read by tests/test_window_walkthrough.py.",
      looks: Object.fromEntries(keys.map((key) => [key, lines(LOOKS[key])])),
      options: keys.flatMap((from) => keys.filter((to) => to !== from).map((to) => ({ from, to, tier: tierBetween(lines(LOOKS[from]), lines(LOOKS[to]), { id: `${from}-${to}`, name: to, description: lookLine(LOOKS[to]) }) }))),
      grids: ["classic", "heritage", "heritage_maximum"].flatMap((series) => ["fixed", "casement", "awning", "single_slider", "single_hung"].flatMap((op) => [[24, 36], [30, 48], [47.5, 59.25], [36, 20], [72, 60], [14, 13]].map(([w, h]) => ({ series, op, w, h, ...grilleGrid(series, op, w, h) })))),
    };
    const path = resolve(__dirname, "../../../tests/fixtures/window_walkthrough.json");
    const text = `${JSON.stringify(cases, null, 1)}\n`;
    if (process.env.UPDATE_FIXTURES || !existsSync(path)) writeFileSync(path, text);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(JSON.parse(text));
  });
});

describe("sizes", () => {
  const ranges = (w: [number, number], h: [number, number]) => [{ min: w[0], max: w[1] }, { min: h[0], max: h[1] }];
  const catalog = {
    styles: [
      { code: "WC-100", name: "CASEMENT", collection: "CLASSIC", size_ranges: [{ label: "Double", ranges: ranges([12.5, 36], [13, 72]) }, { label: "Triple", ranges: ranges([12.5, 32], [13, 72]) }],
        limits: { casement: true, casement_max_h: 72, triple_warn_w: 36, triple_max_sqft: 35, even_inch: true } },
      { code: "WC-175", name: "FIXED", collection: "CLASSIC", size_ranges: [{ label: "Double", ranges: ranges([12, 84], [12, 90]) }, { label: "Triple", ranges: ranges([12, 84], [12, 90]) }],
        limits: { max: [72, 72], custom_up_to: [96, 70], triple_max_sqft: 35, even_inch: true } },
    ],
    layout: { series: [{ id: "classic", label: "", operations: [], styles: { casement: "WC-100", fixed: "WC-175" } }] },
  } as unknown as QuoteCatalog;

  it("works out the sizes a style is made in from its parts", () => {
    const three = sizeRange(catalog, "v83", "three", "double")!;
    expect([three.minW, three.maxW, three.minH, three.maxH]).toEqual([50, 144, 13, 72]);
    expect(inRange(three, 96, 60)).toBe(true);
    expect(inRange(three, 48, 60)).toBe(false);
    expect(sizeRange(catalog, "v83", "casement", "triple")!.maxW).toBe(36);
    // Laminated is double glass with a laminated pane, so it takes double glass's sizes.
    expect(sizeRange(catalog, "v83", "casement", "double", "lam")!.maxW).toBe(36);
    expect(rangeText(three)).toBe("50″ to 144″ wide and 13″ to 72″ tall");
    expect(sizeRange(null, "v83", "casement", "double")).toBeNull();
    // A picture window is made to 72" x 72" in one frame; past that it is a custom size.
    expect(sizeRange(catalog, "v83", "picture", "double")).toMatchObject({ maxW: 72, maxH: 72 });
  });

  it("grades a style at a size as pricing does, its worst part first", () => {
    expect(typeFit(catalog, "v83", "picture", "double", 60, 60).status).toBe("fits");
    expect(typeFit(catalog, "v83", "picture", "double", 80, 60)).toMatchObject({ status: "custom" });
    expect(typeFit(catalog, "v83", "picture", "double", 100, 60).status).toBe("no");
    expect(typeFit(catalog, "v83", "casement", "double", 30, 80).reason).toMatch(/^The casement isn't made taller than 72"/);
    // Customers see plain names, never a model code.
    expect(typeFit(catalog, "v83", "picture", "double", 80, 60).reason).toMatch(/^The picture window at 80" × 60" is a custom size/);
    for (const [w, h] of [[30, 80], [80, 60], [100, 60], [8, 8]]) expect(typeFit(catalog, "v83", "casement", "double", w, h).reason || "").not.toMatch(/\b(WC|HC)-\d/);
    expect(typeFit(catalog, "v83", "casement", "triple", 34, 50).status).toBe("note");
    // A three-part's casements are a quarter of it each: 160" wide makes 40" casements.
    expect(typeFit(catalog, "v83", "three", "double", 160, 60).status).toBe("no");
    // The brickmould counts toward a one-part triple's glass area.
    expect(typeFit(catalog, "v83", "picture", "triple", 70, 70).status).toBe("fits");
    expect(typeFit(catalog, "v83", "picture", "triple", 70, 70, 0.9563).status).toBe("no");
    expect(typeFit(null, "v83", "picture", "double", 300, 300).status).toBe("fits");
  });
});

describe("a design from the website", () => {
  it("reads its link or its code", () => {
    const design = websiteDesign("https://www.betterview.ca/design/windows?w=v83.three.96.60.black.white.triple.none.left.brick.std.clear.std")!;
    expect(design.look).toEqual({ frame: "v83", out: "black", in: "white", panes: "triple", coat: "std", tint: "clear", grille: "none" });
    expect([design.type, design.w, design.h, design.wall]).toEqual(["three", 96, 60, "brick"]);
    expect(design.notes).toEqual([]);
    expect(websiteDesign("v114.casement.30.48.white.white.double.grid.right.stone")!.look.grille).toBe("grid");
  });

  it("starts an aluminium design from the nearest vinyl window, and leaves out prairie grilles", () => {
    const alu = websiteDesign("a65.pair.84.60.r7016.match.triple.none.right.stucco.std.clear.lam")!;
    expect(alu.look.frame).toBe("v83");
    expect(alu.notes[0]).toContain("aluminium");
    const prairie = websiteDesign("v83.casement.30.48.white.white.double.prairie.left.brick.std.clear.std")!;
    expect(prairie.look.grille).toBe("none");
    expect(prairie.notes).toHaveLength(1);
  });

  it("refuses anything else", () => {
    expect(websiteDesign("hello")).toBeNull();
    expect(websiteDesign("https://www.betterview.ca/design/doors?d=abc")).toBeNull();
  });
});

it("says a look in one line", () => {
  expect(lookLine(look({ frame: "v114", out: "black", panes: "triple", grille: "grid" }))).toBe("Heritage Max, black outside, white inside, triple glass, colonial grilles");
  expect(lookLine({ ...look(), ...THREE_WAYS[0].change })).toBe("Classic, white inside and out, double glass, extra-warm coating");
  // An option says which rooms it's for once the estimate has other windows.
  expect(optionLine(look())).toBe("Classic, white inside and out, double glass");
  expect(optionLine(look(), ["Kitchen", "Bathroom", "Kitchen"])).toBe("Kitchen and Bathroom: Classic, white inside and out, double glass");
  expect(optionLine(look(), ["A", "B", "C", "D", "E"])).toBe("5 new windows: Classic, white inside and out, double glass");
  // More windows in the same look as the rest: nothing to add. In another look: said for their room.
  const same = "Classic, white inside and out, double glass";
  expect(optionLineWith(same, look(), ["Kitchen"])).toBe(same);
  expect(optionLineWith(same, look({ panes: "triple" }), ["Kitchen"])).toBe(`${same}; Kitchen: Classic, white inside and out, triple glass`);
});
