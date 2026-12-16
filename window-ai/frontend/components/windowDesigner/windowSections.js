// Copied from the website (Betterview components/guides/windowSections.js) by utils/sync_window_designer.py. Do not edit by hand.
// Simplified cut-through drawings of the five frames, in millimetres, copied from the makers' own section pictures (see
// marketing/3d-windows/facts.md). Each point is [d, h]: d is depth from the outside face, h is height from the frame's
// outer edge. The 3D cutaway stretches these into a corner of the window; the small pictures draw them flat.
import { OLD_GLASS, frameOf, glassOf } from './windowOptions';

const rect = (d0, d1, h0, h1) => [[d0, h0], [d1, h0], [d1, h1], [d0, h1]];
const ring = (d, h, r, n = 14) => Array.from({ length: n }, (_, i) => [d + r * Math.cos((i / n) * 6.2832), h + r * Math.sin((i / n) * 6.2832)]);
/** A part: what it is made of, its outline, and the hollow spaces in it as [d0, d1, h0, h1]. */
const part = (m, pts, holes = []) => ({ m, pts, holes });
/** Holes in a grid: every column by every row. */
const cells = (cols, rows) => cols.flatMap(([a, b]) => rows.map(([c, d]) => [a, b, c, d]));

/**
 * Panes of glass and the spacers between them, from the outside in. A laminated pane is two sheets with a film between;
 * vinyl windows have it outside, European ones on both sides. `films`: [from, to, 'lam' or 'lowe'], drawn extra thick.
 */
function glass(from, floor, panes, gap, { safe, coat, both } = {}) {
  const n = panes === 'triple' ? 3 : 2, lam = (i) => safe === 'lam' && (i === 0 || (both && i === n - 1)), list = [], sheets = [], films = [];
  const space = gap - ([0, 1, 2].slice(0, n).filter(lam).length * 4.8) / (n - 1); // the whole unit stays as thick
  let at = from;
  for (let i = 0; i < n; i++) {
    const t = lam(i) ? 8.8 : 4;
    list.push([at, at + t]);
    if (lam(i)) { sheets.push([at, at + 4], [at + 4.8, at + 8.8]); films.push([at + 4, at + 4.8, 'lam']); } else sheets.push([at, at + 4]);
    at += t + space;
  }
  films.push([list[0][1], list[0][1] + 0.8, 'lowe']);
  if (n === 3) films.push([list[2][0] - 0.8, list[2][0], 'lowe']);
  if (n === 2 && coat === 'warm') films.push([list[1][1], list[1][1] + 0.8, 'lowe']);
  return { panes: sheets, films, inner: list[n - 1][1], spacers: list.slice(1).map(([d], i) => part('rubber', rect(list[i][1], d, floor, floor + 8))) };
}

