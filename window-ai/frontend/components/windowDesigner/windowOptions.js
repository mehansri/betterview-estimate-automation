// Copied from the website (Betterview components/guides/windowOptions.js) by utils/sync_window_designer.py. Do not edit by hand.
// What the window designer offers. Sizes are in inches (what people measure in) and turned into metres by the scene.
// Every figure's source is in marketing/3d-windows/facts.md. No makers' names except Schüco.
const IN = 0.0254;

// `depth` in metres. `face` (aluminium; the vinyl faces are traced in windowSections.js): how wide the parts look from the
// front, in metres: a fixed window's frame, an opening window's outer frame, and its moving sash. `good`: what it's good
// at. `facts`: its column in the side-by-side table, one per FACT_ROWS.
const RUN = { vinyl: 'In the GTA, usually in 4 to 6 weeks', aluminium: 'In Europe, usually in 12 to 16 weeks' };
const COVER = { vinyl: 'Lifetime on the frame, 40 years on the glass', aluminium: 'We confirm it with your quote' };
const ABROAD = 'Tested in Europe, on a different scale', OURS = 'Worked out for your windows', INWARD = 'Inward: tilts or swings', RAL = 'RAL colours, and a different one inside if you like';
export const FRAMES = [
  { id: 'v83', kind: 'vinyl', name: 'Classic', deep: '3¼″ deep', depth: 0.0826, line: 'Flat and square. The all-rounder.',
    good: ['Clean, square lines that suit most homes', 'The only vinyl one with sliders and hung windows', 'The widest choice of colours'],
    facts: ['Flat and square', 'Standard', '36 with double glass, 38 with triple', 'Rain 720 Pa, break-in Grade 20', 'Outward, or sliding', 'White, black, or 5 colours outside with white inside', RUN.vinyl, COVER.vinyl, 'Most homes'] },
  { id: 'v83h', kind: 'vinyl', name: 'Heritage', deep: '3¼″ deep', depth: 0.0826, line: 'Stepped and rounded, like wood.',
    good: ['Rounded mouldings, like a hand-made wood window', 'Suits older and traditional homes', 'Never needs painting'],
    facts: ['Stepped and rounded, like wood', 'Standard', '35 with double glass, 38 with triple', 'Rain 620 Pa, break-in Grade 10', 'Outward', 'White, or 4 colours outside with white inside', RUN.vinyl, COVER.vinyl, 'Older and traditional homes'] },
  { id: 'v114', kind: 'vinyl', name: 'Heritage Max', deep: '4½″ deep', depth: 0.1143, line: 'The slimmest vinyl. The most glass.',
    good: ['About 40% less frame, so more glass and light*', 'Our warmest vinyl, with an energy rating of 43', 'A deeper frame with the best wind rating of the three'],
    facts: ['Narrow, with a curved edge', 'About 40% less than standard vinyl*', '39 with double glass, 43 with triple', 'Rain 720 Pa, break-in Grade 20', 'Outward', 'White, black, or 4 colours outside with white inside', RUN.vinyl, COVER.vinyl, 'Big views and warm rooms'] },
  { id: 'a60', kind: 'aluminium', name: 'European', deep: '60 mm deep', depth: 0.06, face: { fix: 0.053, frame: 0.041, sash: 0.044 }, line: 'Slim metal lines. Tilt and turn.',
    good: ['Just 89 mm of frame around an opening window', 'Tilts in for air, or swings in to clean', 'Almost any colour, and another inside'],
    facts: ['Flat, slim metal', '89 mm (3½″)', OURS, ABROAD, INWARD, RAL, RUN.aluminium, COVER.aluminium, 'Modern homes and big glass'] },
  { id: 'a65', kind: 'aluminium', name: 'Schüco', deep: '65 mm deep', depth: 0.065, face: { fix: 0.058, frame: 0.058, sash: 0.045 }, line: 'German-engineered, with hidden hinges.',
    good: ['Hinges hidden inside the frame', 'Room for thick double or triple glass', 'Comes with Schüco’s certificate and an energy report'],
    facts: ['Flat metal', '107 mm (4¼″)', OURS, ABROAD, INWARD, RAL, RUN.aluminium, COVER.aluminium, 'Custom homes, built to last'] },
];
export const FACT_ROWS = ['Outside face', 'Frame you see', 'Energy rating', 'Rain and break-in tests', 'Opens', 'Colours', 'Made', 'Warranty', 'Best for'];
export const frameOf = (id) => FRAMES.find((f) => f.id === id);
/** "Classic vinyl, 3¼″ deep", for lists and messages. */
export const frameName = (f) => `${f.name} ${f.kind}, ${f.deep}`;
/** The frames to line up beside this one: all of its own kind. */
export const groupFor = (id) => FRAMES.filter((f) => f.kind === frameOf(id).kind).map((f) => f.id);

