"use client";

import { ReactNode, useRef } from "react";

/** Where the door sits on the photo: its centre (percent of the photo) and its height (percent of the photo's height). */
export type HousePlacement = { x: number; y: number; size: number };

export const DEFAULT_PLACEMENT: HousePlacement = { x: 50, y: 55, size: 62 };

/** The caption a saved door-on-the-house picture carries; the customer portal shows it on its door (HOUSE_PHOTO_CAPTION in estimate_documents.py). */
export const HOUSE_PHOTO_CAPTION = "Door on the house";

/**
 * The customer's own photo with the door laid over it, as the website's "On my house": drag the door into
 * place and size it with the slider. The photo is shown from memory and never leaves the device unless the
 * rep saves the picture to the estimate.
 */
export default function HousePhotoView({ photo, door, aspect, place, onPlace, onClear }: {
  photo: string;
  /** The door drawing, without dimensions. */
  door: ReactNode;
  /** The door drawing's width / height, so its box fits it. */
  aspect: number;
  place: HousePlacement;
  onPlace: (next: HousePlacement) => void;
  onClear: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const move = (event: React.PointerEvent) => {
    if (!dragging.current || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    const clamp = (value: number) => Math.min(100, Math.max(0, value));
    onPlace({ ...place, x: clamp(((event.clientX - rect.left) / rect.width) * 100), y: clamp(((event.clientY - rect.top) / rect.height) * 100) });
  };
  return (
    <div className="w-full">
      <div ref={box} data-house-photo className="relative w-full touch-none select-none overflow-hidden rounded-xl bg-slate-900"
        onPointerMove={move} onPointerUp={() => { dragging.current = false; }} onPointerLeave={() => { dragging.current = false; }}>
        {/* A local photo from the rep's device: shown as is. */}
        <img src={photo} alt="The customer's entrance" draggable={false} className="block h-auto w-full" />
        <div data-house-door className="absolute cursor-grab active:cursor-grabbing [&>svg]:h-full [&>svg]:w-full"
          style={{ left: `${place.x}%`, top: `${place.y}%`, height: `${place.size}%`, aspectRatio: `${aspect}`, transform: "translate(-50%, -50%)" }}
          onPointerDown={(event) => { dragging.current = true; box.current?.setPointerCapture?.(event.pointerId); }}>
          {door}
        </div>
        <button type="button" onClick={onClear} aria-label="Remove the photo" className="absolute right-1.5 top-1.5 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-lg text-white">×</button>
      </div>
      <label className="mt-2 flex items-center gap-3 text-xs text-slate-600">Door size
        <input type="range" min={15} max={98} value={place.size} onChange={(event) => onPlace({ ...place, size: Number(event.target.value) })} className="h-8 w-full accent-brand-600" />
      </label>
      <p className="text-[11px] text-slate-500">Drag the door onto the opening. The photo stays on this device unless you save it to the estimate.</p>
    </div>
  );
}

async function inlineImages(svg: SVGSVGElement): Promise<string> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  for (const image of Array.from(clone.querySelectorAll("image"))) {
    const href = image.getAttribute("href");
    if (!href || href.startsWith("data:")) continue;
    const blob = await (await fetch(href)).blob();
    const data = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob); });
    image.setAttribute("href", data);
  }
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(clone);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src; });
}

/**
 * The photo with the door drawn on it, as one JPEG (at most 1600 px wide), from what HousePhotoView shows.
 * Stain photos inside the drawing are inlined first: a drawing on a canvas can't load outside images.
 */
export async function composeHousePhoto(container: HTMLElement): Promise<File> {
  const photo = container.querySelector<HTMLImageElement>("[data-house-photo] img");
  const holder = container.querySelector<HTMLElement>("[data-house-door]");
  const svg = holder?.querySelector("svg");
  if (!photo || !holder || !svg) throw new Error("Add a photo first");
  const scale = Math.min(1, 1600 / photo.naturalWidth);
  const width = Math.round(photo.naturalWidth * scale), height = Math.round(photo.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.drawImage(photo, 0, 0, width, height);
  const shown = photo.getBoundingClientRect(), door = holder.getBoundingClientRect();
  const factor = width / shown.width;
  const drawing = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(await inlineImages(svg))}`);
  context.drawImage(drawing, (door.left - shown.left) * factor, (door.top - shown.top) * factor, door.width * factor, door.height * factor);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("Could not make the picture"))), "image/jpeg", 0.85));
  return new File([blob], "door-on-the-house.jpg", { type: "image/jpeg" });
}
