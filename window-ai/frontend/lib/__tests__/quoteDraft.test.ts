import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { QuoteCatalog, QuoteLineInput } from "@/lib/api";
import { applyPackageToSpec, packageDraftPatch } from "@/lib/housePackages";
import { applyDraftOptions, applyFavourite, draftFromSpec, emptyDraft, favouriteFromDraft, switchProduct, toQuoteLine } from "@/lib/quoteDraft";

const rows = (...names: string[]) => names.map((name) => ({ name }));
const catalog = {
  styles: [{ code: "WC-100", name: "Casement", collection: "classic" }, { code: "WC-175", name: "Slim fixed", collection: "classic" }],
  accessories: {
    brickmould: rows('1" brickmould (classic)', '1" brickmould (heritage)', '2" brickmould (heritage)', 'custom size (heritage) 1" to 4" x 1 1/4"'),
    pvc_jamb: rows('3 3/8" PVC jamb', '4 1/2" PVC jamb'),
    pvc_casing: rows('2 3/4" PVC Casing'),
    misc: rows('1 1/4" Nailing Flange PVC'),
  },
  wood_jamb: { depths: [{ name: '4 1/2"', depth_in: 4.5 }, { name: '5 1/2"', depth_in: 5.5 }, { name: '6 1/4"', depth_in: 6.25 }], default: '5 1/2"', custom_max_in: 7.5 },
  baybow: { head_seat_sizes: ["up to 8ft wide"], welded_brickmould_lites: [3] },
} as unknown as QuoteCatalog;

const GLASS = { loe180: true, gas: "argon" };
const BM = { kind: "brickmould", name: '1" brickmould (classic)' };
const JAMB = { kind: "wood_jamb", name: '5 1/2"', depth_in: 5.5, finish: "primed" };
const FLANGE = { kind: "misc", name: "Nailing Flange" };
const TWO = { split: "cols", sizes: [34, "*"], children: [{ op: "casement", hinge: "left" }, { op: "fixed" }] };

/** Open a saved line in the form and save it again. */
const roundTrip = (spec: unknown) => toQuoteLine(draftFromSpec(spec as QuoteLineInput, catalog), catalog) as unknown as Record<string, unknown>;

/** A line without the fields that say nothing, its trim in one order. */
function plain(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => plain(item));
    return key === "accessories" ? items.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) : items;
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
    .filter(([name, v]) => (name === "steel" ? v !== undefined : v !== false && v !== 0 && v !== "" && v != null) && !(name === "colour_int" && v === "white") && !(Array.isArray(v) && !v.length))
    .map(([name, v]) => [name, plain(v, name)]));
}

const unit = (extra: Record<string, unknown> = {}) => ({
  type: "unit", series: "classic", width: 68, height: 60, qty: 1, colour_ext: "charcoal", glazing: GLASS, accessories: [BM, JAMB], layout: { op: "fixed" }, ...extra,
});
const door = (extra: Record<string, unknown> = {}) => ({
  type: "patio_sliding", width: 70, height: 94, operation: "OX", qty: 1, colour_ext: "white", glazing: GLASS, assembled: true, kick_lock: true, accessories: [], ...extra,
});

describe("a saved line comes back out of the form as it went in", () => {
  it.each([
    ["6 mm glass and a nailing flange (125401168 item 7)", unit({ glazing: { ...GLASS, thickness_mm: 6, tempered: 1 }, accessories: [FLANGE] })],
    ["a vinyl jamb (125401056 item 1)", unit({ accessories: [{ kind: "pvc_jamb", name: '4 1/2" PVC jamb' }] })],
    ["a wide brickmould", unit({ accessories: [{ kind: "brickmould", name: '2" brickmould (heritage)' }, JAMB] })],
    ["a flush brickmould (125401101)", unit({ accessories: [{ ...BM, width_in: 0.01 }, JAMB] })],
    ["casing with rosettes", unit({ accessories: [BM, JAMB, { kind: "pvc_casing", name: '2 3/4" PVC Casing' }, { kind: "pvc_casing", name: '2 3/4" circle rosette PVC', qty: 2 }] })],
    ["joints left without steel (125401176 item 3)", unit({ layout: TWO, steel: false })],
    ["the steel an order lists", unit({ layout: TWO, steel: ["v"] })],
    ["steel left to the rule", unit({ layout: TWO })],
    ["an arch whose trim isn't bent", unit({ layout: { ...TWO, children: [{ op: "fixed", shape: { family: "architectural", name: "half round" } }, { op: "fixed" }] } })],
    ["a single style with options", { type: "window", style: "WC-100", width: 30, height: 60, qty: 1, colour_ext: "white", glazing: GLASS, accessories: [BM], adders: ["egress"] }],
    ["a transom with its own glass", door({ transom_height: 12, transom_glazing: { ...GLASS, tint: "frosted", frost_tint: true } })],
    ["a door joined to a sidelite", door({ mulled_frame: { width: 100, height: 94 } })],
    ["black non-standard prairie grilles", door({ grilles: { style: "prairie", colour: "black", non_standard: true } })],
    ["a tempered transom", { type: "patio_lite", kind: "transom", width: 73.725, height: 48.5, qty: 1, colour_ext: "white", glazing: { ...GLASS, tempered: 2, thickness_mm: 6 }, accessories: [], mulled_frame: { width: 147.5, height: 48.5, steel: true } }],
    ["an older pair of different lites", { type: "combination", qty: 1, layout: { cols: 2, rows: 1 }, lites: [
      { type: "window", style: "WC-175", width: 48, height: 66, colour_ext: "black", glazing: GLASS, accessories: [{ ...JAMB, lineal_ft: 23 }] },
      { type: "window", style: "WC-100", width: 30, height: 66, colour_ext: "black", glazing: GLASS, adders: ["Sash Reinforcement"] }] }],
  ])("%s", (_name, spec) => {
    expect(plain(roundTrip(spec))).toEqual(plain(spec));
  });

  it("keeps a door that isn't assembled that way", () => {
    expect(roundTrip(door({ assembled: false })).assembled).toBe(false);
  });

  it("holds for every line read off a Window City order", () => {
    const text = readFileSync(new URL("../../../tests/fixtures/cantor_printed_prices.json", import.meta.url), "utf8");
    const seen: Array<Record<string, unknown>> = [];
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(collect);
      if (!value || typeof value !== "object") return;
      const spec = (value as { spec?: Record<string, unknown> }).spec;
      if (spec?.type) seen.push(spec);
      else Object.values(value).forEach(collect);
    };
    collect(JSON.parse(text));
    expect(seen.length).toBeGreaterThan(20);
    for (const spec of seen) {
      const { accessories, glazing, steel, transom_glazing, mulled_frame } = plain(roundTrip(spec)) as Record<string, unknown>;
      const own = plain(spec) as Record<string, unknown>;
      const names = (items: unknown) => (Array.isArray(items) ? items : []).map((item) => item.kind).sort();
      expect({ glazing, steel, transom_glazing, mulled_frame, trim: names(accessories) })
        .toEqual({ glazing: own.glazing, steel: "split" in (spec.layout as object || {}) ? own.steel : undefined, transom_glazing: own.transom_glazing, mulled_frame: own.mulled_frame, trim: names(own.accessories) });
    }
  });
});

