/**
 * Fixes for an opening that isn't made in one window, found on the screen (no pricing call): the mulled
 * layouts whose every section is made at this size (lib/windowFit). The server's /api/quotes/fit finds
 * finer ones (a casement under a fixed window at the casement's tallest); this is for lists like the
 * measure sheet, where each row can only take a layout preset.
 */
import type { QuoteCatalog } from "@/lib/api";
import { FIT_RANK, sectionFit, worstFit, type SectionFit } from "@/lib/windowFit";
import { type LayoutNode, type LayoutPreset, tryResolveLayout, type WindowOperation } from "@/lib/windowLayout";

const opsIn = (node: LayoutNode): WindowOperation[] => ("split" in node ? node.children.flatMap(opsIn) : [node.op]);

/** How a layout is made at this size: its worst section. */
export function layoutFit(catalog: QuoteCatalog | null, seriesId: string | undefined, layout: LayoutNode, width: number, height: number, triple: boolean): SectionFit {
  const series = catalog?.layout?.series.find((item) => item.id === seriesId) || catalog?.layout?.series.find((item) => item.id === catalog?.layout?.default_series);
  if (!catalog || !series) return { status: "fits", reason: null };
  const { resolved } = tryResolveLayout(layout, width, height);
  if (!resolved) return { status: "no", reason: "The divisions don't fit this size" };
  return worstFit(resolved.sections.map((section) => {
    const code = section.node.style || series.styles[section.node.op];
    return sectionFit(catalog.styles.find((item) => item.code === code), section.width, section.height, triple);
  }));
}

/**
 * Up to `most` mulled layouts made at this size, those with the window's own type first, then the
 * fewest sections. Custom sizes are left out: a fix should be made at the price shown.
 */
export function presetsThatFit(catalog: QuoteCatalog | null, seriesId: string | undefined, width: number, height: number, triple: boolean,
  wanted: WindowOperation | null, most = 2): LayoutPreset[] {
  const presets = (catalog?.layout?.presets || []).filter((preset) => preset.panels > 1);
  const made = presets
    .map((preset) => ({ preset, fit: layoutFit(catalog, seriesId, preset.layout, width, height, triple) }))
    .filter((item) => FIT_RANK[item.fit.status] <= FIT_RANK.note);
  const own = (preset: LayoutPreset) => (wanted && opsIn(preset.layout).includes(wanted) ? 0 : 1);
  made.sort((a, b) => own(a.preset) - own(b.preset) || FIT_RANK[a.fit.status] - FIT_RANK[b.fit.status] || a.preset.panels - b.preset.panels);
  return made.slice(0, most).map((item) => item.preset);
}
