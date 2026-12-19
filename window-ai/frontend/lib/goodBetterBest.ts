/**
 * Good, Better, Best: one meaning everywhere a customer is shown three ways to do the house (the
 * walkthrough's three ways, an estimate's starter options, the house packages). Each is one of Better
 * View's house packages (services/windowcity/config.json, each package's "tier"), so all three are
 * ENERGY STAR on every window and the price book's own reasons go with them. Good is Classic double +
 * i89: the economy package that is still ENERGY STAR, where plain double glass is not on Classic
 * casements and awnings. lib/__tests__/goodBetterBest.test.ts holds these to the config.
 */
import type { HousePackage, TierOverrides } from "@/lib/api";

export type TierKey = "good" | "better" | "best";

export type Tier = {
  key: TierKey;
  name: string;
  /** The house package it is (config.json house_packages). */
  packageId: string;
  series: string;
  glazing: { loe180: boolean; i89: boolean; triple: boolean; gas: string };
  /** The walkthrough's look for it. */
  look: { frame: "v83" | "v114"; panes: "double" | "triple"; coat: "std" | "warm" };
  line: string;
  why: string;
};

export const TIERS: Tier[] = [
  {
    key: "good", name: "Good", packageId: "classic_i89", series: "classic",
    glazing: { loe180: true, i89: true, triple: false, gas: "argon" },
    look: { frame: "v83", panes: "double", coat: "warm" },
    line: "Classic frame, double glass with the warm coating",
    why: "The all-rounder at the lowest price, still ENERGY STAR on every window.",
  },
  {
    key: "better", name: "Better", packageId: "classic_triple", series: "classic",
    glazing: { loe180: true, i89: false, triple: true, gas: "90/5" },
    look: { frame: "v83", panes: "triple", coat: "std" },
    line: "Classic frame, triple glass",
    why: "The same look, warmer to sit beside in winter: ENERGY STAR Most Efficient.",
  },
  {
    key: "best", name: "Best", packageId: "heritage_triple", series: "heritage_maximum",
    glazing: { loe180: true, i89: false, triple: true, gas: "90/5" },
    look: { frame: "v114", panes: "triple", coat: "std" },
    line: "Heritage Max frame, triple glass",
    why: "The slimmest frame: about 40% less of it, so more glass and light. The best ratings made.",
  },
];

export const tierOf = (key: TierKey): Tier => TIERS.find((tier) => tier.key === key)!;

/** The tier a house package is, if any. */
export const tierForPackage = (pkg: Pick<HousePackage, "id">): Tier | undefined => TIERS.find((tier) => tier.packageId === pkg.id);

/** What an estimate option changes for a tier: the collection and the glass. Colour, size and grilles stay. */
export function tierOverrides(key: TierKey): TierOverrides {
  const tier = tierOf(key);
  return { series: tier.series, glazing: { ...tier.glazing, tri_pane_lami: false } };
}

/** House packages in Good, Better, Best order (any without a tier last, as they came). */
export function packagesInTierOrder<T extends Pick<HousePackage, "id">>(packages: T[]): T[] {
  const rank = (pkg: T) => {
    const at = TIERS.findIndex((tier) => tier.packageId === pkg.id);
    return at < 0 ? TIERS.length : at;
  };
  return packages.map((pkg, index) => ({ pkg, index })).sort((a, b) => rank(a.pkg) - rank(b.pkg) || a.index - b.index).map((item) => item.pkg);
}
