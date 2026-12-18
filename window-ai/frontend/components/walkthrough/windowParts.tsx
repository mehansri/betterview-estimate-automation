"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon, Note } from "@/components/walkthrough/controls";
import {
  type Coat, type Design, FACT_ROWS, type FrameId, frameOf, glassOf, OLD_GLASS, partsOf, type Safety, type Tint, typeOf, type VinylType,
} from "@/components/windowDesigner/windowOptions";
import { sectionOf } from "@/components/windowDesigner/windowSections";
import { fmtInches, parseInches } from "@/lib/windowLayout";

/** The window walkthrough's own pictures, notes and boxes, most of them the website designer's (Betterview components/guides/WindowDesigner.jsx). */

export const COAT_NOTES: Record<Coat, string> = {
  std: "Everyday: an invisible coating that keeps heat in and still lets the winter sun help. Good for most homes.",
  sun: "Sun control: turns away about a third more of the sun’s heat. Good for big windows that face south or west.",
  warm: "Extra warm: a second coating faces the room, so double glass gets closer to triple.",
};
export const TINT_NOTES: Record<Tint, string> = {
  clear: "",
  grey: "Grey cuts glare and is harder to see into by day. It doesn’t make the window warmer.",
  bronze: "Bronze cuts glare with a warm brown colour. It doesn’t make the window warmer, and it’s made to order, so these windows take longer to arrive.",
};
export const BREAK_NOTES: Record<Safety, string> = {
  std: "Breaks into long, sharp pieces.",
  temp: "About four times stronger, and it crumbles into small pieces instead of sharp ones.",
  lam: "Cracks, but the film inside holds it together, so it’s harder to break in. Quieter too, and it stops nearly all the rays that fade floors. It comes as clear double glass.",
};

/** What customers usually ask at each step. Only what holds for every window here. */
export const GOOD_TO_KNOW = {
  windows: [
    "Casements crank open like a door and seal the tightest when shut. Sliders and hung windows cost less and need no room outside.",
    "A picture window doesn’t open, so it’s the warmest and the best value for its size. Put one between two casements to get the view and the air.",
    "A bedroom usually needs a window that opens wide enough to climb out of in a fire. We check this at the measure.",
    "Every window is made to measure. Sizes here are good enough for a price; we measure before anything is ordered.",
  ],
  frame: [
    "All three are vinyl: they never need painting and don’t rot.",
    "Tap Compare to see the three side by side, or Cutaway to see the chambers inside that hold the heat.",
    "Sliders and hung windows come in the Classic frame only.",
  ],
  colour: [
    "The colour is outside only: inside is white, unless the window is black all through.",
    "Dark frames suit brick and modern homes; white is the lowest price and matches most trim.",
    "Screens vary, so check the final choice against a real sample.",
  ],
  glass: [
    "Double glass suits most homes. Triple is warmer to sit beside and shows less condensation in winter.",
    "Low-E is an invisible coating that reflects heat. Every window here has it, with argon gas between the panes.",
    "Some condensation outside on a cool morning is normal: it means the heat is staying in.",
  ],
  grilles: [
    "Colonial bars sit between the panes, so the glass stays flat and wipes clean.",
    "Divided lites are raised bars on both faces of the glass, like an old wood window. They’re made one square at a time, so they cost more.",
    "Any window can go without: many people put grilles on the front of the house only.",
  ],
} as const;