// The vinyl frames' real shapes, traced from the maker's pictures, in millimetres. Points are [d, h]: d back from the
// frame's front edge, h in from the part's own outer edge. `sash`: the outside face of the part that opens, ending at
// the glass. `fix`: the outside face of a window that doesn't open, frame and all; `fixIn`: the same window seen from
// the room, as [frame width, width to the glass, how deep the glass stop reaches]. `body`: the sash behind its face, as
// rings [in from its edge, from d, to d]. `jamb` and `flange`: the outer frame behind the sash, and the flat part of
// it that laps over the sash in the room, as [width, where it starts from the front] and [width, thickness].
export const FACES = {
  // Flat and square, with one bevel down to the glass.
  v83: {
    sash: [[3.7, 0], [3.7, 70.5], [12.2, 73.7]],
    fix: [[0, 0], [0, 14.5], [4, 14.5], [4, 21], [0, 21], [0, 73.5], [7.5, 76]], fixIn: [41, 76, 48],
    body: [[10, 12, 31], [43, 31, 62]], jamb: [39, 34], flange: [85, 10.5],
  },
  // From the edge in: a flat band, a fine step, an S-shaped curve, and a rounded bead against the glass.
  v83h: {
    sash: [[3.8, 0], [3.8, 30.6], [5.1, 31.2], [5.1, 35], [5.5, 38.6], [6.5, 42], [8, 45], [9.8, 47.6], [11.3, 50], [12.2, 52.6], [12.5, 55.4], [12.5, 59.4], [13.2, 60.4], [13.3, 65.2], [13.8, 69], [15, 72.4], [17, 75], [19.6, 76.6], [22.4, 77], [25.7, 77]],
    fix: [[0, 0], [0, 18.5], [12.2, 19.9], [12.2, 34], [13.2, 34.6], [13.3, 38], [14, 41.4], [15.4, 44.8], [17.4, 47.4], [20, 49.2], [22.6, 49.8], [25.4, 49.8]], fixIn: [31, 49.8, 62],
    body: [[10, 27, 31], [46, 31, 62]], jamb: [39, 34], flange: [85, 10.5],
  },
  // Narrow: a scooped lower edge, a short flat band, and a small stepped bead against the glass.
  v114: {
    sash: [[14.1, 0], [14.1, 5.2], [13.6, 8.2], [12.6, 11.2], [11, 13.9], [8.9, 16], [6.6, 17.5], [4.8, 18.2], [4.8, 35.5], [5.4, 36.4], [6.6, 37.6], [6.6, 43.5], [8.4, 45.2], [9, 49], [10.4, 51.5], [14.1, 52]],
    fix: [[0, 0], [0, 13.8], [11.3, 16.7], [11.7, 28], [14, 34], [14, 36], [15.7, 37.5], [16.1, 42], [17.6, 44.4], [21, 45.4], [26, 46], [31, 46]], fixIn: [26, 46, 99],
    body: [[9, 16, 57], [42, 57, 92]], jamb: [33, 60], flange: [74, 13.5],
  },
};
/** Moves an outline `t` mm into the plastic. */
const inset = (pts, t) => pts.map(([d, h], i) => {
  const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)], x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y);
  return [d + (y * t) / l, h - (x * t) / l];
});
/** A sash's outside face `up` mm off the bottom: its coloured skin, and the line the plastic behind it starts from. */
function moulded(id, up) {
  const out = FACES[id].sash.map(([d, h]) => [d - 1.4, h + up]), under = inset(out, 1.5);
  return { under, skin: part('skin', [...out, ...[...under].reverse()]) };
}
/** The outer frame of the two 3¼″ windows, its seals and its coloured nose. */
const frame83 = () => [
  part('body', [[82.6, 0], [82.6, 85], [72, 85], [72, 39], [34, 39], [34, 16], [0, 13], [0, 0]], [
    ...cells([[74.5, 80.8], [60.5, 72.7], [56.2, 58.9], [52, 54.6], [36, 50.4]], [[2, 11.5], [13.3, 24], [25.8, 37.2]]),
    [19.5, 32.2, 2, 12.8], [11, 17.7, 2, 12], [2, 9.2, 2, 11], [74, 80.8, 41, 60], [74, 80.8, 62, 72], [74, 80.8, 74, 83],
  ]),
  part('rubber', [[4.5, 16], [29, 18], [29, 29], [8, 29], [8, 19], [4.5, 19]]), part('rubber', ring(32.5, 35, 2.4)), part('rubber', ring(67, 71, 5), [[65, 69, 69, 73]]),
  part('skin', [[-1.4, 0], [-1.4, 14.4], [34, 17.4], [34, 16], [0, 13], [0, 0]]), part('groove', rect(-1.6, 1, 5.2, 8)),
];

function vinyl83(panes, kind) {
  const g = glass(12, 80, panes, panes === 'triple' ? 10 : 16, kind), b = g.inner + 1, face = moulded('v83', 19.5);
  return {
    floor: 80, g, parts: [
      ...frame83(), face.skin,
      part('body', [...face.under, [10, 78], [62, 78], [62, 63], [31, 63], [31, 30], [6.6, 30], [6.6, 19.5]], [
        [5.4, 8.6, 66, 87], [5.4, 14.5, 45, 64], [16.3, 21, 45, 69.5], [22.8, 29.2, 45, 69.5], [7.6, 16, 31.8, 43], [17.8, 29.2, 31.8, 43],
        [12, 20, 71.5, 76.2], [21.8, 29.2, 71.5, 76.2], [32.8, 46, 65, 76], [47.8, 60.2, 65, 76],
      ]),
      part('body', [[b, 78], [b, 97], [b + 3, 98], [62, 94], [62, 78]], [[b + 2, 60.2, 80, 91.5]]),
      part('rubber', rect(12, g.inner, 78, 80)), ...g.spacers,
    ],
    marks: [['colour', 2.3, 56], ['air', 43, 31], ['glass', 28, 106], ['seal', 67, 71]],
  };
}

