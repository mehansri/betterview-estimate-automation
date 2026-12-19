"use client";

import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import type { LayoutNode } from "@/lib/windowLayout";

/** One way to make a window that isn't made as asked: a division (drawn) or a nearby size. */
export type FixChoice = {
  key: string;
  label: string;
  /** Drawn when given; a size change shows a resize mark instead. */
  layout?: LayoutNode | null;
  width: number;
  height: number;
  onPick: () => void;
};

const LOOKS = {
  rep: {
    button: "group flex w-[7.5rem] flex-col items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 text-center text-[11px] font-semibold leading-tight text-slate-800 shadow-sm transition hover:border-brand-400 hover:shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300",
    mark: "text-slate-400 group-hover:text-brand-600",
    size: 60,
  },
  walk: {
    button: "group flex w-[8.5rem] flex-col items-center gap-1.5 rounded-xl border border-[#cfdce6] bg-white p-2.5 text-center text-[0.8rem] font-semibold leading-tight text-[#08243a] transition hover:border-[#248fd0] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#248fd0]",
    mark: "text-[#7f97a8] group-hover:text-[#0a5f96]",
    size: 72,
  },
} as const;

/** A resize mark: the window's outline with arrows, for "Make it 36″ × 72″". */
function ResizeMark({ className, size }: { className: string; size: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size * 0.8} height={size * 0.8} className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="12" y="8" width="24" height="32" rx="1.5" />
      <path d="M24 2v10M20.5 5.5 24 2l3.5 3.5M24 46V36M20.5 42.5 24 46l3.5-3.5" />
    </svg>
  );
}

/** The fixes as picture buttons: what each one looks like, then its name. One tap applies it. */
export default function FixChoices({ choices, look = "rep", label = "Ways to make it" }: { choices: FixChoice[]; look?: keyof typeof LOOKS; label?: string }) {
  if (!choices.length) return null;
  const style = LOOKS[look];
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button key={choice.key} type="button" className={style.button} onClick={choice.onPick}>
          <span className="flex items-center justify-center" style={{ height: style.size }}>
            {choice.layout ? (
              <WindowUnitDrawing layout={choice.layout} width={choice.width} height={choice.height} size={style.size} showDimensions={false} showIndexes={false} />
            ) : (
              <ResizeMark className={style.mark} size={style.size} />
            )}
          </span>
          <span>{choice.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Fix labels as a customer reads them: the walkthrough calls a fixed window a picture window. */
export const customerFixLabel = (label: string) => label.replace(/fixed window/g, "picture window");
