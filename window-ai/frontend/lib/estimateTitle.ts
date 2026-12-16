/** "Your new windows and front door": what the estimate is for, in the customer's words; mirrors product_title() in the PDF. */
export function productTitle(windows: Array<{ description: string; qty: number }>, doors: Array<{ location?: string | null }>): string {
  const count = (lines: Array<{ qty: number }>) => lines.reduce((sum, line) => sum + Number(line.qty || 1), 0);
  const patio = windows.filter((line) => /patio door/i.test(line.description || ""));
  const panes = windows.filter((line) => !patio.includes(line));
  const places = new Set(doors.map((door) => (door.location || "").trim().toLowerCase()));
  const front = places.size === 1 && /front|entry|main/.test(Array.from(places)[0]);
  const parts = [
    panes.length ? (count(panes) === 1 ? "window" : "windows") : "",
    patio.length ? (count(patio) === 1 ? "patio door" : "patio doors") : "",
    // Doors for the same place are options for one opening.
    doors.length ? (front ? "front door" : places.size === 1 ? "door" : "doors") : "",
  ].filter(Boolean);
  if (!parts.length) return "Your estimate";
  return `Your new ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}`;
}
