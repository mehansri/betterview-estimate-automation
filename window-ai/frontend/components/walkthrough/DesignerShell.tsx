"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./controls";

/**
 * The full-screen designer both walkthroughs run in: the steps across the top, the door or window filling one side, one
 * question at a time on the other, and the exact price with the next step always in reach. It covers the app's own menu,
 * since the customer is looking. On tablets held upright and phones the picture sits above the question.
 */
export type DesignerStep = { id: string; name: string };

const quiet = "flex min-h-10 w-full items-center rounded-lg px-3 text-left text-[0.88rem] font-semibold text-[#08243a] hover:bg-[#eef5fb]";

export default function DesignerShell({ label, steps, step, seen, onStep, exit, menu, picture, foot, title, line, children, price, priceNote, action }: {
  label: string;
  steps: DesignerStep[];
  step: string;
  /** Steps already opened: ticked, since every step starts with something picked. */
  seen: string[];
  onStep: (id: string) => void;
  exit: string;
  menu: Array<{ text: string; href?: string; onClick?: () => void }>;
  picture: ReactNode;
  /** A strip under the picture: the rooms, or what the picture shows. */
  foot?: ReactNode;
  title: string;
  line?: ReactNode;
  children: ReactNode;
  price: ReactNode;
  priceNote: ReactNode;
  /** The bar's button, when it isn't just the next step. */
  action?: { text: string; onClick: () => void; disabled?: boolean } | null;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const chips = useRef<HTMLOListElement | null>(null);
  const [open, setOpen] = useState(false);
  const index = Math.max(0, steps.findIndex((item) => item.id === step));
  const next = steps[index + 1];

  // The page under it doesn't scroll away while the designer covers it.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = before; };
  }, []);

  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    const row = chips.current;
    if (!row) return undefined;
    const centre = () => {
      const chip = row.querySelector<HTMLElement>("[aria-current]");
      if (chip) row.scrollTo({ left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2, behavior: "smooth" });
    };
    centre();
    const turned = new ResizeObserver(centre); // a tablet turned round
    turned.observe(row);
    return () => turned.disconnect();
  }, [step]);

  const button = action === undefined ? (next ? { text: `Next: ${next.name}`, onClick: () => onStep(next.id), disabled: false } : null) : action;

  return (
    <section aria-label={label} className="fixed inset-0 z-[60] flex flex-col bg-white text-[#08243a]">
      <header className="flex shrink-0 items-center gap-2 border-b border-[#dfe9f1] px-2 py-2 lg:gap-5 lg:px-5 lg:py-3.5">
        <a href={exit} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[0.85rem] font-semibold text-[#4d6577] hover:bg-[#eef5fb] hover:text-[#08243a]">
          <Icon name="back" size={17} /><span className="max-lg:sr-only">Estimate</span>
        </a>
        <ol ref={chips} className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] lg:gap-0 [&::-webkit-scrollbar]:hidden">
          {/* Centred by its ends' margins: where the steps don't all fit, the row scrolls from the first one. */}
          {steps.map((item, at) => {
            const on = item.id === step;
            const done = !on && seen.includes(item.id);
            return (
              <li key={item.id} className={`flex shrink-0 items-center first:ml-auto last:mr-auto ${at ? "lg:shrink" : ""}`}>
                {at ? <span aria-hidden="true" className={`mx-1 hidden h-0.5 w-7 min-w-1.5 shrink rounded-full lg:block xl:mx-2 ${done || on ? "bg-[#9cc4de]" : "bg-[#dfe9f1]"}`} /> : null}
                <button type="button" aria-current={on ? "step" : undefined} onClick={() => onStep(item.id)}
                  className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[0.88rem] font-semibold transition-colors lg:px-2.5 lg:text-[0.85rem] xl:px-3.5 xl:text-[0.88rem] ${
                    on ? "bg-[#1b74ae] text-white" : done ? "bg-[#e8f0f6] text-[#08243a] hover:bg-[#dbe8f2]" : "border border-[#dfe9f1] text-[#4d6577] hover:border-[#9cc4de]"}`}>
                  {done ? <Icon name="check" size={15} /> : <span>{at + 1}.</span>}{item.name}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="relative shrink-0">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-[0.85rem] font-semibold text-[#4d6577] hover:bg-[#eef5fb] hover:text-[#08243a]">
            More<Icon name={open ? "up" : "down"} />
          </button>
          {open ? (
            <>
              <button type="button" aria-label="Close the menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
              <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-xl border border-[#dfe9f1] bg-white p-1.5 shadow-[0_18px_50px_rgba(8,36,58,0.2)]">
                {menu.map((item) => item.href
                  ? <a key={item.text} href={item.href} className={quiet}>{item.text}</a>
                  : <button key={item.text} type="button" className={quiet} onClick={() => { setOpen(false); item.onClick?.(); }}>{item.text}</button>)}
              </div>
            </>
          ) : null}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 min-w-0 flex-col lg:border-r lg:border-[#dfe9f1]">
          <div className="relative h-[min(34svh,20rem)] w-full overflow-hidden md:h-[42svh] lg:h-auto lg:min-h-0 lg:flex-1">{picture}</div>
          {foot}
        </div>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div ref={panel} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mx-auto w-full max-w-[44rem] px-4 py-5 sm:px-6 lg:px-8 lg:py-8 2xl:py-12">
              <h2 className="text-[1.5rem] font-bold leading-tight tracking-[-0.02em] text-[#08243a] [text-wrap:balance] lg:text-[2rem]">{title}</h2>
              {line ? <p className="mt-1.5 text-[0.95rem] leading-relaxed text-[#4d6577]">{line}</p> : null}
              <div className="mt-4 space-y-5 lg:mt-6">{children}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#dfe9f1] bg-[#eaf2f9] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6 lg:px-8 lg:py-4">
            <div className="min-w-0" aria-live="polite">
              <p className="truncate text-[1.35rem] font-bold leading-tight tracking-tight tabular-nums text-[#08243a] lg:text-[1.6rem]">{price}</p>
              <p className="text-[0.78rem] leading-snug text-[#4d6577] lg:text-[0.85rem]">{priceNote}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {index ? (
                <button type="button" onClick={() => onStep(steps[index - 1].id)} aria-label={`Back to ${steps[index - 1].name}`} className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#c3d6e4] bg-white text-[#08243a] hover:border-[#248fd0] max-sm:hidden">
                  <Icon name="back" size={18} />
                </button>
              ) : null}
              {button ? (
                <button type="button" onClick={button.onClick} disabled={button.disabled} className="inline-flex min-h-12 items-center gap-2 rounded-full bg-[#1b74ae] px-5 text-[0.95rem] font-bold text-white hover:bg-[#0a5f96] disabled:opacity-60 lg:px-7">
                  {button.text}<Icon name="arrow" size={18} />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A big choice between two or three things: a picture, what it's like in a few words, and its price. */
export function ChoiceCard({ on, onClick, art, title, points, price, note }: { on: boolean; onClick: () => void; art?: ReactNode; title: string; points?: readonly string[]; price?: ReactNode; note?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`flex h-full w-full min-w-0 flex-col rounded-xl border p-3 text-left transition-colors sm:p-4 ${on ? "border-[#1b74ae] bg-[#f3f8fc] shadow-[inset_0_0_0_1px_#1b74ae]" : "border-[#d5e2ec] bg-white hover:border-[#248fd0]"}`}>
      {art ? <span className="mb-3 block overflow-hidden rounded-lg bg-[#e8f0f7]">{art}</span> : null}
      <span className="flex items-start justify-between gap-2">
        <span className="text-[1.05rem] font-bold leading-tight text-[#08243a] lg:text-[1.15rem]">{title}</span>
        {on ? <span className="shrink-0 rounded-full border border-[#bcd5e7] bg-white px-2.5 py-0.5 text-[0.74rem] font-semibold text-[#0a5f96]">Picked</span> : null}
      </span>
      {note ? <span className="mt-0.5 block text-[0.8rem] leading-snug text-[#4d6577]">{note}</span> : null}
      {points?.length ? (
        <span className="mt-2 block space-y-1 text-[0.86rem] leading-snug text-[#24435a]">
          {points.map((point) => <span key={point} className="relative block pl-4 before:absolute before:left-0.5 before:top-[0.55em] before:h-1.5 before:w-1.5 before:rounded-full before:bg-[#248fd0]">{point}</span>)}
        </span>
      ) : null}
      {price ? <span className="mt-auto block pt-3 text-[1.15rem] font-bold tabular-nums text-[#08243a] lg:text-[1.3rem]">{price}</span> : null}
    </button>
  );
}

/** A heading inside a step that asks for more than one thing. */
export function Part({ title, now, children }: { title: string; now?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <p className="mb-2 flex items-baseline justify-between gap-3 text-[0.92rem] font-bold text-[#08243a]">
        <span>{title}</span>{now ? <span className="truncate text-[0.8rem] font-normal text-[#4d6577]">{now}</span> : null}
      </p>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

/** "+$420", "−$85" or "Same price", to the dollar. */
export function difference(value: number) {
  if (Math.abs(value) < 0.5) return "Same price";
  return `${value > 0 ? "+" : "−"}$${Math.round(Math.abs(value)).toLocaleString("en-CA")}`;
}
