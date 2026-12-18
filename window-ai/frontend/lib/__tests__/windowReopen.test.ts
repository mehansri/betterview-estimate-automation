import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CustomerWindowLine, EstimateTier, QuoteLineInput } from "@/lib/api";
import { describeWindowSpec } from "@/lib/productDescriptions";
import { lineAgain, notShown, openEstimate, type Opened, refreshDescription, type SavedLook, savedEstimate, wordsWith } from "@/lib/windowReopen";
import { lineFor, type Look, lookLine, lookOn, newWindow, START_LOOK, START_TRIM, tierBetween, type WalkWindow, withLook } from "@/lib/windowWalkthrough";

const look = (change: Partial<Look> = {}): Look => ({ ...START_LOOK, ...change });
const win = (id: string, type: WalkWindow["type"], change: Partial<WalkWindow> = {}): WalkWindow => ({ ...newWindow(id, type, `Room ${id}`), ...change });
const HOUSE: WalkWindow[] = [
  win("a", "three"), win("b", "casement", { side: "right" }), win("c", "slider"), win("d", "hung", { qty: 2 }), win("e", "over"),
  win("f", "twin", { safe: "temp" }), win("g", "awning", { frosted: true }), win("h", "picture", { safe: "lam" }), win("i", "picture", { plain: true, w: 47.5, h: 59.25 }),
];
const LOOKS: Record<string, Look> = {
  start: look(), triple: look({ panes: "triple" }), warm: look({ coat: "warm" }), sun: look({ panes: "triple", coat: "sun", out: "black", in: "black" }),
  heritage: look({ frame: "v83h", out: "sandstone", grille: "grid" }), max: look({ frame: "v114", panes: "triple", out: "black", grille: "bars" }),
  charcoal: look({ out: "charcoal", tint: "grey", grille: "grid" }), sandalwood: look({ out: "sandalwood", tint: "bronze", panes: "triple" }),
};
const designed = (chosen: Look, windows = HOUSE) => windows.map((item, index) => lineFor(chosen, item, START_TRIM, null, item.id, String(index + 1)));

const GLASS = { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false, frost_tint: false };
const JAMB = [{ kind: "wood_jamb", name: '1 1/4" wood jamb 1 1/4" x 3/4"' }];
const line = (id: string, spec: Record<string, unknown>, change: Partial<CustomerWindowLine> = {}): CustomerWindowLine => ({
  id, location: `Room ${id}`, description: describeWindowSpec(spec as QuoteLineInput, null, null), spec: spec as QuoteLineInput, details: null, ...change,
});
const unit = (w: number, h: number, layout: unknown, change: Record<string, unknown> = {}) => ({
  type: "unit", series: "classic", width: w, height: h, qty: 1, colour_ext: "black", glazing: GLASS, accessories: JAMB, layout, ...change,
});
/** The mix a real estimate from the window builder has. */
const MIXED: CustomerWindowLine[] = [
  line("part", unit(30, 60, { split: "cols", sizes: ["*", "*"], children: [{ op: "casement", hinge: "left" }, { op: "fixed" }] })),
  line("one", unit(30, 60, { op: "casement", hinge: "left" }, { preset: "C1" })),
  line("over", unit(30, 80, { split: "rows", sizes: ["2/3", "*"], children: [{ op: "fixed" }, { op: "awning", hinge: "top" }] }, { preset: "fixed_over_awning" })),
  line("patio", { type: "patio_sliding", nominal_ft: 6, assembled: true, colour_ext: "black", glazing: { ...GLASS, gas: "argon" } }),
  line("wide", unit(72, 52, { split: "cols", sizes: [48, "*"], children: [{ op: "fixed" }, { op: "casement", hinge: "right" }] }, { preset: "C3" })),
  line("old", { type: "window", style: "WC-100", width: 30, height: 60, colour_ext: "black", glazing: GLASS, accessories: [] }),
];

