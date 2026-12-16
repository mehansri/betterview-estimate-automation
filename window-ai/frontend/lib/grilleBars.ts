/**
 * Grille bars on the flat window drawings. Mirrors services/windowcity/layout.py `drawn_grilles` and the bar sizes and
 * positions in services/estimate_documents.py, so the screen and the PDF draw the same squares.
 */

/** One section's grilles. The squares count a slider's or hung window's two sashes together, as they are priced. */
export type SectionGrilles = { across: number; down: number; style: string; colour: string };

/**
 * A spec's `grilles` field as one section draws it, or null for none. Grilles without `squares` aren't on the window,
 * and a count alone (an order that lists several grids) doesn't say where the bars go.
 */
export function drawnGrilles(grilles: unknown): SectionGrilles | null {
  if (!grilles || typeof grilles !== "object") return null;
  const value = grilles as Record<string, unknown>;
  const across = Math.trunc(Number(value.across));
  const down = Math.trunc(Number(value.down));
  if (!value.squares || !(across >= 1) || !(down >= 1)) return null;
  return { across, down, style: String(value.style || "colonial").trim().toLowerCase(), colour: String(value.colour || "white").trim().toLowerCase() };
}

/** Bar widths in inches, from the price book (p.24). */
const BAR_IN: Record<string, number> = { colonial: 0.625, georgian: 0.6875, pencil: 0.3125, sdl: 1.25, "sdl classic": 1.25, "sdl heritage": 0.75 };

export function grilleBarWidth(style: string): number {
  return BAR_IN[style] ?? BAR_IN.colonial;
}

/**
 * Where the bars cross one side of the glass. `sashes`: two sashes meet in the middle of this side, and an even count
 * is split between them, so the meeting rail stands where the middle bar would be.
 */
export function grilleBarPositions(squares: number, start: number, length: number, sashes = false): number[] {
  return Array.from({ length: Math.max(squares - 1, 0) }, (_, i) => i + 1)
    .filter((i) => !(sashes && i * 2 === squares))
    .map((i) => start + (length * i) / squares);
}
