// Copied from the website (Betterview components/guides/studio.js) by utils/sync_window_designer.py. Do not edit by hand.
// The light, surroundings and drawing that make the 3D doors look real. While the door is being turned each frame is
// drawn once. As soon as it is still, the same view is drawn again and again with the sun and sky nudged a little each time,
// and the frames are averaged: shadows go soft, corners darken the way they do in daylight and edges turn smooth.
// Sizes are in metres; +z is outside, where the light comes from.
import * as THREE from 'three';

export const linear = (hex) => new THREE.Color(hex).convertSRGBToLinear();
export function randomFrom(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
export function canvasTexture(w, h, draw, colour = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (colour) t.encoding = THREE.sRGBEncoding;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** A clipped ball of `n` small leaves, about half a metre across, with their colours. */
export function leafBall(n = 2600, seed = 77) {
  const pos = [], nor = [], col = [], r = randomFrom(seed), c = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
  const size = Math.sqrt(2600 / n);
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, a = i * 2.39996, ring = Math.sqrt(1 - y * y), deep = r(), far = 0.245 - deep * deep * 0.075 + (r() < 0.1 ? 0.012 : 0);
    c.set(Math.cos(a) * ring, y, Math.sin(a) * ring);
    q.setFromUnitVectors(v.set(0, 0, 1), c).multiply(new THREE.Quaternion().setFromEuler(e.set((r() - 0.5) * 1.9, (r() - 0.5) * 1.9, r() * 6.3)));
    const l = (0.016 + r() * 0.012) * size, tone = linear('#24401c').lerp(linear('#7fa04c'), (1 - deep) * (0.35 + r() * 0.65));
    for (const [px, py] of [[-l * 0.5, 0], [0, -l], [l * 0.5, 0], [-l * 0.5, 0], [l * 0.5, 0], [0, l]]) {
      v.set(px, py, 0).applyQuaternion(q).addScaledVector(c, far);
      pos.push(v.x, v.y, v.z); nor.push(c.x, c.y, c.z); col.push(tone.r, tone.g, tone.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** The four house walls: the picture (and its bumps, name-n.webp), how many metres one tile covers, and how it takes light. */
const WALLS = {
  brick: { src: 'brick', size: 1.38, rough: 0.92, bump: 0.9 },
  stone: { src: 'stone', size: 2.2, rough: 0.86, bump: 0.75 },
  stucco: { src: 'stucco', size: 0.9, rough: 0.95, bump: 0.4 },
  dark: { src: 'siding', size: 1.2, rough: 0.72, bump: 0.8 },
};

/** What the glass and metal reflect: a front yard with a hedge and trees, the street's sky above, the drive below. */
function yard() {
  return canvasTexture(2048, 1024, (x, w, h) => {
    const r = randomFrom(67), horizon = h * 0.5;
    const sky = x.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#7fa8d4'); sky.addColorStop(0.5, '#a9cbe8'); sky.addColorStop(0.85, '#dfe9ef'); sky.addColorStop(1, '#fbf6ea');
    x.fillStyle = sky; x.fillRect(0, 0, w, horizon);
    for (let i = 0; i < 70; i++) { // soft cloud
      const cx = r() * w, cy = h * (0.08 + r() * 0.3), rad = 40 + r() * 130, g = x.createRadialGradient(cx, cy, 2, cx, cy, rad);
      g.addColorStop(0, 'rgba(255,255,255,.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.save(); x.translate(0, cy * 0.55); x.scale(1, 0.45); x.fillStyle = g; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2); x.restore();
    }
    const ground = x.createLinearGradient(0, horizon, 0, h);
    ground.addColorStop(0, '#42463b'); ground.addColorStop(0.12, '#45473f'); ground.addColorStop(0.3, '#4a4944'); ground.addColorStop(0.5, '#55524c'); ground.addColorStop(1, '#7d766a');
    x.fillStyle = ground; x.fillRect(0, horizon, w, h / 2);
    // Trees: far ones pale, near ones dark and leafy.
    for (const [n, tall, wide, dark] of [[36, 0.022, 34, 0.35], [17, 0.042, 34, 0.65], [8, 0.075, 40, 1]]) for (let i = 0; i < n; i++) {
      const cx = ((i + r() * 0.8) / n) * w, top = horizon - h * tall * (0.6 + r() * 0.5), mid = (top + horizon) / 2;
      x.fillStyle = `rgba(${58 + 60 * (1 - dark)},${52 + 64 * (1 - dark)},${42 + 60 * (1 - dark)},.9)`; x.fillRect(cx - 3 * dark - 1, mid, 6 * dark + 2, horizon - mid + 4);
      for (let k = 0; k < 420; k++) {
        const a = r() * 6.283, q = Math.sqrt(r()), px = cx + Math.cos(a) * q * wide * (0.7 + 0.3 * Math.sin(a * 5 + i)), py = mid - h * tall * 0.12 + Math.sin(a) * q * (horizon - top) * 0.52, v = r() * 46 + (py < mid ? 26 : 0);
        x.fillStyle = `rgba(${47 + v + 78 * (1 - dark)},${55 + v + 76 * (1 - dark)},${42 + v * 0.8 + 78 * (1 - dark)},.55)`;
        x.beginPath(); x.arc(px, py, 2 + r() * 7, 0, 7); x.fill();
      }
    }
    for (let k = 0; k < 2600; k++) { const v = r() * 40; x.fillStyle = `rgba(${48 + v},${58 + v},${42 + v * 0.7},.6)`; x.beginPath(); x.arc(r() * w, horizon + 5 - r() * r() * h * 0.017, 2 + r() * 4, 0, 7); x.fill(); } // hedge
    // Out of focus, the way a yard is behind a window that is in focus: shrunk in steps, then grown again.
    let from = x.canvas;
    for (const k of [2, 4, 2]) { const c = document.createElement('canvas'), q = c.getContext('2d'); c.width = w / k; c.height = h / k; q.imageSmoothingQuality = 'high'; q.drawImage(from, 0, 0, c.width, c.height); from = c; }
    x.drawImage(from, 0, 0, w, h);
  });
}

const FINISH = {
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  mix: 'uniform sampler2D was, now; uniform float share; varying vec2 vUv; void main() { gl_FragColor = mix(texture2D(was, vUv), texture2D(now, vUv), share); }',
  // Tones last, with a curve made for showing products (after Khronos's "neutral" one): colours stay as they are on the
  // swatch and only the brightest parts are eased. Then a touch darker at the corners, and a grain too fine to see that stops skies banding.
  show: `uniform sampler2D now; uniform float dim; varying vec2 vUv;
    uniform float exposure;
    vec3 neutral(vec3 c) {
      c = max(c - 0.012, c * 0.35);
      float peak = max(c.r, max(c.g, c.b));
      if (peak < 0.76) return c;
      float top = 1.0 - 0.0576 / (peak - 0.52);
      c *= top / peak;
      return mix(c, vec3(top), 1.0 - 1.0 / (0.15 * (peak - top) + 1.0));
    }
    float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
    void main() {
      vec2 c = vUv - 0.5;
      gl_FragColor = vec4(neutral(texture2D(now, vUv).rgb * exposure * (1.0 - dim * smoothstep(0.25, 0.75, length(c)))), 1.0);
      gl_FragColor = LinearTosRGB(gl_FragColor);
      gl_FragColor.rgb += grain(gl_FragCoord.xy) / 255.0;
    }`,
};
// What each dot costs. Softening the shadow of every lamp is most of it, so the sun's keeps its wide blur and the sky lamps,
// which are faint and averaged over many places anyway, get a narrow one that looks up the shadow 4 times instead of 16.
const NARROW = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
float narrowShadow( sampler2D map, vec2 size, float bias, vec4 at ) {
  at.xyz /= at.w;
  at.z += bias;
  if ( at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0 || at.z > 1.0 ) return 1.0;
  vec2 dot1 = 1.0 / size, f = fract( at.xy * size + 0.5 ), uv = at.xy - f * dot1;
  return mix(
    mix( texture2DCompare( map, uv, at.z ), texture2DCompare( map, uv + vec2( dot1.x, 0.0 ), at.z ), f.x ),
    mix( texture2DCompare( map, uv + vec2( 0.0, dot1.y ), at.z ), texture2DCompare( map, uv + dot1, at.z ), f.x ), f.y );
}
#endif`;
const LAMPS = THREE.ShaderChunk.lights_fragment_begin;
const WIDE = /directLight\.color \*= all\( bvec2\( directLight\.visible, receiveShadow \) \) \? getShadow\( directionalShadowMap[^;]*;/;
const SUN_WIDE = LAMPS.replace(WIDE, (was) => `#if UNROLLED_LOOP_INDEX == 0
 ${was}
#else
 directLight.color *= receiveShadow && dot( geometry.normal, directLight.direction ) > 0.0 ? narrowShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, vDirectionalShadowCoord[ i ] ) : 1.0;
#endif`);
const NO_LAMPS = LAMPS.replaceAll('&& defined( RE_Direct )', '&& defined( LAMPS_TOO )'); // for what only mirrors its surroundings

const halton = (i, b) => { let f = 1, v = 0; for (let n = i; n > 0; n = Math.floor(n / b)) { f /= b; v += f * (n % b); } return v; };

const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
/** How far along something that swings is, when it is `x` (0 to 1) of the way through its time. */
export const ease = (x) => x * x * (3 - 2 * x);

/**
 * Fingers and the mouse on the picture. One finger, or the mouse, turns it: `turn` gets the new angles, worked out from the
 * ones it started at (`from`); up and down is the mouse's only, as a finger doing that scrolls the page. A tap calls `tap`.
 * Where the picture fills the screen (`roam`) a finger turns it both ways, and two of them, or the mouse's wheel, zoom in.
 * `lens` is how far in that is, and which point of the picture is in the middle (0 to 1, across and down).
 */
export function createHands(canvas, { from, turn, tap, zoomed }) {
  const lens = { zoom: 1, x: 0.5, y: 0.5 }, on = new Map(); // the fingers that are down
  let drag = null, pinch = null, roam = false;
  const spot = (x, y) => { const r = canvas.getBoundingClientRect(); return [(x - r.left) / r.width, (y - r.top) / r.height]; };
  const under = ([x, y]) => [lens.x + (x - 0.5) / lens.zoom, lens.y + (y - 0.5) / lens.zoom]; // the point of the picture there
  /** Zooms to `zoom`, with the picture's `point` at `at` on the screen. */
  const zoomTo = (zoom, point, at) => {
    lens.zoom = clamp(zoom, 1, 4);
    const half = 0.5 / lens.zoom;
    [lens.x, lens.y] = point.map((v, i) => clamp(v - (at[i] - 0.5) / lens.zoom, half, 1 - half));
    zoomed();
  };
  const two = () => { const [a, b] = [...on.values()]; return { at: spot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), gap: Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), 1) }; };
  const down = (e) => {
    if (e.isPrimary) on.clear();
    on.set(e.pointerId, [e.clientX, e.clientY]);
    if (on.size > 1) {
      drag = null;
      if (roam && on.size === 2) { const g = two(); pinch = { gap: g.gap / lens.zoom, point: under(g.at) }; }
      return;
    }
    const [az, el] = from();
    drag = { x: e.clientX, y: e.clientY, az, el, far: 0, mouse: e.pointerType === 'mouse' };
  };
  const move = (e) => {
    if (on.has(e.pointerId)) on.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && on.size === 2) { const g = two(); zoomTo(g.gap / pinch.gap, pinch.point, g.at); }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.far = Math.max(drag.far, Math.abs(dx), Math.abs(dy));
    if (drag.far > 4 && drag.mouse) canvas.style.cursor = 'grabbing';
    turn(drag.az - (dx / Math.max(canvas.clientWidth, 320) / lens.zoom) * 2.4, drag.mouse || roam ? drag.el + (dy / canvas.clientHeight / lens.zoom) * 0.8 : drag.el);
  };
  const lift = (e, tapped) => {
    canvas.style.cursor = '';
    on.delete(e.pointerId);
    if (on.size < 2) pinch = null;
    if (tapped && drag && drag.far < 6) tap();
    drag = null;
  };
  const up = (e) => lift(e, true), cancel = (e) => lift(e, false);
  const wheel = (e) => {
    if (!roam) return;
    e.preventDefault();
    const at = spot(e.clientX, e.clientY);
    zoomTo(lens.zoom * Math.exp(-e.deltaY * 0.0015), under(at), at);
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('wheel', wheel, { passive: false });
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return {
    lens,
    reset() { Object.assign(lens, { zoom: 1, x: 0.5, y: 0.5 }); zoomed(); },
    roam(yes) { if (yes !== roam) { roam = yes; this.reset(); } },
    dispose() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    },
  };
}
/** The shape (width over height) of what is left of a picture, with `top` and `bottom` pixels of it under buttons. */
export const roomIn = (wide, high, [top, bottom]) => wide / Math.max(high - top - bottom, 60);
/** Fits what `cam` is set up to see into that room, zoomed in as `lens` says. */
export function fitView(cam, wide, high, pad, lens) {
  cam.setViewOffset(wide, wide / roomIn(wide, high, pad), (lens.x - 0.5 / lens.zoom) * wide, (lens.y - 0.5 / lens.zoom) * high - pad[0], wide / lens.zoom, high / lens.zoom);
}

/**
 * Builds what the graphics chip needs to draw a scene (its programs) without holding up the page. three.js builds each one
 * the first time it is used and waits for it, which can stop everything for a second or two. Here the scene is drawn once
 * with the drawing itself left out, which only gets the programs started; the browser builds them side by side in the
 * background, and `built` says when they are done. Where a browser can't do that, it all works the way three.js does it.
 */
function createBuilder(R) {
  const gl = R.getContext(), can = R.capabilities.isWebGL2 && Boolean(gl.getExtension('KHR_parallel_shader_compile')), DONE = 0x91b1;
  const building = new Set(), nothing = () => {};
  const SKIP = ['useProgram', 'deleteProgram', 'clear', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'blitFramebuffer'];
  const real = gl.getProgramParameter;
  let Uniforms = null, stub = null;
  const trial = can ? new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }) : null;
  const attributesOf = (program) => {
    const all = {};
    for (let i = 0, n = real.call(gl, program, gl.ACTIVE_ATTRIBUTES); i < n; i++) { // the real count, even if it is asked for while not really drawing
      const { name, type } = gl.getActiveAttrib(program, i);
      all[name] = { type, location: gl.getAttribLocation(program, name), locationSize: { [gl.FLOAT_MAT2]: 2, [gl.FLOAT_MAT3]: 3, [gl.FLOAT_MAT4]: 4 }[type] || 1 };
    }
    return all;
  };
  const forget = (m) => { const at = R.properties.get(m); at.currentProgram = undefined; at.__version = -1; }; // it looks up its program again when it is next drawn
  const tidy = () => building.forEach((p) => { if (!p.program || gl.isContextLost() || gl.getProgramParameter(p.program, DONE)) building.delete(p); });
  return {
    /** Starts whatever `scene` still needs. `screen`: it is drawn straight to the screen. Returns what to give `built`. */
    start(scene, cam, screen = false) {
      if (!can || gl.isContextLost()) return [];
      const known = new Map(R.info.programs.map((p) => [p, [p.getUniforms, p.getAttributes]])), culled = [], all = new Set();
      const { background } = scene, tone = R.toneMapping, check = R.debug.checkShaderErrors, update = R.shadowMap.needsUpdate;
      if (!Uniforms && known.size) Uniforms = R.info.programs[0].getUniforms().constructor;
      scene.traverseVisible((o) => { if (o.material) { [o.material].flat().forEach((m) => all.add(m)); if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } } });
      all.forEach(forget); // or they would send their settings to whichever program is in use
      const ask = gl.getProgramParameter.bind(gl);
      gl.getProgramParameter = (p, what) => (what === gl.ACTIVE_UNIFORMS || what === gl.ACTIVE_ATTRIBUTES ? 0 : ask(p, what));
      SKIP.forEach((k) => { gl[k] = nothing; });
      if (Uniforms) { stub = stub || new Uniforms(gl, null); known.forEach((_, p) => { p.getUniforms = () => stub; }); } // nothing is set while it isn't really drawing
      try {
        R.debug.checkShaderErrors = false; R.shadowMap.needsUpdate = false; scene.background = null;
        if (!screen) { R.toneMapping = THREE.NoToneMapping; R.setRenderTarget(trial); }
        R.render(scene, cam);
      } finally {
        R.setRenderTarget(null);
        R.toneMapping = tone; scene.background = background; R.shadowMap.needsUpdate = update; R.debug.checkShaderErrors = check;
        culled.forEach((o) => { o.frustumCulled = true; });
        known.forEach(([uniforms], p) => { p.getUniforms = uniforms; });
        R.info.programs.forEach((p) => {
          if (known.has(p) && !building.has(p)) return;
          if (!known.has(p)) {
            // Look up what it takes once it is there, not before.
            Uniforms = Uniforms || p.getUniforms().constructor;
            let uniforms = null, attributes = null;
            p.getUniforms = () => { uniforms = uniforms || new Uniforms(gl, p.program); return uniforms; };
            p.getAttributes = () => { if (building.has(p) && gl.getProgramParameter !== real) return {}; attributes = attributes || attributesOf(p.program); return attributes; };
            building.add(p);
          }
          const { program } = p; p.destroy(); p.program = program; // forgets how shapes are fed to it, which wasn't known yet (deleting is left out above)
        });
        SKIP.forEach((k) => { delete gl[k]; }); delete gl.getProgramParameter;
        all.forEach(forget);
        R.resetState();
        gl.flush();
      }
      const used = new Set();
      all.forEach((m) => R.properties.get(m).programs?.forEach((p) => { if (building.has(p)) used.add(p); }));
      return [...used];
    },
    built(list) { if (building.size) tidy(); return !list.some((p) => building.has(p)); },
    dispose() { trial?.dispose(); },
  };
}

