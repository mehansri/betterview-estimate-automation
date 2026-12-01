import { describe, expect, it } from "vitest";
import { isCustomColour, standardColourName } from "@/lib/palmaColours";

describe("Palma colour matching", () => {
  it("reads name then code as the standard colour, as estimates write it", () => {
    for (const typed of ["Black 525", "Black G-525", "black (525)", "Black #525", "Black - 525", "Black 525 (Gentek)", "525 Black", "G-525"]) {
      expect(standardColourName("painted", typed), typed).toBe("Black");
      expect(isCustomColour("painted", typed), typed).toBe(false);
    }
  });

  it("still flags colours that are not on Palma's list", () => {
    expect(isCustomColour("painted", "Black 999")).toBe(true);
    expect(isCustomColour("painted", "Blackish")).toBe(true);
    expect(standardColourName("painted", "Irion Ore")).toBe("Iron Ore");
    expect(standardColourName("stained", "Dark Walnut")).toBe("Dark Walnut");
  });
});