const open = (windows: CustomerWindowLine[], tiers: EstimateTier[] = []): Opened => openEstimate({ windows, tiers }, null)!;
let made = 0;
const id = () => `new-${(made += 1)}`;
const save = (windows: CustomerWindowLine[], opened: Opened, now: { windows?: WalkWindow[]; saved?: SavedLook[]; trim?: Opened["trim"] } = {}, tiers: EstimateTier[] = []) => savedEstimate(
  { windows, tiers }, opened, { windows: opened.windows, saved: opened.saved.length ? opened.saved : [{ id: "s", look: opened.look }], trim: opened.trim, ...now }, null, id,
);
const saveLook = (windows: CustomerWindowLine[], opened: Opened, next: Look, change: Partial<{ windows: WalkWindow[]; trim: Opened["trim"] }> = {}) => save(windows, opened, { ...change, saved: [{ id: "s", look: next }] });
const spec = (item: CustomerWindowLine) => item.spec as Record<string, any>;

describe("opening an estimate's windows", () => {
  it.each(Object.keys(LOOKS))("reads back what the designer made: %s", (name) => {
    const lines = designed(LOOKS[name]);
    const opened = open(lines);
    expect(opened.look).toEqual(LOOKS[name]);
    expect(opened.windows.map(({ from: _from, ...item }) => item)).toEqual(HOUSE.map((item) => ({ ...item, plain: item.plain && LOOKS[name].grille !== "none" })));
    expect(opened.windows.flatMap((item) => notShown(item))).toEqual([]);
    expect(opened.windows.flatMap((item) => notShown(item, opened.look))).toEqual([]);
    const again = save(lines, opened);
    expect(again.windows).toEqual(lines);
    again.windows.forEach((item, index) => expect(item).toBe(lines[index])); // not even rewritten
  });

  it.each(Object.keys(LOOKS).flatMap((from) => Object.keys(LOOKS).filter((to) => to !== from).map((to) => [from, to])))("makes the same windows as designing them new: %s to %s", (from, to) => {
    const lines = designed(LOOKS[from]);
    const opened = open(lines);
    // A window without grilles is only marked so in a house that has them.
    const windows = opened.windows.map((item) => ({ ...item, plain: HOUSE.find((own) => own.id === item.id)!.plain }));
    const { windows: next } = saveLook(lines, opened, LOOKS[to], { windows });
    expect(next).toEqual(designed(LOOKS[to]));
  });

  it("opens windows the designer has no style for as drawings, and an old line as what it is", () => {
    const opened = open(MIXED);
    expect(opened.stays).toEqual([]);
    expect(opened.look).toEqual(look({ out: "black", panes: "triple" }));
    expect(opened.windows.map((item) => item.shape?.name || item.type)).toEqual(["Casement + fixed", "casement", "over", "6 ft sliding patio door", "Fixed + casement", "casement"]);
    expect(save(MIXED, opened).windows).toEqual(MIXED);
  });

  it("changes only what was changed on them", () => {
    const opened = open(MIXED);
    const { windows: next } = saveLook(MIXED, opened, withLook(opened.look, { out: "bronze" }));
    next.forEach((item, index) => {
      const before = spec(MIXED[index]);
      if (item.id !== "old") expect(item.spec).toEqual({ ...before, colour_ext: "dark bronze" });
      expect(item.description.toLowerCase()).toContain("dark bronze");
    });
    expect(next[5].spec).toEqual({ type: "unit", series: "classic", layout: { op: "casement", hinge: "left" }, width: 30, height: 60, colour_ext: "dark bronze", glazing: GLASS, accessories: [] });
  });

  it("gives a patio door its own glass package, and no frame or grilles", () => {
    const opened = open(MIXED);
    const { windows: next } = saveLook(MIXED, opened, withLook(opened.look, { frame: "v114", panes: "double", grille: "grid" }));
    expect(next[3].spec).toEqual({ ...spec(MIXED[3]), glazing: { ...GLASS, gas: "argon", triple: false } });
    expect(spec(next[0]).series).toBe("heritage_maximum");
    expect(spec(next[4]).layout.sizes).toEqual([48, "*"]);
    const wide = open([MIXED[1], line("p8", { type: "patio_sliding", nominal_ft: 8, colour_ext: "white", glazing: { loe180: true, gas: "argon" } })]);
    const p8 = spec(saveLook([MIXED[1], wide.windows[1].from!.line], wide, withLook(wide.look, { panes: "triple", out: "black" })).windows[1]);
    expect([p8.colour_ext, Boolean(p8.glazing.triple)]).toEqual(["black", false]);
  });

  it("names the lines it can't show and leaves them alone", () => {
    const lines = [...MIXED, line("wc400", unit(30, 60, { op: "fixed" }, { series: "classic_400" })), line("combo", { type: "combination", layout: { cols: 2, rows: 1 }, lites: [] }), line("pink", unit(30, 60, { op: "fixed" }, { colour_ext: "pink" }))];
    const opened = open(lines);
    expect(opened.stays.map((item) => item.id)).toEqual(["wc400", "combo", "pink"]);
    expect(opened.stays[0].why).toContain("Classic 400");
    const { windows: next } = saveLook(lines, opened, withLook(opened.look, { out: "white" }));
    expect(next.slice(6)).toEqual(lines.slice(6));
  });

  it("reads laminated glass from the builder's laminated pane and from a line laminated before December 2026", () => {
    const double = { loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: false };
    const lines = [
      line("lam", unit(36, 48, { op: "fixed" }, { glazing: { ...double, laminated: true } })),
      line("old", unit(36, 48, { op: "fixed" }, { glazing: { ...double, tri_pane_lami: true } })),
      line("tri", unit(36, 48, { op: "fixed" }, { glazing: { ...double, triple: true, gas: "90/5", tempered: 3 } })),
    ];
    const opened = open(lines);
    expect(opened.windows.map((item) => item.safe)).toEqual(["lam", "lam", "temp"]);
    // Laminated taken off the old line: no laminated pane is left on it, and it takes the house's glass package.
    const { windows: next } = save(lines, opened, { windows: opened.windows.map((item) => (item.id === "old" ? { ...item, safe: "std" as const } : item)) });
    expect(opened.look.panes).toBe("triple"); // from the third window: the old one now takes the house's triple glass
    expect(spec(next[1]).glazing).toEqual(expect.objectContaining({ tri_pane_lami: false, triple: true, gas: "90/5" }));
    expect(spec(next[1]).glazing.laminated).toBeUndefined();
    expect(next[0]).toBe(lines[0]);
    expect(next[2]).toBe(lines[2]);
  });

  it("changes safety glass as one choice, on a line both laminated and tempered", () => {
    const both = { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false, laminated: true, tempered: 3 };
    const lines = [line("both", unit(36, 48, { op: "fixed" }, { glazing: both }))];
    const opened = open(lines);
    const [win] = opened.windows;
    expect([win.safe, opened.look.panes]).toEqual(["lam", "double"]);
    expect(notShown(win, opened.look)).toEqual(["glass"]);
    const glassWith = (safe: WalkWindow["safe"]) => spec(save(lines, opened, { windows: [{ ...win, safe }] }).windows[0]).glazing;
    expect(glassWith("std")).toEqual({ loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: false });
    expect(glassWith("temp")).toEqual({ loe180: true, i89: false, gas: "argon", triple: false, tri_pane_lami: false, tempered: 2 });
    expect(glassWith("lam")).toBe(both); // as it was until it's changed
    for (const safe of ["std", "temp"] as const) expect(notShown({ ...win, safe }, opened.look)).toEqual([]);
  });

  it("has nothing to open without a window", () => {
    expect(openEstimate({ windows: [], tiers: [] }, null)).toBeNull();
    expect(openEstimate({ windows: [MIXED[3]], tiers: [] }, null)).toBeNull();
  });
});

