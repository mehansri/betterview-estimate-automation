import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NrcanNote } from "@/components/estimate/PriceCheckPanel";
import type { NrcanCheck } from "@/lib/api";

(globalThis as unknown as { React: typeof React }).React = React; // the components use the classic JSX runtime

const listed: NrcanCheck = {
  confirmed: true,
  status: "listed",
  listed_until: "2030-04-07",
  checked: "2026-12-18",
  listings: [{ ref: "NR5930-50004564-ES5", model: "WC-100-180ESC-ARG-I89", url: "https://spl-lpi.nrcan-rncan.gc.ca/en-US/details/?product=windows&id=790241" }],
  note: "Confirmed on Natural Resources Canada's ENERGY STAR list, listed until 2030-04-07.",
};

const note = (check: NrcanCheck) => renderToStaticMarkup(createElement(NrcanNote, { check }));

describe("NrcanNote", () => {
  it("links the listing that confirms the line", () => {
    const html = note(listed);
    expect(html).toContain("listed until 2030-04-07");
    expect(html).toContain('href="https://spl-lpi.nrcan-rncan.gc.ca/en-US/details/?product=windows&amp;id=790241"');
    expect(html).toContain(">NR5930-50004564-ES5</a>");
    expect(html).toContain("list read 2026-12-18");
    expect(html).toContain("text-emerald-800");
  });

  it("warns when the line is not listed or the listing is ending", () => {
    const unlisted = note({ ...listed, confirmed: false, status: "not_listed", listed_until: null, checked: null, listings: [],
      note: "Not on Natural Resources Canada's ENERGY STAR list for Window City: don't promise ENERGY STAR for this glass." });
    expect(unlisted).toContain("text-amber-800");
    expect(unlisted).not.toContain("<a ");
    expect(note({ ...listed, status: "expiring" })).toContain("text-amber-800");
  });
});
