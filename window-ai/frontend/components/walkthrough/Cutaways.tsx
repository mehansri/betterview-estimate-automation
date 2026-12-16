/**
 * What doors and windows are made of, cut open, in the customer's own colour. Drawings, not photos: each says only what
 * is true of every one we sell.
 */

type Pt = [number, number];
const poly = (points: Pt[]) => points.map((p) => p.map((n) => Math.round(n * 100) / 100).join(",")).join(" ");
const add = (a: Pt, b: Pt, k = 1): Pt => [a[0] + b[0] * k, a[1] + b[1] * k];

// The slab: A to B is its top edge at the front, BACK runs from the front face to the back one.
const A: Pt = [-6, 26];
const B: Pt = [140, 59];
const BACK: Pt = [46, -20];
const FLOOR = 150;

/** Where the foam's bubbles go: fixed, so the server and the browser draw the same ones. */
const BUBBLES = Array.from({ length: 70 }, (_, i) => {
  const a = (i * 0.618034) % 1;
  const b = (i * 0.754878) % 1;
  return { a, b, r: 0.5 + ((i * 7) % 5) * 0.17 };
});

/** The corner of a door slab: a steel or moulded fiberglass skin, front and back, over an insulating foam core. */
export default function DoorCutaway({ material, colour, texture }: { material: "steel" | "fiberglass"; colour: string; texture?: string }) {
  const id = `cut-${material}`;
  const skin = material === "steel" ? 0.055 : 0.11;
  const edge = material === "steel" ? "#aab4bc" : "#8a5a36";
  const down = (p: Pt): Pt => [p[0], FLOOR];
  const top = (from: number, to: number): Pt[] => [add(A, BACK, from), add(B, BACK, from), add(B, BACK, to), add(A, BACK, to)];
  const side = (from: number, to: number): Pt[] => [add(B, BACK, from), add(B, BACK, to), down(add(B, BACK, to)), down(add(B, BACK, from))];
  const face: Pt[] = [A, B, down(B), [A[0], FLOOR]];
  return (
    <svg viewBox="0 0 224 134" role="img" aria-label={material === "steel" ? "A steel door cut open: a painted steel skin over a foam core" : "A fiberglass door cut open: a moulded wood-grain skin over a foam core"} className="block h-auto w-full">
      <defs>
        <linearGradient id={`${id}-light`} x1="0" y1="0" x2="1" y2="0.5">
          <stop offset="0" stopColor="#000" stopOpacity="0.22" /><stop offset="0.6" stopColor="#fff" stopOpacity="0.05" /><stop offset="1" stopColor="#fff" stopOpacity="0.2" />
        </linearGradient>
        <linearGradient id={`${id}-foam`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f7eccb" /><stop offset="1" stopColor="#e6d5a4" /></linearGradient>
        <clipPath id={`${id}-face`}><polygon points={poly(face)} /></clipPath>
        <clipPath id={`${id}-cut`}><polygon points={poly(side(skin, 1 - skin))} /><polygon points={poly(top(skin, 1 - skin))} /></clipPath>
      </defs>
      <rect width="224" height="134" fill="#e8f0f7" />

      {/* The cut: foam, then the skins either side of it. */}
      <polygon points={poly(top(0, 1))} fill="#fbf3d9" />
      <polygon points={poly(side(0, 1))} fill={`url(#${id}-foam)`} />
      <g clipPath={`url(#${id}-cut)`} fill="#bfa767">
        {BUBBLES.map(({ a, b, r }, i) => {
          const at = add(B, BACK, a);
          return <circle key={i} cx={at[0]} cy={at[1] + b * 100} r={r} opacity="0.45" />;
        })}
        {BUBBLES.map(({ a, b, r }, i) => {
          const at = add([A[0] + (B[0] - A[0]) * b, A[1] + (B[1] - A[1]) * b], BACK, a);
          return <circle key={`t${i}`} cx={at[0]} cy={at[1]} r={r} opacity="0.28" />;
        })}
      </g>
      {([[0, skin], [1 - skin, 1]] as const).map(([from, to]) => (
        <g key={from} fill={edge}><polygon points={poly(top(from, to))} opacity="0.85" /><polygon points={poly(side(from, to))} /></g>
      ))}

      {/* The front, with a raised panel. */}
      <polygon points={poly(face)} fill={colour} />
      {texture ? <g clipPath={`url(#${id}-face)`}><image href={texture} x="-10" y="-30" width="170" height="200" preserveAspectRatio="xMidYMid slice" transform="skewY(12.6)" /></g> : null}
      <g clipPath={`url(#${id}-face)`} fill="none" strokeLinejoin="round">
        <path d="M-10 63 L108 89.4 V150" stroke="#000" strokeOpacity="0.38" strokeWidth="3.2" />
        <path d="M-10 66.4 L105.4 92.2 V150" stroke="#fff" strokeOpacity="0.28" strokeWidth="1.8" />
        <path d="M-10 74 L97 98 V150" stroke="#000" strokeOpacity="0.26" strokeWidth="2" />
        <path d="M-10 76.4 L95 99.9 V150" stroke="#fff" strokeOpacity="0.2" strokeWidth="1.2" />
      </g>
      <polygon points={poly(face)} fill={`url(#${id}-light)`} />
      <path d={`M${A.join(" ")} L${B.join(" ")} V${FLOOR}`} fill="none" stroke="#fff" strokeOpacity="0.45" strokeWidth="0.9" />

      {/* Named. */}
      <g fontSize="9.6" fontWeight="600" fill="#08243a" style={{ fontFamily: "inherit" }}>
        <path d="M163 86 H190" stroke="#08243a" strokeWidth="0.8" /><circle cx="163" cy="86" r="2" fill="#08243a" />
        <text x="193" y="83">Foam</text><text x="193" y="93.5">core</text>
      </g>
    </svg>
  );
}

/** The corner of a window: two or three panes, the spacers and argon between them, standing in the frame. */
export function GlassCutaway({ panes, frame }: { panes: "double" | "triple"; frame: string }) {
  const id = `glass-${panes}`;
  const at = panes === "triple" ? [0.04, 0.48, 0.92] : [0.2, 0.74];
  const thick = 0.07;
  /** `u` along the glass, `d` from the outside pane to the room, `y` down from the top. */
  const pt = (u: number, d: number, y: number): Pt => [-8 + 122 * u + 60 * d, 26 + 26 * u - 22 * d + y];
  const SILL = 76;
  const [front, back] = [-0.24, 1.22];
  const dot = pt(1, (at[0] + thick + at[1]) / 2, 34);
  const top = [pt(0, front, SILL), pt(1, front, SILL), pt(1, back, SILL), pt(0, back, SILL)];
  const face = [pt(0, front, SILL), pt(1, front, SILL), pt(1, front, SILL + 60), pt(0, front, SILL + 60)];
  return (
    <svg viewBox="0 0 224 134" role="img" aria-label={panes === "triple" ? "Triple glass cut open: three panes with argon gas between them" : "Double glass cut open: two panes with argon gas between them"} className="block h-auto w-full">
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="1" y2="0.7"><stop offset="0" stopColor="#fff" stopOpacity="0.75" /><stop offset="0.45" stopColor="#bcdcec" stopOpacity="0.28" /><stop offset="1" stopColor="#8fc3dc" stopOpacity="0.42" /></linearGradient>
        <linearGradient id={`${id}-shade`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.18" /><stop offset="1" stopColor="#000" stopOpacity="0.14" /></linearGradient>
      </defs>
      <rect width="224" height="134" fill="#e8f0f7" />

      {/* The frame under the glass, then the panes from the room outwards, each but the last with the spacer in front of it. */}
      <polygon points={poly(top)} fill={frame} />
      <polygon points={poly(top)} fill="#000" opacity="0.07" />
      {at.map((d, index) => ({ d, next: index ? at[index - 1] + thick : null })).reverse().map(({ d, next }) => (
        <g key={d}>
          <polygon points={poly([pt(0, d, 0), pt(1, d, 0), pt(1, d, SILL), pt(0, d, SILL)])} fill={`url(#${id}-sky)`} stroke="#fff" strokeOpacity="0.7" strokeWidth="0.6" />
          <polygon points={poly([pt(0, d, 0), pt(1, d, 0), pt(1, d + thick, 0), pt(0, d + thick, 0)])} fill="#a7d3cb" />
          <polygon points={poly([pt(1, d, 0), pt(1, d + thick, 0), pt(1, d + thick, SILL), pt(1, d, SILL)])} fill="#4f9a90" />
          {next == null ? null : (
            <>
              <polygon points={poly([pt(0, next, SILL - 9), pt(1, next, SILL - 9), pt(1, d, SILL - 9), pt(0, d, SILL - 9)])} fill="#8b969e" opacity="0.85" />
              <polygon points={poly([pt(1, next, SILL - 9), pt(1, d, SILL - 9), pt(1, d, SILL), pt(1, next, SILL)])} fill="#4b565e" />
            </>
          )}
        </g>
      ))}
      <polygon points={poly(face)} fill={frame} stroke="#08243a" strokeOpacity="0.16" strokeWidth="0.7" />
      <polygon points={poly(face)} fill={`url(#${id}-shade)`} />
      <polygon points={poly([pt(1, front, SILL), pt(1, back, SILL), pt(1, back, SILL + 60), pt(1, front, SILL + 60)])} fill="#fbfcfd" stroke="#08243a" strokeOpacity="0.35" strokeWidth="0.8" />
      {[[-0.14, 0.18], [0.28, 0.7], [0.8, 1.12]].map(([a, b]) => (
        <polygon key={a} points={poly([pt(1, a, SILL + 7), pt(1, b, SILL + 7), pt(1, b, SILL + 60), pt(1, a, SILL + 60)])} fill="#c4d3de" stroke="#08243a" strokeOpacity="0.3" strokeWidth="0.6" />
      ))}

      <g fontSize="9.6" fontWeight="600" fill="#08243a" style={{ fontFamily: "inherit" }}>
        <path d={`M${dot.join(" ")} H187`} stroke="#08243a" strokeWidth="0.8" /><circle cx={dot[0]} cy={dot[1]} r="2" />
        <text x="190" y={dot[1] - 2.5}>Argon</text><text x="190" y={dot[1] + 8}>gas</text>
      </g>
    </svg>
  );
}