function vinyl83h(panes, kind) {
  const g = glass(25, 83, panes, panes === 'triple' ? 10 : 16, kind), b = g.inner + 1, face = moulded('v83h', 19.5);
  const stop = Array.from({ length: 7 }, (_, i) => [Math.max(b + 2, 56) + 6 * Math.sin((i / 6) * 1.571), 91 + 7 * Math.cos((i / 6) * 1.571)]);
  return {
    floor: 83, g, parts: [
      ...frame83(), face.skin,
      part('body', [...face.under, [23.5, 81], [62, 81], [62, 66], [31, 66], [31, 30], [6.6, 30], [6.6, 19.5]], [
        [5.8, 15, 32, 46.5], [16.8, 29.2, 32, 46.5], [8.6, 15, 48.4, 62], [16.8, 22, 48.4, 62], [23.8, 29.2, 48.4, 62], [14.6, 22, 64, 78], [23.8, 29.2, 64, 78], [16.2, 21, 80, 88],
        [32.8, 46, 68, 79], [47.8, 60.2, 68, 79],
      ]),
      part('body', [[b, 81], [b, 98], ...stop, [62, 81]], panes === 'triple' ? [] : [[b + 2, 60, 83, 92]]),
      part('rubber', rect(25, g.inner, 81, 83)), ...g.spacers,
    ],
    marks: [['colour', 2.4, 40], ['air', 43, 31], ['glass', 38, 112], ['seal', 67, 71]],
  };
}

function vinyl114(panes, kind) {
  const g = glass(13, 54, panes, panes === 'triple' ? 11 : 16, kind), b = g.inner + 1, face = moulded('v114', 17.5);
  return {
    floor: 54, g, parts: [
      part('body', [[114.3, 0], [114.3, 34], [108, 34], [108, 74], [99, 74], [99, 33], [60, 33], [60, 18], [36, 16], [0, 11], [0, 0]], [
        [101, 112.4, 2, 13], [101, 112.4, 15, 32], [100.8, 106.2, 36, 53], [100.8, 106.2, 55, 72],
        ...cells([[86.5, 99], [81.3, 84.7], [62, 79.5]], [[2, 11], [13, 21.5], [23.5, 31]]), [44, 58.2, 2, 14], [24, 42.2, 2, 12], [12, 22.2, 2, 10.6], [2, 10.2, 2, 9.6],
      ]),
      face.skin,
      part('body', [...face.under, [11, 52], [50, 52], [50, 71], [92, 71], [92, 60], [57, 60], [57, 27], [17.5, 23], [17.5, 17.5]], [
        [15.6, 25, 28, 38.5], [26.8, 38, 29, 38.5], [39.8, 55.2, 29, 38.5], [7, 22, 40.5, 50], [24, 36, 40.5, 50], [38, 48, 40.5, 50], [51.8, 55.2, 40.5, 69],
        [58.8, 66, 62, 69.2], [68, 80, 62, 69.2], [82, 90.2, 62, 69.2],
      ]),
      ...(panes === 'triple' ? [part('rubber', rect(b - 0.6, 50, 60, 70))] : [part('body', [[b, 52], [b, 70], [50, 71], [50, 52]], [[b + 2, 48.2, 54, 67]])]),
      part('rubber', [[20, 14.4], [32, 16], [32, 24], [20, 22.6]]), part('rubber', ring(58.5, 30, 1.8)), part('rubber', ring(95.5, 66, 3.4), [[94, 97, 64.6, 67.4]]),
      part('rubber', rect(13, g.inner, 52, 54)),
      part('skin', [[-1.4, 0], [-1.4, 12.4], [36, 17.4], [58, 19.2], [58, 17.8], [36, 16], [0, 11], [0, 0]]), part('groove', rect(-1.6, 1, 4.4, 7.2)),
      ...g.spacers,
    ],
    marks: [['colour', 3.4, 45], ['air', 71, 27], ['glass', 30, 84], ['seal', 95.5, 66]],
  };
}

