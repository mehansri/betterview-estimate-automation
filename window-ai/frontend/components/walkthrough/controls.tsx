"use client";

import type { CSSProperties, ReactNode } from "react";

/**
 * The website's design controls (Betterview components/guides/DoorBuilder.jsx), shared by the door and window
 * walkthroughs so both look and work like the builders customers already used at home.
 */

const ICONS = {
  check: ["M20 6 9 17l-5-5"],
  plus: ["M5 12h14", "M12 5v14"],
  down: ["m6 9 6 6 6-6"],
  up: ["m18 15-6-6-6 6"],
  home: ["M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"],
  ruler: ["M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z", "m14.5 12.5 2-2", "m11.5 9.5 2-2", "m8.5 6.5 2-2", "m17.5 15.5 2-2"],
  door: ["M11 20H2", "M11 4.562v16.157a1 1 0 0 0 1.242.97L19 20V5.562a2 2 0 0 0-1.515-1.94l-4-1A2 2 0 0 0 11 4.561z", "M11 4H8a2 2 0 0 0-2 2v14", "M14 12h.01", "M22 20h-3"],
  enlarge: ["M15 3h6v6", "M9 21H3v-6", "m21 3-7 7", "m3 21 7-7"],
  arrow: ["M5 12h14", "m12 5 7 7-7 7"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  minus: ["M5 12h14"],
  back: ["M19 12H5", "m12 19-7-7 7-7"],
  sun: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8", "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"],
  layers: ["m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z", "m2 12 9.17 4.17a2 2 0 0 0 1.66 0L22 12", "m2 17 9.17 4.17a2 2 0 0 0 1.66 0L22 17"],
  hammer: ["m15 12-8.37 8.37a1 1 0 1 1-3-3L12 9", "m18 15 4-4", "m21.5 11.5-1.91-1.91A2 2 0 0 1 19 8.17V7l-2.26-2.26a6 6 0 0 0-4.2-1.76L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.17a2 2 0 0 1 1.41.59L18.5 14.5"],
  scissors: ["M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6", "M8.12 8.12 12 12", "M20 4 8.12 15.88", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6", "M14.8 14.8 20 20"],
  hand: ["M18 11V6a2 2 0 0 0-4 0", "M14 10V4a2 2 0 0 0-4 0v2", "M10 10.5V6a2 2 0 0 0-4 0v8", "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"],
  link: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
  alert: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20", "M12 8v4", "M12 16h.01"],
  info: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20", "M12 16v-4", "M12 8h.01"],
  leaf: ["M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z", "M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"],
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 15, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      {ICONS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

/** A box with a line round it that is picked or not: the builder's one button style, in a few shapes. */
export const pickClass = (on: boolean) => `border transition-colors ${on ? "border-[#08243a] bg-[#eef5fb] shadow-[inset_0_0_0_1px_#08243a]" : "border-[#cfdce6] bg-white hover:border-[#248fd0]"}`;

export function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-[0.85rem] font-semibold leading-tight transition-colors ${
        on ? "border-[#08243a] bg-[#08243a] text-white" : "border-[#cfdce6] bg-white text-[#08243a] hover:border-[#248fd0]"}`}>
      {children}
    </button>
  );
}

/** Two or three choices in one bar. */
export function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: Array<[T, string]>; value: T; onChange: (key: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg bg-[#e8f0f6] p-1">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={`min-h-9 flex-1 rounded-md px-3 text-[0.85rem] font-semibold transition-colors ${value === key ? "bg-white text-[#08243a] shadow-[0_1px_3px_rgba(8,36,58,0.18)]" : "text-[#4d6577] hover:text-[#08243a]"}`}>{text}</button>
      ))}
    </div>
  );
}

/** A labelled drop-down: the tablet's own picker, with the label inside the box. */
export function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (key: string) => void; options: Array<[string, string]> }) {
  return (
    <label className="relative block min-w-0 rounded-lg border border-[#cfdce6] bg-white focus-within:border-[#248fd0] focus-within:ring-2 focus-within:ring-[#248fd0]/30 hover:border-[#248fd0]">
      <span className="pointer-events-none absolute left-3 top-1.5 text-[0.72rem] text-[#4d6577]">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}
        className="block h-[3.25rem] w-full cursor-pointer appearance-none truncate rounded-lg border-0 bg-transparent bg-none pb-1 pl-3 pr-8 pt-5 text-base font-semibold leading-tight text-[#08243a] outline-none sm:text-[0.88rem]">
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      <Icon name="down" size={16} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#4d6577]" />
    </label>
  );
}

/** One colour: a swatch with its name underneath. */
export function Swatch({ on, onClick, name, style }: { on: boolean; onClick: () => void; name: string; style: CSSProperties }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="group flex w-full flex-col items-stretch justify-start text-center">
      <span className={`block aspect-[1.7] w-full rounded-md bg-cover bg-center ring-offset-2 ring-offset-white ${on ? "ring-2 ring-[#1b74ae]" : "ring-1 ring-black/10 group-hover:ring-2 group-hover:ring-[#9cc4de]"}`} style={style} />
      <span className={`mt-1.5 block text-[0.72rem] leading-tight ${on ? "font-bold text-[#08243a]" : "text-[#33526a]"}`}>{name}</span>
    </button>
  );
}

export function Step({ id, n, title, now, tips, children }: { id: string; n: number; title: string; now?: ReactNode; tips?: readonly string[]; children: ReactNode }) {
  return (
    <fieldset id={id} className="min-w-0 scroll-mt-4">
      <legend className="float-left mb-2.5 flex w-full items-baseline justify-between gap-3">
        <span className="shrink-0 text-[1.02rem] font-bold text-[#08243a]">{n}. {title}</span>
        {now ? <span className="truncate text-[0.8rem] text-[#4d6577]">{now}</span> : null}
      </legend>
      <div className="clear-both space-y-2.5">
        {children}
        {tips?.length ? <GoodToKnow tips={tips} /> : null}
      </div>
    </fieldset>
  );
}

/** A step's "Good to know": a few plain points the rep opens when the customer asks. Closed until then. */
export function GoodToKnow({ tips }: { tips: readonly string[] }) {
  return (
    <details className="group rounded-lg bg-[#eef5fb] text-[0.82rem] leading-snug text-[#08243a] open:pb-2.5">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 font-bold text-[#0a5f96] [&::-webkit-details-marker]:hidden">
        Good to know
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <ul className="space-y-1.5 px-3">
        {tips.map((tip) => <li key={tip} className="relative pl-3.5 before:absolute before:left-0 before:top-[0.5em] before:h-1.5 before:w-1.5 before:rounded-full before:bg-[#248fd0]">{tip}</li>)}
      </ul>
    </details>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-[0.8rem] leading-snug text-[#4d6577]">{children}</p>;

/** "Show all 16" under a short list. */
export function More({ open, onClick, all, fewer }: { open: boolean; onClick: () => void; all: string; fewer: string }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="inline-flex min-h-9 items-center gap-1 text-[0.85rem] font-semibold text-[#0a5f96] hover:underline">
      {open ? fewer : all}<Icon name={open ? "up" : "down"} />
    </button>
  );
}

/** $ signs, as the website shows them: green, one to four. */
export function Signs({ count, className = "" }: { count: number; className?: string }) {
  return <span className={`font-bold text-[#1f7a3a] ${className}`} title="Compared with our other doors: $ is the lowest price">{"$".repeat(count)}</span>;
}