/**
 * Sets up `canvas` for drawing. `invalidate`: asks for another frame.
 * Give draw() a scene lit with `light(scene)` and it looks after the rest.
 */
export function createStudio(canvas, { invalidate, exposure = 0.7 }) {
  const R = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  R.outputEncoding = THREE.sRGBEncoding;
  R.toneMapping = THREE.ACESFilmicToneMapping;
  R.toneMappingExposure = exposure * 1.25; // only if it has to draw straight to the screen
  R.shadowMap.enabled = true;
  R.shadowMap.type = THREE.PCFSoftShadowMap;
  R.shadowMap.autoUpdate = false; // redrawn only when something moves
  // Nearest first, so what a wall or the door hides isn't worked out and then painted over.
  R.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);
  const builder = createBuilder(R);
  const small = window.matchMedia('(pointer: coarse)').matches; // a phone or tablet: fewer lights, fewer passes
  const PASSES = small ? 24 : 36, SKIES = small ? 3 : 4;
  // Averaging needs finer colour than a screen has. Without it, frames are drawn straight to the screen.
  const fine = R.capabilities.isWebGL2 && (R.extensions.has('EXT_color_buffer_float') || R.extensions.has('EXT_color_buffer_half_float'));
  let sheets = null, soft = null; // `soft`: the one for frames drawn with fewer dots, while something moves
  if (fine) {
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    sheets = [new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }), new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }), new THREE.WebGLRenderTarget(4, 4, { ...o, samples: 4 })];
    if (small) soft = new THREE.WebGLRenderTarget(4, 4, { ...o, samples: 4 });
  }
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), paper = new THREE.Scene();
  const mixer = new THREE.ShaderMaterial({ vertexShader: FINISH.vertexShader, fragmentShader: FINISH.mix, uniforms: { was: { value: null }, now: { value: null }, share: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false });
  const shower = new THREE.ShaderMaterial({ vertexShader: FINISH.vertexShader, fragmentShader: FINISH.show, uniforms: { now: { value: null }, dim: { value: 0.2 }, exposure: { value: exposure } }, depthTest: false, depthWrite: false, toneMapped: false });
  const page = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shower);
  page.frustumCulled = false;
  paper.add(page);

  const pm = new THREE.PMREMGenerator(R);
  const view = yard();
  view.mapping = THREE.EquirectangularReflectionMapping;
  const env = pm.fromEquirectangular(view).texture;
  pm.dispose();
  view.mapping = THREE.UVMapping;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 48, 24), new THREE.MeshBasicMaterial({ map: view, side: THREE.BackSide, toneMapped: false, color: new THREE.Color(1.12, 1.12, 1.12) })); // the same yard, seen from indoors
  dome.renderOrder = 1; // behind everything
  dome.position.y = 1.2; dome.rotation.y = 1;

  // ---------------------------------------------------------------- light
  const aim = { to: new THREE.Vector3(0, 1.1, 0), from: new THREE.Vector3(-4.6, 5.6, 5), half: 4 }; // the sun, and how much it has to cover
  const shadowed = (colour, strength, map) => {
    const l = new THREE.DirectionalLight(colour, strength);
    l.castShadow = true;
    l.shadow.mapSize.set(map, map);
    l.shadow.bias = -0.0004; l.shadow.normalBias = 0.012;
    return l;
  };
  const sun = shadowed(0xffe0b8, 1.7, 2048);
  const skies = Array.from({ length: SKIES }, () => shadowed(0xd9e6f6, 0.85 / SKIES, 1024));
  const fill = new THREE.HemisphereLight(0xdfe8f2, 0xd6c19f, 0.15);
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  /** Puts the lights in place for pass `n`. Pass 0 is the one seen while the door moves. */
  function pose(n) {
    const away = aim.half * 2.2 + 2;
    const cover = (l) => { l.target.position.copy(aim.to); l.target.updateMatrixWorld(); Object.assign(l.shadow.camera, { left: -aim.half, right: aim.half, top: aim.half, bottom: -aim.half, near: 0.5, far: away * 2 }); l.shadow.camera.updateProjectionMatrix(); };
    v.copy(aim.from).sub(aim.to).normalize();
    if (n) { const a = halton(n, 2) * 6.283, s = Math.sqrt(halton(n, 3)) * 0.028; w.set(Math.cos(a) * s, Math.sin(a) * s, Math.cos(a) * s * 0.5); v.add(w).normalize(); } // the sun's width
    sun.position.copy(aim.to).addScaledVector(v, away);
    cover(sun);
    skies.forEach((l, i) => { // the sky: from high and low, left and right, more from straight ahead
      const k = n * SKIES + i + 1, side = ((i + (n ? halton(k, 2) : 0.5)) / SKIES) * 2 - 1, up = n ? halton(k, 3) : (i % 2 ? 0.3 : 0.6);
      const az = side * 1.25, el = 0.05 + up * 1.05;
      l.position.set(aim.to.x + Math.sin(az) * Math.cos(el) * away, aim.to.y + Math.sin(el) * away, aim.to.z + Math.cos(az) * Math.cos(el) * away);
      cover(l);
    });
    R.shadowMap.needsUpdate = true;
  }
  // A branch out of sight up on the left, for the dappled shade it throws on the wall.
  const branch = (() => {
    const q = randomFrom(5), n = 900, leaf = new THREE.InstancedMesh(new THREE.CircleGeometry(0.032, 5), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }), n), o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const t = q(), bough = Math.floor(q() * 5);
      o.position.set(-0.5 + t * 1.5 + (q() - 0.5) * 0.3, bough * 0.42 - t * (0.3 + bough * 0.12) + (q() - 0.5) * 0.42 * (1.1 - t * 0.6), (q() - 0.5) * 0.5);
      o.rotation.set(q() * 3, q() * 3, q() * 3); o.scale.set(1 + q(), 0.5 + q() * 0.5, 1); o.updateMatrix(); leaf.setMatrixAt(i, o.matrix);
    }
    leaf.castShadow = true; leaf.frustumCulled = false;
    return leaf;
  })();
  const light = (scene) => { scene.environment = env; scene.add(dome, branch, fill, sun, sun.target, ...skies, ...skies.map((l) => l.target)); };

  // ---------------------------------------------------------------- materials
  // The lamps only stand in for the sun and sky, so what they glint on is kept dim: no sparks on thin edges.
  const glints = (s, most) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${most}));`); };
  /** What shows in a pane of glass: the yard and the sky, over whatever is behind it. `rough`: 0 is clear. */
  const sheen = (rough, strength) => {
    const m = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: rough, ior: 2.3, envMapIntensity: strength, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', NO_LAMPS); };
    return m;
  };
  const mat = (o) => {
    const m = new THREE.MeshStandardMaterial({ envMapIntensity: 0.9, ...o });
    // The sky's light comes from the lights above, which cast shadows; the surroundings are only for reflections.
    m.onBeforeCompile = (s) => { glints(s, '0.3'); s.fragmentShader = s.fragmentShader.replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${NARROW}`).replace('#include <lights_fragment_begin>', SUN_WIDE).replace('#include <lights_fragment_maps>', `${THREE.ShaderChunk.lights_fragment_maps}\n#if defined( USE_ENVMAP ) && defined( RE_IndirectDiffuse )\n iblIrradiance *= 0.14;\n#endif`); };
    return m;
  };
  let arrived = () => {};
  const loader = new THREE.TextureLoader(new THREE.LoadingManager(() => arrived()));
  const walls = {};
  const tiled = (src) => { const t = loader.load(src, () => refresh()); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
  /** A wall or paving picture with its bumps, as a material. `userData.size`: the metres one tile covers. */
  const surface = (src, size, rough, bump) => {
    const m = mat({ color: 0xffffff, roughness: rough, map: tiled(`/images/scene/${src}.webp`), normalMap: tiled(`/images/scene/${src}-n.webp`), envMapIntensity: 0.35 });
    m.map.encoding = THREE.sRGBEncoding;
    m.normalScale.setScalar(bump);
    m.userData.size = size;
    return m;
  };
  const wallFor = (key) => { const k = WALLS[key]; walls[key] = walls[key] || surface(k.src, k.size, k.rough, k.bump); return walls[key]; };

  // ---------------------------------------------------------------- drawing
  let passes = 0, posed = -1, busy = 0, rolling = false, next = 0;
  let wide0 = 4, high0 = 4, dots = 1; // the picture's size, and its dots for each one of the page
  // Frames drawn while something moves have to keep up. If they don't, they get fewer dots, a step at a time, until they do;
  // the picture is drawn with all of them again the moment it is still.
  let grade = small ? 0.75 : 1, at = 0, movedAt = 0, heldTill = 0, times = [];
  const fit = () => { if (soft) soft.setSize(Math.round(wide0 * dots * grade), Math.round(high0 * dots * grade)); };
  function keepUp(now) {
    const took = now - at;
    if (rolling && took < 250) times.push(took);
    if (times.length < 6) return;
    const usual = [...times].sort((a, b) => a - b)[2], least = Math.max(0.55, Math.min(1, 0.8 / dots));
    times = [];
    if (usual < 18.5 || grade <= least) return;
    grade = Math.max(least, grade * clamp(Math.sqrt(14 / usual), 0.65, 0.9));
    if (!soft) soft = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
    fit();
  }
  // Nor should making the picture finer get in the way of scrolling.
  const hold = () => { heldTill = performance.now() + 160; };
  window.addEventListener('wheel', hold, { passive: true });
  window.addEventListener('scroll', hold, { passive: true, capture: true });
  /** Something changed: start the averaging over. `moved`: so did the things that cast shadows. */
  function refresh(moved) { passes = 0; if (moved) posed = -1; invalidate(); }
  // After a change of design or view, the last picture stays up until what the new one needs is built.
  let fresh = true, needs = [], askedAt = 0;
  /** Something may be drawn that wasn't before. */
  const renew = () => { fresh = true; };
  function ready(scene, cam, screen) {
    const now = performance.now();
    if (fresh) { fresh = false; needs = builder.start(scene, cam, screen); askedAt = now; }
    if (needs.length && now - askedAt < 6000 && !builder.built(needs)) return false;
    needs = [];
    return true;
  }
  /** Things to get ready for later, one at a time, whenever nothing is going on. */
  let chores = [], chore = 0;
  function later(list) {
    chores = list;
    clearTimeout(chore);
    const tick = () => {
      const now = performance.now();
      if (now - movedAt > 400 && now > heldTill && passes >= PASSES) chores.shift()?.();
      if (chores.length) chore = setTimeout(tick, 220);
    };
    chore = setTimeout(tick, 600);
  }
  const blit = (material, to) => { page.material = material; R.setRenderTarget(to); R.render(paper, flat); R.setRenderTarget(null); };
  /** Draws `scene`. `moving`: it will change again next frame. `changed`: it did since the last one. Returns whether it wants to be called again. */
  function draw(scene, cam, moving, changed) {
    if (moving || changed) passes = 0;
    const now = performance.now();
    if (moving) { if (sheets) keepUp(now); movedAt = now; at = now; } else {
      times = [];
      if (rolling) posed = -1; // some of the sky's shadows are a few frames behind
      if (passes && now < Math.max(heldTill, movedAt + 120)) { rolling = false; return true; } // it may well move again: a pause in a drag, say
    }
    // After the first moving frame the sun's shadow is always up to date, and the sky's faint ones take turns (a phone leaves them).
    const n = moving ? 0 : passes, quick = moving && rolling;
    next = (next + 1) % SKIES;
    skies.forEach((l, i) => { l.shadow.autoUpdate = !quick || (!small && i === next); });
    rolling = moving;
    if (posed !== n) { pose(n); posed = n; }
    if (!sheets) { R.render(scene, cam); return false; }
    const shot = quick && soft ? soft : sheets[2];
    R.toneMapping = THREE.NoToneMapping;
    R.setRenderTarget(shot); R.render(scene, cam); R.setRenderTarget(null);
    R.toneMapping = THREE.ACESFilmicToneMapping;
    if (n === 0) { shower.uniforms.now.value = shot.texture; blit(shower, null); }
    if (moving) return false;
    const [into, from] = [sheets[busy], sheets[1 - busy]]; busy = 1 - busy;
    Object.assign(mixer.uniforms.was, { value: from.texture }); mixer.uniforms.now.value = shot.texture; mixer.uniforms.share.value = 1 / (n + 1);
    blit(mixer, into);
    if (n) { shower.uniforms.now.value = into.texture; blit(shower, null); }
    passes = n + 1;
    return passes < PASSES;
  }
  const until = async (fn, most = 6000) => { const from = performance.now(); while (!fn() && performance.now() - from < most) await new Promise((go) => { setTimeout(go, 12); }); }; // eslint-disable-line no-await-in-loop
  /** A small picture of `scene`, `wide` by `high`, as a data URL. Null where there isn't fine enough colour to do it. One at a time. */
  let little = null, over = false;
  async function picture(scene, cam, wide, high, bright = 1) {
    if (!sheets) return null;
    const parts = builder.start(scene, cam);
    await until(() => over || builder.built(parts));
    if (over) return null;
    if (!little || little[0].width !== wide || little[0].height !== high) {
      little?.forEach((t) => t.dispose());
      little = [new THREE.WebGLRenderTarget(wide, high, { type: THREE.HalfFloatType, samples: 4 }), new THREE.WebGLRenderTarget(wide, high, { depthBuffer: false })];
    }
    skies.forEach((l) => { l.shadow.autoUpdate = true; });
    R.shadowMap.needsUpdate = true;
    R.toneMapping = THREE.NoToneMapping;
    R.setRenderTarget(little[0]); R.render(scene, cam); R.setRenderTarget(null);
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.shadowMap.needsUpdate = true; rolling = false; // the main view needs all of its own again
    const u = shower.uniforms, [dim, level] = [u.dim.value, u.exposure.value];
    u.dim.value = 0; u.exposure.value = bright; u.now.value = little[0].texture;
    blit(shower, little[1]);
    u.dim.value = dim; u.exposure.value = level;
    // It is copied back when the graphics chip gets to it, without the page waiting.
    const gl = R.getContext(), bytes = new Uint8Array(wide * high * 4), c = document.createElement('canvas'), x = c.getContext('2d'), tray = gl.createBuffer();
    R.setRenderTarget(little[1]);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, tray); gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes.length, gl.STREAM_READ);
    gl.readPixels(0, 0, wide, high, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); R.setRenderTarget(null);
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    await until(() => over || gl.isContextLost() || gl.getSyncParameter(mark, gl.SYNC_STATUS) === gl.SIGNALED);
    if (over || gl.isContextLost()) return null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, tray); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteSync(mark); gl.deleteBuffer(tray);
    c.width = wide; c.height = high;
    const img = x.createImageData(wide, high);
    for (let y = 0; y < high; y++) img.data.set(bytes.subarray((high - 1 - y) * wide * 4, (high - y) * wide * 4), y * wide * 4); // it reads from the bottom up
    x.putImageData(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.88);
  }
  function size(wide, high) {
    const ratio = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2, Math.max(1, Math.sqrt(3.2e6 / (wide * high)))); // a big sharp screen would need too much memory
    R.setPixelRatio(ratio);
    R.setSize(wide, high, false);
    if (wide * high * ratio * ratio > wide0 * high0 * dots * dots * 1.3 || ratio !== dots) grade = small ? 0.75 : 1;
    [wide0, high0, dots] = [wide, high, ratio];
    sheets?.forEach((t) => t.setSize(Math.round(wide * ratio), Math.round(high * ratio)));
    fit();
    refresh();
  }
  return {
    R, env, picture, mat, sheen, loader, fill, exposure: shower.uniforms.exposure, light, surface, wallFor, draw, size, refresh, renew, ready, later,
    /** Gets what `scene` needs started, for a view that isn't shown yet. */
    prepare: builder.start,
    /** How bright the yard is, seen from indoors. */
    outdoors(level) { dome.material.color.setScalar(level); },
    /** Calls `fn` each time the pictures asked for so far are all in. */
    loaded(fn) { arrived = fn; },
    /** Points the sun at what has to be lit: its middle height, how far out from there shadows reach, and half its width. */
    aim(y, half, wide = 2) {
      aim.to.y = y; aim.half = half; aim.from.set(-4.6, y + 4, 5);
      v.copy(aim.from).sub(aim.to).normalize();
      branch.position.set(-wide - 0.75, y * 1.22, 0.2).addScaledVector(v, 2.6);
      refresh(true);
    },
    /** Whether it is moving, or was a moment ago. */
    get moving() { return performance.now() - movedAt < 250; },
    get grade() { return grade; },
    /** How many passes are in the picture on screen, and how many it gets. */
    get done() { return [passes, PASSES]; },
    dispose() { over = true; chores = []; clearTimeout(chore); builder.dispose(); window.removeEventListener('wheel', hold); window.removeEventListener('scroll', hold, { capture: true }); [...(sheets || []), ...(soft ? [soft] : []), ...(little || [])].forEach((t) => t.dispose()); branch.geometry.dispose(); dome.geometry.dispose(); view.dispose(); page.geometry.dispose(); mixer.dispose(); shower.dispose(); env.dispose(); R.dispose(); },
  };
}
