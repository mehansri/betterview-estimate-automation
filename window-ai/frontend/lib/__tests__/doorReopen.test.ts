import { describe, expect, it } from "vitest";
import type { CustomerDoorOpening, DoorCatalog, DoorOpeningSpec } from "@/lib/api";
import catalogJson from "./doorCatalog.fixture.json";
import { type PipelineCatalog, specFromSelection } from "@/lib/doorPipeline";
import { changedDoor, choicesFromSpec, sameDoor } from "@/lib/doorReopen";
import { baseLayouts, buildSelection, configurationFor, doorDesigns, handleRows, optionLine, settleChoices, sideDesigns, START_CHOICES, styleKinds, STYLES, stylesFor, type WalkChoices, walkWidths } from "@/lib/doorWalkthrough";

const catalog = catalogJson as unknown as PipelineCatalog;
const full = { pipeline: catalog } as unknown as DoorCatalog;
const specOf = (choices: WalkChoices) => specFromSelection(catalog, buildSelection(catalog, settleChoices(catalog, choices)).selection, "Front entry") as DoorOpeningSpec | null;
/** As the API gives a saved door back: every part that isn't set is there, as null. */
const saved = (spec: DoorOpeningSpec): DoorOpeningSpec => {
  const copy = JSON.parse(JSON.stringify(spec)) as { pipeline: { glass: { door: Record<string, unknown>; transom?: unknown }; standard: Record<string, unknown>; slab_design?: unknown } };
  copy.pipeline.glass.door = { size: null, family: null, design: null, squares: null, ...copy.pipeline.glass.door };
  copy.pipeline.glass.transom = copy.pipeline.glass.transom ?? null;
  copy.pipeline.slab_design = copy.pipeline.slab_design ?? null;
  copy.pipeline.standard = { handle: null, pull_bar: null, ...copy.pipeline.standard };
  return copy as unknown as DoorOpeningSpec;
};
const back = (choices: WalkChoices) => {
  const spec = specOf(choices);
  expect(spec).not.toBeNull();
  const read = choicesFromSpec(catalog, saved(spec!));
  return { spec: spec!, read, again: read && specOf(read) };
};

describe("a door opened again in the designer", () => {
  it("reads every style back as the same door, in each size and layout it's made in", () => {
    let seen = 0;
    for (const height of catalog.heights) for (const layout of baseLayouts(catalog)) {
      for (const style of stylesFor(catalog, { ...START_CHOICES, height: height.key, layout: layout.key })) {
        const choices = settleChoices(catalog, { ...START_CHOICES, height: height.key, layout: layout.key, style: style.key });
        if (choices.style !== style.key || !specOf(choices)) continue;
        const { spec, again } = back(choices);
        expect(again && sameDoor(again, spec), `${height.key} ${layout.key} ${style.key}`).toBe(true);
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(STYLES.length);
  });

  it("reads back colours, glass, handles and what the rep set", () => {
    const steel = STYLES.find((item) => item.material === "steel" && styleKinds(catalog, item, START_CHOICES.height, 36).includes("half"))!;
    const twoSides = baseLayouts(catalog).find((item) => item.doors === 1 && item.sidelites === 2)!.key;
    const base: WalkChoices = { ...START_CHOICES, style: steel.key, layout: twoSides, outside: { type: "painted", colour: "Iron Ore" }, hardware: undefined, glass: { kind: "half", privacy: "frosted" } };
    const probe = buildSelection(catalog, settleChoices(catalog, base)).selection;
    const design = doorDesigns(catalog, probe, "half")[0];
    const side = sideDesigns(catalog, probe)[0];
    const row = handleRows(catalog, "steel")[0];
    const tries: WalkChoices[] = [
      base,
      { ...base, inside: "match", frame: "white" },
      { ...base, outside: { type: "white" }, frame: "black" },
      { ...base, glass: { kind: "half", privacy: "clear" }, sideGlass: { privacy: "textured" } },
      { ...base, sideliteWidth: 18.5 },
      { ...base, hinge: "right", hardware: { type: "handleset", row: row.item, model: row.models?.[0], finish: row.finishes?.[0] } },
      { ...base, rep: { frame_depth: "6.625", brickmould: "none", hinges: "satin_nickel" } },
      ...walkWidths(catalog).map((width) => ({ ...base, width })),
      ...(design ? [{ ...base, glass: { kind: "half" as const, privacy: "clear" as const, design: design.name } }] : []),
      ...(side ? [{ ...base, sideGlass: { privacy: "clear" as const, design: side.name } }] : []),
      ...(configurationFor(catalog, twoSides, true) ? [{ ...base, transom: true }, { ...base, transom: true, sideGlass: { privacy: "clear" as const } }] : []),
    ];
    for (const choices of tries) {
      const { spec, again } = back(choices);
      expect(again && sameDoor(again, spec), JSON.stringify(choices)).toBe(true);
    }
  });

  it("leaves a door with parts the designer doesn't ask about to the full builder", () => {
    const spec = saved(specOf(START_CHOICES)!);
    expect(choicesFromSpec(catalog, spec)).not.toBeNull();
    const pipeline = spec.pipeline as unknown as { extras: Record<string, unknown>; custom_size: Record<string, unknown> };
    expect(choicesFromSpec(catalog, { ...spec, pipeline: { ...pipeline, extras: { ...pipeline.extras, mail_slot: true } } } as unknown as DoorOpeningSpec)).toBeNull();
    expect(choicesFromSpec(catalog, { ...spec, pipeline: { ...pipeline, custom_size: { enabled: true, width_in: 35, height_in: 79 } } } as unknown as DoorOpeningSpec)).toBeNull();
    expect(choicesFromSpec(catalog, { label: "Old door", material: "steel" } as unknown as DoorOpeningSpec)).toBeNull();
  });

  it("changes the one door and its option's line, and leaves words written by hand", () => {
    const spec = saved(specOf(START_CHOICES)!);
    const choices = choicesFromSpec(catalog, spec)!;
    const next = { ...choices, outside: { type: "stained" as const, colour: "White Oak" } };
    const door = (id: string, description = "") => ({ id, location: "Front entry", description, spec }) as unknown as CustomerDoorOpening;
    const tiers = [{ id: "a", name: "Option A", description: optionLine(catalog, choices), door_ids: ["one"] }, { id: "b", name: "Option B", description: "Mine", door_ids: ["two"] }] as never;
    const change = (description: string) => changedDoor({ doors: [door("one", description), door("two")], tiers }, full, { door: door("one", description), choices }, { spec: specOf(next)!, location: "Side door", choices: next });
    const done = change("");
    expect(done.doors.map((item) => [item.id, item.location])).toEqual([["one", "Side door"], ["two", "Front entry"]]);
    expect(sameDoor(done.doors[0].spec as DoorOpeningSpec, specOf(next)!)).toBe(true);
    expect(done.doors[0].description).not.toBe("");
    expect(done.tiers.map((tier) => tier.description)).toEqual([optionLine(catalog, next), "Mine"]);
    expect(done.reread).toBeNull();
    const own = change("The door Priya liked at the showroom");
    expect(own.doors[0].description).toBe("The door Priya liked at the showroom");
    expect(own.reread).toBe("The door Priya liked at the showroom");
  });
});