function alu60(panes, kind) {
  const g = glass(9, 77, panes, panes === 'triple' ? 14 : 23.6, { ...kind, both: true }), b = g.inner + 3;
  return {
    floor: 77, g, parts: [
      part('out', rect(0, 17, 0, 42), [[1.8, 15.2, 1.8, 26], [1.8, 15.2, 27.8, 40.2]]),
      part('rubber', rect(17, 41, 2, 34), [[19.5, 38.5, 5, 31]]), part('foam', rect(19.5, 38.5, 5, 31)),
      part('in', rect(41, 60, 0, 50), [[42.8, 58.2, 1.8, 24], [42.8, 58.2, 25.8, 48.2]]),
      part('rubber', [[20, 34], [38, 34], [36, 41], [33, 52], [24, 52], [22, 41]]),
      part('out', rect(0, 17, 46, 72), [[1.8, 15.2, 47.8, 70.2]]), part('out', rect(0, 5, 72, 89)), part('rubber', rect(5, 9, 79, 88)),
      part('rubber', rect(17, 41, 52, 71), [[19.5, 38.5, 55, 68]]), part('foam', rect(19.5, 38.5, 55, 68)),
      part('in', rect(41, 68, 56, 72), [[42.8, 66.2, 57.8, 70.2]]), part('in', rect(62.5, 68, 14, 56), [[64, 66.4, 16, 54]]), part('rubber', rect(60, 62.5, 16, 21)),
      part('wadding', rect(17, b - 1, 72, 76)), part('rubber', rect(g.inner, b, 79, 88)),
      part('in', rect(b, 68, 72, 89), [[b + 1.8, 66.2, 73.8, 87.2]]),
      ...g.spacers,
    ],
    marks: [['break', 29, 18], ['shells', 8.5, 14], ['centre', 29, 45], ['glass', 29, 104]],
  };
}

function alu65(panes, kind) {
  const g = glass(9, 93, panes, panes === 'triple' ? 14 : 23.6, { ...kind, both: true }), b = g.inner + 3;
  return {
    floor: 93, g, parts: [
      part('out', [[0, 0], [12, 0], [12, 27], [2, 27], [2, 58], [0, 58]], [[1.8, 10.2, 1.8, 25.2]]),
      part('rubber', rect(12, 45, 2, 28), [[14.5, 42.5, 5, 25]]),
      part('in', rect(45, 65, 0, 34), [[46.8, 63.2, 1.8, 32.2]]),
      part('rubber', [[13, 28], [45, 28], [38, 44], [24.5, 44], [20.5, 52], [18.4, 51]]), part('rubber', rect(23, 37, 48.5, 57.5), [[25, 35, 50.5, 56]]),
      part('out', [[0, 66], [0, 107], [2, 107], [2, 78], [15, 78], [15, 57.5], [6.5, 57.5], [6.5, 66]], [[8.3, 13.2, 59.3, 76.2], [1.8, 6.5, 67.8, 76.2]]),
      part('rubber', rect(15, 43.5, 57.5, 79), [[17.5, 41, 60.5, 76]]),
      part('in', [[43.5, 57.5], [73, 57.5], [73, 28.5], [75, 28.5], [75, 79], [43.5, 79]], [[45.3, 73, 59.3, 77.2]]), part('in', rect(43.5, 45.3, 49, 57.5)), part('rubber', rect(65, 73, 30, 36)),
      part('rubber', rect(2, 9, 97, 106)), part('rubber', rect(13, g.inner - 4, 79, 93)), part('rubber', rect(g.inner, b, 96, 106)),
      part('in', rect(b, 75, 79, 107), [[b + 1.8, 73.2, 80.8, 105.2]]),
      ...g.spacers,
    ],
    marks: [['shells', 6, 13], ['centre', 31, 37], ['pockets', 29, 68], ['glass', 28, 122]],
  };
}