// `in`: the frames it comes in. `side`: the visitor picks which side opens. `w`/`h`: sizes in inches, `start` the first.
const vinyl = ['v83', 'v83h', 'v114'], alu = ['a60', 'a65'];
export const TYPES = [
  { id: 'picture', name: 'Picture', in: vinyl, w: [36, 48, 60, 72], h: [36, 48, 60], start: [60, 48], line: "One big pane. Doesn't open." },
  { id: 'casement', name: 'Casement', in: vinyl, w: [24, 30], h: [36, 48, 60], start: [30, 48], side: true, line: 'Cranks open from the side.' },
  { id: 'twin', name: 'Double casement', in: vinyl, w: [48, 60], h: [36, 48, 60], start: [60, 48], line: 'Two casements, opening from the middle.' },
  { id: 'three', name: 'Three-part', in: vinyl, w: [72, 84, 96], h: [48, 60], start: [96, 60], line: 'A picture window with a casement each side.' },
  { id: 'awning', name: 'Awning', in: vinyl, w: [36, 48], h: [24, 30, 36], start: [48, 30], line: 'Hinged at the top, cranks outward.' },
  { id: 'over', name: 'Picture + awning', in: vinyl, w: [36, 48], h: [60, 72], start: [48, 72], line: 'A picture window with an awning below it.' },
  { id: 'slider', name: 'Slider', in: ['v83'], w: [48, 60], h: [36, 42], start: [60, 42], side: true, line: 'One sash slides past the other.' },
  { id: 'hung', name: 'Hung', in: ['v83'], w: [30, 36, 42], h: [48, 60], start: [36, 60], line: 'The bottom sash slides up.' },
  { id: 'fixed', name: 'Picture', in: alu, w: [48, 60, 72, 96], h: [48, 60, 72, 84], start: [72, 60], line: "One big pane. Doesn't open." },
  { id: 'tilt', name: 'Tilt-turn', in: alu, w: [30, 36], h: [48, 60, 72], start: [36, 60], side: true, line: 'Tilts in for air, or swings in to clean.' },
  { id: 'pair', name: 'Picture + tilt-turn', in: alu, w: [72, 84, 96], h: [48, 60, 72], start: [84, 60], side: true, line: 'Fixed glass with one opening part.' },
  { id: 'wings', name: 'Three-part', in: alu, w: [96, 108, 120], h: [48, 60, 72], start: [108, 60], line: 'Fixed glass with a tilt-turn each side.' },
  { id: 'wall', name: 'Glass wall', in: alu, w: [108, 120, 144], h: [84, 96], start: [120, 96], line: 'Floor to ceiling, with an opening part.' },
];
export const typeOf = (id) => TYPES.find((t) => t.id === id);
export const typesFor = (frame) => TYPES.filter((t) => t.in.includes(frame));

