// Copied from the website (Betterview components/guides/windowScene.js) by utils/sync_window_designer.py. Do not edit by hand.
// The 3D window: built to the visitor's choices in a house wall, plus a cut-through corner of its frame at true depth.
// Loaded only when someone opens the designer (three.js is about 150 KB). Sizes are in metres; y = 0 is the floor, +z is
// outside, x is measured from the middle of the window. The house shares its walls and light with the door designer (studio).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { colourOf, frameOf, glassOf, partsOf, samplesOf, tidy } from './windowOptions';
import { FACES, sectionOf } from './windowSections';
import { canvasTexture, createHands, createStudio, ease, fitView, leafBall, linear, randomFrom, roomIn } from './studio';

const IN = 0.0254, WALL_OUT = 0.13, WALL_IN = -0.17, FRONT = 0.055; // FRONT: the window's outside face, set back in the wall
const LINE_UP = 0.46; // the angle the frames are lined up for
// The colour each kind of glass gives the view, over and above how dark it is.
const TINT = { clear: [0.985, 1.01, 0.995], grey: [0.98, 1, 1.03], bronze: [1.16, 0.98, 0.76] };
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);

/** `onDraw(points)` runs after every frame of the cutaway with where its numbered dots are on screen. */
export function createWindowScene(canvas, { onDraw } = {}) {
  const studio = createStudio(canvas, { invalidate: () => invalidate() }), { R } = studio;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = new THREE.Scene(), C = new THREE.Scene(); // the house, and the cutaway
  S.background = linear('#cfdfe9');
  studio.light(S);
  studio.outdoors(1.6); // it is seen through glass, which dims it
  const lamp = new THREE.PointLight(0xfff0dd, 0.7, 9, 1.5);
  lamp.position.set(0.4, 2.6, -2.4);
  S.add(lamp);
  // The cutaway has its own light: a dim room with one big lamp up on the left, so mouldings cast light and dark.
  const pm = new THREE.PMREMGenerator(R), dim = new THREE.Scene(), glow = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9, 9), side: THREE.DoubleSide }));
  dim.background = new THREE.Color(0.42, 0.43, 0.45);
  glow.position.set(-9, 8, 2); glow.lookAt(0, 0, 0);
  dim.add(glow);
  const dimEnv = pm.fromScene(dim, 0.02).texture;
  glow.geometry.dispose(); glow.material.dispose();
  pm.dispose();
  C.environment = dimEnv;
  C.background = new THREE.Color('#d6e3ec');
  C.add(new THREE.HemisphereLight(0xffffff, 0x8e9aa3, 0.16));
  const key = new THREE.DirectionalLight(0xffffff, 0.85), fill = new THREE.DirectionalLight(0xe9f0f7, 0.45);
  key.position.set(-5, 6.5, 4.2); fill.position.set(8, 3, 1);
  C.add(key, fill);

  // ---------------------------------------------------------------- materials
  const cache = new Map();
  // Two kinds: `mat` and `solid` for the house, which the studio lights, and the cutaway's own.
  const { mat, loader } = studio, solid = (hex, o = {}) => mat({ color: linear(hex), roughness: 0.6, ...o });
  const cutMat = (o) => new THREE.MeshStandardMaterial({ envMapIntensity: 0.55, ...o }), cutSolid = (hex, o = {}) => cutMat({ color: linear(hex), roughness: 0.6, ...o });
  function picture(src, rotate) {
    const t = loader.load(src, () => studio.refresh());
    t.encoding = THREE.sRGBEncoding;
    t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
    t.anisotropy = 8;
    if (rotate) t.rotation = Math.PI / 2;
    return t;
  }
  // In the cutaway, its lamp and the camera's tones lighten mid colours and dull bright ones. These pairs, [how it should look, what to
  // paint it] for each of red, green and blue in linear light, undo that, so a frame on screen matches its swatch.
  const TRUE = [[0, 0], [0.016, 0.0176], [0.044, 0.048], [0.063, 0.061], [0.109, 0.093], [0.356, 0.27], [0.451, 0.34], [0.584, 0.509], [0.651, 0.617], [0.75, 0.92], [1, 1]];
  const truly = (v) => {
    const i = Math.max(1, TRUE.findIndex(([look]) => look >= v)), [a, x] = TRUE[i - 1], [b, y] = TRUE[i];
    return x + ((y - x) * (v - a)) / (b - a);
  };
  const trueColour = (hex) => { const c = linear(hex); return c.setRGB(truly(c.r), truly(c.g), truly(c.b)); };
  /** A window colour. Wood looks use the maker's swatch; `across` runs the grain sideways. */
  function paint(id, across = false) {
    const cutting = close(), name = `${id}${across ? '-h' : ''}${cutting ? '-cut' : ''}`, of = cutting ? cutMat : mat;
    if (cache.has(name)) return cache.get(name);
    const c = colourOf(id);
    const m = c.img ? of({ color: 0xffffff, roughness: 0.55, map: picture(c.img, !across) }) : of({ color: cutting ? trueColour(c.hex) : linear(c.hex), roughness: 0.5, envMapIntensity: cutting ? 0.42 : 0.7 });
    cache.set(name, m);
    return m;
  }
  /** A frame colour in shadow, for the groove along a vinyl frame's front edge. */
  function groove(id) {
    const name = `${id}-groove`;
    if (!cache.has(name)) cache.set(name, cutMat({ color: linear(colourOf(id).hex).multiplyScalar(0.22), roughness: 1, envMapIntensity: 0.2 }));
    return cache.get(name);
  }
  const white = solid('#f1f1ee', { roughness: 0.5 }), black = solid('#1a1c1e', { roughness: 0.5 }), rubber = solid('#17191b', { roughness: 0.85 });
  const cutWhite = cutSolid('#f1f1ee', { roughness: 0.5 }), cutBlack = cutSolid('#1a1c1e', { roughness: 0.5 });
  const steel = solid('#d7d9db', { metalness: 1, roughness: 0.28, envMapIntensity: 1.1 });
  const pane = new THREE.MeshBasicMaterial({ color: linear('#b4cdd8'), transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });
  // What shows in the glass from outside: the yard and the sky, over whatever is behind it.
  const sheen = studio.sheen(0.02, 3.8);
  // Glass between you and the daylight darkens what is behind it: `shade` on the window itself, the others on samples.
  const shading = () => new THREE.MeshBasicMaterial({ blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const shade = shading(), shades = new Map();
  const darken = (m, light, tint) => { m.color.setRGB(...TINT[tint].map((v) => (v * light) / 100)); return m; };
  const shadeFor = (light, tint) => { const name = `${light} ${tint}`; if (!shades.has(name)) shades.set(name, darken(shading(), light, tint)); return shades.get(name); };
  const plaster = solid('#efe9df', { roughness: 0.95, envMapIntensity: 0.4 });
  /** The inside colour as a material. */
  const inner = (d, across) => (d.in === 'match' ? paint(d.out, across) : d.in === 'black' ? (close() ? cutBlack : black) : close() ? cutWhite : white);

  // ---------------------------------------------------------------- building blocks
  /** Lays a surface picture over a part in metres, so parts side by side read as one sheet. */
  function lay(mesh, sx, sy) {
    const p = mesh.geometry.attributes.position, n = mesh.geometry.attributes.normal, u = mesh.geometry.attributes.uv, o = mesh.position;
    for (let i = 0; i < p.count; i++) {
      const sideways = Math.abs(n.getX(i)) > 0.7, flat = Math.abs(n.getY(i)) > 0.7;
      u.setXY(i, (sideways ? p.getZ(i) + o.z : p.getX(i) + o.x) / sx, (flat ? p.getZ(i) + o.z : p.getY(i) + o.y) / sy);
    }
    u.needsUpdate = true;
    return mesh;
  }
  function add(g, geo, m, x, y, z, shadow = true) {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow; mesh.receiveShadow = shadow;
    g.add(mesh);
    return mesh;
  }
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const soft = (w, h, d, r = 0.003) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.05, h / 2.05, d / 2.05));
  const rod = (r, l) => new THREE.CylinderGeometry(r, r, l, 24);
  const empty = (g) => { g.traverse((o) => { if (o.geometry && o.geometry !== shrub) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); g.clear(); };

  // ---------------------------------------------------------------- outside, and the room behind
  const house = new THREE.Group(), win = new THREE.Group();
  S.add(house, win);
  const grass = canvasTexture(256, 256, (x, w, h) => {
    const r = randomFrom(17);
    x.fillStyle = '#66794a'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 4200; i++) { const v = r(); x.fillStyle = `rgba(${62 + v * 60},${82 + v * 60},${40 + v * 40},.5)`; x.fillRect(r() * w, r() * h, 1.5, 3 + r() * 3); }
  });
  grass.repeat.set(16, 14);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(34, 14), mat({ color: 0xffffff, map: grass, roughness: 1, envMapIntensity: 0.1 }));
  lawn.rotation.x = -Math.PI / 2; lawn.position.set(0, -0.17, 7.1); lawn.receiveShadow = true;
  S.add(lawn);
  const roomW = 6, roomH = 2.9, roomD = 5.6, room = new THREE.Group();
  const floorTex = picture('/guides/entry-doors/web/finish-wood-light-oak.webp', true);
  floorTex.repeat.set(4, 5);
  const plane = (w, h, m, x, y, z, rx = 0, ry = 0) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); p.position.set(x, y, z); p.rotation.set(rx, ry, 0); p.receiveShadow = p.castShadow = true; room.add(p); };
  const back = WALL_IN - roomD, mid = WALL_IN - roomD / 2;
  const boards = mat({ color: linear('#d9c7ae'), map: floorTex, roughness: 0.6, envMapIntensity: 0.4 }), ceiling = solid('#f6f3ee', { roughness: 1 });
  plane(roomW, roomD, boards, 0, 0, mid, -Math.PI / 2);
  plane(roomW, roomD, ceiling, 0, roomH, mid, Math.PI / 2);
  plane(roomW, roomH, plaster, 0, roomH / 2, back);
  plane(roomD, roomH, plaster, -roomW / 2, roomH / 2, mid, 0, Math.PI / 2);
  plane(roomD, roomH, plaster, roomW / 2, roomH / 2, mid, 0, -Math.PI / 2);
  const oak = solid('#8a6238', { roughness: 0.6 }), cloth = solid('#8f9aa0', { roughness: 1, envMapIntensity: 0.3 }), art = solid('#cdd8d6');
  const dimmed = [plaster, boards, ceiling, oak, cloth, art].map((m) => [m, m.color.clone()]); // with their own colours, dimmed when seen from the street
  // A sofa and a picture at the far end, seen through the glass from outside.
  add(room, soft(2.1, 0.42, 0.85, 0.06), cloth, -0.2, 0.28, back + 0.6, false);
  add(room, soft(2.1, 0.5, 0.22, 0.06), cloth, -0.2, 0.68, back + 0.25, false);
  for (const x of [-1.2, 0.8]) add(room, soft(0.2, 0.6, 0.85, 0.06), cloth, x, 0.36, back + 0.6, false);
  add(room, soft(1.3, 0.86, 0.04, 0.01), oak, -0.2, 1.72, back + 0.03, false);
  add(room, box(1.22, 0.78, 0.045), art, -0.2, 1.72, back + 0.035, false);
  S.add(room);
  const leaf = solid('#ffffff', { roughness: 1, envMapIntensity: 0.3, vertexColors: true, side: THREE.DoubleSide }), shrub = leafBall(1500), paving = studio.surface('paving', 1.8, 0.85, 0.6), mulch = solid('#4b3a2d', { roughness: 1, envMapIntensity: 0.1 });

  // ---------------------------------------------------------------- the window
  let size = { w: 1.5, h: 1.2, y: 0.9 }, shape = '', movers = [];

  /** Four bars around an opening `w` by `h` centred on (x, y): uprights full height, the others between them. */
  function surround(g, w, h, face, depth, m, x, y, z, across = m, bar = soft) {
    for (const s of [-1, 1]) {
      lay(add(g, bar(face, h, depth), m, x + s * (w / 2 - face / 2), y, z), 0.75, 0.94);
      lay(add(g, bar(w - face * 2 + 0.002, face, depth), across, x, y + s * (h / 2 - face / 2), z), 0.75, 0.94);
    }
  }
  /**
   * A moulded ring around an opening `w` by `h`, mitred at the corners like a picture frame. `pts` is its outline in mm:
   * [back from z, in from the edge], from the edge to the glass.
   */
  function moulding(g, pts, w, h, m, x, y, z) {
    const steps = pts.slice(1).map(([d, e], i) => { const a = d - pts[i][0], b = e - pts[i][1], l = Math.hypot(a, b); return [b / l, -a / l]; }); // [out, in] each step faces
    const soften = (i, j) => { // smooth where two steps meet at a gentle angle, crisp where they don't
      const a = steps[i], b = steps[j];
      if (!b || a[0] * b[0] + a[1] * b[1] < 0.75) return a;
      const l = Math.hypot(a[0] + b[0], a[1] + b[1]);
      return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
    };
    const pos = [], nor = [];
    for (const [ix, iy] of [[0, 1], [-1, 0], [0, -1], [1, 0]]) { // sill, right, head, left: the way in to the middle
      const at = ([d, e], end) => {
        const W = w / 2 - e / 1000, H = h / 2 - e / 1000;
        return [-ix * W + iy * end * W, -iy * H - ix * end * H, -d / 1000];
      };
      steps.forEach((_, i) => {
        const n0 = soften(i, i - 1), n1 = soften(i, i + 1), a = pts[i], b = pts[i + 1];
        for (const [pt, end, n] of [[a, -1, n0], [a, 1, n0], [b, 1, n1], [a, -1, n0], [b, 1, n1], [b, -1, n1]]) {
          pos.push(...at(pt, end));
          nor.push(ix * n[1], iy * n[1], n[0]);
        }
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return add(g, geo, m, x, y, z);
  }
  /** A ring in the outside colour, the inside colour and, on aluminium, the dark insulated strip between them. */
  function frameRing(g, d, w, h, face, depth, x, y, z, bar = box) {
    const o = paint(d.out), ox = paint(d.out, true), i = inner(d), ix = inner(d, true);
    if (frameOf(d.frame).kind === 'vinyl') {
      const skin = Math.min(0.028, depth / 2); // the outside colour, as far back as the glass
      surround(g, w, h, face, skin, o, x, y, z - skin / 2, o, bar);
      surround(g, w, h, face, depth - skin, i, x, y, z - skin - (depth - skin) / 2, i, bar);
    } else {
      const a = depth * 0.3, b = depth * 0.4;
      surround(g, w, h, face, a, o, x, y, z - a / 2, ox, bar);
      surround(g, w, h, face - 0.002, depth - a - b, rubber, x, y, z - a - (depth - a - b) / 2);
      surround(g, w, h, face, b, i, x, y, z - depth + b / 2, ix, bar);
    }
  }
  /** Glass `w` by `h`, with grille bars if there are any. */
  function glazing(g, d, w, h, x, y, z) {
    add(g, box(w, h, 0.024), pane, x, y, z, false).renderOrder = 3;
    add(g, new THREE.PlaneGeometry(w, h), shade, x, y, z - 0.013, false).renderOrder = 2;
    add(g, new THREE.PlaneGeometry(w, h), sheen, x, y, z + 0.0125, false).renderOrder = 4;
    if (d.grille === 'none') return;
    const raised = d.grille === 'bars', t = raised ? 0.022 : 0.014, xs = [], ys = [];
    if (d.grille === 'prairie') {
      const m = Math.min(0.13, w * 0.22, h * 0.22);
      xs.push(-w / 2 + m, w / 2 - m); ys.push(-h / 2 + m, h / 2 - m);
    } else {
      const nx = Math.max(w > 0.36 ? 2 : 1, Math.round(w / 0.3)), ny = Math.max(h > 0.36 ? 2 : 1, Math.round(h / 0.36));
      for (let i = 1; i < nx; i++) xs.push(-w / 2 + (w * i) / nx);
      for (let i = 1; i < ny; i++) ys.push(-h / 2 + (h * i) / ny);
    }
    const layers = raised ? [[paint(d.out), 0.017, 0.012], [inner(d), -0.017, 0.012]] : [[d.in === 'black' ? black : white, 0, 0.008]];
    for (const [m, dz, depth] of layers) {
      xs.forEach((dx) => add(g, box(t, h, depth), m, x + dx, y, z + dz, false));
      ys.forEach((dy) => add(g, box(w, t, depth), m, x, y + dy, z + dz, false));
    }
  }
  /** A sash `w` by `h`: its frame and glass. Built around (x, y) with its outside face at z. */
  function sash(g, d, w, h, face, depth, x, y, z) {
    frameRing(g, d, w, h, face, depth, x, y, z, soft);
    glazing(g, d, w - face * 2 + 0.012, h - face * 2 + 0.012, x, y, z - Math.min(depth * 0.45, 0.03));
  }
  const NOSE = [[0, 0], [0, 14.5], [34, 17.5]]; // the front edge of a vinyl frame around a sash
  /** A vinyl ring seen from the room: `face` mm wide, from `d0` to `d1` mm back, `off` mm in from the edge of `w` by `h`. */
  function ringOf(g, d, w, h, face, d0, d1, x, y, z, off = 0) {
    const m = inner(d);
    surround(g, w - off / 500, h - off / 500, face / 1000, (d1 - d0) / 1000, m, x, y, z - (d0 + d1) / 2000, m, box);
  }
  /** Glass behind a moulded face that ends at [deep, wide] mm. */
  const glassIn = (g, d, w, h, [deep, wide], x, y, z) => glazing(g, d, w - wide / 500 + 0.012, h - wide / 500 + 0.012, x, y, z - deep / 1000 - 0.012);
  /** A vinyl window that doesn't open: one moulded face, with the frame and glass stop behind it. */
  function vinylFixed(g, d, w, h, x, y) {
    const F = FACES[d.frame], end = F.fix[F.fix.length - 1], skin = Math.max(28, end[0] + 1), [frame, stop, deep] = F.fixIn, D = frameOf(d.frame).depth * 1000;
    moulding(g, [[skin, 0], ...F.fix], w, h, paint(d.out), x, y, FRONT);
    ringOf(g, d, w, h, frame, skin, D, x, y, FRONT);
    ringOf(g, d, w, h, stop, skin, deep, x, y, FRONT);
    glassIn(g, d, w, h, end, x, y, FRONT);
  }
  const hardware = (d) => {
    if (frameOf(d.frame).kind === 'vinyl') return d.in === 'black' ? black : white;
    return d.in === 'black' || (d.in === 'match' && d.out !== 'r9016' && d.out !== 'r7035') ? black : steel;
  };

  /** One separate window: its frame, its sash if it opens, and how that moves. */
  function unit(d, u) {
    const f = frameOf(d.frame), F = FACES[d.frame], D = f.depth, w = u.x1 - u.x0, h = u.y1 - u.y0, x = (u.x0 + u.x1) / 2, y = (u.y0 + u.y1) / 2 + size.y;
    if (u.opens === 'fixed') {
      if (F) { vinylFixed(win, d, w, h, x, y); return; }
      frameRing(win, d, w, h, f.face.fix, D, x, y, FRONT);
      glazing(win, d, w - f.face.fix * 2 + 0.012, h - f.face.fix * 2 + 0.012, x, y, FRONT - 0.026);
      return;
    }
    const pivot = new THREE.Group(), m = hardware(d);
    if (u.opens === 'slide' || u.opens === 'hung') {
      // Two sashes on two tracks. The one that moves is on the inside track.
      const ff = 0.045, sf = 0.046, t = 0.029, lap = 0.024, slide = u.opens === 'slide', iw = w - ff * 2, ih = h - ff * 2;
      const sw = slide ? iw / 2 + lap : iw, sh = slide ? ih : ih / 2 + lap;
      const k = u.hinge === 'left' ? -1 : 1, ox = slide ? (iw - sw) / 2 : 0, oy = slide ? 0 : (ih - sh) / 2;
      frameRing(win, d, w, h, ff, D, x, y, FRONT);
      sash(win, d, sw, sh, sf, t, x - k * ox, y + oy, FRONT - 0.016);
      sash(pivot, d, sw, sh, sf, t, x + k * ox, y - oy, FRONT - 0.016 - t - 0.002);
      const lock = FRONT - 0.016 - t * 2 - 0.008;
      add(pivot, soft(slide ? 0.018 : 0.07, slide ? 0.07 : 0.018, 0.014), m, slide ? x + k * (ox - sw / 2 + sf / 2) : x, slide ? y : y - oy + sh / 2 - sf / 2, lock);
      const run = (slide ? iw - sw : ih - sh) - 0.03;
      movers.push((open) => pivot.position.set(slide ? -k * run * open : 0, slide ? 0 : run * open, 0));
      win.add(pivot);
      return;
    }
    const end = F && F.sash[F.sash.length - 1], ff = F ? 0.016 : f.face.frame, sf = F ? end[1] / 1000 : f.face.sash, gap = 0.004, sw = w - (ff + gap) * 2, sh = h - (ff + gap) * 2;
    if (F) {
      moulding(win, NOSE, w, h, paint(d.out), x, y, FRONT);
      ringOf(win, d, w, h, F.jamb[0], F.jamb[1], D * 1000, x, y, FRONT);
      ringOf(win, d, w, h, F.flange[0], D * 1000 - F.flange[1], D * 1000, x, y, FRONT);
    } else frameRing(win, d, w, h, ff, D, x, y, FRONT);
    // The dark seal in the gap between frame and sash.
    surround(win, w - ff * 2 + 0.002, h - ff * 2 + 0.002, F ? 0.006 : 0.012, 0.012, rubber, x, y, FRONT - (F ? 0.027 : 0.016));
    const left = u.hinge === 'left', depth = D + 0.009, z0 = FRONT - (F ? 0 : 0.001), inside = z0 - depth;
    const px = x + (left ? -1 : 1) * (sw / 2);
    if (u.opens === 'top') pivot.position.set(x, y + sh / 2, z0 - 0.01);
    else pivot.position.set(px, y, u.opens === 'out' ? z0 - 0.01 : inside + 0.006);
    const tip = new THREE.Group(), g = new THREE.Group(); // `tip` leans in about the bottom edge, within the part that swings
    tip.position.set(x - pivot.position.x, y - pivot.position.y - sh / 2, 0);
    g.position.set(0, sh / 2, -pivot.position.z);
    tip.add(g); pivot.add(tip); win.add(pivot);
    if (F) {
      moulding(g, [[28, 0], ...F.sash], sw, sh, paint(d.out), 0, 0, z0);
      for (const [off, d0, d1] of F.body) ringOf(g, d, sw, sh, end[1] - 1 - off, d0, d1, 0, 0, z0, off);
      glassIn(g, d, sw, sh, end, 0, 0, z0);
    } else sash(g, d, sw, sh, sf, depth, 0, 0, z0);
    const hx = (left ? 1 : -1) * (sw / 2 - sf / 2);
    if (u.opens === 'in') {
      // A lip that overlaps the frame on the inside when it is shut.
      const lip = 0.016;
      surround(g, sw + lip * 2, sh + lip * 2, lip + 0.006, 0.008, inner(d), 0, 0, inside + 0.004, inner(d, true));
      add(g, soft(0.03, 0.07, 0.01), m, hx, 0, inside - 0.005);
      const grip = new THREE.Group();
      grip.position.set(hx, 0, inside - 0.005);
      const neck = add(grip, rod(0.008, 0.034), m, 0, 0, -0.016); neck.rotation.x = Math.PI / 2;
      add(grip, soft(0.02, 0.125, 0.016, 0.006), m, 0, -0.052, -0.037);
      g.add(grip);
      // The handle points down to lock, sideways to swing and up to tilt.
      movers.push((open, tilt) => {
        pivot.rotation.y = (left ? 1 : -1) * ease(open) * 1.2;
        tip.rotation.x = -ease(tilt) * 0.15;
        grip.rotation.z = (left ? 1 : -1) * (clamp(open * 3, 0, 1) * -1.571 - clamp(tilt * 3, 0, 1) * 3.1416);
      });
      return;
    }
    // A crank on the bottom of the frame, and a lever lock at the side of a casement.
    const cx = u.opens === 'top' ? x : x - hx * 0.15, cy = y - h / 2 + F.flange[0] / 2000, cz = FRONT - D;
    add(win, soft(0.1, 0.02, 0.026, 0.006), m, cx, cy, cz - 0.008);
    add(win, soft(0.075, 0.011, 0.014, 0.005), m, cx + 0.03, cy + 0.014, cz - 0.022).rotation.z = 0.12;
    if (u.opens === 'out') {
      add(win, soft(0.013, 0.085, 0.02, 0.005), m, x + (left ? 1 : -1) * (w / 2 - F.flange[0] / 2000), y - h * 0.18, cz - 0.008);
      movers.push((open) => { pivot.rotation.y = (left ? -1 : 1) * ease(open) * 1.05; });
    } else movers.push((open) => { pivot.rotation.x = -ease(open) * 0.62; });
  }

  /** Panes of each kind of glass side by side in one wide window, seen from the room. */
  function rack(d) {
    const list = samplesOf(d), n = list.length, w = 0.62, h = clamp((w * n + 0.8) / roomIn(vw, vh, clearOf()) - 0.7, 0.62, 1.9), depth = frameOf(d.frame).depth, face = 0.04;
    size = { w: w * n, h, y: Math.max(0.45, 1.55 - h / 2) };
    list.forEach((s, i) => {
      const x = ((n - 1) / 2 - i) * w, y = size.y + h / 2, iw = w - face * 2 + 0.01, ih = h - face * 2 + 0.01; // from the room, +x is on the left
      frameRing(win, d, w, h, face, depth, x, y, FRONT);
      add(win, box(iw, ih, 0.024), pane, x, y, FRONT - 0.026, false).renderOrder = 3;
      add(win, new THREE.PlaneGeometry(iw, ih), shadeFor(s.light, s.tint), x, y, FRONT - 0.04, false).renderOrder = 2;
      dots.push({ key: `see-${s.key}`, at: new THREE.Vector3(x, size.y - 0.2, WALL_IN - 0.06) });
    });
  }
  function build(d) {
    empty(win);
    movers = [];
    if (view === 'see') { rack(d); return; }
    const w = d.w * IN, h = d.h * IN;
    size = { w, h, y: Math.max(0.05, 2.2 - h) };
    partsOf(d).forEach((u) => unit(d, u));
    pose();
  }

  function buildHouse(d) {
    empty(house);
    const m = studio.wallFor(d.wall), far = 9, top = 5.6, depth = WALL_OUT - WALL_IN, zc = (WALL_OUT + WALL_IN) / 2, w2 = size.w / 2, s = m.userData.size, y0 = size.y, y1 = size.y + size.h;
    const block = (w, h, x, y) => lay(add(house, box(w, h, depth), [m, m, m, m, m, plaster], x, y, zc), s, s);
    block(far - w2, top, -(far + w2) / 2, top / 2 - 0.2);
    block(far - w2, top, (far + w2) / 2, top / 2 - 0.2);
    block(size.w, top - 0.2 - y1, 0, y1 + (top - 0.2 - y1) / 2);
    block(size.w, y0 + 0.2, 0, (y0 - 0.2) / 2);
    // Inside: white boards from the window back to the wall, trim around the opening, a sill and a baseboard.
    const lining = FRONT - frameOf(d.frame).depth - WALL_IN, lz = WALL_IN + lining / 2, trim = 0.085;
    for (const k of [-1, 1]) {
      add(house, box(0.012, size.h, lining), white, k * (w2 - 0.006), y0 + size.h / 2, lz);
      add(house, box(trim, size.h + trim, 0.018), white, k * (w2 + trim / 2), y0 + (size.h + trim) / 2, WALL_IN - 0.009);
      add(house, box(far - w2, 0.12, 0.016), white, (k * (far + w2)) / 2, 0.06, WALL_IN - 0.008);
    }
    add(house, box(size.w, 0.012, lining), white, 0, y1 - 0.006, lz);
    add(house, box(size.w + trim * 2, trim, 0.018), white, 0, y1 + trim / 2, WALL_IN - 0.009);
    add(house, soft(size.w + 0.2, 0.026, lining + 0.05), white, 0, y0 - 0.005, lz - 0.025);
    if (y0 > 0.2) {
      add(house, box(size.w + trim * 2, 0.07, 0.016), white, 0, y0 - 0.053, WALL_IN - 0.008);
      add(house, box(size.w, 0.12, 0.016), white, 0, 0.06, WALL_IN - 0.008);
      add(house, soft(size.w + 0.16, 0.07, 0.2, 0.006), solid('#b9b5ad', { roughness: 0.95, envMapIntensity: 0.3 }), 0, y0 - 0.034, WALL_OUT - 0.02);
    } else lay(add(house, box(size.w + 1.4, 0.14, 1.2), paving, 0, -0.09, WALL_OUT + 0.58), 1.8, 1.8);
    // A low bed of shrubs.
    const r = randomFrom(41);
    for (let x = -4.4; x < 4.5; x += 0.56) {
      const k = 0.75 + r() * 0.4, sx = x + r() * 0.16, sz = r() * 0.16;
      if (y0 < 0.2 && Math.abs(x) < w2 + 0.9) continue;
      add(house, shrub, leaf, sx, -0.1 + 0.2 * k, WALL_OUT + 0.5 + sz).scale.set(k * 1.4, Math.min(k, (y0 + 0.05) * 1.1) * 1.4, k * 1.4);
    }
    if (y0 > 0.2) add(house, soft(9.6, 0.1, 0.95, 0.04), mulch, 0, -0.15, WALL_OUT + 0.48);
    studio.aim(y0 + size.h / 2, Math.max(3, size.w / 2 + 1.6, size.h / 2 + 1.6), w2);
  }

  // ---------------------------------------------------------------- the cutaway: a corner of the window, cut through
  // One unit is 100 mm. The sill runs along x to the cut, the upright runs up y, and the outside faces +z.
  const cutaway = new THREE.Group();
  C.add(cutaway);
  let view = 'outside', shown = null; // which view, and the design and frames it shows
  let dots = [], cut = { target: new THREE.Vector3(), w: 3, h: 2.6 };
  const plug = cutSolid('#5d6972', { roughness: 1, envMapIntensity: 0.15 }), plugDark = cutSolid('#1b1e20', { roughness: 1, envMapIntensity: 0.15 });
  const raw = {
    foam: cutSolid('#e0cd9d', { roughness: 1 }), wadding: cutSolid('#9aa1a6', { roughness: 1 }), rubber: cutSolid('#26292c', { roughness: 0.9 }),
    alu: cutSolid('#ccd1d5', { metalness: 0.6, roughness: 0.38, envMapIntensity: 0.9 }), line: new THREE.MeshBasicMaterial({ color: linear('#08243a'), toneMapped: false }),
  };
  const cutGlass = new THREE.MeshPhysicalMaterial({ color: linear('#a9c9cf'), transparent: true, opacity: 0.16, roughness: 0.04, envMapIntensity: 1.2, side: THREE.DoubleSide, depthWrite: false });
  const cutEdge = cutSolid('#5f9c93', { roughness: 0.25, transparent: true, opacity: 0.9 });
  const sheer = (hex, opacity) => new THREE.MeshBasicMaterial({ color: linear(hex), transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
  const film = { coat: sheer('#f08a24', 0.3), lowe: sheer('#f08a24', 0.035), loweEdge: sheer('#e8740c', 0.95), lam: sheer('#8f6fd0', 0.06), lamEdge: sheer('#7a55c7', 0.95) }; // the coating, and laminated glass's film

  /** Bends a stretched section into the sill (along x) or the upright (along y), mitred where they meet. */
  function bend(geo, length, upright) {
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const d = p.getX(i) / 100, h = p.getY(i) / 100, along = p.getZ(i) > 0.5 ? length : h;
      if (upright) p.setXYZ(i, h, along, -d); else p.setXYZ(i, along, h, -d);
    }
    if (upright) { // this one is mirrored, so turn its triangles the right way round again
      for (let i = 0; i < p.count; i += 3) {
        const a = [p.getX(i), p.getY(i), p.getZ(i)];
        p.setXYZ(i, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
        p.setXYZ(i + 2, ...a);
      }
    }
    g.deleteAttribute('normal');
    g.computeVertexNormals();
    return g;
  }
  const outlineOf = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
  /** A cut corner of frame `id`, its outside face at z = `offset`, its upright at x = `at` and its foot at y = `up`. */
  function corner(d, id, offset, run, rise, at = 0, up = 0) {
    const s = sectionOf(id, d.panes, d), e = tidy({ ...d, frame: id }), g = new THREE.Group(); // `e`: in colours this frame comes in
    g.position.set(at, up, offset);
    cutaway.add(g);
    const out = paint(e.out), within = inner(e), body = e.in === 'black' ? cutBlack : cutWhite;
    const face = { body: [body, body], skin: [out, out], out: [raw.alu, out], in: [raw.alu, within], rubber: raw.rubber, groove: groove(e.out), foam: raw.foam, wadding: raw.wadding };
    for (const part of s.parts) {
      const outline = new THREE.Shape(outlineOf(part.pts));
      part.holes.forEach(([a, b, c, e]) => outline.holes.push(new THREE.Path(outlineOf([[a, c], [a, e], [b, e], [b, c]]))));
      for (const [length, upright] of [[run, false], [rise, true]]) {
        g.add(new THREE.Mesh(bend(new THREE.ExtrudeGeometry(outline, { depth: 1, bevelEnabled: false, curveSegments: 1 }), length, upright), face[part.m]));
        // The hollows read as dark spaces just behind the cut.
        for (const [a, b, c, e] of part.holes) {
          const q = new THREE.Mesh(new THREE.PlaneGeometry((b - a) / 100, (e - c) / 100), part.m === 'body' && body === cutWhite ? plug : plugDark);
          const dm = (a + b) / 200, hm = (c + e) / 200, deep = length - 0.025;
          if (upright) { q.rotation.set(-Math.PI / 2, 0, Math.PI / 2); q.position.set(hm, deep, -dm); } else { q.rotation.y = Math.PI / 2; q.position.set(deep, hm, -dm); }
          g.add(q);
        }
      }
    }
    // The glass, cut along a slope from just above the sill to the top of the upright.
    const f = s.floor / 100, edge = new THREE.Shape(outlineOf([[f, f], [run, f], [run, f + 0.42], [f + 0.42, rise], [f, rise]]));
    for (const [a, b] of s.g.panes) {
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(edge, { depth: (b - a) / 100, bevelEnabled: false }), [cutGlass, cutEdge]);
      m.position.z = -b / 100; m.renderOrder = 3;
      g.add(m);
    }
    for (const [a, b, what] of s.g.films) {
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(edge, { depth: (b - a) / 100, bevelEnabled: false }), [film[what], film[`${what}Edge`]]);
      m.position.z = -b / 100; m.renderOrder = 4;
      g.add(m);
    }
    // How deep it is, as a measured line under the cut.
    const D = s.depth / 100, y = -0.13;
    for (const [h, t, z] of [[0.012, D, -D / 2], [0.1, 0.012, 0], [0.1, 0.012, -D]]) {
      const m = new THREE.Mesh(box(0.012, h, t), raw.line);
      m.position.set(run, y, z);
      g.add(m);
    }
    dots.push(view === 'line' ? { key: `name-${id}`, at: tall() ? new THREE.Vector3(0.42, up - 0.27, offset) : new THREE.Vector3(at + run / 2, -0.5, offset) } : { key: `deep-${id}`, at: new THREE.Vector3(run, y - 0.2, offset - D / 2) });
    return s;
  }
  function buildCutaway(d, line) {
    empty(cutaway);
    dots = [];
    if (view === 'line') { // frames side by side, their outside faces level
      const run = Math.max(...line.map((id) => sectionOf(id, d.panes).floor)) / 100 + 0.5, step = run + 0.62, wide = step * line.length + 0.25, mid = (line.length - 1) / 2;
      if (tall()) { // or one above another, on a phone held upright
        const across = run + 1.1, high = clamp(across / roomIn(vw, vh, pad) / line.length - 0.6, 1.15, 2.4), up = high + 0.62;
        line.forEach((id, i) => corner(d, id, 0, run, high, 0, (mid - i) * up));
        cut = { target: new THREE.Vector3(run / 2 + 0.1, high / 2 - 0.2, -0.4), w: across, h: up * line.length };
        return;
      }
      const rise = clamp(wide / roomIn(vw, vh, pad) - 1.2, 1.4, 3.4);
      const x = Math.cos(LINE_UP) * step, z = -Math.sin(LINE_UP) * step; // along the screen, so they sit level
      line.forEach((id, i) => corner(d, id, (i - mid) * z, run, rise, (i - mid) * x));
      cut = { target: new THREE.Vector3(run / 2, rise / 2 - 0.2, -0.4), w: wide, h: rise + 0.9 };
    } else if (view === 'cut') {
      const low = roomIn(vw, vh, pad) > 1.5 ? 0.7 : 0; // in a low, wide picture it is cut shorter, and so looks bigger
      const z = frameOf(d.frame).depth * 5, s = corner(d, d.frame, z, 2.3, 2.35 - low);
      for (const [k, dep, h] of s.marks) dots.push({ key: k, at: new THREE.Vector3(2.32, h / 100, z - dep / 100) });
      cut = { target: new THREE.Vector3(1.28, 1.06 - low / 2, 0), w: 2.5, h: 3.45 - low };
    } else if (view === 'layers') layers(d);
    else if (view === 'brk') breaks();
  }

  // ---------------------------------------------------------------- the glass on its own: pulled apart, and broken
  const plainPane = new THREE.MeshPhysicalMaterial({ color: linear('#8fbccb'), transparent: true, opacity: 0.34, roughness: 0.05, envMapIntensity: 1.1, side: THREE.DoubleSide, depthWrite: false });
  const tintPane = plainPane.clone();
  const slab = (face) => [cutEdge, cutEdge, cutEdge, cutEdge, face, face];
  const bits = { gas: cutSolid('#5fb4e6', { roughness: 0.4 }), sun: new THREE.MeshBasicMaterial({ color: linear('#f2b01e') }), heat: new THREE.MeshBasicMaterial({ color: linear('#d8452a') }), uv: new THREE.MeshBasicMaterial({ color: linear('#8a4fd6') }), stand: cutSolid('#8b98a1', { roughness: 0.9 }), crumb: cutSolid('#8fc3c0', { roughness: 0.2, envMapIntensity: 1 }), spacer: cutSolid('#3b4349', { roughness: 0.9 }), line: new THREE.LineBasicMaterial({ color: linear('#2f6d68') }) };
  /** A bent arrow through `pts`, with its head on the last one; `s` makes it thinner. */
  function arrow(pts, m, s = 1) {
    const up = new THREE.Vector3(0, 1, 0), v = pts.map((p) => new THREE.Vector3(...p));
    const along = (mesh, a, b) => { mesh.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize()); cutaway.add(mesh); };
    for (let i = 1; i < v.length; i++) {
      const a = v[i - 1], b = v[i].clone();
      if (i === v.length - 1) {
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.085 * Math.max(s, 0.6), 0.22, 20), m);
        b.lerp(a, 0.2 / a.distanceTo(b)); head.position.copy(b).lerp(v[i], 0.5); along(head, a, v[i]);
      }
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032 * s, 0.032 * s, a.distanceTo(b), 14), m);
      shaft.position.copy(a).lerp(b, 0.5); along(shaft, a, b);
    }
  }
  /** Small solid shapes, many at once: `at(i)` gives [x, y, z, size]. */
  function scatter(geo, m, n, at) {
    const mesh = new THREE.InstancedMesh(geo, m, n), o = new THREE.Object3D(), r = randomFrom(57);
    for (let i = 0; i < n; i++) {
      const [x, y, z, s] = at(r, i);
      o.position.set(x, y, z); o.rotation.set(r() * 3, r() * 3, r() * 3); o.scale.setScalar(s); o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    cutaway.add(mesh);
  }
  function layers(d) {
    const n = d.panes === 'triple' ? 3 : 2, vinyl = frameOf(d.frame).kind === 'vinyl', step = n === 3 ? 0.92 : 1.2, W = 2, H = 2.1, T = 0.08;
    const at = (i) => ((n - 1) / 2 - i) * step, sheet = (m, z, order) => { add(cutaway, new THREE.PlaneGeometry(W, H), m, 0, H / 2, z, false).renderOrder = order; };
    const spot = (key, x, y, z) => dots.push({ key, at: new THREE.Vector3(x, y, z) });
    tintPane.color.copy(linear(d.tint === 'grey' ? '#4a5157' : d.tint === 'bronze' ? '#6b4a2c' : '#8fbccb')); tintPane.opacity = d.tint === 'clear' ? 0.34 : 0.62;
    for (let i = 0; i < n; i++) {
      const lam = d.safe === 'lam' && (i === 0 || (!vinyl && i === n - 1)), face = slab(i ? plainPane : tintPane);
      for (const dz of lam ? [0.08, -0.08] : [0]) add(cutaway, box(W, H, lam ? 0.06 : T), face, 0, H / 2, at(i) + dz, false).renderOrder = 3;
      if (lam) add(cutaway, box(W, H, 0.07), [film.lamEdge, film.lamEdge, film.lamEdge, film.lamEdge, film.lam, film.lam], 0, H / 2, at(i), false).renderOrder = 3;
    }
    // The coatings, held just off the glass they are on.
    const coats = [at(0) - 0.17, ...(n === 3 ? [at(2) + 0.17] : []), ...(d.coat === 'warm' ? [at(1) - 0.17] : [])];
    coats.forEach((z) => sheet(film.coat, z, 4));
    for (let i = 0; i < n - 1; i++) {
      const z = (at(i) + at(i + 1)) / 2;
      surround(cutaway, W, H, 0.05, step * 0.2, bits.spacer, 0, H / 2, z, bits.spacer, box);
      scatter(new THREE.SphereGeometry(0.026, 10, 8), bits.gas, 44, (r) => [(r() - 0.5) * (W - 0.4), 0.2 + r() * (H - 0.4), z + (r() - 0.5) * step * 0.4, 0.7 + r() * 0.6]);
    }
    // Sunlight coming through, and the room's heat sent back by the coating nearest the room.
    const front = at(0) + 1.25, behind = at(n - 1) - 1.15, stop = Math.min(...coats) - 0.03;
    arrow([[-0.35, 1.78, front], [-0.35, 1.3, behind]], bits.sun);
    if (d.coat === 'sun') arrow([[0.05, 1.5, front], [0.05, 1.3, coats[0] + 0.03], [0.05, 1.1, front - 0.1]], bits.sun);
    arrow([[0.5, 0.42, behind], [0.5, 0.64, stop], [0.5, 0.88, behind + 0.05]], bits.heat);
    // UV, the rays that fade floors: stopped at the coating (or the laminated pane's film), with a thinner arrow for the
    // share that still gets through. Same slope as the sunlight.
    const fade = glassOf(d).fade, lamOut = d.safe === 'lam', uvAt = (z) => 0.98 - (front - z) * 0.133;
    const uvStop = lamOut ? at(0) + 0.14 : coats[0] + 0.03;
    arrow([[-0.78, uvAt(front), front], [-0.78, uvAt(uvStop), uvStop]], bits.uv);
    if (fade > 2) arrow([[-0.78, uvAt(uvStop - 0.08), uvStop - 0.08], [-0.78, uvAt(behind), behind]], bits.uv, Math.max(0.5, Math.sqrt(fade / 100)));
    spot('side-out', -0.35, 1.48, front - 0.25); spot('side-in', 0.5, 0.2, behind + 0.1);
    spot('l-out', W / 2, H - 0.12, at(0)); spot('l-coat', -W / 2 + 0.3, H - 0.4, coats[0]); spot('l-gas', 0.1, 1.05, (at(0) + at(1)) / 2);
    spot('l-edge', W / 2, 0.3, (at(0) + at(1)) / 2); if (n === 3) spot('l-mid', W / 2, H - 0.12, at(1)); spot('l-in', W / 2, H - 0.12, at(n - 1));
    cut = { target: new THREE.Vector3(0, 1.1, 0), w: n === 3 ? 4.4 : 4, h: 3.1 };
  }
  const crazed = canvasTexture(512, 640, (x, w, h) => { // laminated glass, cracked all over but still in one sheet
    const r = randomFrom(8), cx = w * 0.46, cy = h * 0.47, arms = 17, at = (a, far) => [cx + Math.cos(a) * far, cy + Math.sin(a) * far];
    const angles = Array.from({ length: arms }, (_, i) => ((i + (r() - 0.5) * 0.5) / arms) * 6.2832);
    const lines = (colour, off, wide) => {
      x.strokeStyle = colour; x.lineWidth = wide; x.beginPath();
      spokes.concat(webs).forEach((pts) => pts.forEach(([a, b], i) => (i ? x.lineTo(a + off, b + off) : x.moveTo(a + off, b + off))));
      x.stroke();
    };
    const spokes = angles.map((a) => Array.from({ length: 12 }, (_, k) => at(a + (r() - 0.5) * 0.09, k * 46)));
    const webs = [30, 62, 104, 156, 220, 300].map((far) => [...angles, angles[0]].map((a, i) => at(a, far * (i % arms === 0 ? 1 : 0.9 + r() * 0.2))));
    lines('rgba(255,255,255,.95)', 1.6, 2.2); lines('rgba(52,84,98,.85)', 0, 1.5);
    x.fillStyle = 'rgba(255,255,255,.75)'; x.beginPath(); x.arc(cx, cy, 11, 0, 7); x.fill();
  });
  const crazedFace = new THREE.MeshBasicMaterial({ map: crazed, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  function breaks() {
    const W = 1.75, H = 2.2, face = 0.09, w = W - face * 2, h = H - face * 2, stacked = tall();
    ['std', 'temp', 'lam'].forEach((kind, k) => {
      const x = stacked ? 0 : (k - 1) * 2.35, up = stacked ? (1 - k) * 2.8 : 0, r = randomFrom(19 + k), before = cutaway.children.length;
      surround(cutaway, W, H, face, 0.16, cutBlack, x, H / 2, 0);
      add(cutaway, box(W + 0.25, 0.08, 1.3), bits.stand, x, -0.04, 0, false);
      dots.push({ key: `brk-${kind}`, at: stacked ? new THREE.Vector3(x + 1.45, up + 0.3, 0.3) : new THREE.Vector3(x, -0.42, 0.3) });
      const y = H / 2, sheetOf = (shape, t = 0.05) => new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
      const rect = new THREE.Shape(outlineOf([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]));
      if (kind === 'lam') {
        add(cutaway, box(w, h, 0.05), slab(plainPane), x, y, 0, false).renderOrder = 3;
        add(cutaway, new THREE.PlaneGeometry(w, h), crazedFace, x, y, 0.03, false).renderOrder = 4;
      } else if (kind === 'std') {
        // Long sharp points left in the frame, and more on the ground.
        const n = 26, star = Array.from({ length: n }, (_, i) => {
          const a = ((i + (r() - 0.5) * 0.5) / n) * 6.2832, edge = Math.min(w / 2 / Math.abs(Math.cos(a)), h / 2 / Math.abs(Math.sin(a))), far = i % 2 ? edge * (0.82 + r() * 0.13) : edge * (0.3 + r() * 0.42);
          return [Math.cos(a) * far, Math.sin(a) * far];
        });
        rect.holes.push(new THREE.Path(outlineOf(star)));
        const left = add(cutaway, sheetOf(rect), [plainPane, cutEdge], x, y, -0.025, false);
        left.renderOrder = 3;
        left.add(new THREE.LineSegments(new THREE.EdgesGeometry(left.geometry, 1), bits.line));
        for (let i = 0; i < 9; i++) {
          const l = 0.35 + r() * 0.4, wide = 0.07 + r() * 0.1, piece = new THREE.Mesh(sheetOf(new THREE.Shape(outlineOf([[0, 0], [l, wide * (r() - 0.5)], [l * 0.3, wide]])), 0.04), [plainPane, cutEdge]);
          piece.add(new THREE.LineSegments(new THREE.EdgesGeometry(piece.geometry, 1), bits.line));
          piece.rotation.set(-Math.PI / 2, 0, r() * 6.28); piece.position.set(x + (r() - 0.5) * w * 0.8, 0.004 + i * 0.003, (i % 3 ? 0.3 : -0.3) + (r() - 0.5) * 0.4); piece.renderOrder = 3;
          cutaway.add(piece);
        }
      } else {
        // Gone to small blunt pieces in a heap, with a few still along the edge.
        scatter(box(0.055, 0.055, 0.045), bits.crumb, 520, (q, i) => {
          if (i < 60) { const side = q() < 0.5, t = q() - 0.5, s = q() < 0.5 ? -1 : 1; return [x + (side ? s * (w / 2 - 0.02) : t * w), y + (side ? t * h : s * (h / 2 - 0.02)), 0, 0.7]; }
          const a = (q() + q() - 1) * 0.82, b = (q() + q() - 1) * 0.6;
          return [x + a, 0.02 + q() * 0.3 * Math.exp(-a * a * 7 - b * b * 14), b, 0.6 + q() * 0.6];
        });
      }
      cutaway.children.slice(before).forEach((o) => { o.position.y += up; });
    });
    cut = stacked ? { target: new THREE.Vector3(0.35, 1.05, 0), w: 3.6, h: 8.2 } : { target: new THREE.Vector3(0, 0.92, 0), w: 7, h: 3.2 };
  }

  // ---------------------------------------------------------------- camera: drag to turn, tap to open
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 90), spot = new THREE.Vector3();
  let az = -0.5, el = 0.06, aimAz = -0.5, aimEl = 0.06, swing = 0, tilt = 0, state = 0, tilts = false, frame = 0, last = 0, pace = 11, vw = 1, vh = 1, pad = [0, 0], full = false, gone = false; // `full`: the picture fills the screen
  const tall = () => roomIn(vw, vh, pad) < 0.8; // a phone held upright, with the picture filling it
  const close = () => view === 'cut' || view === 'line' || view === 'layers' || view === 'brk'; // in the studio, not at the house
  const indoors = () => view === 'inside' || view === 'see';
  const pose = () => movers.forEach((m) => m(swing, tilt));
  const clearOf = () => (view === 'see' && vh < 320 && !full ? [pad[0], pad[1] + 34] : pad); // in a small picture, the names under the samples need room too
  function place() {
    const clear = clearOf(), aspect = roomIn(vw, vh, clear);
    if (close()) {
      cam.fov = view === 'line' ? 10 : view === 'brk' ? 16 : 26; // the line-up is seen from far off, so the near one doesn't look bigger
      const tan = Math.tan((cam.fov * Math.PI) / 360), dist = Math.max(cut.h / 2 / tan, cut.w / 2 / (tan * aspect)) * 1.04 + 0.6, t = cut.target;
      cam.position.set(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist);
      cam.lookAt(t);
    } else {
      const inside = indoors();
      cam.fov = inside ? 46 : 30;
      const tan = Math.tan((cam.fov * Math.PI) / 360), needH = size.h + (full || pad[0] ? 0.4 : inside ? 0.75 : 0.85), needW = size.w + (full ? 0.4 : inside ? 0.8 : 0.9);
      let dist = Math.max(needH / 2 / tan, needW / 2 / (tan * aspect)) + 0.35;
      if (inside && dist > roomD - 0.4) { // it can't stand any further back, so it looks wider
        dist = roomD - 0.4;
        cam.fov = clamp((Math.atan(Math.max(needH, needW / aspect) / 2 / (dist - 0.35)) * 360) / Math.PI, 46, 92);
      }
      const ty = size.y + size.h / 2 - (inside ? 0.03 : 0.05), flip = inside ? -1 : 1;
      cam.position.set(Math.sin(az) * Math.cos(el) * dist * flip, Math.max(ty + Math.sin(el) * dist, 0.15), Math.cos(az) * Math.cos(el) * dist * flip);
      if (inside) cam.position.x = clamp(cam.position.x, -roomW / 2 + 0.3, roomW / 2 - 0.3);
      cam.lookAt(0, ty, 0);
    }
    fitView(cam, vw, vh, clear, hands.lens);
  }
  const toward = (from, to, by) => from + clamp(to - from, -by, by);
  function draw(now) {
    frame = 0;
    if (gone) return;
    if (!(close() ? studio.ready(C, cam, true) : studio.ready(S, cam))) { last = 0; invalidate(); return; }
    const dt = last ? clamp((now - last) / 1000, 0, 0.1) : 1 / 60; last = now;
    const k = still ? 1 : 1 - Math.exp(-dt * pace);
    const seen = az + el * 7;
    az += (aimAz - az) * k; el += (aimEl - el) * k;
    if (Math.abs(aimAz - az) < 0.0005) az = aimAz; // near enough: it has arrived, and can stop
    if (Math.abs(aimEl - el) < 0.0005) el = aimEl;
    // A tilt-turn window has to shut before it can go the other way.
    const wantTilt = tilts && state === 1 ? 1 : 0, wantSwing = state === (tilts ? 2 : 1) ? 1 : 0, by = dt / 1.5, was = swing + tilt * 10;
    tilt = toward(tilt, swing === 0 ? wantTilt : 0, by * 1.4);
    if (tilt === 0) swing = toward(swing, wantSwing, by);
    if (swing + tilt * 10 !== was) { pose(); studio.refresh(true); }
    place();
    const moving = az !== aimAz || el !== aimEl || swing !== wantSwing || tilt !== wantTilt;
    let more = false;
    if (close()) { R.toneMappingExposure = 1.22; R.render(C, cam); } else {
      // Indoors the eye opens up: the same daylight, with the room bright enough to see the window's other face.
      lamp.intensity = indoors() ? 0.6 : 0.3; studio.fill.intensity = indoors() ? 1 : 0.15;
      dimmed.forEach(([m, c]) => m.color.copy(c).multiplyScalar(indoors() ? 1 : 0.35));
      more = studio.draw(S, cam, moving, az + el * 7 !== seen);
    }
    if (onDraw && dots.length) {
      cam.updateMatrixWorld();
      onDraw(dots.map(({ key: name, at }) => { spot.copy(at).project(cam); return { key: name, x: ((spot.x + 1) / 2) * vw, y: ((1 - spot.y) / 2) * vh }; }));
    }
    if (moving || more) invalidate(); else last = 0; // it stops here, so the clock starts again with the next frame
  }
  function invalidate() { if (!frame && !gone) frame = requestAnimationFrame(draw); }
  const lineUp = () => { if (shown && (view === 'line' || view === 'brk' || view === 'cut')) buildCutaway(...shown); if (shown && view === 'see') rebuild(); }; // these are laid out for the picture's shape
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w === vw && h === vh)) return;
    vw = w; vh = h;
    studio.size(w, h);
    lineUp();
  }
  /** How far each view turns: [left, right, down, up]. */
  const limits = () => {
    if (view === 'cut') return [0.35, 2.75, -0.05, 0.75];
    if (view === 'line') return [-0.7, 1, -0.05, 0.6];
    if (view === 'layers') return [0.2, 2.4, -0.05, 0.6];
    if (view === 'brk') return [-0.8, 0.8, 0, 0.6];
    return indoors() ? [-0.42, 0.42, 0, 0.25] : [-1.05, 1.05, 0, 0.38];
  };
  let onTap = () => {};
  const hands = createHands(canvas, {
    from: () => [aimAz, aimEl],
    turn(a, e) { const [left, right, low, high] = limits(); pace = 11; aimAz = clamp(a, left, right); aimEl = clamp(e, low, high); invalidate(); },
    tap: () => onTap(),
    zoomed: () => studio.refresh(),
  });
  const watch = new ResizeObserver(resize);
  watch.observe(canvas);

  /** Puts up the house and window (or the row of samples) for the design shown. */
  function rebuild() {
    const [d] = shown, g = glassOf(d), light = g.light / 100;
    build(d);
    studio.refresh(true); studio.renew();
    // The wall only changes with the opening's size, the frame's depth or its own material.
    const k = `${size.w} ${size.h} ${size.y} ${d.frame} ${d.wall}`;
    if (k !== shape) { shape = k; buildHouse(d); }
    // How dark the glass looks: from the room it dims the view, and from outside it hides the room.
    darken(shade, g.light, d.tint).visible = view === 'inside';
    pane.color.copy(linear(indoors() ? '#c4d8e0' : { clear: '#26353e', grey: '#15191c', bronze: '#241910' }[d.tint]));
    pane.opacity = indoors() ? 0.07 : clamp(1 - 0.72 * light, 0.38, 0.8);
  }
  // What a first click on these would otherwise have to wait for.
  let first = true;
  function ahead(v) {
    if (close()) return;
    const was = view;
    view = v; buildCutaway(...shown); studio.prepare(C, cam, true);
    view = was; buildCutaway(...shown);
  }
  return {
    /** Draws design `d`; `line` is the frames the 'line' view puts side by side. */
    set(d, line) {
      shown = [d, line];
      tilts = partsOf(d).some((u) => u.opens === 'in');
      resize();
      buildCutaway(d, line);
      rebuild();
      if (first) { first = false; studio.later(['cut', 'layers', 'brk'].map((v) => () => ahead(v))); }
      invalidate();
    },
    /**
     * 'outside', 'inside', 'cut' (one frame, cut through), 'line' (frames side by side), 'see' (how dark each glass is),
     * 'layers' (the glass pulled apart) or 'brk' (how each glass breaks).
     */
    view(v) {
      if (v === view) return;
      view = v;
      [aimAz, aimEl] = { outside: [-0.4, 0.06], inside: [0.14, 0.02], see: [0, 0.02], cut: [0.95, 0.3], line: [LINE_UP, 0.16], layers: [0.98, 0.24], brk: [0.16, 0.2] }[v];
      az = aimAz + (close() ? -0.7 : indoors() ? 0.2 : -0.45); el = close() ? 0.1 : aimEl;
      pace = 3.2; // it glides there, so you can see it turn
      hands.reset();
      if (shown) { buildCutaway(...shown); rebuild(); }
      invalidate();
    },
    get done() { return close() ? [1, 1] : studio.done; },
    turn(a) { aimAz = a; invalidate(); },
    /** How many pixels at the top and the bottom of the picture are under buttons. */
    pad(top, bottom) { if (top !== pad[0] || bottom !== pad[1]) { pad = [top, bottom]; lineUp(); studio.refresh(); } },
    /** The picture fills the screen: fingers turn it every way, and zoom. */
    roam(on) { full = on; hands.roam(on); },
    /** 0 shut, 1 open (tilt-turn: tilted), 2 swung in. */
    open(n) { state = n; invalidate(); },
    tap(fn) { onTap = fn; },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      watch.disconnect();
      hands.dispose();
      empty(win); empty(house); empty(cutaway); shrub.dispose(); dimEnv.dispose(); studio.dispose();
    },
  };
}
