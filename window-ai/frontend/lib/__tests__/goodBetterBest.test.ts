import { describe, expect, it } from "vitest";
import { packagesInTierOrder, tierForPackage, tierOverrides, TIERS } from "../goodBetterBest";
import { THREE_WAYS } from "../windowWalkthrough";
import fixture from "./windowFit.fixture.json";

describe("Good, Better, Best", () => {
  it("is the house packages, as the price book's config names them", () => {
    for (const tier of TIERS) {
      const pkg = fixture.house_packages.find((item) => item.tier === tier.key);
      expect(pkg?.id, tier.key).toBe(tier.packageId);
      expect(pkg?.series).toBe(tier.series);
      expect(pkg?.glazing).toEqual(tier.glazing);
    }
    expect(fixture.house_packages.filter((pkg) => pkg.tier)).toHaveLength(3);
  });

  it("is the walkthrough's three ways", () => {
    expect(THREE_WAYS.map((way) => [way.key, way.name])).toEqual([["good", "Good"], ["better", "Better"], ["best", "Best"]]);
    expect(THREE_WAYS[0].change).toMatchObject({ frame: "v83", panes: "double", coat: "warm" });
    expect(THREE_WAYS[2].change).toMatchObject({ frame: "v114", panes: "triple" });
  });

  it("sets the collection and the glass on an estimate option", () => {
    expect(tierOverrides("good")).toEqual({ series: "classic", glazing: { loe180: true, i89: true, triple: false, gas: "argon", tri_pane_lami: false } });
    expect(tierOverrides("best").series).toBe("heritage_maximum");
  });

  it("orders the packages Good, Better, Best", () => {
    expect(packagesInTierOrder(fixture.house_packages).map((pkg) => pkg.id)).toEqual(["classic_i89", "classic_triple", "heritage_triple"]);
    expect(tierForPackage({ id: "classic_triple" })?.name).toBe("Better");
  });
});