export const COLOURS = [
  { id: 'white', name: 'White', hex: '#f6f6f3', kind: 'vinyl' }, { id: 'black', name: 'Black', hex: '#231f20', kind: 'vinyl' },
  { id: 'charcoal', name: 'Charcoal', hex: '#565046', kind: 'vinyl' }, { id: 'bronze', name: 'Dark bronze', hex: '#3e2d24', kind: 'vinyl' },
  { id: 'sandstone', name: 'Sandstone', hex: '#9e918e', kind: 'vinyl' }, { id: 'sandalwood', name: 'Sandalwood', hex: '#cebd9d', kind: 'vinyl' },
  { id: 'r9005', name: 'Black', hex: '#141517', kind: 'aluminium' }, { id: 'r7016', name: 'Anthracite', hex: '#383e42', kind: 'aluminium' },
  { id: 'r7024', name: 'Graphite', hex: '#45494e', kind: 'aluminium' }, { id: 'r8019', name: 'Grey brown', hex: '#3d3635', kind: 'aluminium' },
  { id: 'r8017', name: 'Chocolate', hex: '#45322e', kind: 'aluminium' }, { id: 'bronzed', name: 'Bronze', hex: '#5b4636', kind: 'aluminium' },
  { id: 'r7035', name: 'Light grey', hex: '#cbd0cc', kind: 'aluminium' }, { id: 'r9016', name: 'White', hex: '#f1f0ea', kind: 'aluminium' },
  { id: 'oak', name: 'Golden oak', hex: '#8f5f22', kind: 'aluminium', img: '/guides/entry-doors/web/finish-wood-golden-oak.webp' },
  { id: 'walnut', name: 'Walnut', hex: '#38240f', kind: 'aluminium', img: '/guides/entry-doors/web/finish-wood-walnut.webp' },
];
export const colourOf = (id) => COLOURS.find((c) => c.id === id);
/** The outside colours a window comes in. Both Heritage frames, and hung and sliding windows, come in fewer. */
export function coloursFor(d) {
  const kind = frameOf(d.frame).kind;
  return COLOURS.filter((c) => c.kind === kind && !((d.frame === 'v114' || d.frame === 'v83h') && c.id === 'sandalwood') && !((d.type === 'slider' || d.type === 'hung') && (c.id === 'charcoal' || c.id === 'bronze')));
}
/** The inside colours for an outside colour. Vinyl is white inside, or black all through; Heritage, hung and sliding ones aren't made black inside. */
export function insidesFor(d) {
  if (frameOf(d.frame).kind === 'vinyl') return d.out === 'black' && d.frame !== 'v83h' && d.type !== 'slider' && d.type !== 'hung' ? [['white', 'White'], ['black', 'Black']] : [['white', 'White']];
  return [['match', 'Same as outside'], ['white', 'White'], ['black', 'Black']].filter(([k]) => !((k === 'white' && d.out === 'r9016') || (k === 'black' && d.out === 'r9005')));
}
export const PANES = [['double', 'Double glass'], ['triple', 'Triple glass']];
// Low-E coatings the vinyl maker lists. European windows come with one kind.
export const COATS = [['std', 'Everyday'], ['sun', 'Sun control'], ['warm', 'Extra warm']];
export const coatsFor = (d) => (frameOf(d.frame).kind === 'vinyl' ? COATS.filter(([k]) => k !== 'warm' || d.panes === 'double') : COATS.slice(0, 1));
export const TINTS = [['clear', 'Clear'], ['grey', 'Grey tint'], ['bronze', 'Bronze tint']];
export const tintsFor = (d) => (frameOf(d.frame).kind === 'vinyl' ? TINTS : TINTS.filter(([k]) => k !== 'grey'));
export const SAFETY = [['std', 'Regular'], ['temp', 'Tempered'], ['lam', 'Laminated']];
export const safetyFor = (d) => (frameOf(d.frame).kind === 'vinyl' ? SAFETY : [SAFETY[2], SAFETY[1]]);
// The vinyl maker laminates double glass only, and only without a tint.
const noLam = (d) => frameOf(d.frame).kind === 'vinyl' && (d.panes === 'triple' || d.tint !== 'clear');
/** "Triple glass, everyday Low-E, grey tint, tempered", for lists and messages. */
export const glassName = (d) => [
  d.panes === 'triple' ? 'Triple glass' : 'Double glass',
  coatsFor(d).length > 1 ? `${{ std: 'everyday', sun: 'sun-control', warm: 'extra-warm' }[d.coat]} Low-E` : 'Low-E',
  ...(d.tint === 'clear' ? [] : [`${d.tint} tint`]), ...(d.safe === 'std' ? [] : [d.safe === 'temp' ? 'tempered' : 'laminated']),
].join(', ');
// Typical figures for the glass alone: percent of the daylight, the sun's heat and the fading rays it lets in, how much
// winter heat it loses against old glass, and how warm (°C) it feels beside it on a -18 °C night in a 21 °C room. Where
// each comes from is in marketing/3d-windows/facts.md.
const figures = ([light, sun, fade, lost, feels]) => ({ light, sun, fade, lost, feels });
export const OLD_GLASS = figures([82, 78, 58, 100, 16]); // clear double glass with no coating
const GLASS = { double: { std: [79, 64, 29, 57, 18], sun: [72, 41, 16, 54, 18], warm: [77, 62, 27, 46, 20] }, triple: { std: [70, 56, 13, 33, 19], sun: [63, 37, 8, 33, 19] } };
const GLASS_ABROAD = { double: [79, 55, 29, 57, 18], triple: [70, 48, 13, 33, 19] };
// How much a tinted outside pane takes off each of those. The sun-control coating has already stopped most of the heat.
const TINTED = { grey: [0.67, 0.77, 0.6], bronze: [0.75, 0.83, 0.6] }, TINTED_SUN = { grey: 0.9, bronze: 0.95 };
export function glassOf(d) {
  const g = figures(frameOf(d.frame).kind === 'vinyl' ? GLASS[d.panes][d.coat] : GLASS_ABROAD[d.panes]), t = TINTED[d.tint] || [1, 1, 1];
  const heat = d.coat === 'sun' && d.tint !== 'clear' ? TINTED_SUN[d.tint] : t[1];
  return { ...g, light: Math.round(g.light * t[0]), sun: Math.round(g.sun * heat), fade: d.safe === 'lam' ? 1 : Math.round(g.fade * t[2]) };
}
/** The panes lined up in the glass view: old clear glass, then this design with each kind of glass. */
export function samplesOf(d) {
  const as = (key, name, change) => ({ key, name, light: glassOf(tidy({ ...d, ...change })).light, tint: change.tint });
  return [
    { key: 'old', name: 'Old', light: OLD_GLASS.light, tint: 'clear' },
    as('double', 'Double', { panes: 'double', tint: 'clear' }), as('triple', 'Triple', { panes: 'triple', tint: 'clear' }),
    ...tintsFor(d).filter(([k]) => k !== 'clear').map(([k]) => as(k, k === 'grey' ? 'Grey' : 'Bronze', { tint: k })),
  ];
}
export const sampleOn = (d) => (d.tint === 'clear' ? d.panes : d.tint);
export const GRILLES = [['none', 'None'], ['grid', 'Colonial'], ['prairie', 'Prairie'], ['bars', 'Divided lites']];
// [U-value in W/m²K, energy rating] with double glass, then triple: the vinyl maker's 2026 ratings. Single windows only.
const RATINGS = {
  v83: { casement: [[1.27, 36], [1.02, 38]], awning: [[1.29, 35], [1.02, 38]], picture: [[1.35, 41], [1.18, 42]], hung: [[1.37, 38], [1.03, 41]], slider: [[1.38, 36], [1.03, 40]] },
  v83h: { casement: [[1.28, 35], [1.04, 38]], awning: [[1.31, 35], [1.04, 38]], picture: [[1.25, 45], [1.11, 45]] },
  v114: { casement: [[1.29, 39], [0.94, 43]], awning: [[1.32, 38], [0.93, 43]], picture: [[1.23, 46], [1.08, 46]] },
};
/** For plain glass only: other coatings and tints change it. */
export const ratingOf = (d) => (d.coat === 'std' && d.tint === 'clear' ? RATINGS[d.frame]?.[d.type]?.[d.panes === 'triple' ? 1 : 0] : undefined);
export const SIDES = [['left', 'Opens on the left'], ['right', 'Opens on the right']];
export const WALLS = [['brick', 'Brick'], ['stone', 'Stone'], ['stucco', 'White stucco'], ['dark', 'Dark siding']];

