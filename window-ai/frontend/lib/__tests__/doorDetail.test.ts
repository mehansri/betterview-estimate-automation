import { describe, expect, it } from "vitest";
import { INLAY_LAYERS, paintGrainLines } from "@/components/DoorDrawing";
import { PAINT_COLOUR_NOTE } from "@/components/estimate/DoorOpeningCard";
import expected from "./doorDetail.expected.json";

const round = (value: number) => Math.round(value * 10000) / 10000;

// doorDetail.expected.json is written by tests/test_door_estimate_detail.py from the PDF's code.
describe("door detail drawn on screen as on the PDF", () => {
  it("lays the oak grain under paint in the same streaks", () => {
    for (const [key, streaks] of Object.entries(expected.paint_grain)) {
      const [w, h] = key.split("x").map(Number);
      expect(paintGrainLines(w, h).map((streak) => streak.map(([x, y]) => [round(x), round(y)]))).toEqual(streaks);
    }
  });

  it("draws stainless inlays with the same layers", () => {
    expect(INLAY_LAYERS.map((layer) => ({ ...layer, width: round(layer.width), offset: round(layer.offset) }))).toEqual(expected.inlay_layers);
  });

  it("notes a painted door's colour in the same words", () => {
    expect(PAINT_COLOUR_NOTE).toBe(expected.paint_colour_note);
  });
});
