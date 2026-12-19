export type CombinationSuggestion = {
  styleCode: string;
  overallWidth: number;
  liteWidth: number;
  height: number;
};

import { type FitStyle, sectionFit, usable } from "@/lib/windowFit";

/** Made at this size with double or triple glass, as pricing grades it (lib/windowFit). */
const madeAt = (style: FitStyle, width: number, height: number) =>
  [false, true].some((triple) => usable(sectionFit(style, width, height, triple).status));

export function getCombinationSuggestion(
  style: FitStyle | undefined,
  width: number | string,
  height: number | string,
): CombinationSuggestion | null {
  const overallWidth = Number(width);
  const windowHeight = Number(height);

  if (
    !style ||
    !Number.isFinite(overallWidth) ||
    !Number.isFinite(windowHeight) ||
    overallWidth <= 32 ||
    overallWidth % 2 !== 0
  ) {
    return null;
  }

  const liteWidth = overallWidth / 2;
  if (!(style.size_ranges || []).length || madeAt(style, overallWidth, windowHeight)) return null;
  if (!madeAt(style, liteWidth, windowHeight)) return null;

  return { styleCode: style.code, overallWidth, liteWidth, height: windowHeight };
}