const START_VINYL = { frame: 'v83', type: 'three', w: 96, h: 60, out: 'black', in: 'white', panes: 'triple', grille: 'none', side: 'left', wall: 'brick', coat: 'std', tint: 'clear', safe: 'std' };
const START_ALU = { frame: 'a65', type: 'pair', w: 84, h: 60, out: 'r7016', in: 'match', panes: 'triple', grille: 'none', side: 'right', wall: 'stucco', coat: 'std', tint: 'clear', safe: 'lam' };
export const startFor = (material) => (material === 'aluminium' ? START_ALU : START_VINYL);

/** Puts right anything the chosen frame or style doesn't come in. Vinyl and aluminium swap styles for the nearest one. */
const NEAREST = { picture: 'fixed', casement: 'tilt', twin: 'wings', three: 'wings', awning: 'tilt', over: 'pair', slider: 'pair', hung: 'tilt', fixed: 'picture', tilt: 'casement', pair: 'twin', wings: 'three', wall: 'three' };
export function tidy(d) {
  const n = { ...d };
  const here = typesFor(n.frame);
  if (!here.some((t) => t.id === n.type)) n.type = here.some((t) => t.id === NEAREST[n.type]) ? NEAREST[n.type] : 'picture';
  const t = typeOf(n.type), from = startFor(frameOf(n.frame).kind);
  if (!t.w.includes(n.w)) [n.w] = t.start;
  if (!t.h.includes(n.h)) [, n.h] = t.start;
  if (!coloursFor(n).some((c) => c.id === n.out)) n.out = from.out;
  const insides = insidesFor(n).map(([k]) => k);
  if (!insides.includes(n.in)) [n.in] = insides;
  if (frameOf(n.frame).kind === 'aluminium') n.grille = 'none';
  const has = (list, key) => list.some(([k]) => k === n[key]);
  if (!has(coatsFor(n), 'coat')) n.coat = 'std';
  if (!has(safetyFor(n), 'safe')) n.safe = from.safe;
  if (!has(tintsFor(n), 'tint')) n.tint = 'clear';
  if (n.safe === 'lam' && noLam(n)) n.safe = 'temp';
  return n;
}
export const withChange = (d, key, value) => {
  const n = { ...d, [key]: value };
  if (key === 'type') [n.w, n.h] = typeOf(value).start;
  if (key === 'safe' && value === 'lam' && noLam(n)) { n.panes = 'double'; n.tint = 'clear'; }
  if (key === 'frame' && frameOf(value).kind !== frameOf(d.frame).kind) n.safe = startFor(frameOf(value).kind).safe;
  return tidy(n);
};