const DRAW = { v83: vinyl83, v83h: vinyl83h, v114: vinyl114, a60: alu60, a65: alu65 };
/** One frame's section, with two or three panes. `kind`: the glass, as { safe, coat }. `depth` in millimetres. */
export const sectionOf = (id, panes, kind) => ({ id, depth: frameOf(id).depth * 1000, ...DRAW[id](panes, kind) });

/** What each numbered dot on the cutaway means, in plain words. */
export const MARKS = {
  air: ['Pockets of air', 'The vinyl is hollow, split into small sealed pockets. The still air inside slows heat escaping.'],
  colour: ['The outside face', 'The colour is a thin layer fused onto the outside of the vinyl for good. It isn’t paint.'],
  seal: ['Rubber seals', 'Two hollow rubber seals and a third at the outside squeeze shut when you close the window, to keep out wind and water.'],
  glass: ['The glass', ''],
  break: ['Insulated strip', 'Metal carries heat, so the frame is split in two with an insulation-filled strip between. It keeps the cold outside.'],
  pockets: ['Insulated strip', 'Metal carries heat, so the frame is split in two, with plastic strips and pockets of still air between. They keep the cold outside.'],
  shells: ['Outside metal', 'The outside and inside are separate pieces of aluminium, so each can be its own colour.'],
  centre: ['Middle seal', 'A wide rubber seal in the middle of the frame stops wind and water before they reach the inside.'],
};
export const glassText = (frame, panes) => `${panes === 'triple' ? 'Three panes' : 'Two panes'} of glass with ${{ a60: 'insulation tucked under the edge', a65: 'argon gas between them' }[frame] || 'argon gas between them, and a flexible spacer bonded to the glass'}. The orange line is the Low-E coating, which is really invisible.`;

/** The glass pulled apart, from outside to the room: [key, name, what it does]. The scene knows where each one is. */
export function layersOf(d) {
  const triple = d.panes === 'triple', vinyl = frameOf(d.frame).kind === 'vinyl', tint = d.tint === 'clear' ? '' : ` It has a ${d.tint} tint all the way through.`;
  const lam = d.safe === 'lam', uv = lam ? ' Its film stops nearly all UV, the rays that fade floors (purple).' : '';
  const uvCoat = lam ? '' : ` With it, this glass lets in ${glassOf(d).fade}% of the UV that fades floors (purple); old glass lets in ${OLD_GLASS.fade}%.`;
  const safe = { std: 'Regular glass.', temp: 'Tempered: heated and cooled fast, so it’s about four times stronger.', lam: 'Laminated: two sheets of glass with a clear film glued between them.' };
  return [
    ['l-out', 'Outside pane', tint && !vinyl ? `Bronze glass, tinted all the way through.${uv}` : `${safe[d.safe]}${tint}${uv}`],
    ['l-coat', 'Low-E coating', `${{ std: 'It sends the room’s heat back in, and lets the winter sun help warm you.', sun: 'It sends the room’s heat back in, and turns away more of the summer sun.', warm: 'It sends the room’s heat back in. A second one faces the room.' }[d.coat]}${uvCoat} Really invisible; shown in orange.`],
    ['l-gas', 'Argon gas', `A heavy, harmless gas that slows heat down${triple ? '. Three panes make two gaps of it' : ''}.`],
    ['l-edge', 'Warm-edge spacer', 'It seals the gas in, and keeps the edge of the glass warmer.'],
    ...(triple ? [['l-mid', 'Middle pane', 'What makes it triple: warmer, quieter and a little darker.']] : []),
    ['l-in', 'Inside pane', `${d.safe === 'lam' && vinyl ? safe.temp : safe[d.safe]}${triple ? ' It has its own Low-E coating.' : d.coat === 'warm' ? ' It has the second coating, on the room side.' : ''}`],
  ];
}