/** A window style as a small line picture. Dashed lines point at the hinges; arrows show what slides. */
export function TypeIcon({ type, small = false }: { type: VinylType; small?: boolean }) {
  const [w, h] = typeOf(type).start;
  const k = Math.min((small ? 38 : 52) / w, (small ? 28 : 38) / h) / 0.0254;
  const W = w * 0.0254 * k;
  const H = h * 0.0254 * k;
  return (
    <svg viewBox={`${-W / 2 - 1} -1 ${W + 2} ${H + 2}`} width={W + 2} height={H + 2} aria-hidden="true" className="max-w-full shrink-0">
      {partsOf({ type, w, h, side: "left" }).map((p, i) => {
        const x0 = p.x0 * k, x1 = p.x1 * k, y0 = H - p.y1 * k, y1 = H - p.y0 * k, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
        const hinge = p.hinge === "left" ? [x0, x1] : [x1, x0];
        const line = p.opens === "out" ? `M${hinge[1]} ${y0}L${hinge[0]} ${ym}L${hinge[1]} ${y1}` : p.opens === "top" ? `M${x0} ${y1}L${xm} ${y0}L${x1} ${y1}` : "";
        return (
          <g key={i}>
            <rect x={x0 + 0.6} y={y0 + 0.6} width={x1 - x0 - 1.2} height={y1 - y0 - 1.2} rx="1" fill="#d7e8f1" stroke="#08243a" strokeWidth="1.6" />
            {line ? <path d={line} fill="none" stroke="#1b74ae" strokeWidth="0.9" strokeDasharray="2.4 1.8" /> : null}
            {p.opens === "slide" ? <path d={`M${xm} ${y0}V${y1}M${x0 + 6} ${ym}h${xm - x0 - 12}m-4 -3l4 3l-4 3`} fill="none" stroke="#1b74ae" strokeWidth="1.3" /> : null}
            {p.opens === "hung" ? <path d={`M${x0} ${ym}H${x1}M${xm} ${y1 - 4}V${ym + 4}m-3 4l3 -4l3 4`} fill="none" stroke="#1b74ae" strokeWidth="1.3" /> : null}
          </g>
        );
      })}
    </svg>
  );
}

const FLAT: Record<string, string> = { body: "#f4f6f7", skin: "#2a2d30", out: "#6d7880", in: "#b4bdc4", rubber: "#22282c", groove: "#22282c", foam: "#dcc68f", wadding: "#8f979d" };

/** A frame's cut-through as a flat picture, outside on the left, all to the same scale. */
export function SectionIcon({ id }: { id: FrameId }) {
  const section = useMemo(() => sectionOf(id, "triple"), [id]);
  const at = ([x, y]: number[]) => `${x.toFixed(1)} ${(160 - y).toFixed(1)}`;
  return (
    <svg viewBox="-4 -2 124 164" aria-hidden="true" className="h-auto w-full max-w-[4.2rem]">
      {section.g.panes.map(([a, b]) => <rect key={a} x={a} y="0" width={b - a} height={160 - section.floor} fill="#8fc0d2" />)}
      {section.parts.map((part, index) => (
        <path key={index} fillRule="evenodd" fill={FLAT[part.m]} stroke={part.m === "body" ? "#6b7a85" : "none"} strokeWidth="0.9"
          d={`M${part.pts.map(at).join("L")}Z${part.holes.map(([a, b, c, e]) => `M${[[a, c], [a, e], [b, e], [b, c]].map(at).join("L")}Z`).join("")}`} />
      ))}
    </svg>
  );
}