describe("windows that aren't all the same", () => {
  const lines = [...designed(look(), [HOUSE[0], HOUSE[1], HOUSE[4]]), ...designed(look({ out: "black", panes: "triple" }), [HOUSE[5]])];

  it("leaves each as it was until one choice is picked for them all", () => {
    const opened = open(lines);
    expect(opened.look).toEqual({ ...look(), keep: ["out", "panes"] });
    expect(opened.windows.map((item) => lookOn(opened.look, item).out)).toEqual(["white", "white", "white", "black"]);
    expect(save(lines, opened).windows).toEqual(lines);
    const barred = saveLook(lines, opened, withLook(opened.look, { grille: "grid" })).windows;
    expect(barred.map((item) => [spec(item).colour_ext, spec(item).glazing.triple])).toEqual([["white", false], ["white", false], ["white", false], ["black", true]]);
    const white = withLook(opened.look, { out: "white" }); // already what most of them are
    expect(white.keep).toEqual(["panes"]);
    expect(saveLook(lines, opened, white).windows.map((item) => spec(item).colour_ext)).toEqual(["white", "white", "white", "white"]);
  });

  it("doesn't take a slider's frame for a difference", () => {
    const mixed = designed(look({ frame: "v114", out: "charcoal", grille: "grid" }));
    expect(open(mixed).look).toEqual(look({ frame: "v114", out: "charcoal", grille: "grid" }));
  });

  it("says when a window's own colour can't come with a choice for them all", () => {
    const some = [...designed(look({ out: "sandstone" }), [HOUSE[0], HOUSE[1]]), ...designed(look({ out: "sandalwood" }), [HOUSE[4]])];
    const opened = open(some);
    const next = saveLook(some, opened, withLook(opened.look, { frame: "v83h" })).windows;
    expect(next.map((item) => spec(item).colour_ext)).toEqual(["sandstone", "sandstone", "sandstone"]);
  });
});

