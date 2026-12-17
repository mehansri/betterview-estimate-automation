"use client";

import { money } from "@/components/configurator/parts";
import { CARES, type Care, careName, HELPS, helpsWith, type HomeAnswer, toggleCare } from "@/lib/homeNotes";
import { Icon, pickClass } from "./controls";
import { Part } from "./DesignerShell";

/** The home's own questions and what comes back from them, the same in both designers (lib/homeNotes.ts). */

/**
 * The bar under a check page: the button stays in sight however long the page is. The `!` is for small screens, where
 * globals.css lets the older pages' sticky panels scroll away.
 */
export const CHECK_BAR = "!sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-b-2xl border-t border-[#dfe9f1] bg-[#f6fafd] px-5 py-4 shadow-[0_-10px_24px_rgba(8,36,58,0.08)] lg:px-8";

/** What's being made, in that bar: one price, or from the lowest option to the highest. */
export function CheckPrice({ totals }: { totals: Array<number | null> }) {
  const known = totals.filter((total): total is number => total != null);
  if (!known.length || known.length < totals.length) return null;
  const [low, high] = [Math.min(...known), Math.max(...known)];
  return <p className="text-[1.25rem] font-bold leading-tight tabular-nums text-[#08243a]">{money(low)}{high > low ? ` to ${money(high)}` : ""}<span className="block text-[0.76rem] font-normal text-[#4d6577]">{totals.length > 1 ? `${totals.length} options, ` : ""}installed, tax included</span></p>;
}

/** "What matters most to you?": a few buttons, as many as the customer says. */
export function CaresPicker({ cares, onChange }: { cares: Care[]; onChange: (cares: Care[]) => void }) {
  return (
    <Part title="What matters most to you?" now="Pick as many as you like">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {CARES.map(({ key, name }) => {
          const on = cares.includes(key);
          return (
            <button key={key} type="button" aria-pressed={on} onClick={() => onChange(toggleCare(cares, key))}
              className={`flex min-h-12 items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-left text-[0.9rem] font-semibold leading-tight text-[#08243a] ${pickClass(on)}`}>
              {name}{on ? <Icon name="check" size={16} className="text-[#1b74ae]" /> : null}
            </button>
          );
        })}
      </div>
    </Part>
  );
}

/** On a choice: what the customer asked for that it helps with. Nothing when it's none of it. */
export function Helps({ cares, id, inline = false }: { cares: Care[]; id: string; inline?: boolean }) {
  const text = helpsWith(cares, HELPS[id] || []);
  if (!text) return null;
  return <span className={`${inline ? "mt-0.5" : "mx-auto mt-1"} block w-fit rounded-full bg-[#e4f3e8] px-2 py-0.5 text-[0.7rem] font-bold leading-tight text-[#1f6b34]`}>{text}</span>;
}

/** On a colour: the windows or the door already on the estimate have it too. `onDark`: on a button that is picked. */
export const Matches = ({ text, onDark = false }: { text: string; onDark?: boolean }) => <span className={`block text-[0.7rem] font-bold leading-tight ${onDark ? "text-[#bfe6c9]" : "text-[#1f6b34]"}`}>{text}</span>;

/** "What you told us", with what the design does about each, at the step with the price. */
export function Answers({ answers, cost, onAct }: { answers: HomeAnswer[]; cost?: (key: string) => string | null; onAct: (key: string) => void }) {
  if (!answers.length) return null;
  return (
    <Part title="What you told us">
      <ul className="divide-y divide-[#e3ebf2] rounded-xl border border-[#dfe9f1]">
        {answers.map(({ cares, done, text, act }) => {
          const price = act && cost ? cost(act.key) : null;
          return (
            <li key={`${cares[0]}`} className="flex gap-3 px-3.5 py-3">
              <span aria-hidden="true" className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done ? "bg-[#1f7a3a] text-white" : "border-2 border-[#9cc4de]"}`}>{done ? <Icon name="check" size={13} /> : null}</span>
              <span className="min-w-0 flex-1 text-[0.88rem] leading-snug text-[#24435a]">
                <b className="block text-[#08243a]">{cares.map((care, index) => (index ? careName(care).charAt(0).toLowerCase() + careName(care).slice(1) : careName(care))).join(", ")}</b>
                {text}
                {act ? <button type="button" onClick={() => onAct(act.key)} className="mt-1 flex min-h-8 items-center gap-1.5 font-bold text-[#0a5f96] hover:underline">{act.text}{price ? <span className="font-normal tabular-nums text-[#4d6577]">{price}</span> : null}</button> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </Part>
  );
}