/** How this glass compares with old clear double glass, as bars. */
export function GlassBars({ design }: { design: Design }) {
  const glass = glassOf(design);
  const rows = [["light", "Daylight it lets in"], ["sun", "Sun’s heat it lets in"], ["fade", "Fading rays it lets in"], ["lost", "Winter heat it loses, against old glass"]] as const;
  return (
    <div className="rounded-lg bg-[#f1f7fb] p-3">
      <ul className="space-y-2.5">
        {rows.map(([key, text]) => (
          <li key={key}>
            <p className="flex items-baseline justify-between gap-3 text-[0.82rem] text-[#08243a]"><span>{text}</span><b>{glass[key]}%<span className="sr-only"> (old double glass: {OLD_GLASS[key]}%)</span></b></p>
            <div className="relative mt-1 h-2 rounded-full bg-[#d8e6f0]" aria-hidden="true">
              <span className="block h-full rounded-full bg-[#248fd0] transition-[width] duration-300" style={{ width: `${glass[key]}%` }} />
              <span className="absolute -inset-y-[3px] w-[2px] -translate-x-full bg-[#08243a]" style={{ left: `${OLD_GLASS[key]}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2.5 text-[0.78rem] leading-snug text-[#4d6577]">The dark line is old double glass with no coating. On a −18 °C night, sitting beside this glass feels like <b className="text-[#08243a]">{glass.feels} °C</b>; beside the old glass, {OLD_GLASS.feels} °C. Typical figures for the glass alone.</p>
    </div>
  );
}

/** The frames side by side. The website's energy row is left out: the estimate prints its own certified ratings. */
export function FrameTable({ frames, picked }: { frames: FrameId[]; picked: FrameId }) {
  return (
    <>
      <div className="overflow-hidden rounded-lg border border-[#d8e7f2]">
        <table className="w-full table-fixed border-collapse text-left text-[0.8rem] leading-snug text-[#08243a]">
          <thead>
            <tr className="bg-[#08243a] text-white">
              {frames.map((id) => <th key={id} scope="col" className={`px-2 py-2 align-top font-bold sm:px-3 ${id === picked ? "bg-[#248fd0]" : ""}`}>{frameOf(id).name}<span className="block text-[0.72rem] font-normal">{frameOf(id).deep}</span></th>)}
            </tr>
          </thead>
          {FACT_ROWS.map((row, index) => (row === "Energy rating" ? null : (
            <tbody key={row}>
              <tr><th scope="rowgroup" colSpan={frames.length} className="border-t border-[#d8e7f2] bg-[#f1f7fb] px-2 py-1 text-[0.74rem] font-bold text-[#0a5f96] sm:px-3">{row}</th></tr>
              <tr>{frames.map((id) => <td key={id} className="px-2 py-2 align-top sm:px-3">{frameOf(id).facts[index]}</td>)}</tr>
            </tbody>
          )))}
        </table>
      </div>
      <Note>A higher Pa holds out harder wind-driven rain. * The maker&apos;s figure.</Note>
    </>
  );
}

/** The cutaway's or the glass's numbered parts, explained. */
export function NumberedList({ items }: { items: Array<[string, string, string]> }) {
  return (
    <ol className="space-y-2 pb-1 pt-1">
      {items.map(([key, name, text], index) => (
        <li key={key} className="flex gap-2.5 text-[0.85rem] leading-snug text-[#4d6577]">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#08243a] text-[0.75rem] font-bold text-white" aria-hidden="true">{index + 1}</span>
          <span><b className="text-[#08243a]">{name}.</b> {text}</span>
        </li>
      ))}
    </ol>
  );
}

const BOX = "block rounded-lg border bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30";

/** One measurement: typed as a tape measure reads it (35 1/2 or 35.5), kept once it is a number. */
export function SizeBox({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { setText(null); }, [value]);
  const typed = text === null ? value : parseInches(text);
  const bad = text !== null && text.trim() !== "" && !(typed >= 6 && typed <= 240);
  const commit = () => {
    setText(null);
    if (typed >= 6 && typed <= 240 && typed !== value) onChange(Math.round(typed * 1000) / 1000);
  };
  return (
    <label className={`${BOX} ${bad ? "border-[#b42318]" : "border-[#cfdce6] hover:border-[#248fd0]"}`}>
      <span className="block px-3 pt-1.5 text-[0.72rem] text-[#4d6577]">{label}</span>
      <span className="flex items-baseline pr-3">
        <input type="text" value={text ?? fmtInches(value)} aria-label={`${label} in inches`} autoComplete="off"
          onChange={(event) => setText(event.target.value.replace(/[^0-9./ ½¼¾]/g, "").slice(0, 9))}
          onFocus={(event) => event.target.select()} onBlur={commit}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          className="w-full min-w-0 rounded-lg bg-transparent px-3 pb-1.5 text-lg font-bold tabular-nums text-[#08243a] focus:outline-none" />
        <span className="text-sm text-[#4d6577]" aria-hidden="true">in</span>
      </span>
    </label>
  );
}

export function TextBox({ label, value, onChange, list }: { label: string; value: string; onChange: (value: string) => void; list?: string }) {
  return (
    <label className={`${BOX} border-[#cfdce6] hover:border-[#248fd0]`}>
      <span className="block px-3 pt-1.5 text-[0.72rem] text-[#4d6577]">{label}</span>
      <input type="text" list={list} value={value} aria-label={label} autoComplete="off" onChange={(event) => onChange(event.target.value)}
        className="w-full min-w-0 rounded-lg bg-transparent px-3 pb-2 text-base font-semibold text-[#08243a] focus:outline-none" />
    </label>
  );
}

export function Counter({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const button = "inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#cfdce6] bg-white text-[#08243a] hover:border-[#248fd0] disabled:opacity-40";
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span className="text-[0.8rem] font-semibold text-[#4d6577]">{label}</span>
      <button type="button" className={button} disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label="One less"><Icon name="minus" /></button>
      <span className="w-6 text-center text-base font-bold tabular-nums" aria-live="polite">{value}</span>
      <button type="button" className={button} disabled={value >= 40} onClick={() => onChange(value + 1)} aria-label="One more"><Icon name="plus" /></button>
    </div>
  );
}