describe("what the designer doesn't show", () => {
  const georgian = { style: "georgian", colour: "white", across: 3, down: 5, squares: 15 };
  const lines = [line("k", unit(30, 60, { op: "casement", hinge: "left" }, { grilles: georgian, adders: ["Sash Reinforcement"], glazing: { ...GLASS, gas: "argon" } }), { details: { tag: "7", notes: "Lead time", hardware: "Bronze handle", screen: null, spacer: "Grey" } })];

  it("stays, and is pointed out", () => {
    const opened = open(lines);
    expect(notShown(opened.windows[0])).toEqual(["glass", "grilles"]);
    expect(notShown(opened.windows[0], opened.look)).toEqual(["glass", "grilles"]);
    expect(notShown({ ...opened.windows[0], w: 32 }, withLook(opened.look, { out: "black" }))).toEqual(["glass", "grilles"]);
    const next = saveLook(lines, opened, withLook(opened.look, { out: "white" }), { windows: [{ ...opened.windows[0], w: 32, location: "Kitchen" }] }).windows[0];
    expect(next.spec).toEqual({ ...spec(lines[0]), width: 32, colour_ext: "white" });
    expect([next.location, next.details]).toEqual(["Kitchen", lines[0].details]);
  });

  it("goes when that part is changed", () => {
    const opened = open(lines);
    const changed = withLook(opened.look, { panes: "double", grille: "bars" });
    expect(notShown(opened.windows[0], changed)).toEqual([]);
    expect(notShown(opened.windows[0], withLook(opened.look, { grille: "bars" }))).toEqual(["glass"]);
    const next = saveLook(lines, opened, changed, {}).windows[0];
    expect(spec(next).glazing).toEqual({ ...GLASS, gas: "argon", triple: false });
    expect(spec(next).grilles.style).toBe("sdl");
    expect(spec(next).adders).toEqual(["Sash Reinforcement"]);
  });

  it("refits the designer's own squares to a new size", () => {
    const barred = designed(look({ grille: "grid" }), [HOUSE[1]]);
    const opened = open(barred);
    const next = saveLook(barred, opened, opened.look, { windows: [{ ...opened.windows[0], w: 36, h: 72 }] }).windows;
    expect(next).toEqual(designed(look({ grille: "grid" }), [{ ...HOUSE[1], w: 36, h: 72 }]));
  });

  it("is replaced with the window when another style is picked", () => {
    const opened = open(MIXED);
    const { shape: _shape, ...rest } = opened.windows[0];
    const next = saveLook(MIXED, opened, opened.look, { windows: [{ ...rest, type: "twin" }, ...opened.windows.slice(1)] }).windows[0];
    expect(spec(next).layout).toEqual({ split: "cols", sizes: ["*", "*"], children: [{ op: "casement", hinge: "left" }, { op: "casement", hinge: "right" }] });
    expect([spec(next).preset, spec(next).accessories]).toEqual(["twin_casement", JAMB]);
  });
});