describe("changing a kept option", () => {
  const draft = () => draftFromSpec(unit({ layout: TWO, steel: false, glazing: { ...GLASS, thickness_mm: 6 }, accessories: [BM, { kind: "pvc_jamb", name: '4 1/2" PVC jamb' }, FLANGE] }) as unknown as QuoteLineInput, catalog);

  it("puts an older pair's change on every lite and leaves the rest alone", () => {
    const pair = draftFromSpec({ type: "combination", qty: 1, lites: [
      { type: "window", style: "WC-175", width: 48, height: 66, colour_ext: "white", glazing: GLASS }, { type: "window", style: "WC-100", width: 30, height: 66, colour_ext: "white", glazing: GLASS }] } as unknown as QuoteLineInput, catalog);
    const line = toQuoteLine({ ...pair, colour_ext: "black" }, catalog) as unknown as { lites: Array<Record<string, unknown>> };
    expect(line.lites.map((lite) => [lite.style, lite.width, lite.colour_ext])).toEqual([["WC-175", 48, "black"], ["WC-100", 30, "black"]]);
  });

  it("drops the steel choice once the window has no joints", () => {
    expect(toQuoteLine({ ...draft(), layout: { op: "fixed" } }, catalog)).not.toHaveProperty("steel");
  });

  it("starts another product without what the order put on this one", () => {
    const next = switchProduct(draft(), "patio_sliding", catalog);
    expect(next).toMatchObject({ pvc_jamb: "", unit_steel: "", brickmould_name: "", assembled: true, kept: { line: {}, glazing: {} } });
  });

  it("leaves one opening's own choices out of a favourite", () => {
    const next = applyFavourite(emptyDraft(), favouriteFromDraft(draft()), catalog);
    expect(next).toMatchObject({ unit_steel: "", thickness_mm: 6, pvc_jamb: '4 1/2" PVC jamb', other_trim: [FLANGE] });
  });

  it("adds this line's trim to the others once, keeping theirs", () => {
    const other = unit({ glazing: { ...GLASS, thickness_mm: 4 }, accessories: [BM, JAMB, { kind: "misc", name: '1 1/4" Nailing Flange PVC' }] }) as unknown as QuoteLineInput;
    const kinds = (line: unknown) => (line as { accessories: Array<{ kind: string }> }).accessories.map((item) => item.kind);
    expect(kinds(applyDraftOptions(other, draft(), catalog))).toEqual(["brickmould", "pvc_jamb", "misc"]);
    expect((applyDraftOptions(other, emptyDraft(), catalog) as unknown as { glazing: { thickness_mm: number } }).glazing.thickness_mm).toBe(4);
  });

  it("keeps a vinyl jamb under a house package instead of adding a wood one", () => {
    const pkg = { id: "p", name: "P", series: "classic", glazing: { loe180: true, i89: true, triple: false, gas: "argon" }, door_glazing: { loe180: true, i89: true, triple: false, gas: "argon" } } as never;
    const spec = { ...unit(), type: "window", style: "WC-175", accessories: [{ kind: "pvc_jamb", name: '4 1/2" PVC jamb' }] } as unknown as QuoteLineInput;
    const moved = applyPackageToSpec(spec, pkg, { ...catalog, layout: { series: [{ id: "classic", styles: { fixed: "WC-175" } }] } } as never);
    expect(moved.spec).toBeTruthy();
    expect((moved.spec as unknown as { accessories: Array<{ kind: string }> }).accessories.map((item) => item.kind).sort()).toEqual(["brickmould", "pvc_jamb"]);
    expect(packageDraftPatch({ ...emptyDraft("WC-175", "patio_sliding"), assembled: false }, pkg, catalog).patch).toMatchObject({ assembled: true });
  });
});
