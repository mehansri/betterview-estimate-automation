/**
 * Grille squares that fit each pane of glass, as the website's 3D window designer draws them. Mirrors
 * services/windowcity/grilles.py `grid` (why it matters is said there); tests/fixtures/grille_grids.json holds both
 * to the same numbers.
 */
const IN = 0.0254;
// How far the frame covers the glass, in metres, for a window that doesn't open and for a sash.
const FIXED_FACE: Record<string, number> = { classic: 0.076, heritage: 0.0498, heritage_maximum: 0.046 };
const SASH_FACE: Record<string, number> = { classic: 0.0737, heritage: 0.077, heritage_maximum: 0.052 };

const count = (glass: number, square: number) => Math.max(glass > 0.36 ? 2 : 1, Math.round(glass / square));

/** Squares across and down one section. A slider's or hung window's two sashes are counted together. */
export function grilleGrid(series: string, op: string, widthIn: number, heightIn: number): { across: number; down: number; squares: number } {
  const key = series in FIXED_FACE ? series : "classic";
  const w = widthIn * IN;
  const h = heightIn * IN;
  const slides = op === "single_slider" || op === "double_slider";
  let across: number;
  let down: number;
  if (slides || op === "single_hung" || op === "double_hung") {
    const iw = w - 0.09;
    const ih = h - 0.09;
    across = count((slides ? iw / 2 + 0.024 : iw) - 0.08, 0.3) * (slides ? 2 : 1);
    down = count((slides ? ih : ih / 2 + 0.024) - 0.08, 0.36) * (slides ? 1 : 2);
  } else {
    const taken = op === "fixed" || op === "slim_fixed" ? FIXED_FACE[key] * 2 - 0.012 : 0.04 + SASH_FACE[key] * 2 - 0.012;
    across = count(w - taken, 0.3);
    down = count(h - taken, 0.36);
  }
  return { across, down, squares: across * down };
}