describe("saving them back", () => {
  const lines = designed(look(), [HOUSE[0], HOUSE[1], HOUSE[4]]);

  it("keeps the order, drops what was removed and numbers what was added", () => {
    const opened = open(lines);
    const added = { ...newWindow("n1", "awning", "Bathroom") };
    const twin = { ...opened.windows[1], id: "n2", location: "Bedroom 2" };
    const next = save(lines, opened, { windows: [...opened.windows.slice(1), added, twin] });
    expect(next.windows.map((item) => [item.id, item.details?.tag])).toEqual([["b", "2"], ["e", "3"], ["n1", "4"], ["n2", "5"]]);
    expect(next.removed).toEqual(["Room a"]);
    expect(next.windows[3].spec).toEqual(lines[1].spec);
    expect(lines[1].details?.tag).toBe("2");
  });

  it("changes the trim only when a trim is picked", () => {
    const opened = open(MIXED);
    expect([opened.trim.brickmould, opened.trim.jamb_depth, opened.trim.usual?.brickmould]).toEqual([null, null, false]);
    const next = save(MIXED, opened, { trim: { ...opened.trim, jamb_depth: "" } }).windows;
    expect(next.map((item) => spec(item).accessories)).toEqual([[], [], [], undefined, [], []]);
  });

  it("keeps the rep's own words about a window", () => {
    const own = [{ ...lines[0], description: "Front of the house, as drawn" }, { ...lines[1], description: `Near the sink: ${lines[1].description}` }];
    const opened = open(own);
    const next = saveLook(own, opened, look({ out: "black" })).windows;
    expect(next[0].description).toBe("Front of the house, as drawn");
    expect(next[1].description).toBe(`Near the sink: ${designed(look({ out: "black" }), [HOUSE[1]])[0].description}`);
    expect(refreshDescription("a WHITE b", "white", "black")).toBe("a black b");
    // Saved in an earlier wording: written again in today's, with the rep's own note kept.
    const before = 'Casement window - 30 x 60 in - Exterior colour: black - LoE 180 - Argon gas - 1 1/4" primed wood jamb';
    const stored = 'Casement window - 30 x 60 in - Exterior colour: black - LoE 180 - argon gas - 1 1/4" wood jamb 1 1/4" x 3/4" - For the nursery window';
    const after = before.replace("black", "white").replace("LoE 180", "LoE 180 - Triple pane");
    expect(refreshDescription(stored, before, after)).toBe(`${after} - For the nursery window`);
    expect(refreshDescription("Nice kitchen window", before, before.replace("black", "white"))).toBe("Nice kitchen window");
  });

  it("gives a window another style's hardware and screen", () => {
    const opened = open(lines);
    const [first, ...rest] = opened.windows;
    const next = lineAgain(opened.look, { ...first, type: "picture" }, opened.trim, null);
    expect([next.details?.screen, next.details?.hardware, next.details?.tag]).toEqual([null, null, "1"]);
    expect(lineAgain(opened.look, rest[0], opened.trim, null)).toBe(lines[1]);
  });
});

