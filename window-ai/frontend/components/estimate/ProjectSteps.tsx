"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DoorGeometryDrawing } from "@/components/DoorDrawing";
import { WindowLineSketch } from "@/components/EstimateDocument";
import type { CustomerEstimate } from "@/lib/api";

/** The project page's five steps: one question at a time, in the order an estimate is made. */
export const PROJECT_STEPS = [
  { id: "customer", name: "Customer" },
  { id: "products", name: "Products" },
  { id: "options", name: "Options" },
  { id: "price", name: "Price" },
  { id: "send", name: "Send" },
] as const;

export type ProjectStep = (typeof PROJECT_STEPS)[number]["id"];

/** The step named in the address ("/projects/…#options"), so a refresh or a link lands on it. */
export function stepFromHash(): ProjectStep | null {
  const id = window.location.hash.slice(1);
  return PROJECT_STEPS.find((step) => step.id === id)?.id ?? null;
}

export function StepTabs({ current, done, attention, onGo }: {
  current: ProjectStep;
  done: Partial<Record<ProjectStep, boolean>>;
  /** Steps with something to fix before the estimate can be finalized. */
  attention: Partial<Record<ProjectStep, boolean>>;
  onGo: (step: ProjectStep) => void;
}) {
  const row = useRef<HTMLElement | null>(null);
  // On a phone the five steps run past the screen: the one you're on is always in view.
  useEffect(() => {
    const bar = row.current;
    if (!bar) return undefined;
    const centre = () => {
      const tab = bar.querySelector("[aria-current]")?.getBoundingClientRect(), frame = bar.getBoundingClientRect();
      if (tab) bar.scrollTo({ left: bar.scrollLeft + tab.left - frame.left - (frame.width - tab.width) / 2, behavior: "smooth" });
    };
    centre();
    const turned = new ResizeObserver(centre);
    turned.observe(bar);
    return () => turned.disconnect();
  }, [current]);

  return (
    <nav ref={row} aria-label="Estimate steps" className="no-print -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ol className="mx-auto flex w-max items-center gap-1 rounded-xl border border-[#d5e2ec] bg-white p-1 sm:gap-1.5">
        {PROJECT_STEPS.map((step, index) => {
          const active = step.id === current;
          return (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => onGo(step.id)}
                aria-current={active ? "step" : undefined}
                className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition sm:px-4 ${
                  active ? "bg-[#1b74ae] text-white" : "text-[#24435a] hover:bg-[#eef5fb]"
                }`}
              >
                {done[step.id] && !active ? (
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#1d8a5b" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M20 6 9 17l-5-5" /></svg>
                ) : <span className={`tabular-nums ${active ? "" : "text-[#4d6577]"}`}>{index + 1}.</span>}
                {step.name}
                {attention[step.id] ? <span className="h-2 w-2 rounded-full bg-[#d97706]"><span className="sr-only">needs attention</span></span> : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const SHOWN = 8;

type Thumb = { id: string; name: string; note?: string; picture: ReactNode };

function Thumbs({ items }: { items: Thumb[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-3">
      {items.slice(0, SHOWN).map((item) => (
        <li key={item.id} className="w-[5.25rem]">
          <span className="flex h-[4.75rem] items-center justify-center rounded-lg bg-[#eef4f9]">{item.picture}</span>
          <span className="mt-1.5 line-clamp-2 block text-center text-xs leading-tight text-[#24435a]">{item.name}{item.note ? <span className="block text-[#4d6577]">{item.note}</span> : null}</span>
        </li>
      ))}
      {items.length > SHOWN ? <li className="flex h-[4.75rem] items-center text-sm font-semibold text-[#4d6577]">+{items.length - SHOWN} more</li> : null}
    </ul>
  );
}

export function windowThumbs(estimate: CustomerEstimate): Thumb[] {
  const priced = new Map((estimate.pricing?.sections?.windows.lines ?? []).map((line) => [line.id, line]));
  return estimate.windows.map((line, index) => {
    const qty = Number((line.spec as { qty?: number }).qty || 1);
    return {
      id: line.id,
      name: line.location.trim() || `Window ${index + 1}`,
      note: qty > 1 ? `× ${qty}` : undefined,
      picture: <WindowLineSketch line={{ id: line.id, drawing: priced.get(line.id)?.drawing }} estimate={estimate} size={64} plain />,
    };
  });
}

export function doorThumbs(estimate: CustomerEstimate): Thumb[] {
  const offered = estimate.pricing?.door_options?.openings ?? [];
  const openings = [...offered, ...(estimate.pricing?.sections?.doors.openings ?? [])];
  return estimate.doors.map((door, index) => {
    const drawing = openings.find((opening) => opening.id === door.id)?.drawing;
    const options = offered.find((opening) => opening.id === door.id && !opening.in_every_option)?.options.map((option) => option.name).join(", ");
    return {
      id: door.id,
      name: door.location.trim() || `Door ${index + 1}`,
      note: options || undefined,
      picture: drawing ? <DoorGeometryDrawing geometry={drawing} size={68} title={door.location || `Door ${index + 1}`} /> : <span className="text-xs text-[#4d6577]">Door</span>,
    };
  });
}

/** What the estimate has of one kind: how many, what it comes to, what each looks like, and what to do next. */
export function ProductCard({ title, count, price, priceNote, empty, thumbs, primary, links, children }: {
  title: string;
  count: string | null;
  price: string | null;
  priceNote?: string;
  /** Said in place of the drawings when there is nothing yet. */
  empty: string;
  thumbs: Thumb[];
  primary: ReactNode;
  links: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-[#d5e2ec] bg-white p-5 shadow-[0_8px_20px_rgba(8,36,58,0.04)] sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="flex items-center gap-2.5 text-lg font-semibold text-[#08243a]">
          {title}
          {count ? <span className="rounded-full bg-[#e3eef6] px-2.5 py-1 text-xs font-semibold text-[#0a5f96]">{count}</span> : null}
        </h3>
        {price ? <p className="text-lg font-bold sm:text-right tabular-nums text-[#08243a]">{price}<span className="block text-xs font-normal text-[#4d6577]">{priceNote ?? "tax included"}</span></p> : null}
      </div>
      {thumbs.length ? <Thumbs items={thumbs} /> : <p className="mt-3 max-w-prose text-sm leading-relaxed text-[#4d6577]">{empty}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        {primary}
        <div className="flex flex-wrap items-center gap-2">{links}</div>
      </div>
      {children}
    </section>
  );
}

/** A small plain action beside a card's main one. */
export const quietAction = "rounded-lg px-2.5 py-2 text-sm font-semibold text-[#0a5f96] transition hover:bg-[#eef5fb] disabled:cursor-not-allowed disabled:opacity-50";

export type CheckItem = { id: string; label: string; state: "ok" | "todo" | "note"; detail?: string; fix?: { label: string; onClick: () => void } };

/** What has to be right before the customer gets it, each with the place to fix it. */
export function ReadyChecklist({ items }: { items: CheckItem[] }) {
  return (
    <ul className="divide-y divide-[#e6eef4]">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-3 py-2.5 text-sm">
          <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${item.state === "ok" ? "bg-[#dff3e8] text-[#1d8a5b]" : item.state === "todo" ? "bg-[#fdebd3] text-[#b45309]" : "bg-[#e3eef6] text-[#0a5f96]"}`}>
            {item.state === "ok" ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3"><path d="M20 6 9 17l-5-5" /></svg>
            ) : <span className="text-xs font-bold leading-none">{item.state === "todo" ? "!" : "i"}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-medium text-[#08243a]">{item.label}</span>
            <span className="sr-only">{item.state === "ok" ? " (done)" : item.state === "todo" ? " (to do)" : ""}</span>
            {item.detail ? <span className="mt-0.5 block text-[0.82rem] leading-snug text-[#4d6577]">{item.detail}</span> : null}
          </span>
          {item.fix && item.state !== "ok" ? <button type="button" className={`${quietAction} -my-1 shrink-0`} onClick={item.fix.onClick}>{item.fix.label}</button> : null}
        </li>
      ))}
    </ul>
  );
}

const PAGE_WIDTH = 850;

/**
 * The customer's document, live: shrunk to fit beside the steps, or full size over the page (where its
 * text can be typed into comfortably). One copy on the page either way, which is also what prints.
 */
export function LivePreview({ children }: { children: ReactNode }) {
  const [full, setFull] = useState(false);
  const [scale, setScale] = useState(1);
  const frame = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const fit = () => setScale(Math.min(1, element.clientWidth / PAGE_WIDTH));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [full]);

  useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFull(false);
    };
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = before;
      window.removeEventListener("keydown", onKey);
      toggle.current?.focus();
    };
  }, [full]);

  return (
    <section className={`project-preview ${full ? "project-preview-full" : ""}`} aria-label="The customer's estimate">
      <div className="project-preview-bar no-print">
        <p>Live preview of the customer&apos;s PDF</p>
        <button type="button" ref={toggle} className="button secondary" onClick={() => setFull((value) => !value)}>{full ? "Close" : "Full size"}</button>
      </div>
      <div className="project-preview-frame" ref={frame}>
        {/* Full size is the real page on every screen; beside the steps it is the same page, smaller. */}
        <div className="project-preview-page" style={full ? undefined : ({ width: PAGE_WIDTH, zoom: scale } as CSSProperties)}>{children}</div>
      </div>
    </section>
  );
}
