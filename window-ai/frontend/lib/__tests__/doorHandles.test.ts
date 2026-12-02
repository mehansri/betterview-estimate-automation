import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HANDLE_PHOTO_KEYS, handleFinishes, handlePhoto, handlePhotoKey, handlePhotoSrc } from "@/lib/doorHandles";
import data from "../doorHandles.data.json";
// Every model name as services/doors/handles.py resolves it (tests/test_door_handles.py keeps this file current).
import expected from "./doorHandles.expected.json";

// The models services/doors/pipeline.py HANDLE_CHOICES offers.
const PIPELINE_MODELS = [
  "Berlin Large Thumb-Push Gripset", "Berlin Large Lever Handleset", "Roma Lever Handle & 55mm Plate", "Belcanto Lever Euro",
  "Berkeley Gripset", "Capri Lever", "Venice Lever 30 mm", "Venice Lever 45 mm", "Torino Lever 30 mm", "Torino Lever 45 mm",
  "Allegro Lever", "Verona Lever", "Miliano Large Lever", "Country Lever", "Ribbon Lever", "Miami 693 Large Lever",
  "Miami 910 Large Lever", "Miami Round Large Lever", "Miliano Small Lever", "Tuscana Small Lever", "Miami Small Lever",
];
// Priced in the book but not on Palma's hardware sheet.
const NO_PHOTO = ["Belcanto Lever Euro", "Miami Small Lever"];

describe("door handle photos", () => {
  it("reads the same library as the server and resolves names exactly as it does", () => {
    const config = JSON.parse(readFileSync(join(__dirname, "../../../config/door_handles.json"), "utf8"));
    expect(data).toEqual(config);
    for (const [model, key] of Object.entries(expected as Record<string, string | null>)) expect(handlePhotoKey(model), model).toBe(key);
  });

  it("serves only library photos for the estimate's door lines", () => {
    expect(handlePhotoSrc("capri")).toBe("/door-handles/capri.jpg");
    expect(handlePhotoSrc("../secret")).toBeNull();
    expect(handlePhotoSrc("toString")).toBeNull();
    expect(handlePhotoSrc(null)).toBeNull();
  });

  it("has a photo for every handle on Palma's sheet, each file present", () => {
    for (const model of PIPELINE_MODELS) {
      const photo = handlePhoto(model);
      if (NO_PHOTO.includes(model)) expect(photo, model).toBeNull();
      else expect(photo, model).not.toBeNull();
    }
    for (const key of HANDLE_PHOTO_KEYS) expect(existsSync(join(__dirname, "../../public/door-handles", `${key}.jpg`)), key).toBe(true);
    // Every photo is used by some pipeline model.
    expect(new Set(PIPELINE_MODELS.map(handlePhotoKey).filter(Boolean))).toEqual(new Set(HANDLE_PHOTO_KEYS));
  });

  it("matches the names reps type", () => {
    expect(handlePhotoKey("Miami 910 Lever")).toBe("miami-910-large");
    expect(handlePhotoKey("venice 30mm")).toBe("venice-30");
    expect(handlePhotoKey("Venice Lever")).toBe("venice-45");
    expect(handlePhotoKey("Tuskana")).toBe("tuscana-small");
    expect(handlePhotoKey("Berlin gripset")).toBe("berlin-gripset");
    expect(handlePhotoKey("Miliano Small Lever")).toBe("miliano-small");
    expect(handlePhotoKey("Miami")).toBeNull();
    expect(handlePhotoKey("")).toBeNull();
  });

  it("offers the price book's finishes where it prints them, else the sheet's", () => {
    expect(handleFinishes("Roma Lever Handle & 55mm Plate", ["Satin Nickel", "Dark Bronze", "Pewter"])).toEqual(["Satin Nickel", "Dark Bronze", "Pewter"]);
    expect(handleFinishes("Verona Lever", [])).toEqual(["Satin Nickel", "Black Matte"]);
    expect(handleFinishes("Miami 693 Large Lever", undefined)).toEqual(["Matte Black", "Satin Nickel", "Satin Brass"]);
    expect(handleFinishes("Miami Small Lever", [])).toEqual([]);
  });
});