describe("the options on the estimate", () => {
  const lines = designed(look(), [HOUSE[0], HOUSE[2], HOUSE[4]]);
  const option = (key: string, name: string, next: Look, whole = true) => tierBetween(lines, designed(next, [HOUSE[0], HOUSE[2], HOUSE[4]]), { id: key, name, description: lookLine(next), whole });
  const quoted: EstimateTier = { id: "A", name: "Option A", description: lookLine(look()), window_overrides: { glazing: {} }, line_groups: [] };
  const max = look({ frame: "v114", out: "charcoal", panes: "triple", grille: "bars" });
  const tiers = [quoted, option("B", "Option B", look({ out: "black" })), option("C", "Option C", max)];

  it("open as the saved looks, and stay as they are", () => {
    const opened = open(lines, tiers);
    expect(opened.saved).toEqual([{ id: "A", look: look(), name: "Option A" }, { id: "B", look: look({ out: "black" }), name: "Option B" }, { id: "C", look: max, name: "Option C" }]);
    expect(opened.otherOptions).toEqual([]);
    expect(save(lines, opened, {}, tiers).tiers).toEqual(tiers);
  });

  it("say what windows added later look like in them, where that isn't the option's own look", () => {
    const words = "Heritage Max, white inside and out, triple glass";
    const best: EstimateTier = { id: "b", name: "Option B", description: words, window_overrides: { series: "heritage_maximum", glazing: { ...GLASS } }, line_groups: [] };
    const added = (change: Partial<Look>) => designed(look(change), [win("7", "three")]);
    // It sets the frame and the glass, so the new window takes those. The colour stays the window's own.
    expect(wordsWith(best, added({ out: "black" }), null)).toBe(`${words}; Room 7: Heritage Max, black outside, white inside, triple glass`);
    expect(wordsWith(best, added({}), null)).toBe(words);
    // Words that only name the change are true of the new windows too.
    const named = { ...best, description: "Triple pane glass" };
    expect(wordsWith(named, added({ out: "black" }), null)).toBe("Triple pane glass");
  });

  it("read what the estimate page's own options change", () => {
    const card: EstimateTier[] = [
      { id: "1", name: "Black", description: "Black exterior", window_overrides: { colour_ext: "black", glazing: {} } },
      { id: "2", name: "Heritage · Triple pane", description: "", window_overrides: { series: "heritage", glazing: { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false } } },
      { id: "3", name: "Black on 1 window", description: "", window_overrides: {}, line_groups: [{ id: "g", line_ids: ["a"], overrides: { colour_ext: "black" } }] },
      { id: "4", name: "Door 1", description: "", window_overrides: {}, door_ids: ["d"] },
      { id: "5", name: "Charcoal", description: "", window_overrides: { colour_ext: "charcoal" } }, // the slider stays white in it
    ];
    const opened = open(lines, card);
    expect(opened.saved.map((item) => item.look)).toEqual([look(), look({ out: "black" }), look({ frame: "v83h", panes: "triple" })]);
    expect(opened.saved[0].name).toBe("As quoted");
    expect(opened.otherOptions).toEqual(["Black on 1 window", "Door 1", "Charcoal"]);
    // Untouched, and no "As quoted" option appears that wasn't there.
    expect(save(lines, opened, {}, card).tiers).toEqual(card);
  });

  it("stay the looks they were when the quoted look changes", () => {
    const opened = open(lines, tiers);
    const saved = opened.saved.map((item, index) => (index ? item : { ...item, look: look({ panes: "triple" }) }));
    const next = save(lines, opened, { saved }, tiers);
    expect(next.tiers.map((tier) => [tier.id, tier.name, tier.description])).toEqual([["A", "Option A", "Classic, white inside and out, triple glass"], ["B", "Option B", tiers[1].description], ["C", "Option C", tiers[2].description]]);
    expect(open(next.windows, next.tiers).saved.map((item) => item.look)).toEqual(saved.map((item) => item.look));
  });

  it("take a change made to one of them, with a name that fits", () => {
    const card: EstimateTier[] = [quoted, { id: "1", name: "Black", description: "Black exterior", window_overrides: { colour_ext: "black", glazing: {} } }];
    const opened = open(lines, card);
    const next = save(lines, opened, { saved: [opened.saved[0], { ...opened.saved[1], look: look({ out: "sandstone" }) }] }, card).tiers[1];
    expect([next.id, next.name, next.description]).toEqual(["1", "Sandstone", "Classic, sandstone outside, white inside, double glass"]);
    expect(next.window_overrides.colour_ext).toBe("sandstone");
  });

  it("give each window its own coating, whatever the glass", () => {
    const sunny = [...designed(look({ panes: "triple" }), [HOUSE[0], HOUSE[2]]), ...designed(look({ panes: "triple", coat: "sun" }), [HOUSE[4]])];
    expect(open(sunny).look).toEqual(look({ panes: "triple", keep: ["coat"] }));
    const house = [...designed(look(), [HOUSE[0], HOUSE[2]]), ...designed(look({ panes: "triple", coat: "sun" }), [HOUSE[4]])];
    const tiers: EstimateTier[] = [quoted, { id: "B", name: "Option B", description: "Triple", window_overrides: { glazing: { loe180: true, i89: false, gas: "90/5", triple: true, tri_pane_lami: false } } }];
    const opened = open(house, tiers);
    expect(opened.saved[1].look).toEqual(look({ panes: "triple", keep: ["coat"] }));
    const next = save(house, opened, { saved: opened.saved.map((item) => ({ ...item, look: withLook(item.look, { out: "black" }) })) }, tiers).tiers[1];
    expect(JSON.stringify(next)).not.toContain("loe272");
  });

  it("never say the look the windows had", () => {
    const tier = (description: string): EstimateTier[] => [{ ...quoted, description }, option("B", "Option B", look({ panes: "triple" }))];
    const says = (description: string, next = look({ out: "black" })) => {
      const opened = open(lines, tier(description));
      const made = save(lines, opened, { saved: [{ ...opened.saved[0], look: next }, opened.saved[1]] }, tier(description));
      return [made.tiers[0].description, made.reread.map((item) => item.name)];
    };
    const now = "Classic, black outside, white inside, double glass";
    expect(says(lookLine(look()))).toEqual([now, []]);
    expect(says("Classic, white inside and out, double glass, colonial grilles")).toEqual([now, []]); // from before another change
    expect(says("Living room: Classic, white inside and out, triple glass; Kitchen: heritage, white inside and out, double glass")).toEqual([now, []]);
    expect(says("Most popular. Classic, white inside and out, triple glass, grey tint, divided lites. Ready by June")).toEqual([`Most popular. ${now}. Ready by June`, []]);
    expect(says("Windows as quoted")).toEqual(["Windows as quoted", []]);
    expect(says("Our pick: white, to match the trim")).toEqual(["Our pick: white, to match the trim", ["Option A"]]);
    expect(says("Our pick: white, to match the trim", look())).toEqual(["Our pick: white, to match the trim", []]);
  });

  it("say the new look even where what they change is still the same", () => {
    const tiers = [quoted, option("B", "Option B", look({ panes: "triple" }))];
    const opened = open(lines, tiers);
    const next = save(lines, opened, { saved: opened.saved.map((item) => ({ ...item, look: withLook(item.look, { out: "black" }) })) }, tiers).tiers[1];
    expect([next.window_overrides, next.description]).toEqual([tiers[1].window_overrides, "Classic, black outside, white inside, triple glass"]);
  });

  it("say which words to read again", () => {
    const own = lines.map((line, index) => (index ? line : { ...line, description: "White bay for the front room" }));
    const tiers: EstimateTier[] = [quoted, { id: "x", name: "Option X", description: "White, no grilles in the living room", window_overrides: { glazing: {} }, line_groups: [{ id: "g", line_ids: ["a"], overrides: { glazing: { frost_tint: true } as never } }] }, { id: "y", name: "Option Y", description: "Black door", window_overrides: { glazing: {} }, door_ids: ["d"] }];
    const opened = open(own, tiers);
    expect(opened.otherOptions).toEqual(["Option X", "Option Y"]);
    const next = save(own, opened, { saved: [{ ...opened.saved[0], look: look({ out: "black" }) }] }, tiers);
    expect(next.reread).toEqual([{ name: "Room a", words: "White bay for the front room" }, { name: "Option X", words: "White, no grilles in the living room" }]);
    expect(save(own, opened, {}, tiers).reread).toEqual([]);
  });

  it("keep names of their own when a change makes two of them the same", () => {
    const card: EstimateTier[] = [{ ...quoted, name: "As quoted" }, { id: "1", name: "Black", description: "Black exterior", window_overrides: { colour_ext: "black", glazing: {} } }];
    const opened = open(lines, card);
    const next = save(lines, opened, { saved: opened.saved.map((item) => ({ ...item, look: look({ out: "charcoal" }) })) }, card).tiers;
    expect(next.map((tier) => [tier.id, tier.name])).toEqual([["A", "As quoted"], ["1", "Option A"]]);
  });

  it("are dropped or added with the saved looks", () => {
    const opened = open(lines, tiers);
    const next = save(lines, opened, { saved: [opened.saved[0], opened.saved[2], { id: "x", look: look({ coat: "warm" }) }] }, tiers).tiers;
    expect(next.map((tier) => tier.name)).toEqual(["Option A", "Option C", "Option D"]);
    const first = save(lines, opened, { saved: opened.saved.slice(1) }, tiers); // Option A taken off: B is the estimate now
    expect(first.windows.map((item) => spec(item).colour_ext)).toEqual(["black", "black", "black"]);
    expect(first.tiers.map((tier) => [tier.name, tier.window_overrides])).toEqual([["Option B", { glazing: {} }], ["Option C", expect.anything()]]);
    expect(open(first.windows, first.tiers).saved.map((item) => item.look)).toEqual([look({ out: "black" }), max]);
  });

  it("are no longer options when only one is left", () => {
    const tiers = [quoted, option("B", "Option B", look({ out: "black" })), option("C", "Option C", max)];
    const opened = open(lines, tiers);
    const next = save(lines, opened, { saved: opened.saved.slice(1, 2) }, tiers);
    expect(next.tiers).toEqual([]);
    expect(next.windows.map((item) => spec(item).colour_ext)).toEqual(["black", "black", "black"]);
  });

  it("start with the first two looks saved", () => {
    const opened = open(lines);
    expect(opened.saved).toEqual([]);
    const next = save(lines, opened, { saved: [{ id: "x", look: opened.look }, { id: "y", look: look({ out: "black" }) }] });
    expect(next.windows).toEqual(lines);
    expect(next.tiers.map((tier) => [tier.name, tier.window_overrides.colour_ext])).toEqual([["Option A", undefined], ["Option B", "black"]]);
  });
});

