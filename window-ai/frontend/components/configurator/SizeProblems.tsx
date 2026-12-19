"use client";

import { useEffect, useState } from "react";
import { type FitFix, fitWindows, type QuoteLineInput } from "@/lib/api";
import type { FinishOptions } from "@/lib/productOptions";
import { fitWords, type SectionFit } from "@/lib/windowFit";
import FixChoices from "@/components/configurator/FixChoices";
import type { LayoutNode } from "@/lib/windowLayout";

export type SizeProblem = { index: number; label: string; path: number[]; width: number; height: number; node: LayoutNode; problem: SectionFit };

/** The line a section would be on its own, for the server's fit check: its size, type and the window's glass. */
export function sectionLine(series: string, finish: Pick<FinishOptions, "colour_ext" | "colour_int" | "loe180" | "i89" | "gas" | "triple" | "tri_pane_lami" | "laminated" | "coating">,
  width: number, height: number, node: LayoutNode): QuoteLineInput {
  return {
    type: "unit", series, width, height, colour_ext: finish.colour_ext, colour_int: finish.colour_int,
    glazing: { loe180: finish.loe180 !== false, i89: Boolean(finish.i89), gas: finish.gas || "argon", triple: Boolean(finish.triple),
      tri_pane_lami: Boolean(finish.tri_pane_lami), laminated: Boolean(finish.laminated), ...(finish.coating ? { coating: finish.coating } : {}) },
    layout: node,
  } as QuoteLineInput;
}

/**
 * Each section that isn't simply made at its size, why (lib/windowFit), and one-tap fixes: the ways to
 * divide it that are made, each checked by pricing (services/window_fit.py), and for a one-section window
 * the nearest size that's made.
 */
export default function SizeProblems({ problems, lineFor, noun, onDivide, onResize }: {
  problems: SizeProblem[];
  lineFor: (problem: SizeProblem) => QuoteLineInput;
  noun: string;
  onDivide: (path: number[], layout: LayoutNode) => void;
  onResize?: (width: number, height: number) => void;
}) {
  const asked = problems.filter((item) => item.problem.status === "no" || item.problem.status === "custom");
  const lines = asked.map(lineFor);
  const key = JSON.stringify(lines);
  const [found, setFound] = useState<{ key: string; fixes: FitFix[][] } | null>(null);
  useEffect(() => {
    if (!lines.length) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      fitWindows(JSON.parse(key)).then((fits) => { if (live) setFound({ key, fixes: fits.map((fit) => fit.fixes) }); }).catch(() => undefined);
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  const fixesFor = (item: SizeProblem) => {
    const at = asked.indexOf(item);
    return at >= 0 && found?.key === key ? found.fixes[at] || [] : [];
  };
  return (
    <>
      {problems.map((item) => {
        const fixes = fixesFor(item).filter((fix) => fix.kind === "divide" || (onResize && item.path.length === 0));
        const words = fitWords(item.problem.status, item.problem.reason);
        return (
          <div key={item.index} className="space-y-1.5">
            <p>
              <span className="text-[13px] font-semibold">{words?.title}</span>
              <span className="text-amber-800/80"> · <span className="capitalize">{noun}</span> {item.index}, {item.label}</span>
            </p>
            {words?.detail ? <p>{words.detail}</p> : null}
            {fixes.length ? (
              <>
                <p className="pt-1 font-semibold">{item.problem.status === "custom" ? "Or make it one of these:" : "Make it one of these:"}</p>
                <FixChoices label={`Fixes for ${noun} ${item.index}`} choices={fixes.map((fix) => fix.kind === "divide"
                  ? { key: fix.label, label: fix.label, layout: (fix.spec as unknown as { layout: LayoutNode }).layout, width: item.width, height: item.height, onPick: () => onDivide(item.path, (fix.spec as unknown as { layout: LayoutNode }).layout) }
                  : { key: fix.label, label: fix.label, layout: item.node, width: fix.width!, height: fix.height!, onPick: () => onResize?.(fix.width!, fix.height!) })} />
              </>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
