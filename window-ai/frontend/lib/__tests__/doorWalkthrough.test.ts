import { describe, expect, it } from "vitest";
import catalogJson from "./doorCatalog.fixture.json";
import { configurationOf, isPriceable, type PipelineCatalog, specFromSelection } from "@/lib/doorPipeline";
import {
  baseLayouts,
  buildSelection,
  configurationFor,
  doorDesigns,
  freshOptionNames,
  glassKinds,
  inches,
  layoutCaption,
  layoutFits,
  materialStyle,
  outsideTypes,
  settleChoices,
  sideDesigns,
  START_CHOICES,
  STYLES,
  styleOf,
  stylesFor,
  walkAssumptions,
  walkthroughTiers,
  walkWidths,
  type WalkChoices,
} from "@/lib/doorWalkthrough";

// The real catalog's pipeline section (written by tests/test_door_walkthrough.py).
const catalog = catalogJson as unknown as PipelineCatalog;
const SIX_EIGHT = `6'8"`;
const layoutKey = (doors: number, sidelites: number) => baseLayouts(catalog).find((item) => item.doors === doors && item.sidelites === sidelites)!.key;

/** A customer's plain choices for a style: black paint (or stain), white inside, its first glass, a handle set. */
function choicesFor(style: string, extra: Partial<WalkChoices> = {}): WalkChoices {
  const base: WalkChoices = { height: SIX_EIGHT, layout: layoutKey(1, 0), width: 36, style, outside: { type: "painted", colour: "Black" }, inside: "white", ...extra };
  const kinds = glassKinds(catalog, buildSelection(catalog, base).selection);
  return { glass: { kind: kinds[0], privacy: "clear" }, ...base };
}

