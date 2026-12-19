import { describe, expect, it } from "vitest";
import fixture from "./windowFit.fixture.json";
import { type FitStatus, type FitStyle, customRange, fitWords, madeRange, sectionFit, usable } from "../windowFit";

const styles = new Map((fixture.styles as FitStyle[]).map((style) => [style.code, style]));
const cases = fixture.cases as Array<[string, number, number, boolean, FitStatus]>;

describe("sectionFit", () => {
  it("answers every size exactly as pricing does", () => {
    const wrong = cases
      .map(([code, w, h, triple, status]) => ({ code, w, h, triple, status, got: sectionFit(styles.get(code), w, h, triple).status }))
      .filter((item) => item.got !== item.status);
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it("says why, without naming the maker", () => {
    const reasons = cases.map(([code, w, h, triple]) => sectionFit(styles.get(code), w, h, triple).reason).filter(Boolean) as string[];
    expect(reasons.length).toBeGreaterThan(100);
    expect(reasons.filter((reason) => /Window City|Cantor/.test(reason))).toEqual([]);
  });

  it("knows the picture window's custom sizes and the casement cap", () => {
    const fixed = styles.get("WC-175");
    expect(sectionFit(fixed, 72, 72, false).status).toBe("fits");
    expect(sectionFit(fixed, 80, 60, false)).toMatchObject({ status: "custom" });
    expect(sectionFit(fixed, 100, 60, false).status).toBe("no");
    expect(customRange(fixed)).toEqual({ minW: 0, maxW: 96, minH: 0, maxH: 70 });
    expect(sectionFit(styles.get("WC-100"), 30, 74, false).reason).toMatch(/taller than 72"/);
  });

  it("counts the brickmould toward the triple glass area", () => {
    const fixed = styles.get("WC-175");
    expect(sectionFit(fixed, 70, 70, true).status).toBe("fits");
    expect(sectionFit(fixed, 70, 70, true, { brickmouldIn: 1 }).status).toBe("no");
  });
});

describe("fitWords", () => {
  it("has a plain headline for every reason pricing gives", () => {
    const unknown = new Set<string>();
    for (const [code, w, h, triple] of cases) {
      const fit = sectionFit(styles.get(code), w, h, triple);
      const words = fitWords(fit.status, fit.reason);
      if (!fit.reason) { expect(words).toBeNull(); continue; }
      // Unknown wording falls back to the reason itself as the detail.
      if (!words || words.detail === `${fit.reason}.`) unknown.add(fit.reason.replace(/[\d ./]+"/g, "N\""));
    }
    expect(Array.from(unknown)).toEqual([]);
  });

  it("says it simply", () => {
    expect(fitWords("no", `The casement isn't made taller than 72" (36" × 84" asked); divide the opening, for example with a fixed window above`))
      .toEqual({ title: "Too tall for one casement", detail: "Made up to 72″ tall, so the opening needs to be split into two windows." });
    expect(fitWords("custom", `The picture window at 80" × 60" is a custom size: the factory prices it on request, so the price shown is an estimate and the final price follows`)?.title).toBe("Custom size");
    expect(fitWords("no", `The WC-175 Fixed Casement at 72" × 72" is over 35 sq ft of triple glass and needs the factory's OK`)?.title).toBe("Too big for triple glass");
    expect(fitWords("note", `The WC-100 Casement at 34" × 50" with triple glass is wider than the printed 32"; the factory builds it to 36" with a warranty, wider has none`))
      .toEqual({ title: "Wide for triple glass", detail: "Made up to 36″ wide with a warranty; wider has none." });
    expect(fitWords("no", `The WC-201 Single Hung Tilt at 41" × 60" is past the factory's recommended size and has no warranty`)?.title).toBe("No warranty at this size");
    expect(fitWords("fits", null)).toBeNull();
  });
});

describe("madeRange", () => {
  it("is the rectangle every made size sits in, with its corners made", () => {
    for (const style of Array.from(styles.values())) {
      for (const triple of [false, true]) {
        const range = madeRange(style, triple);
        if (!range) continue;
        for (const [w, h] of [[range.minW, range.minH], [range.maxW, range.minH], [range.minW, range.maxH]]) {
          expect(usable(sectionFit(style, w, h, triple).status), `${style.code} ${triple ? "triple" : "double"} ${w}x${h}`).toBe(true);
        }
      }
    }
    // Nothing made is past it. (Below it, pricing lets Heritage awnings under the printed minimum
    // through with a note, as Cantor's minimum for them isn't on file: the range keeps the printed one.)
    for (const [code, w, h, triple, status] of cases) {
      if (!usable(status)) continue;
      const range = madeRange(styles.get(code), triple)!;
      expect(w <= range.maxW + 1e-6 && h <= range.maxH + 1e-6, `${code} ${w}x${h}`).toBe(true);
    }
  });

  it("takes awnings to what the factory takes, not just the printed sizes", () => {
    expect(madeRange(styles.get("WC-125"), false)).toMatchObject({ maxW: 54, maxH: 48, minW: 16 });
    expect(madeRange(styles.get("WC-201"), false)).toMatchObject({ maxW: 40 });
    expect(madeRange(styles.get("WC-175"), false)).toMatchObject({ maxW: 72, maxH: 72 });
    expect(madeRange(styles.get("WC-100"), true)).toMatchObject({ maxW: 36, maxH: 72 });
  });
});