/**
 * The separate windows that make up a design: where each sits (metres, x from the middle, y from the bottom) and how it
 * opens. `hinge` is the side the hinges are on, seen from outside. Opens: fixed, out (casement), top (awning), in
 * (tilt-turn), slide, hung.
 */
export function partsOf(d) {
  const W = d.w * IN, H = d.h * IN, L = -W / 2, R = W / 2, left = d.side === 'left';
  const p = (x0, x1, y0, y1, opens, hinge) => ({ x0, x1, y0, y1, opens, hinge });
  switch (d.type) {
    case 'casement': return [p(L, R, 0, H, 'out', left ? 'right' : 'left')];
    case 'twin': return [p(L, 0, 0, H, 'out', 'left'), p(0, R, 0, H, 'out', 'right')];
    case 'three': return [p(L, L + W / 4, 0, H, 'out', 'left'), p(L + W / 4, R - W / 4, 0, H, 'fixed'), p(R - W / 4, R, 0, H, 'out', 'right')];
    case 'awning': return [p(L, R, 0, H, 'top')];
    case 'over': return [p(L, R, H / 3, H, 'fixed'), p(L, R, 0, H / 3, 'top')];
    case 'slider': return [p(L, R, 0, H, 'slide', left ? 'left' : 'right')];
    case 'hung': return [p(L, R, 0, H, 'hung')];
    case 'tilt': return [p(L, R, 0, H, 'in', left ? 'right' : 'left')];
    case 'pair': { const s = 34 * IN; return left ? [p(L, L + s, 0, H, 'in', 'left'), p(L + s, R, 0, H, 'fixed')] : [p(L, R - s, 0, H, 'fixed'), p(R - s, R, 0, H, 'in', 'right')]; }
    case 'wings': { const s = 30 * IN; return [p(L, L + s, 0, H, 'in', 'left'), p(L + s, R - s, 0, H, 'fixed'), p(R - s, R, 0, H, 'in', 'right')]; }
    case 'wall': {
      const low = 28 * IN, s = 36 * IN, rest = (W - s) / 2, at = [L, L + rest, R - rest, R];
      return [0, 1, 2].flatMap((i) => [p(at[i], at[i + 1], 0, low, 'fixed'), p(at[i], at[i + 1], low, H, i === 1 ? 'in' : 'fixed', 'left')]);
    }
    default: return [p(L, R, 0, H, 'fixed')];
  }
}
/** What the button on the preview does next: [label, state]. 0 closed, 1 open (or tilted), 2 swung in. */
export function nextMove(d, state) {
  const how = partsOf(d).map((p) => p.opens).filter((o) => o !== 'fixed');
  if (!how.length) return null;
  if (how.includes('in')) return [['Tilt it in', 1], ['Swing it open', 2], ['Close it', 0]][state];
  return state ? ['Close it', 0] : ['Open it', 1];
}

// The window as a short link (?w=v83.three.96.60....), so the visitor and our team can reopen exactly the same one.
// New choices go on the end, so links sent before they existed still open.
const ORDER = ['frame', 'type', 'w', 'h', 'out', 'in', 'panes', 'grille', 'side', 'wall', 'coat', 'tint', 'safe'];
export const encode = (d) => ORDER.map((k) => d[k]).join('.');
export function decode(code) {
  const parts = String(code).split('.'), frame = frameOf(parts[0] === 'a75' ? 'a65' : parts[0]); // links from when the Schüco was the 75 mm one
  if (!frame) return startFor('vinyl');
  const d = { ...startFor(frame.kind), frame: frame.id };
  const keys = (list) => list.map(([k]) => k);
  const allowed = { type: TYPES.map((t) => t.id), out: COLOURS.map((c) => c.id), in: ['white', 'black', 'match'], panes: keys(PANES), grille: keys(GRILLES), side: keys(SIDES), wall: keys(WALLS), coat: keys(COATS), tint: keys(TINTS), safe: keys(SAFETY) };
  ORDER.slice(1).forEach((k, i) => {
    const v = parts[i + 1];
    if (k === 'w' || k === 'h') d[k] = Number(v); else if (allowed[k].includes(v)) d[k] = v;
  });
  return tidy(d);
}