describe("door walkthrough", () => {
  it("finds a steel door for every fiberglass one and back, the same design where there is one", () => {
    const both = new Set(STYLES.map((style) => style.material));
    expect(both).toEqual(new Set(["steel", "fiberglass"]));
    for (const style of stylesFor(catalog, choicesFor(STYLES[0].key))) {
      const choices = choicesFor(style.key);
      const other = style.material === "steel" ? "fiberglass" : "steel";
      const twin = materialStyle(catalog, choices, other);
      expect(twin?.material).toBe(other);
      // The other door prices as it stands: same size, layout and colours, as far as that material allows.
      const there = settleChoices(catalog, { ...choices, style: twin!.key });
      expect(there.style).toBe(twin!.key);
      expect(isPriceable(catalog, buildSelection(catalog, there).selection)).toBe(true);
      const named = STYLES.some((item) => item.material === other && item.name === style.name && stylesFor(catalog, choices).includes(item));
      if (named) expect(twin!.name).toBe(style.name);
      // The one they had is remembered on the way back.
      expect(materialStyle(catalog, { ...choices, style: twin!.key }, style.material, style.key)?.key).toBe(style.key);
      expect(materialStyle(catalog, choices, style.material)?.key).toBe(style.key);
    }
  });

  it("builds a door that prices from every style, in every size it is made", () => {
    const failures: string[] = [];
    let built = 0;
    for (const height of catalog.heights.map((item) => item.key)) {
      for (const width of walkWidths(catalog)) {
        for (const style of stylesFor(catalog, { height, width, layout: layoutKey(1, 0) })) {
          const choices = choicesFor(style.key, { height, width });
          const { selection, notes } = buildSelection(catalog, choices);
          built += 1;
          if (!isPriceable(catalog, selection) || notes.length) failures.push(`${style.key} ${width}" ${height}: ${notes.join("; ") || "not priceable"}`);
        }
      }
    }
    expect(failures).toEqual([]);
    expect(built).toBeGreaterThan(200);
  });

  it("builds every style with two measured sidelites and glass above, where the material makes sidelites", () => {
    const failures: string[] = [];
    const extra = { layout: layoutKey(1, 2), transom: true, sideliteWidth: 10, width: 36 };
    const styles = stylesFor(catalog, { height: SIX_EIGHT, ...extra });
    for (const style of styles) {
      for (const privacy of ["clear", "textured", "frosted"] as const) {
        const choices = choicesFor(style.key, extra);
        const { selection, notes } = buildSelection(catalog, { ...choices, glass: { ...choices.glass!, privacy } });
        if (!isPriceable(catalog, selection) || notes.length) failures.push(`${style.key} ${privacy}: ${notes.join("; ") || "not priceable"}`);
        expect(selection.sidelite_width_in).toBe(10);
        expect(selection.glass.sidelites.map((part) => part.model)).toEqual(["direct-glazed-full-lite", "direct-glazed-full-lite"]);
        expect(selection.glass.transom?.glass).toBe(privacy === "clear" ? "clear_lowe_glass" : "sandblast_obscure_glass");
      }
    }
    expect(failures).toEqual([]);
    expect(styles.length).toBeGreaterThan(50);
  });

  it("suggests the layouts that fill a measured opening, as the draft's options D, E and F", () => {
    const captions = layoutFits(catalog, 60.5, SIX_EIGHT).map((fit) => fit.caption);
    expect(captions).toEqual(expect.arrayContaining(['42" door + one 15-1/2" sidelite', '42" door + two 7" sidelites', '36" door + two 10" sidelites']));
    // A door alone fills an old frame up to 2" wider than the new one; side glass rounds down to 1/8".
    expect(layoutFits(catalog, 39, SIX_EIGHT).filter((fit) => !fit.sidelites).map((fit) => fit.caption)).toEqual(['36" door']);
    for (const fit of layoutFits(catalog, 63.3, SIX_EIGHT)) expect(fit.frameWidth).toBeLessThanOrEqual(63.3);
    expect(layoutCaption(2, 0, 32, undefined, true)).toBe('Two 32" doors + glass above');
    expect(inches(15.5)).toBe('15-1/2"');
    expect(inches(7.125)).toBe('7-1/8"');
    expect(inches(10)).toBe('10"');
  });

  it("puts a decorative design in the size Trimlite makes it, on the door and in a 14\" side glass", () => {
    const style = STYLES.find((item) => item.model === "oak-flush")!;
    const base = choicesFor(style.key, { layout: layoutKey(1, 2), sideliteWidth: 14 });
    const designs = doorDesigns(catalog, buildSelection(catalog, base).selection, "full");
    expect(designs.map((item) => item.name)).toContain("Riverton");
    const { selection, notes } = buildSelection(catalog, { ...base, glass: { kind: "full", privacy: "frosted", design: "Riverton" } });
    expect(notes).toEqual([]);
    expect(selection.glass.door).toMatchObject({ glazed: true, family: "decorative", design: "Riverton" });
    expect(selection.glass.sidelites[0]).toMatchObject({ model: "oak-flush", family: "decorative", design: "Riverton" });
    expect(isPriceable(catalog, selection)).toBe(true);
    expect(sideDesigns(catalog, selection).map((item) => item.name)).toContain("Riverton");
    // Wider side glass is direct-set, which comes in plain glass only.
    const wide = buildSelection(catalog, { ...base, sideliteWidth: 16, glass: { kind: "full", privacy: "frosted", design: "Riverton" } });
    expect(wide.selection.glass.sidelites[0]).toMatchObject({ model: "direct-glazed-full-lite", family: "sandblast", series: "sandblast" });
    expect(wide.notes.join(" ")).toMatch(/14" sidelite/);
    expect(isPriceable(catalog, wide.selection)).toBe(true);
  });

  it("offers stain only on woodgrain fiberglass, and prices white inside as Palma does", () => {
    const steel = stylesFor(catalog, { height: SIX_EIGHT, width: 36, layout: layoutKey(1, 0) }).find((item) => item.material === "steel")!;
    const woodgrain = STYLES.find((item) => item.material === "fiberglass" && item.model === "oak-flush")!;
    expect(outsideTypes(catalog, steel)).toEqual(["white", "painted"]);
    expect(outsideTypes(catalog, woodgrain)).toEqual(["painted", "stained"]);
    const stainedSteel = buildSelection(catalog, choicesFor(steel.key, { outside: { type: "stained", colour: "Walnut" } }));
    expect(stainedSteel.selection.colours.exterior).toBeUndefined();
    expect(stainedSteel.notes[0]).toMatch(/stains are for woodgrain/);
    expect(buildSelection(catalog, choicesFor(steel.key)).selection.colours.interior).toEqual({ type: "white" });
    const fiberglass = buildSelection(catalog, choicesFor(woodgrain.key, { outside: { type: "stained", colour: catalog.stain_colours![0].name }, frame: "black" })).selection;
    expect(fiberglass.colours.interior).toEqual({ type: "painted", colour: "Bright White" });
    expect(fiberglass.colours.frame).toEqual({ mode: "split", exterior: { type: "painted", colour: "Black" }, interior: { type: "painted", colour: "Bright White" } });
    expect(isPriceable(catalog, fiberglass)).toBe(true);
  });

  it("fits the handle the customer picks, a pull bar, and the rep's frame changes", () => {
    const style = STYLES.find((item) => item.material === "fiberglass" && item.model === "oak-flush")!;
    const berlin = catalog.materials.fiberglass.handles.find((row) => row.item.includes("Berlin - Large Lever Handleset"))!;
    const handle = buildSelection(catalog, choicesFor(style.key, { hardware: { type: "handleset", row: berlin.item, model: berlin.models![0], finish: "Satin Nickel" }, hinge: "right" })).selection;
    expect(handle.standard).toMatchObject({ lock: "multipoint", handle: berlin.item, handle_finish: "Satin Nickel", hinge_side: "right" });
    const bar = buildSelection(catalog, choicesFor(style.key, { hardware: { type: "pull_bar", length: 48, finish: "satin" } })).selection;
    expect(bar.standard).toMatchObject({ lock: "pull_bar", pull_bar: { style: "straight", length_in: 48, finish: "satin", shape: "round", block: "with_multipoint_lock_and_t_bar_handle" } });
    expect(isPriceable(catalog, bar)).toBe(true);
    // No pick: the catalog's default handle (a black Capri lever), said in the rep check.
    const plain = choicesFor(style.key);
    const defaults = buildSelection(catalog, plain).selection;
    expect(defaults.standard.handle).toBe(catalog.materials.fiberglass.default_handle!.handle);
    expect(defaults.frame_depth).toBe("4.625");
    expect(walkAssumptions(catalog, plain, defaults).join(" ")).toMatch(/didn't pick one/);
    const rep = buildSelection(catalog, { ...plain, rep: { frame_depth: "6.625", sill: defaults.standard.sill, brickmould: "flat" } }).selection;
    expect(rep.frame_depth).toBe("6.625");
    expect(rep.standard.brickmould).toBe("flat");
    const spec = specFromSelection(catalog, rep, "Front entry");
    expect(spec?.opening_type).toBe("single_door");
  });

  it("states the frame size and what wasn't measured for the rep", () => {
    const style = STYLES.find((item) => item.model === "oak-flush")!;
    const choices = choicesFor(style.key, { layout: layoutKey(1, 2), width: 36, transom: true });
    const selection = buildSelection(catalog, choices).selection;
    expect(configurationOf(catalog, selection)?.transom).toBe(true);
    const lines = walkAssumptions(catalog, choices, selection).join("\n");
    // 36 + 2 x 14 + 1.5 + 1.5 x 2 = 68.5 wide; 82-1/4 + 14 + 1-1/2 high.
    expect(lines).toMatch(/about 68-1\/2" wide by 97-3\/4" high/);
    expect(lines).toMatch(/Side glass is 14" wide: the opening wasn't measured/);
    expect(lines).toMatch(/Glass above is 14" high/);
    expect(configurationFor(catalog, layoutKey(2, 2), true)).not.toBeNull();
  });

  it("makes each design a door option, with the estimate's other doors on every option", () => {
    let n = 0;
    const tiers = walkthroughTiers(
      [{ id: "t-old", door_ids: ["old-a", "back"] }, { id: "t-old-2", door_ids: ["old-b", "back"] }],
      ["old-a", "old-b", "back", "garage"],
      [{ id: "new-1", name: "Option C", description: "Modern" }, { id: "new-2", name: "Option D", description: "Classic" }],
      () => `tier-${++n}`,
    );
    expect(tiers.map((tier) => [tier.id, tier.name, tier.door_ids])).toEqual([
      ["tier-1", "Option C", ["new-1", "garage"]],
      ["tier-2", "Option D", ["new-2", "garage"]],
    ]);
    expect(styleOf(STYLES[0].key)).toBe(STYLES[0]);
    // New options never share a name with one on the estimate.
    expect(freshOptionNames(["Option D", "Option E", "Option F"], 2)).toEqual(["Option G", "Option H"]);
    expect(freshOptionNames([], 2)).toEqual(["Option A", "Option B"]);
    expect(freshOptionNames(["Option A", "option b", "Heritage"], 2)).toEqual(["Option C", "Option D"]);
  });

  it("opens on a finished door, as the website builder does, and falls back when a pick no longer fits", () => {
    // Teak planks, glass on one side, black frame, 48" black pull bar: complete and priceable from the start.
    const start = settleChoices(catalog, START_CHOICES);
    expect(start).toEqual(START_CHOICES);
    const { selection, notes } = buildSelection(catalog, start);
    expect(notes).toEqual([]);
    expect(isPriceable(catalog, selection)).toBe(true);
    expect(specFromSelection(catalog, selection, "Front entry")).not.toBeNull();

    // Steel can't be stained: black paint is shown, and the customer's stain comes back on a woodgrain door.
    const flush = STYLES.find((style) => style.material === "steel" && style.model === "flush")!;
    const steel = settleChoices(catalog, { ...START_CHOICES, style: flush.key });
    expect(steel.outside).toEqual({ type: "painted", colour: "Black" });
    expect(settleChoices(catalog, { ...START_CHOICES, style: START_CHOICES.style }).outside).toEqual({ type: "stained", colour: "Teak" });

    // A style not made at a new width gives way to one of the same look and material; glass not made goes solid or the first kind.
    for (const width of walkWidths(catalog)) {
      for (const style of STYLES) {
        const settled = settleChoices(catalog, { ...START_CHOICES, width, style: style.key, glass: { kind: "full", privacy: "frosted", design: "Riverton" } });
        const { selection: sel, notes: why } = buildSelection(catalog, settled);
        if (!settled.style) continue;
        expect(stylesFor(catalog, settled).some((item) => item.key === settled.style)).toBe(true);
        expect(glassKinds(catalog, sel)).toContain(settled.glass!.kind);
        expect(isPriceable(catalog, sel), `${style.key} at ${width}": ${why.join("; ")}`).toBe(true);
        // Settling twice changes nothing.
        expect(settleChoices(catalog, settled)).toEqual(settled);
      }
    }
  });
});

describe("houses for the door", () => {
  it("has every house's pictures, and its door opening inside its photo", async () => {
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const houses = (await import("../doorOpenings.json")).default as Array<{ key: string; src: string; wall: string; glass: string; w: number; h: number; opening: number[]; view: number[]; lights?: { src: string }; front?: { src: string } }>;
    expect(houses.map((house) => house.key)).toEqual(["stone", "wood", "brick", "siding", "modern", "stucco"]);
    for (const house of houses) {
      for (const src of [house.src, house.wall, house.glass, house.lights?.src, house.front?.src].filter(Boolean) as string[]) expect(existsSync(join(__dirname, "../../public", src)), src).toBe(true);
      const [x, y, w, h] = house.opening;
      expect(x > 0 && y >= 0 && x + w < house.w && y + h <= house.h, house.key).toBe(true);
      // The rows shown always hold the whole door.
      expect(house.view[0] <= y && house.view[1] >= y + h, house.key).toBe(true);
    }
  });
});