it("says what the opened windows don't share", () => {
  const all = (out: string, keep: Look["keep"]) => lookLine({ ...look({ out }), keep });
  expect([all("black", ["out", "in"]), all("black", ["out"]), all("black", ["in"]), all("white", ["in"])]).toEqual([
    "Classic, mixed colours, double glass", "Classic, mixed colours outside, white inside, double glass",
    "Classic, black outside, mixed inside, double glass", "Classic, white inside and out, double glass", // white outside is white inside
  ]);
});

// tests/test_window_reopen.py applies these options to these lines, and checks they make, and cost, the windows shown.
it("matches the cases the pricing engine is tested with", () => {
  const lines = [...MIXED, ...designed(look({ out: "black", panes: "triple" }), [HOUSE[2], HOUSE[5], HOUSE[7]])];
  const opened = open(lines);
  const looks: Record<string, Look> = {
    white: withLook(opened.look, { out: "white" }),
    warm: withLook(opened.look, { panes: "double", coat: "warm", out: "sandstone" }),
    max: withLook(opened.look, { frame: "v114", out: "charcoal", grille: "bars" }),
    heritage: withLook(opened.look, { frame: "v83h", grille: "grid", panes: "double" }),
    tinted: withLook(opened.look, { tint: "grey", out: "sandalwood" }),
    inside: withLook(opened.look, { in: "black", coat: "sun" }),
  };
  const cases = {
    about: "Written by frontend/lib/__tests__/windowReopen.test.ts (UPDATE_FIXTURES=1 npm test); read by tests/test_window_reopen.py.",
    lines,
    options: Object.entries(looks).map(([name, next]) => ({
      name, tier: save(lines, opened, { saved: [{ id: "a", look: opened.look }, { id: name, look: next }] }).tiers[1], shown: saveLook(lines, opened, next).windows,
    })),
  };
  cases.options.forEach((item) => { item.tier.id = item.name; item.tier.line_groups?.forEach((group, index) => { group.id = `${item.name}-${index + 1}`; }); });
  const path = resolve(__dirname, "../../../tests/fixtures/window_reopen.json");
  const text = `${JSON.stringify(cases, null, 1)}\n`;
  if (process.env.UPDATE_FIXTURES || !existsSync(path)) writeFileSync(path, text);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(JSON.parse(text));
});
