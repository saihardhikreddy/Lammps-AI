/*!
 * Liquid Glass Builder, v1.0.0
 * Original liquid glass components for the web, rendered with CSS, raw WebGL2 or Three.js.
 * MIT License. https://github.com/saihardhikreddy/liquid-glass-builder
 *
 *   import { createStage, GlassButton } from "./liquid-glass.js";
 *   const stage = createStage(el, { renderer: "webgl2", background: "photo.jpg" });
 *   new GlassButton(stage, { label: "Continue", tint: "#0a84ff" });
 */

export const VERSION = "1.0.0";
export const MAX_SHAPES = 12;

/* ------------------------------------------------------------------ *
 * Motion: a damped spring, sub-stepped for stability.
 * ------------------------------------------------------------------ */

let reducedMotion =
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
if (typeof matchMedia === "function") {
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", (e) => {
    reducedMotion = e.matches;
  });
}

export const SPRINGS = {
  press: [16, 0.6],
  hoverWidth: [17, 0.42],
  hoverHeight: [12, 0.35],
  dropletOut: [5, 0.72],
  dropletIn: [13, 0.7],
  lens: [14, 0.65],
  drag: [18, 0.55],
};

export class Spring {
  constructor(x = 0, [w, z] = SPRINGS.lens) {
    this.x = x;
    this.v = 0;
    this.t = x;
    this.w = w;
    this.z = z;
  }
  to(t, preset) {
    this.t = t;
    if (preset) [this.w, this.z] = preset;
    return this;
  }
  snap(x) {
    this.x = this.t = x;
    this.v = 0;
    return this;
  }
  step(dt) {
    if (reducedMotion) {
      this.x = this.t;
      this.v = 0;
      return this.x;
    }
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -2 * this.z * this.w * this.v - this.w * this.w * (this.x - this.t);
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  get idle() {
    const scale = Math.max(1, Math.abs(this.t));
    return Math.abs(this.x - this.t) < 1e-3 * scale && Math.abs(this.v) < 1e-2 * scale;
  }
}

/* ------------------------------------------------------------------ *
 * The glass fragment shader (GLSL ES 3.00, no #version line so that
 * Three.js RawShaderMaterial can prepend its own).
 * Shapes are rounded boxes; shapes that share a group merge with a
 * polynomial smooth minimum, groups are layered in order.
 * ------------------------------------------------------------------ */

export const GLASS_VERT = /* glsl */ `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const GLASS_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uBg;   // what sits behind the glass, stage-sized
uniform vec2  uRes;      // stage size in CSS px
uniform vec2  uPx;       // canvas size in device px
uniform int   uCount;    // number of shapes
uniform int   uGroups;   // number of layers
uniform vec4  uRect[12];  // centre.xy, half size.zw (CSS px)
uniform vec4  uShape[12]; // corner radius, group index, alpha, -
uniform vec4  uTint[12];  // tint rgb, tint amount
uniform vec4  uMat[12];   // refraction px, frost px, chroma, magnify
uniform float uMerge[12]; // smooth-min k per group (0 = hard union)
uniform float uGAlpha[12];// opacity per group
uniform vec3  uLight;    // rim strength, shadow strength, rim width px
uniform vec4  uPtr;      // pointer x, y (CSS px), its light 0..1, a press 0..1

out vec4 fragColor;

float sdRoundBox(vec2 p, vec2 b, vec4 r) {
  r.xy = (p.x > 0.0) ? r.xy : r.zw;
  r.x  = (p.y > 0.0) ? r.x  : r.y;
  vec2 q = abs(p) - b + r.x;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r.x;
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float shapeDist(vec2 p, int i) {
  vec4 R = uRect[i];
  float r = min(uShape[i].x, min(R.z, R.w));
  return sdRoundBox(p - R.xy, R.zw, vec4(r));
}

// Distance to one layer.
float layerDist(vec2 p, int g) {
  float d = 1e5;
  float k = uMerge[g];
  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    if (int(uShape[i].y + 0.5) != g) continue;
    float di = shapeDist(p, i);
    d = k > 0.0 ? smin(d, di, k) : min(d, di);
  }
  return d;
}

struct Layer { float d; vec2 c; vec4 tint; vec4 mat; float halfSize; };

// Distance plus material, blended between merged shapes.
Layer layerAt(vec2 p, int g) {
  Layer L; L.d = 1e5; L.c = vec2(0.0); L.tint = vec4(0.0); L.mat = vec4(0.0); L.halfSize = 0.0;
  float k = uMerge[g];
  float wsum = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    if (int(uShape[i].y + 0.5) != g) continue;
    float di = shapeDist(p, i);
    L.d = k > 0.0 ? smin(L.d, di, k) : min(L.d, di);
    float w = exp(-max(di, 0.0) / max(k * 0.5, 2.0)) + 1e-4;
    wsum += w;
    L.c += uRect[i].xy * w;
    L.tint += uTint[i] * w;
    L.mat += uMat[i] * w;
    L.halfSize += min(uRect[i].z, uRect[i].w) * w;
  }
  L.c /= wsum; L.tint /= wsum; L.mat /= wsum; L.halfSize /= wsum;
  return L;
}

vec3 bgAt(vec2 p) { return texture(uBg, clamp(p / uRes, 0.0, 1.0)).rgb; }

// Frost: 16 taps on a golden-angle spiral.
vec3 frost(vec2 p, float r) {
  if (r < 0.5) return bgAt(p);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float fi = float(i) + 0.5;
    float a = fi * 2.39996;
    float rr = sqrt(fi / 16.0) * r;
    acc += bgAt(p + vec2(cos(a), sin(a)) * rr);
  }
  return acc / 16.0;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uPx.y - gl_FragCoord.y) * (uRes / uPx);
  vec3 col = bgAt(p);

  for (int g = 0; g < 12; g++) {
    if (g >= uGroups) break;

    // Soft shadow, offset down, drawn under the layer.
    float ds = layerDist(p - vec2(0.0, 6.0), g);
    float ga = uGAlpha[g];
    if (ga <= 0.001) continue;
    col *= 1.0 - uLight.y * ga * (1.0 - smoothstep(-10.0, 24.0, ds));

    Layer L = layerAt(p, g);
    if (L.d > 1.0) continue;

    // Outward normal from the SDF gradient.
    vec2 grad = vec2(
      layerDist(p + vec2(1.0, 0.0), g) - layerDist(p - vec2(1.0, 0.0), g),
      layerDist(p + vec2(0.0, 1.0), g) - layerDist(p - vec2(0.0, 1.0), g));
    vec2 n = grad / max(length(grad), 1e-5);

    // Edge factor: 0 deep inside, 1 at the rim.
    float rimW = max(min(uLight.z, L.halfSize * 0.9), 1.0);
    float e = clamp(1.0 + L.d / rimW, 0.0, 1.0);
    float bend = pow(e, 2.6);

    // Refraction: pull samples inward at the rim, magnify the centre.
    vec2 off = -n * L.mat.x * bend;
    vec2 q = L.c + (p + off - L.c) / (1.0 + L.mat.w);

    vec3 glass;
    if (L.mat.z > 0.0 && e > 0.25) {
      float ch = L.mat.z;
      glass.r = frost(q, L.mat.y).r;
      glass.g = frost(q + off * 0.015 * ch, L.mat.y).g;
      glass.b = frost(q + off * 0.030 * ch, L.mat.y).b;
    } else {
      glass = frost(q, L.mat.y);
    }

    // Tint, lift, rim light, Fresnel, hairline.
    glass = mix(glass, L.tint.rgb, L.tint.a);
    glass = glass * 1.02 + 0.03;
    vec2 Ld = normalize(vec2(-0.55, -0.85));
    float facing = max(dot(n, Ld), 0.0);
    float back = max(dot(n, -Ld), 0.0);
    float rim = smoothstep(0.78, 1.0, e);
    glass += uLight.x * rim * (0.2 + 0.8 * facing + 0.35 * back) * 0.5;
    glass += uLight.x * pow(e, 5.0) * 0.08;
    glass += uLight.x * 0.2 * (1.0 - smoothstep(0.0, 1.6, -L.d)) * (0.35 + facing);

    // Light under the pointer, and a press that brightens what is already there.
    float reach = clamp(L.halfSize * 3.6, 36.0, 180.0);
    float near = 1.0 - smoothstep(0.0, reach * (1.0 + uPtr.w * 0.65), length(p - uPtr.xy));
    near *= near;
    glass = pow(clamp(glass, 0.0, 1.0), vec3(1.0 / (1.0 + 3.55 * uPtr.w * near)));
    glass = mix(glass, vec3(1.0), uPtr.z * near);

    float a = (1.0 - smoothstep(-0.75, 0.75, L.d)) * ga;
    col = mix(col, clamp(glass, 0.0, 1.0), a);
  }

  fragColor = vec4(col, 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const colorCache = new Map();
let colorCtx;
export function parseColor(c) {
  if (Array.isArray(c)) return c;
  if (!c) return [1, 1, 1];
  if (colorCache.has(c)) return colorCache.get(c);
  colorCtx ??= document.createElement("canvas").getContext("2d");
  colorCtx.fillStyle = "#000";
  colorCtx.fillStyle = c;
  colorCtx.fillRect(0, 0, 1, 1);
  const d = colorCtx.getImageData(0, 0, 1, 1).data;
  const rgb = [d[0] / 255, d[1] / 255, d[2] / 255];
  colorCache.set(c, rgb);
  return rgb;
}

/** Layout rect of an element relative to the stage UI layer, ignoring transforms. */
export function layoutRect(el, ui) {
  let x = 0, y = 0, n = el;
  while (n && n !== ui) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent;
  }
  if (!n) return { x: 0, y: 0, w: 0, h: 0 };
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

export const SHAPE_DEFAULTS = {
  radius: 999,
  tint: null,
  tintAmount: 0,
  refraction: 22,
  frost: 3,
  chroma: 1.5,
  magnify: 0.06,
  group: null,
  merge: 0,
};

const MATERIAL_KEYS = ["radius", "tint", "tintAmount", "refraction", "frost", "chroma", "magnify"];
function material(o, extra) {
  const m = {};
  for (const k of MATERIAL_KEYS) if (o[k] !== undefined) m[k] = o[k];
  if (o.tint && o.tintAmount === undefined) m.tintAmount = 0.5;
  return Object.assign(m, extra);
}

function normalizeShapes(list) {
  const shapes = list
    .filter((s) => (s.alpha ?? 1) > 0.001 && s.w > 0.5 && s.h > 0.5)
    .slice(0, MAX_SHAPES)
    .map((s, i) => ({ ...SHAPE_DEFAULTS, ...s, _i: i }));
  const groups = [];
  const index = new Map();
  for (const s of shapes) {
    const key = s.group ?? `__${s._i}`;
    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push({ merge: 0, alpha: 0 });
    }
    s._g = index.get(key);
    groups[s._g].merge = Math.max(groups[s._g].merge, s.merge || 0);
    groups[s._g].alpha = Math.max(groups[s._g].alpha, s.alpha ?? 1);
  }
  return { shapes, groups };
}

/** Packs shapes into the uniform arrays used by both GPU backends. */
export function packUniforms(list) {
  const { shapes, groups } = normalizeShapes(list);
  const N = MAX_SHAPES * 4;
  const rect = new Float32Array(N), shape = new Float32Array(N);
  const tint = new Float32Array(N), mat = new Float32Array(N);
  const merge = new Float32Array(MAX_SHAPES), galpha = new Float32Array(MAX_SHAPES);
  shapes.forEach((s, i) => {
    const o = i * 4;
    rect.set([s.x, s.y, Math.max(s.w, 0) / 2, Math.max(s.h, 0) / 2], o);
    shape.set([s.radius, s._g, s.alpha ?? 1, 0], o);
    const c = parseColor(s.tint);
    tint.set([c[0], c[1], c[2], s.tint ? s.tintAmount : 0], o);
    mat.set([s.refraction, s.frost, s.chroma, s.magnify], o);
  });
  groups.forEach((g, i) => ((merge[i] = g.merge), (galpha[i] = g.alpha)));
  return { count: shapes.length, groups: groups.length, rect, shape, tint, mat, merge, galpha };
}

/* ------------------------------------------------------------------ *
 * Base styles, injected once.
 * ------------------------------------------------------------------ */

const STYLE = `
.lg-stage{--lg-fg:#fff;--lg-fg2:rgba(255,255,255,.72);--lg-shadow:0 1px 2px rgba(0,0,0,.28);--lg-accent:#0a84ff;
  position:relative;overflow:hidden;isolation:isolate;touch-action:pan-y;color:var(--lg-fg);
  font:15px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.lg-stage.lg-light{--lg-fg:#0b0d12;--lg-fg2:rgba(11,13,18,.62);--lg-shadow:none}
.lg-stage>.lg-bg,.lg-stage>.lg-gl,.lg-stage>.lg-css,.lg-stage>.lg-ui{position:absolute;inset:0;width:100%;height:100%}
.lg-stage>.lg-bg{z-index:0}.lg-stage>.lg-gl{z-index:1;display:block}.lg-stage>.lg-css{z-index:2;pointer-events:none}
.lg-stage>.lg-ui{z-index:3}
.lg-glass{position:absolute;left:0;top:0;border-radius:999px;background:rgba(255,255,255,.12);
  backdrop-filter:blur(6px) saturate(180%);-webkit-backdrop-filter:blur(6px) saturate(180%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -1px 0 rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.18);will-change:transform}
.lg-glass::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;
  background:linear-gradient(135deg,rgba(255,255,255,.75),rgba(255,255,255,0) 40%,rgba(255,255,255,.28));
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}
.lg-goo{position:absolute;inset:0;filter:url(#lg-goo) drop-shadow(0 6px 14px rgba(0,0,0,.16));opacity:.82}
.lg-goo>.lg-glass{backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:none}
.lg-goo>.lg-glass::before{display:none}
.lg-ui :focus-visible{outline:2px solid var(--lg-fg);outline-offset:3px}
.lg-ui button{font:inherit;color:inherit}
.lg-ui svg{display:block}
.lg-btn{appearance:none;border:0;background:transparent;color:var(--lg-fg);padding:0 20px;height:44px;border-radius:999px;
  font-weight:600;font-size:15px;letter-spacing:.01em;cursor:pointer;text-shadow:var(--lg-shadow);white-space:nowrap;
  display:inline-flex;align-items:center;gap:8px;justify-content:center;transform-origin:center;touch-action:none;user-select:none}
.lg-btn.lg-sm{height:32px;padding:0 14px;font-size:13px}.lg-btn.lg-lg{height:52px;padding:0 26px;font-size:16px}
.lg-btn.lg-xl{height:64px;padding:0 32px;font-size:18px}
.lg-btn.lg-icon{padding:0;width:44px}.lg-btn.lg-icon.lg-sm{width:32px}.lg-btn.lg-icon.lg-lg{width:52px}.lg-btn.lg-icon.lg-xl{width:64px}
.lg-btn[aria-disabled=true]{opacity:.5;cursor:default}
.lg-btn.lg-on-tint{color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.25)}
.lg-action{transition:width .45s cubic-bezier(.3,1.35,.5,1),padding .45s cubic-bezier(.3,1.35,.5,1);overflow:hidden}
.lg-action .lg-swap{display:inline-flex;align-items:center;gap:8px;transition:opacity .2s,transform .3s}
.lg-spin{width:18px;height:18px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:lg-spin .7s linear infinite}
@keyframes lg-spin{to{transform:rotate(1turn)}}
.lg-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center}
.lg-tabs{display:inline-flex;padding:5px;gap:0;border-radius:999px;position:relative}
.lg-tab{appearance:none;border:0;background:transparent;color:var(--lg-fg2);height:40px;padding:0 18px;
  border-radius:999px;font-weight:600;font-size:14px;cursor:pointer;position:relative;z-index:1;
  text-shadow:var(--lg-shadow);transition:color .2s}
.lg-tab[aria-selected=true]{color:var(--lg-fg)}
.lg-card{position:relative;color:var(--lg-fg);padding:22px;border-radius:28px;cursor:grab;user-select:none;touch-action:none;text-shadow:var(--lg-shadow)}
.lg-card.dragging{cursor:grabbing}
.lg-slider{position:relative;height:44px;width:280px}
.lg-slider input,.lg-toggle input,.lg-check input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.lg-toggle{position:relative;display:inline-block;width:64px;height:30px;flex:none}
.lg-drops{position:absolute;inset:0;cursor:pointer}
.lg-lens{position:absolute;cursor:grab;touch-action:none}.lg-lens.dragging{cursor:grabbing}
.lg-field{display:inline-flex;flex-direction:column;gap:6px;font-size:13px;color:var(--lg-fg2);text-shadow:var(--lg-shadow)}
.lg-check{position:relative;display:inline-flex;align-items:center;gap:12px;cursor:pointer;font-weight:600;color:var(--lg-fg);text-shadow:var(--lg-shadow)}
.lg-check .lg-box{position:relative;width:26px;height:26px;border-radius:8px;display:grid;place-items:center;flex:none}
.lg-check .lg-box svg{width:16px;height:16px;stroke:#fff;stroke-width:3;fill:none;stroke-linecap:round;stroke-linejoin:round;
  stroke-dasharray:24;stroke-dashoffset:24;transition:stroke-dashoffset .35s cubic-bezier(.3,1,.5,1) .05s}
.lg-check input:checked+.lg-box svg{stroke-dashoffset:0}
.lg-check input:focus-visible+.lg-box{outline:2px solid var(--lg-fg);outline-offset:3px}
.lg-radio{display:flex;flex-direction:column;gap:6px;position:relative}
.lg-radio label{display:flex;align-items:center;gap:12px;padding:6px 8px;cursor:pointer;font-weight:600;color:var(--lg-fg);text-shadow:var(--lg-shadow);position:relative}
.lg-radio input{position:absolute;opacity:0;width:1px;height:1px}
.lg-radio .lg-ring{width:24px;height:24px;border-radius:50%;flex:none}
.lg-radio input:focus-visible~.lg-ring{outline:2px solid var(--lg-fg);outline-offset:3px}
.lg-radio small{display:block;font-weight:500;color:var(--lg-fg2);font-size:12.5px}
.lg-stepper{display:inline-flex;align-items:center;gap:4px;padding:5px;border-radius:999px}
.lg-stepper output{min-width:56px;text-align:center;font-weight:700;font-size:20px;font-variant-numeric:tabular-nums;text-shadow:var(--lg-shadow);overflow:hidden;height:28px;position:relative}
.lg-stepper output span{display:block;transition:transform .35s cubic-bezier(.3,1.4,.5,1),opacity .25s}
.lg-pop{position:relative;display:inline-block}
.lg-panel{position:absolute;z-index:5;min-width:220px;padding:6px;border-radius:22px;color:var(--lg-fg);text-shadow:var(--lg-shadow);
  transform-origin:top center;transition:transform .42s cubic-bezier(.3,1.35,.5,1),opacity .2s;opacity:0;transform:scale(.5,.2) translateY(-30px);pointer-events:none}
.lg-panel.lg-up{transform-origin:bottom center}
.lg-panel.lg-open{opacity:1;transform:none;pointer-events:auto}
.lg-panel[hidden]{display:block}
.lg-opt{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;padding:10px 12px;border-radius:14px;cursor:pointer;
  text-align:left;font-weight:550;font-size:14.5px;color:inherit}
.lg-opt:hover,.lg-opt[data-active=true]{background:rgba(255,255,255,.14)}
.lg-light .lg-opt:hover,.lg-light .lg-opt[data-active=true]{background:rgba(0,0,0,.07)}
.lg-opt .lg-tick{margin-left:auto;opacity:0}.lg-opt[aria-selected=true] .lg-tick{opacity:1}
.lg-opt.lg-danger{color:#ff6b6b}
.lg-sep{height:1px;margin:4px 8px;background:rgba(255,255,255,.18)}
.lg-light .lg-sep{background:rgba(0,0,0,.1)}
.lg-chev{transition:transform .3s}[aria-expanded=true] .lg-chev{transform:rotate(180deg)}
.lg-input{position:relative;display:flex;align-items:center;width:280px;height:46px;border-radius:14px;padding:0 6px 0 14px;gap:8px}
.lg-input input{flex:1;min-width:0;height:100%;border:0;background:none;outline:none;color:var(--lg-fg);font:inherit;font-size:15px;text-shadow:var(--lg-shadow)}
.lg-input input::placeholder{color:var(--lg-fg2)}
.lg-clear{width:28px;height:28px;border-radius:50%;border:0;background:none;display:grid;place-items:center;cursor:pointer;
  transition:opacity .2s,transform .35s cubic-bezier(.3,1.5,.5,1);opacity:0;transform:scale(.3);pointer-events:none}
.lg-clear.lg-show{opacity:1;transform:none;pointer-events:auto}
.lg-search{display:flex;align-items:center;gap:10px}
.lg-search .lg-input{width:46px;padding:0;border-radius:23px;transition:width .5s cubic-bezier(.3,1.3,.5,1),padding .4s;overflow:hidden;cursor:pointer}
.lg-search .lg-input svg{flex:none;margin-left:13px}
.lg-search.lg-open .lg-input{width:260px;padding-right:8px;cursor:text}
.lg-search .lg-cancel{opacity:0;transform:translateX(-30px) scale(.5);transition:opacity .25s,transform .5s cubic-bezier(.3,1.4,.5,1);pointer-events:none}
.lg-search.lg-open .lg-cancel{opacity:1;transform:none;pointer-events:auto}
.lg-results{list-style:none;margin:0;padding:0}
.lg-confirm{position:relative;width:300px;height:64px;border-radius:999px;user-select:none;touch-action:none}
.lg-confirm .lg-label{position:absolute;inset:0;display:grid;place-items:center;padding-left:56px;font-weight:600;color:var(--lg-fg2);text-shadow:var(--lg-shadow);pointer-events:none;
  background:linear-gradient(90deg,var(--lg-fg2) 0 40%,var(--lg-fg) 50%,var(--lg-fg2) 60% 100%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:lg-shine 2.6s linear infinite}
@keyframes lg-shine{from{background-position:100% 0}to{background-position:-150% 0}}
.lg-confirm .lg-thumb{position:absolute;left:6px;top:6px;width:52px;height:52px;border-radius:50%;display:grid;place-items:center;cursor:grab;color:#0b0d12}
.lg-confirm .lg-thumb:active{cursor:grabbing}
.lg-tip{position:absolute;z-index:6;padding:7px 12px;border-radius:12px;font-size:13px;font-weight:600;white-space:nowrap;pointer-events:none;color:var(--lg-fg);text-shadow:var(--lg-shadow);
  opacity:0;transform:translateY(6px) scale(.7);transform-origin:bottom center;transition:opacity .18s,transform .35s cubic-bezier(.3,1.5,.5,1)}
.lg-tip.lg-show{opacity:1;transform:none}
.lg-scrim{position:absolute;inset:0;z-index:7;background:rgba(0,0,0,.28);opacity:0;transition:opacity .3s;pointer-events:none}
.lg-scrim.lg-show{opacity:1;pointer-events:auto}
.lg-dialog{position:absolute;z-index:8;left:50%;top:50%;width:min(340px,86%);padding:22px;border-radius:30px;color:var(--lg-fg);text-shadow:var(--lg-shadow);
  transform:translate(-50%,-30%) scale(.85);opacity:0;transition:transform .5s cubic-bezier(.3,1.3,.5,1),opacity .2s;pointer-events:none}
.lg-dialog.lg-show{transform:translate(-50%,-50%);opacity:1;pointer-events:auto}
.lg-dialog h3{margin:0 0 6px;font-size:19px}.lg-dialog p{margin:0 0 18px;color:var(--lg-fg2)}
.lg-dialog .lg-row{justify-content:flex-end}
.lg-toast{position:absolute;z-index:9;left:50%;top:14px;display:flex;align-items:center;gap:10px;padding:10px 18px 10px 12px;border-radius:999px;font-weight:600;white-space:nowrap;
  color:var(--lg-fg);text-shadow:var(--lg-shadow);transform:translate(-50%,-90px) scale(.8);transition:transform .55s cubic-bezier(.3,1.35,.5,1)}
.lg-toast.lg-show{transform:translate(-50%,0)}
.lg-toast i{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#30d158;color:#fff;font-style:normal}
.lg-lean{transition:transform .45s cubic-bezier(.3,1.3,.5,1);transform-origin:50% 0}
.lg-acc{display:flex;flex-direction:column;gap:10px;width:min(360px,90%)}
.lg-acc-item{border-radius:20px;overflow:hidden}
.lg-acc-item>button{display:flex;width:100%;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;border:0;background:none;cursor:pointer;font-weight:650;font-size:15px;text-shadow:var(--lg-shadow)}
.lg-acc-body{display:grid;grid-template-rows:0fr;transition:grid-template-rows .45s cubic-bezier(.3,1.2,.5,1)}
.lg-acc-body>div{overflow:hidden}.lg-acc-body p{margin:0;padding:0 18px 16px;color:var(--lg-fg2);text-shadow:var(--lg-shadow)}
.lg-acc-item.lg-open .lg-acc-body{grid-template-rows:1fr}
.lg-badge{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:999px;font-size:13px;font-weight:650;text-shadow:var(--lg-shadow);white-space:nowrap}
.lg-badge.lg-dot::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.lg-count{position:absolute;top:-6px;right:-8px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;display:grid;place-items:center;font-size:12px;font-weight:750;color:#fff;
  transition:transform .35s cubic-bezier(.3,1.6,.5,1)}
.lg-count.lg-bump{transform:scale(1.35)}
.lg-progress{display:flex;flex-direction:column;gap:8px;width:300px}
.lg-progress .lg-track{position:relative;height:12px;border-radius:999px}
.lg-progress .lg-fill{position:absolute;left:0;top:0;bottom:0;border-radius:999px;transition:width .6s cubic-bezier(.3,1.2,.5,1)}
.lg-progress .lg-meta{display:flex;justify-content:space-between;font-size:13px;font-weight:600;color:var(--lg-fg2);text-shadow:var(--lg-shadow);font-variant-numeric:tabular-nums}
.lg-progress.lg-indet .lg-fill{width:35%!important;animation:lg-indet 1.4s cubic-bezier(.5,0,.5,1) infinite}
@keyframes lg-indet{from{left:-35%}to{left:100%}}
.lg-toolbar{display:inline-flex;align-items:center;gap:2px;padding:6px;border-radius:999px;position:relative}
.lg-toolbar .lg-tool{width:42px;height:42px;border:0;background:none;border-radius:50%;display:grid;place-items:center;cursor:pointer;position:relative;z-index:1}
.lg-toolbar .lg-tool[aria-pressed=true]{color:var(--lg-accent)}
.lg-toolbar .lg-divider{width:1px;height:24px;margin:0 6px;background:rgba(255,255,255,.25)}
.lg-light .lg-toolbar .lg-divider{background:rgba(0,0,0,.15)}
.lg-dock{display:flex;align-items:flex-end;gap:10px;padding:10px 12px;border-radius:26px;position:relative}
.lg-app{width:52px;height:52px;border-radius:14px;border:0;cursor:pointer;display:grid;place-items:center;transform-origin:bottom center;color:#fff;
  box-shadow:0 6px 14px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.4)}
.lg-app svg{width:26px;height:26px}
.lg-reel{position:relative;display:flex;gap:4px;padding:8px 10px;border-radius:24px;height:220px;mask-image:linear-gradient(transparent,#000 22%,#000 78%,transparent)}
.lg-reel ol{list-style:none;margin:0;padding:88px 0;height:100%;overflow-y:scroll;scroll-snap-type:y mandatory;scrollbar-width:none;outline:none}
.lg-reel ol::-webkit-scrollbar{display:none}
.lg-reel li{height:44px;display:grid;place-items:center;scroll-snap-align:center;padding:0 14px;font-size:20px;font-weight:600;color:var(--lg-fg2);text-shadow:var(--lg-shadow);font-variant-numeric:tabular-nums;cursor:pointer;transform-origin:center}
.lg-reel li[aria-selected=true]{color:var(--lg-fg)}
.lg-reel-band{position:absolute;left:6px;right:6px;top:50%;height:46px;margin-top:-23px;border-radius:14px;pointer-events:none}
@media (prefers-reduced-motion:reduce){.lg-ui *{transition-duration:0s!important;animation-duration:0s!important}}
`;

let svgDefs;
function ensureGlobals() {
  if (typeof document === "undefined") return;
  if (!document.getElementById("lg-style")) {
    const s = document.createElement("style");
    s.id = "lg-style";
    s.textContent = STYLE;
    document.head.prepend(s);
  }
  if (!svgDefs) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.position = "absolute";
    svg.innerHTML = `<defs><filter id="lg-goo" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="10" result="b"/>
      <feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"/>
    </filter></defs>`;
    document.body.appendChild(svg);
    svgDefs = svg.firstChild;
  }
}

/* ------------------------------------------------------------------ *
 * Backends
 * ------------------------------------------------------------------ */

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

/** Tier 3: raw WebGL2, one full-screen triangle. */
class WebGL2Backend {
  constructor(stage) {
    this.stage = stage;
    const canvas = (this.canvas = document.createElement("canvas"));
    canvas.className = "lg-gl";
    canvas.setAttribute("aria-hidden", "true");
    const gl = (this.gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: false }));
    if (!gl) throw new Error("WebGL2 unavailable");
    const prog = (this.prog = gl.createProgram());
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, "#version 300 es\n" + GLASS_VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, "#version 300 es\n" + GLASS_FRAG));
    gl.bindAttribLocation(prog, 0, "position");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.u = {};
    for (const n of ["uBg", "uRes", "uPx", "uCount", "uGroups", "uRect", "uShape", "uTint", "uMat", "uMerge", "uGAlpha", "uLight", "uPtr"])
      this.u[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(this.u.uBg, 0);
  }
  mount(el) { el.appendChild(this.canvas); }
  resize(w, h, dpr) {
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
  }
  background(src) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }
  draw(shapes, light, w, h) {
    const gl = this.gl, u = this.u, P = packUniforms(shapes);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uRes, w, h);
    gl.uniform2f(u.uPx, this.canvas.width, this.canvas.height);
    gl.uniform1i(u.uCount, P.count);
    gl.uniform1i(u.uGroups, P.groups);
    gl.uniform4fv(u.uRect, P.rect);
    gl.uniform4fv(u.uShape, P.shape);
    gl.uniform4fv(u.uTint, P.tint);
    gl.uniform4fv(u.uMat, P.mat);
    gl.uniform1fv(u.uMerge, P.merge);
    gl.uniform1fv(u.uGAlpha, P.galpha);
    gl.uniform3f(u.uLight, light.rim, light.shadow, light.edge);
    const q = light.ptr || [-1e4, -1e4, 0, 0];
    gl.uniform4f(u.uPtr, q[0], q[1], q[2], q[3]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  destroy() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }
}

/** Tier 3 via Three.js: the same shader on a RawShaderMaterial plane. */
class ThreeBackend {
  constructor(stage, THREE) {
    if (!THREE) throw new Error('renderer "three" needs { THREE } in the stage options');
    this.THREE = THREE;
    const canvas = (this.canvas = document.createElement("canvas"));
    canvas.className = "lg-gl";
    canvas.setAttribute("aria-hidden", "true");
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.texture = new THREE.CanvasTexture(stage.bgCanvas);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    const z4 = () => new Float32Array(MAX_SHAPES * 4);
    this.uniforms = {
      uBg: { value: this.texture }, uRes: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() },
      uCount: { value: 0 }, uGroups: { value: 0 }, uRect: { value: z4() }, uShape: { value: z4() },
      uTint: { value: z4() }, uMat: { value: z4() }, uMerge: { value: new Float32Array(MAX_SHAPES) }, uGAlpha: { value: new Float32Array(MAX_SHAPES) },
      uLight: { value: new THREE.Vector3() }, uPtr: { value: new THREE.Vector4(-1e4, -1e4, 0, 0) },
    };
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG,
      uniforms: this.uniforms, depthTest: false, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  mount(el) { el.appendChild(this.canvas); }
  resize(w, h, dpr) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
  }
  background() { this.texture.needsUpdate = true; }
  draw(shapes, light, w, h) {
    const U = this.uniforms, P = packUniforms(shapes);
    const size = this.renderer.getDrawingBufferSize(new this.THREE.Vector2());
    U.uRes.value.set(w, h);
    U.uPx.value.copy(size);
    U.uCount.value = P.count;
    U.uGroups.value = P.groups;
    U.uRect.value = P.rect; U.uShape.value = P.shape; U.uTint.value = P.tint; U.uMat.value = P.mat;
    U.uMerge.value = P.merge;
    U.uGAlpha.value = P.galpha;
    U.uLight.value.set(light.rim, light.shadow, light.edge);
    const q = light.ptr || [-1e4, -1e4, 0, 0];
    U.uPtr.value.set(q[0], q[1], q[2], q[3]);
    this.renderer.render(this.scene, this.camera);
  }
  destroy() {
    this.material.dispose(); this.mesh.geometry.dispose(); this.texture.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }
}

/** Tier 1 (+ Tier 2 in Chromium): DOM elements with backdrop-filter. */
class CssBackend {
  constructor(stage) {
    this.stage = stage;
    this.layer = document.createElement("div");
    this.layer.className = "lg-css";
    this.layer.setAttribute("aria-hidden", "true");
    this.pool = [];
    this.goo = new Map();
    this.svgRefraction = stage.opts.svgRefraction === "auto" ? supportsSvgBackdrop() : !!stage.opts.svgRefraction;
  }
  mount(el) { el.appendChild(this.layer); }
  resize() {}
  background() {}
  draw(list) {
    const { shapes, groups } = normalizeShapes(list);
    let used = 0;
    const usedGoo = new Set();
    for (const s of shapes) {
      const merged = groups[s._g].merge > 0;
      let parent = this.layer;
      if (merged) {
        if (!this.goo.has(s._g)) {
          const g = document.createElement("div");
          g.className = "lg-goo";
          this.goo.set(s._g, g);
        }
        parent = this.goo.get(s._g);
        // Clear glass reads as a pale film; tinted glass keeps most of its colour.
        if (!usedGoo.has(s._g)) parent.style.opacity = s.tint ? Math.min(0.9, 0.35 + (s.tintAmount ?? 0.5)) : 0.3;
        usedGoo.add(s._g);
        if (parent.parentNode !== this.layer) this.layer.appendChild(parent);
      }
      let el = this.pool[used];
      if (!el) {
        el = this.pool[used] = document.createElement("div");
        el.className = "lg-glass";
      }
      if (el.parentNode !== parent) parent.appendChild(el);
      used++;
      const w = Math.max(0, s.w), h = Math.max(0, s.h);
      const r = Math.min(s.radius, w / 2, h / 2);
      el.style.width = w + "px";
      el.style.height = h + "px";
      el.style.transform = `translate(${s.x - w / 2}px, ${s.y - h / 2}px)`;
      el.style.borderRadius = r + "px";
      el.style.opacity = s.alpha ?? 1;
      const c = parseColor(s.tint).map((v) => Math.round(v * 255)).join(",");
      if (merged) {
        el.style.background = s.tint ? `rgb(${c})` : "rgba(255,255,255,.9)";
        el.style.backdropFilter = el.style.webkitBackdropFilter = "";
      } else {
        const a = s.tint ? Math.min(0.85, s.tintAmount * 0.95) : 0;
        el.style.background = a
          ? `linear-gradient(rgba(${c},${a}),rgba(${c},${a})),rgba(255,255,255,.08)`
          : "rgba(255,255,255,.12)";
        const blur = `blur(${Math.max(2, s.frost * 2).toFixed(1)}px) saturate(180%)`;
        const ref = this.svgRefraction && s.refraction > 0 ? refractionFilter(w, h, r, s.refraction) + " " : "";
        el.style.backdropFilter = el.style.webkitBackdropFilter = ref + blur;
      }
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].remove();
    for (const [k, g] of this.goo) if (!usedGoo.has(k)) g.remove();
  }
  destroy() { this.layer.remove(); }
}

function supportsSvgBackdrop() {
  const brands = navigator.userAgentData?.brands || [];
  return brands.some((b) => /Chrom/i.test(b.brand)) && CSS.supports("backdrop-filter", "url(#x)");
}

/* Tier 2: an SVG displacement map generated for each (quantised) size. */
const refractionCache = new Map();
function refractionFilter(w, h, r, strength) {
  const q = (v) => Math.max(4, Math.round(v / 4) * 4);
  const W = q(w), H = q(h), R = Math.min(Math.round(r), W / 2, H / 2), S = Math.round(strength * 2);
  const id = `lg-rf-${W}-${H}-${R}-${S}`;
  if (!refractionCache.has(id)) {
    if (refractionCache.size > 48) {
      const [oldId] = refractionCache.keys();
      document.getElementById(oldId)?.remove();
      refractionCache.delete(oldId);
    }
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const img = ctx.createImageData(W, H);
    const rim = Math.max(4, Math.min(22, Math.min(W, H) * 0.35));
    const bx = W / 2 - R, by = H / 2 - R;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const px = x + 0.5 - W / 2, py = y + 0.5 - H / 2;
        const qx = Math.abs(px) - bx, qy = Math.abs(py) - by;
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        const outside = Math.hypot(ox, oy);
        const d = Math.min(Math.max(qx, qy), 0) + outside - R;
        let nx, ny;
        if (outside > 0) { nx = ox / outside; ny = oy / outside; }
        else if (qx > qy) { nx = 1; ny = 0; } else { nx = 0; ny = 1; }
        nx *= Math.sign(px) || 1; ny *= Math.sign(py) || 1;
        const e = Math.min(1, Math.max(0, 1 + d / rim));
        const b = Math.pow(e, 2.6);
        const i = (y * W + x) * 4;
        img.data[i] = 128 - nx * b * 127;
        img.data[i + 1] = 128 - ny * b * 127;
        img.data[i + 2] = 128;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const f = document.createElementNS("http://www.w3.org/2000/svg", "filter");
    f.id = id;
    f.setAttribute("color-interpolation-filters", "sRGB");
    f.setAttribute("filterUnits", "userSpaceOnUse");
    f.setAttribute("primitiveUnits", "userSpaceOnUse");
    for (const [k, v] of [["x", 0], ["y", 0], ["width", W], ["height", H]]) f.setAttribute(k, v);
    f.innerHTML = `<feImage href="${cv.toDataURL()}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none" result="map"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${S}" xChannelSelector="R" yChannelSelector="G"/>`;
    svgDefs.appendChild(f);
    refractionCache.set(id, true);
  }
  return `url(#${id})`;
}

/* ------------------------------------------------------------------ *
 * Stage: owns the background, the renderer, the loop and components.
 * ------------------------------------------------------------------ */

let webgl2Support;
export function supportsWebGL2() {
  if (webgl2Support === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl2Support = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl2Support = false;
    }
  }
  return webgl2Support;
}

export function createStage(el, opts) {
  return new GlassStage(el, opts);
}

export class GlassStage {
  /**
   * @param {HTMLElement} el
   * @param {{renderer?: 'webgl2'|'three'|'css', THREE?: any, background?: string|HTMLImageElement|HTMLCanvasElement|HTMLVideoElement|((ctx:CanvasRenderingContext2D,w:number,h:number)=>void),
   *   light?: {rim?:number, shadow?:number, edge?:number}, maxDpr?: number, svgRefraction?: boolean|'auto'}} opts
   */
  constructor(el, opts = {}) {
    ensureGlobals();
    this.el = el;
    this.opts = { renderer: "webgl2", maxDpr: 2, svgRefraction: "auto", ...opts };
    this.light = { rim: 1, shadow: 0.16, edge: 18, ...(opts.light || {}) };
    this.components = new Set();
    this.visible = true;
    el.classList.add("lg-stage");

    this.bgCanvas = document.createElement("canvas");
    this.bgCanvas.className = "lg-bg";
    this.bgCanvas.setAttribute("aria-hidden", "true");
    el.appendChild(this.bgCanvas);

    let r = this.opts.renderer;
    if (r !== "css" && !supportsWebGL2()) r = "css";
    try {
      this.backend = r === "three" ? new ThreeBackend(this, this.opts.THREE) : r === "webgl2" ? new WebGL2Backend(this) : new CssBackend(this);
    } catch (err) {
      console.warn("[liquid-glass] falling back to CSS:", err);
      r = "css";
      this.backend = new CssBackend(this);
    }
    this.renderer = r;
    this.backend.mount(el);

    this.ui = document.createElement("div");
    this.ui.className = "lg-ui";
    el.appendChild(this.ui);
    if (this.opts.tone === "light") el.classList.add("lg-light");

    // Anything that can move the DOM wakes the loop; it sleeps again once nothing moves.
    const wake = () => this.wake();
    for (const ev of ["pointerdown", "pointerup", "pointermove", "pointerover", "pointerout", "click", "input", "change",
      "focusin", "focusout", "keydown", "scroll", "wheel", "transitionrun", "animationstart"])
      this.ui.addEventListener(ev, wake, { capture: true, passive: true });
    // The pointer's light: it follows the pointer over the stage and a press flares it.
    this._ptr = { x: -1e4, y: -1e4, light: new Spring(0, [10, 1]), press: new Spring(0, [26, 0.6]) };
    const strength = () => (this.el.classList.contains("lg-light") ? 0.3 : 0.16);
    const at = (e) => { const r = this.el.getBoundingClientRect(); this._ptr.x = e.clientX - r.left; this._ptr.y = e.clientY - r.top; };
    this.el.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { at(e); this._ptr.light.to(strength()); } wake(); }, { passive: true });
    this.el.addEventListener("pointerleave", () => { this._ptr.light.to(0); wake(); }, { passive: true });
    this.el.addEventListener("pointerdown", (e) => { at(e); this._ptr.press.to(1, [26, 0.6]); clearTimeout(this._pt); this._pt = setTimeout(() => { this._ptr.press.to(0, [9, 1]); wake(); }, 200); wake(); }, { passive: true });
    this._mo = new MutationObserver(wake);
    this._mo.observe(this.ui, { subtree: true, childList: true, attributes: true, characterData: true });

    this._frame = this._frame.bind(this);
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(el);
    this._io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.wake();
    });
    this._io.observe(el);
    this.setBackground(this.opts.background ?? "#20242c");
    this.resize();
  }

  setBackground(src) {
    this._bgSrc = src;
    if (typeof src === "string" && !/^(#|rgb|hsl|[a-z]+$)/i.test(src)) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => this._bgSrc === src && ((this._bgImg = img), this.paintBackground());
      img.src = src;
      this._bgImg = null;
    } else this._bgImg = null;
    this.paintBackground();
  }

  paintBackground() {
    const w = this.width, h = this.height;
    if (!w || !h) return;
    const dpr = this.dpr, cv = this.bgCanvas, src = this._bgSrc;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const media = this._bgImg || (src instanceof HTMLElement ? src : null);
    if (typeof src === "function") src(ctx, w, h);
    else if (media) {
      const mw = media.videoWidth || media.naturalWidth || media.width, mh = media.videoHeight || media.naturalHeight || media.height;
      const s = Math.max(w / mw, h / mh);
      ctx.drawImage(media, (w - mw * s) / 2, (h - mh * s) / 2, mw * s, mh * s);
    } else {
      ctx.fillStyle = typeof src === "string" ? src : "#20242c";
      ctx.fillRect(0, 0, w, h);
    }
    this.backend.background(cv);
    this.wake();
  }

  /** Re-rasterise the background (e.g. each frame for a video). */
  refreshBackground() { this.paintBackground(); }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const dpr = Math.min(this.opts.maxDpr, window.devicePixelRatio || 1);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w; this.height = h; this.dpr = dpr;
    this.backend.resize(w, h, dpr);
    this.paintBackground();
    this.wake();
  }

  setTone(tone) { this.el.classList.toggle("lg-light", tone === "light"); this.wake(); }

  setLight(light) { Object.assign(this.light, light); this.wake(); }

  add(c) { this.components.add(c); this.wake(); return c; }
  remove(c) { this.components.delete(c); this.wake(); }

  /** Starts the loop; it stops by itself when every spring is at rest. */
  wake() {
    if (this._raf || !this.visible || this._dead) return;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }

  _frame(now) {
    const dt = Math.min(1 / 30, Math.max(0, (now - this._last) / 1000));
    this._last = now;
    let active = false;
    const shapes = [];
    for (const c of this.components) if (c.update(dt)) active = true;
    for (const c of this.components) shapes.push(...c.shapes());
    const P = this._ptr;
    P.light.step(dt); P.press.step(dt);
    if (!P.light.idle || !P.press.idle) active = true;
    this.light.ptr = [P.x, P.y, Math.max(0, P.light.x), Math.max(0, P.press.x)];
    this.backend.draw(shapes, this.light, this.width, this.height);
    this._raf = active && this.visible ? requestAnimationFrame(this._frame) : 0;
  }

  destroy() {
    this._dead = true;
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    this._io.disconnect();
    this._mo.disconnect();
    for (const c of this.components) c.destroy?.();
    this.backend.destroy();
    this.bgCanvas.remove();
    this.ui.remove();
    this.el.classList.remove("lg-stage");
  }
}

/* ------------------------------------------------------------------ *
 * Components. Each one lays out real DOM (for text, focus and events)
 * and hands the renderer glass shapes that follow that DOM.
 * ------------------------------------------------------------------ */

const ICONS = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M6 13v6h12v-6"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M14 5h-4M14 19h-4M14 5l-4 14"/>',
  underline: '<path d="M7 5v6a5 5 0 0 0 10 0V5M6 20h12"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M20 16l-5-5-8 8"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7l8 6 8-6"/>',
  music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
};
export function icon(name, size = 20, stroke = 2) {
  const body = ICONS[name] || name;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c);
  return el;
}

/** Visual rect of an element relative to the stage, CSS transforms included. */
export function visualRect(el, stage) {
  const s = stage.el.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const k = s.width ? stage.width / s.width : 1;
  return { x: (r.left - s.left) * k, y: (r.top - s.top) * k, w: r.width * k, h: r.height * k, k };
}

/** Glass that follows an element's on-screen box, radius and opacity every frame. */
class Follow {
  constructor(stage, el, mat = {}) {
    this.stage = stage; this.el = el; this.mat = mat; this.key = ""; this.still = 0; this.shape = null;
  }
  update() {
    const el = this.el;
    if (!el.isConnected) { this.shape = null; return false; }
    const r = visualRect(el, this.stage);
    let alpha = this.mat.alpha ?? 1;
    for (let n = el, i = 0; n && n !== this.stage.ui && i < 4; n = n.parentElement, i++) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") { alpha = 0; break; }
      alpha *= +cs.opacity;
    }
    const cs = getComputedStyle(el);
    const scale = el.offsetWidth ? r.w / r.k / el.offsetWidth : 1;
    const radius = (this.mat.radius ?? (parseFloat(cs.borderTopLeftRadius) || 0)) * Math.min(scale, el.offsetHeight ? r.h / r.k / el.offsetHeight : 1);
    const pad = this.mat.inset || 0;
    this.shape = { ...this.mat, radius: Math.max(0, radius - pad), alpha,
      x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w - pad * 2, h: r.h - pad * 2 };
    const key = [r.x, r.y, r.w, r.h, alpha, radius].map((v) => v.toFixed(2)).join();
    if (key !== this.key) { this.key = key; this.still = 0; } else this.still++;
    return this.still < 8;
  }
  shapes() { return this.shape ? [this.shape] : []; }
}

/** Spring scale on hover and press, plus an optional rubber-band pull. */
class Wobble {
  constructor(stage, el, o = {}) {
    this.stage = stage; this.el = el; this.o = o;
    this.sx = new Spring(1, SPRINGS.hoverWidth); this.sy = new Spring(1, SPRINGS.hoverHeight);
    this.dx = new Spring(0, SPRINGS.drag); this.dy = new Spring(0, SPRINGS.drag);
    const hov = o.hover ?? [1.06, 1.04], prs = o.press ?? [0.93, 0.93];
    let hover = false, down = null;
    const set = () => {
      if (down) { this.sx.to(prs[0], SPRINGS.press); this.sy.to(prs[1], SPRINGS.press); }
      else if (hover) { this.sx.to(hov[0], SPRINGS.hoverWidth); this.sy.to(hov[1], SPRINGS.hoverHeight); }
      else { this.sx.to(1, SPRINGS.hoverWidth); this.sy.to(1, SPRINGS.hoverHeight); }
      stage.wake();
    };
    el.addEventListener("pointerenter", () => { hover = true; set(); });
    el.addEventListener("pointerleave", () => { hover = false; if (!down) set(); });
    el.addEventListener("pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY, id: e.pointerId };
      if (o.pull) try { el.setPointerCapture(e.pointerId); } catch {}
      set();
    });
    el.addEventListener("pointermove", (e) => {
      if (!down || !o.pull) return;
      const rub = (d) => Math.sign(d) * Math.min(26, Math.abs(d) * 0.35);
      this.dx.to(rub(e.clientX - down.x)); this.dy.to(rub(e.clientY - down.y));
      stage.wake();
    });
    const up = () => { if (!down) return; down = null; this.dx.to(0); this.dy.to(0); set(); };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { down = {}; set(); } });
    el.addEventListener("keyup", () => up());
    el.addEventListener("blur", () => up());
  }
  update(dt) {
    for (const s of [this.sx, this.sy, this.dx, this.dy]) s.step(dt);
    const st = Math.min(0.12, Math.abs(this.dx.x) / 160), sv = Math.min(0.12, Math.abs(this.dy.x) / 160);
    const sx = this.sx.x * (1 + st - sv * 0.5), sy = this.sy.x * (1 + sv - st * 0.5);
    this.el.style.transform = `translate(${this.dx.x.toFixed(2)}px,${this.dy.x.toFixed(2)}px) scale(${sx.toFixed(4)},${sy.toFixed(4)})`;
    return !allIdle(this.sx, this.sy, this.dx, this.dy);
  }
}

class Component {
  constructor(stage, opts, root) {
    this.stage = stage;
    this.o = opts;
    this.root = root;
    this.parts = [];
    if (opts.className) root.className += " " + opts.className;
    if (!root.isConnected) (opts.parent || stage.ui).appendChild(root);
    stage.add(this);
  }
  rect(el = this.root) { return layoutRect(el, this.stage.ui); }
  set(opts) { Object.assign(this.o, opts); for (const p of this.parts) if (p instanceof Follow && p.own) Object.assign(p.mat, material(this.o)); this.stage.wake(); }
  part(p) { this.parts.push(p); return p; }
  glass(el, mat = {}, own = false) { const f = this.part(new Follow(this.stage, el, mat)); f.own = own; return f; }
  wobble(el, o) { return this.part(new Wobble(this.stage, el, o)); }
  update(dt) { let a = false; for (const p of this.parts) if (p.update(dt)) a = true; return this.tick ? this.tick(dt) || a : a; }
  shapes() { return this.parts.flatMap((p) => (p.shapes ? p.shapes() : [])); }
  destroy() { if (!this.o.keepRoot) this.root.remove(); this.stage.remove(this); }
}

const allIdle = (...s) => s.every((x) => x.idle);
const tintText = (o) => (o.tint && (o.tintAmount ?? 0.5) >= 0.45 ? " lg-on-tint" : "");

/** Glass on any element you already have. It follows the element's box, radius and opacity. */
export class GlassSurface extends Component {
  constructor(stage, el, o = {}) {
    super(stage, { ...o, keepRoot: true }, el);
    this.glass(el, material(o, { group: o.group, merge: o.merge, inset: o.inset }), true);
    if (o.wobble) this.wobble(el, o.wobble === true ? {} : o.wobble);
  }
}

/** A pill button. Swells on hover, squashes on press; hold and drag to pull it. */
export class GlassButton extends Component {
  constructor(stage, o = {}) {
    const size = o.size ?? "md";
    const el = h("button", { type: "button", class: `lg-btn lg-${size}${o.icon && !o.label && !o.html ? " lg-icon" : ""}${tintText(o)}`,
      "aria-label": o.ariaLabel });
    const ic = o.icon ? icon(o.icon, size === "sm" ? 16 : size === "xl" ? 26 : 20) : "";
    el.innerHTML = o.html ?? (o.iconPosition === "start" ? ic + esc(o.label ?? "") : esc(o.label ?? "") + ic);
    super(stage, o, el);
    this.wobble(el, { pull: o.pull ?? true });
    this.glass(el, material(o, { group: o.group, merge: o.merge }), true);
    el.addEventListener("click", (e) => o.onClick?.(e));
  }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** A round button with only an icon. Give it an ariaLabel. */
export class GlassIconButton extends GlassButton {
  constructor(stage, o = {}) { super(stage, { icon: "heart", ...o, label: undefined }); }
}

/** A button that runs async work: it shrinks to a spinner, then shows done or failed. */
export class GlassActionButton extends Component {
  constructor(stage, o = {}) {
    const el = h("button", { type: "button", class: `lg-btn lg-action lg-${o.size ?? "md"}${tintText(o)}` });
    super(stage, o, el);
    this.wobble(el, { pull: false });
    this.mat = this.glass(el, material(o), true);
    const idle = () => `<span class="lg-swap">${esc(o.label ?? "Send")}${icon(o.icon ?? "arrow", 18)}</span>`;
    el.innerHTML = idle();
    const fit = () => { el.style.width = ""; const w = el.offsetWidth; el.style.width = w + "px"; return w; };
    requestAnimationFrame(fit);
    let busy = false;
    el.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      el.setAttribute("aria-busy", "true");
      const h0 = el.offsetHeight;
      el.style.width = h0 + "px"; el.style.paddingLeft = el.style.paddingRight = "0";
      el.innerHTML = `<span class="lg-swap"><span class="lg-spin"></span></span>`;
      let ok = true;
      try { await (o.onAction ? o.onAction() : new Promise((r) => setTimeout(r, 1200))); } catch { ok = false; }
      el.innerHTML = `<span class="lg-swap">${icon(ok ? "check" : "close", 18, 2.6)}${esc(ok ? o.doneLabel ?? "Sent" : o.failLabel ?? "Failed")}</span>`;
      el.style.paddingLeft = el.style.paddingRight = "";
      el.style.width = "auto"; const w = el.offsetWidth; el.style.width = h0 + "px"; el.offsetWidth; el.style.width = w + "px";
      this.mat.mat.tint = ok ? "#30d158" : "#ff453a"; this.mat.mat.tintAmount = 0.75;
      el.classList.add("lg-on-tint");
      el.removeAttribute("aria-busy");
      stage.wake();
      setTimeout(() => {
        el.innerHTML = idle();
        Object.assign(this.mat.mat, material(o));
        if (!o.tint) { delete this.mat.mat.tint; this.mat.mat.tintAmount = 0; el.classList.remove("lg-on-tint"); }
        el.style.width = "auto"; const w2 = el.offsetWidth; el.style.width = w + "px"; el.offsetWidth; el.style.width = w2 + "px";
        busy = false;
        stage.wake();
      }, o.resetAfter ?? 1800);
    });
  }
}

/** Buttons that sit 10px apart and melt into one body when you pull one into its neighbour. */
export class GlassButtonGroup extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-row", role: "group", "aria-label": o.label });
    super(stage, o, el);
    const group = "bg" + Math.random().toString(36).slice(2, 7);
    this.buttons = (o.items || [{ label: "Back", icon: "back", iconPosition: "start" }, { label: "Next", icon: "arrow" }]).map((it) =>
      new GlassButton(stage, { ...material(o), ...it, parent: el, group, merge: o.merge ?? 16 }));
  }
}

/** A floating toolbar: icon tools, a divider and a primary action, with a lens that follows the pointer. */
export class GlassToolbar extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-toolbar", role: "toolbar", "aria-label": o.label ?? "Formatting" });
    super(stage, o, el);
    this.glass(el, material(o, { refraction: 14, frost: 4, group: "bar" }), true);
    const tools = o.tools ?? ["bold", "italic", "underline", "|", "link", "image"];
    this.btns = [];
    for (const t of tools) {
      if (t === "|") { el.append(h("span", { class: "lg-divider", "aria-hidden": "true" })); continue; }
      const name = typeof t === "string" ? t : t.icon;
      const b = h("button", { type: "button", class: "lg-tool", "aria-label": typeof t === "string" ? t : t.label, "aria-pressed": "false", html: icon(name, 20) });
      b.addEventListener("click", () => { if (o.toggle !== false) b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); o.onTool?.(name); });
      el.append(b);
      this.btns.push(b);
    }
    if (o.primary !== false) {
      const p = h("button", { type: "button", class: "lg-btn lg-sm lg-on-tint", style: "margin-left:6px;height:42px", text: o.primary ?? "Publish" });
      el.append(p);
      this.wobble(p, {});
      this.glass(p, { tint: o.primaryTint ?? "#0a84ff", tintAmount: 0.8, refraction: 10, group: "primary" });
    }
    this.lx = new Spring(0, SPRINGS.lens); this.lw = new Spring(0, SPRINGS.lens); this.la = new Spring(0, SPRINGS.press);
    this.hot = null;
    for (const b of this.btns) {
      b.addEventListener("pointerenter", () => { this.hot = b; stage.wake(); });
      b.addEventListener("focus", () => { this.hot = b; stage.wake(); });
    }
    el.addEventListener("pointerleave", () => { this.hot = null; stage.wake(); });
    el.addEventListener("focusout", () => { this.hot = null; stage.wake(); });
  }
  tick(dt) {
    if (this.hot) {
      const r = visualRect(this.hot, this.stage);
      if (this.la.x < 0.05) { this.lx.snap(r.x + r.w / 2); this.lw.snap(r.w); }
      this.lx.to(r.x + r.w / 2); this.lw.to(r.w); this.la.to(1);
      this._y = r.y + r.h / 2; this._h = r.h;
    } else this.la.to(0);
    [this.lx, this.lw, this.la].forEach((s) => s.step(dt));
    return !allIdle(this.lx, this.lw, this.la);
  }
  shapes() {
    const out = super.shapes();
    const a = Math.max(0, Math.min(1, this.la.x));
    if (a > 0.01 && this._h) out.splice(1, 0, { refraction: 22, frost: 0.5, chroma: 3, magnify: 0.14, alpha: a, group: "lens",
      x: this.lx.x, y: this._y, w: this.lw.x + Math.abs(this.lx.v) * 0.03, h: this._h * (0.9 + 0.1 * a) });
    return out;
  }
}

/** A dock of app tiles on a glass shelf. Tiles swell toward the pointer; the name floats above in glass. */
export class GlassDock extends Component {
  constructor(stage, o = {}) {
    const el = h("nav", { class: "lg-dock", "aria-label": o.label ?? "Apps" });
    super(stage, o, el);
    this.shelf = this.glass(el, material(o, { refraction: 18, frost: 5, group: "shelf" }), true);
    const apps = o.apps ?? [
      ["Home", "home", "#ff9f0a,#ff375f"], ["Mail", "mail", "#64d2ff,#0a84ff"], ["Music", "music", "#ff2d55,#bf5af2"],
      ["Camera", "camera", "#8e8e93,#3a3a3c"], ["Maps", "map", "#30d158,#00c7be"], ["Messages", "chat", "#34c759,#30d158"], ["Settings", "gear", "#98989d,#48484a"],
    ];
    this.tip = h("div", { class: "lg-tip", role: "tooltip" });
    this.tipGlass = this.glass(this.tip, { refraction: 12, frost: 4, group: "tip" });
    this.tiles = apps.map(([name, ic, cols]) => {
      const [c1, c2] = cols.split(",");
      const b = h("button", { type: "button", class: "lg-app", "aria-label": name, style: `background:linear-gradient(160deg,${c1},${c2})`, html: icon(ic, 26) });
      b.addEventListener("click", () => o.onOpen?.(name));
      b.addEventListener("focus", () => this.hover(b, name));
      b.addEventListener("blur", () => this.hover(null));
      el.append(b);
      return { b, name, s: new Spring(1, SPRINGS.hoverWidth) };
    });
    stage.ui.append(this.tip);
    this.px = null;
    el.addEventListener("pointermove", (e) => { this.px = e.clientX; const t = this.tiles.find((t) => { const r = t.b.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right; }); this.hover(t?.b, t?.name); stage.wake(); });
    el.addEventListener("pointerleave", () => { this.px = null; this.hover(null); stage.wake(); });
  }
  hover(b, name) {
    if (!b) { this.tip.classList.remove("lg-show"); return; }
    this.tip.textContent = name;
    const r = visualRect(b, this.stage), sr = this.stage;
    this.tip.style.left = r.x + r.w / 2 - this.tip.offsetWidth / 2 + "px";
    this.tip.style.top = r.y - 44 - 20 + "px";
    this.tip.classList.add("lg-show");
    sr.wake();
  }
  tick(dt) {
    let a = false;
    for (const t of this.tiles) {
      let target = 1;
      if (this.px != null) {
        const r = t.b.getBoundingClientRect();
        const d = Math.abs(this.px - (r.left + r.width / 2)) / (r.width / (t.s.x || 1));
        target = 1 + 0.55 * Math.max(0, 1 - d / 2.6) ** 2;
      }
      t.s.to(target); t.s.step(dt);
      t.b.style.transform = `scale(${t.s.x.toFixed(4)})`;
      t.b.style.margin = `0 ${((t.s.x - 1) * 18).toFixed(2)}px`;
      if (!t.s.idle) a = true;
    }
    return a;
  }
  destroy() { this.tip.remove(); super.destroy(); }
}

/** Segmented tabs with a lens that travels, stretches and lifts. */
export class GlassTabs extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("div");
    el.className = "lg-tabs";
    el.setAttribute("role", "tablist");
    if (o.label) el.setAttribute("aria-label", o.label);
    super(stage, o, el);
    this.items = (o.items || ["One", "Two", "Three"]).map((label, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lg-tab";
      b.setAttribute("role", "tab");
      b.textContent = label;
      b.addEventListener("click", () => this.select(i));
      b.addEventListener("keydown", (e) => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (d) { e.preventDefault(); const n = (this.index + d + this.items.length) % this.items.length; this.select(n); this.items[n].focus(); }
      });
      el.appendChild(b);
      return b;
    });
    this.lx = new Spring(0, SPRINGS.lens);
    this.lw = new Spring(0, SPRINGS.lens);
    this.lift = new Spring(0, SPRINGS.press);
    this.index = -1;
    this._init = false;
    this.select(o.value ?? 0, true);
  }
  select(i, silent) {
    if (i === this.index) return;
    this.index = i;
    this.items.forEach((b, j) => {
      b.setAttribute("aria-selected", j === i);
      b.tabIndex = j === i ? 0 : -1;
    });
    this.lift.v += 6;
    if (!silent) this.o.onChange?.(i, this.items[i].textContent);
    this.stage.wake();
  }
  tick(dt) {
    const r = visualRect(this.items[this.index], this.stage);
    if (!this._init && r.w) { this.lx.snap(r.x + r.w / 2); this.lw.snap(r.w); this._init = true; }
    this.lx.to(r.x + r.w / 2); this.lw.to(r.w);
    this.lift.to(0);
    this.lx.step(dt); this.lw.step(dt); this.lift.step(dt);
    this._r = r;
    return !allIdle(this.lx, this.lw, this.lift);
  }
  shapes() {
    const t = visualRect(this.root, this.stage), r = this._r || visualRect(this.items[this.index], this.stage);
    const speed = Math.abs(this.lx.v);
    const moving = Math.min(1, speed / 600);
    const lift = Math.max(0, this.lift.x) * 1.2 + moving * 10;
    return [
      { ...material(this.o, { refraction: this.o.trackRefraction ?? 12, frost: this.o.trackFrost ?? 4 }),
        x: t.x + t.w / 2, y: t.y + t.h / 2, w: t.w, h: t.h, group: "track" },
      { refraction: 26, frost: 1, chroma: 3, magnify: 0.14, tint: this.o.lensTint ?? null,
        tintAmount: this.o.lensTint ? 0.35 : 0,
        x: this.lx.x, y: r.y + r.h / 2, w: this.lw.x + speed * 0.04 + lift, h: r.h + lift * 0.9, group: "lens" },
    ];
  }
}

/** A draggable card that wobbles to where you drop it. */
export class GlassCard extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("div");
    el.className = "lg-card";
    el.tabIndex = 0;
    if (o.html) el.innerHTML = o.html;
    if (o.width) el.style.width = o.width + "px";
    super(stage, o, el);
    this.dx = new Spring(0, SPRINGS.drag);
    this.dy = new Spring(0, SPRINGS.drag);
    this.s = new Spring(1, SPRINGS.press);
    if (o.draggable !== false) {
      let start = null;
      el.addEventListener("pointerdown", (e) => {
        el.setPointerCapture(e.pointerId);
        start = { x: e.clientX - this.dx.t, y: e.clientY - this.dy.t };
        el.classList.add("dragging");
        this.s.to(1.035);
        stage.wake();
      });
      el.addEventListener("pointermove", (e) => {
        if (!start) return;
        const r = this.rect(), W = stage.width, H = stage.height;
        const tx = Math.max(-r.x + 8, Math.min(W - r.x - r.w - 8, e.clientX - start.x));
        const ty = Math.max(-r.y + 8, Math.min(H - r.y - r.h - 8, e.clientY - start.y));
        this.dx.to(tx); this.dy.to(ty);
        stage.wake();
      });
      const end = () => { start = null; el.classList.remove("dragging"); this.s.to(1); stage.wake(); };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      el.addEventListener("keydown", (e) => {
        const k = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
        if (k) { e.preventDefault(); this.dx.to(this.dx.t + k[0]); this.dy.to(this.dy.t + k[1]); stage.wake(); }
      });
    }
  }
  tick(dt) {
    this.dx.step(dt); this.dy.step(dt); this.s.step(dt);
    this.root.style.transform = `translate(${this.dx.x.toFixed(2)}px,${this.dy.x.toFixed(2)}px) scale(${this.s.x.toFixed(4)})`;
    return !allIdle(this.dx, this.dy, this.s);
  }
  shapes() {
    const r = this.rect();
    const vx = this.dx.v, vy = this.dy.v;
    const sx = this.s.x * (1 + Math.min(0.06, Math.abs(vx) / 9000)), sy = this.s.x * (1 + Math.min(0.06, Math.abs(vy) / 9000));
    return [{ radius: 28, refraction: 30, frost: 5, chroma: 1.5, magnify: 0.04, ...material(this.o),
      x: r.x + r.w / 2 + this.dx.x, y: r.y + r.h / 2 + this.dy.x, w: r.w * sx, h: r.h * sy }];
  }
}

/** A slider on a native range input; the thumb turns into a lens while dragged. */
export class GlassSlider extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("div");
    el.className = "lg-slider";
    if (o.width) el.style.width = o.width + "px";
    const input = document.createElement("input");
    input.type = "range";
    input.min = o.min ?? 0; input.max = o.max ?? 100; input.step = o.step ?? 1;
    input.value = o.value ?? 40;
    input.setAttribute("aria-label", o.label ?? "Value");
    el.appendChild(input);
    super(stage, o, el);
    this.input = input;
    const frac = () => (input.value - input.min) / (input.max - input.min);
    this.v = new Spring(frac(), [22, 0.85]);
    this.act = new Spring(0, SPRINGS.press);
    input.addEventListener("input", () => { this.v.to(frac()); o.onInput?.(+input.value); stage.wake(); });
    const on = (a) => () => { this.act.to(a, a ? SPRINGS.press : SPRINGS.hoverHeight); stage.wake(); };
    input.addEventListener("pointerdown", on(1));
    input.addEventListener("pointerup", on(0));
    input.addEventListener("pointercancel", on(0));
    input.addEventListener("blur", on(0));
  }
  tick(dt) {
    this.v.step(dt); this.act.step(dt);
    return !allIdle(this.v, this.act);
  }
  shapes() {
    const r = visualRect(this.root, this.stage), cy = r.y + r.h / 2, a = Math.max(0, this.act.x);
    const tw = 38 + 18 * a, th = 24 + 12 * a, pad = 19;
    const tx = r.x + pad + this.v.x * (r.w - pad * 2);
    const trackH = 8;
    const fillW = tx - r.x;
    return [
      { refraction: 6, frost: 4, chroma: 0, x: r.x + r.w / 2, y: cy, w: r.w, h: trackH, group: "track" },
      { tint: this.o.tint ?? "#0a84ff", tintAmount: 0.85, refraction: 4, frost: 2, chroma: 0,
        x: r.x + fillW / 2, y: cy, w: Math.max(trackH, fillW), h: trackH, group: "fill" },
      { tint: "#ffffff", tintAmount: 0.92 * (1 - a), refraction: 10 + 22 * a, frost: 1, chroma: 3 * a, magnify: 0.18 * a,
        x: tx, y: cy, w: tw, h: th, group: "thumb" },
    ];
  }
}

/** A switch on a native checkbox; the thumb stretches and clears while pressed. */
export class GlassSwitch extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("label");
    el.className = "lg-toggle";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.checked = !!o.checked;
    input.setAttribute("aria-label", o.label ?? "Toggle");
    el.appendChild(input);
    super(stage, o, el);
    this.input = input;
    this.pos = new Spring(+input.checked, SPRINGS.lens);
    this.on = new Spring(+input.checked, SPRINGS.hoverHeight);
    this.act = new Spring(0, SPRINGS.press);
    input.addEventListener("change", () => {
      this.pos.to(+input.checked); this.on.to(+input.checked);
      o.onChange?.(input.checked);
      stage.wake();
    });
    const act = (a) => () => { this.act.to(a); stage.wake(); };
    input.addEventListener("pointerdown", act(1));
    input.addEventListener("pointerup", act(0));
    input.addEventListener("pointerleave", act(0));
  }
  tick(dt) {
    this.pos.step(dt); this.on.step(dt); this.act.step(dt);
    return !allIdle(this.pos, this.on, this.act);
  }
  shapes() {
    const r = visualRect(this.root, this.stage), a = Math.max(0, this.act.x), cy = r.y + r.h / 2;
    const tw = 38 + 16 * a + Math.min(14, Math.abs(this.pos.v) * 4), th = r.h - 4 + 10 * a;
    const travel = r.w - 4 - 38;
    const tx = r.x + 2 + 19 + this.pos.x * travel;
    return [
      { tint: this.o.tint ?? "#30d158", tintAmount: Math.max(0, this.on.x) * 0.85, refraction: 8, frost: 3, chroma: 0,
        x: r.x + r.w / 2, y: cy, w: r.w, h: r.h, group: "track" },
      { tint: "#ffffff", tintAmount: 0.95 * (1 - a), refraction: 10 + 20 * a, frost: 1, chroma: 3 * a, magnify: 0.16 * a,
        x: tx, y: cy, w: tw, h: th, group: "thumb" },
    ];
  }
}
export const GlassToggle = GlassSwitch;

/** A checkbox: the glass box fills with tint and the tick draws itself. */
export class GlassCheckbox extends Component {
  constructor(stage, o = {}) {
    const input = h("input", { type: "checkbox" });
    input.checked = !!o.checked;
    const box = h("span", { class: "lg-box", html: `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>` });
    const el = h("label", { class: "lg-check" }, input, box, o.label ? h("span", { text: o.label }) : null);
    super(stage, o, el);
    input.style.cssText = "position:absolute;inset:0;opacity:0;margin:0;cursor:pointer";
    this.input = input;
    this.on = new Spring(+input.checked, SPRINGS.hoverHeight);
    this.wobble(box, { hover: [1.08, 1.08], press: [0.86, 0.86] });
    this.box = this.glass(box, { refraction: 10, frost: 2, radius: 8 });
    input.addEventListener("change", () => { this.on.to(+input.checked); o.onChange?.(input.checked); stage.wake(); });
  }
  tick(dt) {
    this.on.step(dt);
    Object.assign(this.box.mat, { tint: this.o.tint ?? "#0a84ff", tintAmount: Math.max(0, this.on.x) * 0.85 });
    return !this.on.idle;
  }
}

/** A radio group. A clear lens rolls to the chosen ring. */
export class GlassRadioGroup extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-radio", role: "radiogroup", "aria-label": o.label ?? "Options" });
    super(stage, o, el);
    const name = "r" + Math.random().toString(36).slice(2, 7);
    const opts = o.options ?? [{ label: "Standard", hint: "3 to 5 days" }, { label: "Express", hint: "Tomorrow" }, { label: "Pick up", hint: "Ready in an hour" }];
    this.rings = opts.map((op, i) => {
      const input = h("input", { type: "radio", name, value: op.value ?? op.label });
      const ring = h("span", { class: "lg-ring" });
      const lab = h("label", {}, input, ring, h("span", { html: `${esc(op.label)}${op.hint ? `<small>${esc(op.hint)}</small>` : ""}` }));
      input.addEventListener("change", () => { this.pick(i); o.onChange?.(op.value ?? op.label); });
      el.append(lab);
      this.glass(ring, { refraction: 8, frost: 3, group: "rings" });
      if (i === (o.value ?? 0)) input.checked = true;
      return { input, ring };
    });
    this.ly = new Spring(0, SPRINGS.lens); this.lx = new Spring(0, SPRINGS.lens);
    this.idx = o.value ?? 0; this._init = false;
  }
  pick(i) { this.idx = i; this.stage.wake(); }
  tick(dt) {
    const r = visualRect(this.rings[this.idx].ring, this.stage);
    if (!this._init && r.w) { this.lx.snap(r.x + r.w / 2); this.ly.snap(r.y + r.h / 2); this._init = true; }
    this.lx.to(r.x + r.w / 2); this.ly.to(r.y + r.h / 2); this._s = r.w;
    this.lx.step(dt); this.ly.step(dt);
    return !allIdle(this.lx, this.ly);
  }
  shapes() {
    const out = super.shapes();
    const sp = Math.min(10, Math.abs(this.ly.v) / 40);
    if (this._s) out.push({ tint: this.o.tint ?? "#0a84ff", tintAmount: 0.85, refraction: 18, magnify: 0.1, chroma: 2, frost: 1, group: "dot",
      x: this.lx.x, y: this.ly.x, w: this._s * 0.55, h: this._s * 0.55 + sp });
    return out;
  }
}

/** A stepper: minus, a rolling number, plus. */
export class GlassStepper extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-stepper", role: "group", "aria-label": o.label ?? "Quantity" });
    super(stage, o, el);
    this.glass(el, material(o, { refraction: 14, frost: 4, group: "pill" }), true);
    this.value = o.value ?? 1;
    const min = o.min ?? 0, max = o.max ?? 99, step = o.step ?? 1;
    const out = h("output", { "aria-live": "polite" });
    const span = h("span", { text: this.value });
    out.append(span);
    const mk = (ic, d, lab) => {
      const b = h("button", { type: "button", class: "lg-btn lg-icon", style: "width:40px;height:40px", "aria-label": lab, html: icon(ic, 18, 2.4) });
      b.addEventListener("click", () => {
        const v = Math.max(min, Math.min(max, this.value + d * step));
        if (v === this.value) return;
        this.value = v;
        span.style.transition = "none"; span.style.transform = `translateY(${d * 100}%)`; span.style.opacity = "0";
        span.textContent = v; span.offsetWidth;
        span.style.transition = ""; span.style.transform = ""; span.style.opacity = "";
        o.onChange?.(v);
      });
      this.wobble(b, { hover: [1.1, 1.1], press: [0.85, 0.85] });
      this.glass(b, { refraction: 12, frost: 2, group: "btn" + d });
      return b;
    };
    el.append(mk("minus", -1, "Decrease"), out, mk("plus", 1, "Increase"));
  }
}

function placePanel(panel, anchor, stage, below = true) {
  const a = visualRect(anchor, stage), ui = stage.ui;
  panel.style.left = Math.max(8, Math.min(stage.width - panel.offsetWidth - 8, a.x + a.w / 2 - panel.offsetWidth / 2)) + "px";
  const roomBelow = stage.height - (a.y + a.h) - 10;
  const up = !below || (roomBelow < panel.offsetHeight && a.y > roomBelow);
  panel.classList.toggle("lg-up", up);
  panel.style.top = (up ? a.y - panel.offsetHeight - 8 : a.y + a.h + 8) + "px";
  void ui;
}

/** Base for a button that grows into a panel of glass (select, menu, popover). */
class Unfold extends Component {
  constructor(stage, o, el, btn, panel) {
    super(stage, o, el);
    this.btn = btn; this.panel = panel;
    const g = "uf" + Math.random().toString(36).slice(2, 7);
    this.wobble(btn, { pull: false });
    this.glass(btn, material(o, { group: g, merge: 22 }), true);
    this.glass(panel, material(o, { refraction: 16, frost: 6, group: g, merge: 22, radius: 22 }));
    stage.ui.append(panel);
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => (this.isOpen ? this.close() : this.open()));
    this._outside = (e) => { if (!panel.contains(e.target) && !btn.contains(e.target)) this.close(); };
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { this.close(); btn.focus(); } });
    btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" && !this.isOpen) { e.preventDefault(); this.open(); } });
  }
  open() {
    this.isOpen = true;
    placePanel(this.panel, this.btn, this.stage);
    this.panel.classList.add("lg-open");
    this.btn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", this._outside, true);
    this.onOpen?.();
    this.stage.wake();
  }
  close() {
    this.isOpen = false;
    this.panel.classList.remove("lg-open");
    this.btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", this._outside, true);
    this.stage.wake();
  }
  destroy() { document.removeEventListener("pointerdown", this._outside, true); this.panel.remove(); super.destroy(); }
}

/** A select. The list grows out of the button and melts back into it. */
export class GlassSelect extends Unfold {
  constructor(stage, o = {}) {
    const options = o.options ?? ["Ocean", "Forest", "Desert", "Glacier"];
    let idx = Math.max(0, options.indexOf(o.value));
    const id = "ls" + Math.random().toString(36).slice(2, 7);
    const btn = h("button", { type: "button", class: "lg-btn", "aria-haspopup": "listbox", "aria-controls": id, style: "min-width:180px;justify-content:space-between" });
    const list = h("div", { class: "lg-panel", role: "listbox", id, tabindex: "-1", "aria-label": o.label ?? "Options" });
    const el = h("div", { class: "lg-pop" }, btn);
    const render = () => { btn.innerHTML = `<span>${esc(options[idx])}</span>${icon("chevron", 16).replace("<svg", '<svg class="lg-chev"')}`; };
    render();
    super(stage, o, el, btn, list);
    this.items = options.map((t, i) => {
      const it = h("div", { class: "lg-opt", role: "option", "aria-selected": i === idx, html: `${esc(t)}<span class="lg-tick">${icon("check", 16, 2.4)}</span>` });
      it.addEventListener("click", () => choose(i));
      list.append(it);
      return it;
    });
    let active = idx;
    const mark = () => this.items.forEach((it, i) => it.setAttribute("data-active", i === active));
    const choose = (i) => {
      idx = i; render();
      this.items.forEach((it, j) => it.setAttribute("aria-selected", j === i));
      o.onChange?.(options[i]);
      this.close(); btn.focus();
    };
    this.onOpen = () => { active = idx; mark(); list.focus(); };
    list.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length; mark(); }
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(active); }
    });
  }
}

/** A menu of actions that pours out of its button. */
export class GlassDropdownMenu extends Unfold {
  constructor(stage, o = {}) {
    const btn = h("button", { type: "button", class: "lg-btn", "aria-haspopup": "menu", html: `${esc(o.label ?? "Actions")}${icon("chevron", 16).replace("<svg", '<svg class="lg-chev"')}` });
    const menu = h("div", { class: "lg-panel", role: "menu" });
    const el = h("div", { class: "lg-pop" }, btn);
    super(stage, o, el, btn, menu);
    const items = o.items ?? [{ label: "Edit", icon: "edit" }, { label: "Duplicate", icon: "copy" }, { label: "Share", icon: "share" }, "-", { label: "Delete", icon: "trash", danger: true }];
    const els = [];
    for (const it of items) {
      if (it === "-") { menu.append(h("div", { class: "lg-sep", role: "separator" })); continue; }
      const b = h("button", { type: "button", role: "menuitem", class: "lg-opt" + (it.danger ? " lg-danger" : ""), html: `${icon(it.icon ?? "arrow", 18)}${esc(it.label)}` });
      b.addEventListener("click", () => { o.onSelect?.(it.label); this.close(); btn.focus(); });
      menu.append(b); els.push(b);
    }
    this.onOpen = () => els[0]?.focus();
    menu.addEventListener("keydown", (e) => {
      const i = els.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length].focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length].focus(); }
    });
  }
}

/** A button that unfolds into a panel of your own content. */
export class GlassPopover extends Unfold {
  constructor(stage, o = {}) {
    const btn = h("button", { type: "button", class: "lg-btn", "aria-haspopup": "dialog", html: `${esc(o.label ?? "Details")}${icon("chevron", 16).replace("<svg", '<svg class="lg-chev"')}` });
    const panel = h("div", { class: "lg-panel", role: "dialog", "aria-label": o.title ?? o.label ?? "Details", style: `padding:16px;width:${o.width ?? 260}px`, html: o.html ?? "" });
    const el = h("div", { class: "lg-pop" }, btn);
    super(stage, o, el, btn, panel);
    this.onOpen = () => panel.querySelector("button,a,input,[tabindex]")?.focus();
  }
}

/** A tooltip on any element: a small bead of glass that pops up above it. */
export class GlassTooltip extends Component {
  constructor(stage, o = {}) {
    const tip = h("div", { class: "lg-tip", role: "tooltip", id: "lt" + Math.random().toString(36).slice(2, 7), text: o.text ?? "Tooltip" });
    super(stage, o, tip);
    const target = o.target;
    this.glass(tip, { refraction: 12, frost: 4, ...material(o) });
    target.setAttribute("aria-describedby", tip.id);
    let t;
    const show = () => { clearTimeout(t); t = setTimeout(() => {
      const a = visualRect(target, stage);
      tip.style.left = a.x + a.w / 2 - tip.offsetWidth / 2 + "px";
      tip.style.top = a.y - tip.offsetHeight - 10 + "px";
      tip.classList.add("lg-show"); stage.wake(); }, o.delay ?? 250); };
    const hide = () => { clearTimeout(t); tip.classList.remove("lg-show"); stage.wake(); };
    target.addEventListener("pointerenter", show); target.addEventListener("focus", show);
    target.addEventListener("pointerleave", hide); target.addEventListener("blur", hide);
    target.addEventListener("keydown", (e) => e.key === "Escape" && hide());
  }
}

/** A dialog: a pane of glass that rises over a dimmed stage, with its own buttons. */
export class GlassDialog extends Component {
  constructor(stage, o = {}) {
    const trigger = h("div", { class: "lg-row" });
    super(stage, o, trigger);
    this.openBtn = new GlassButton(stage, { label: o.trigger ?? "Delete photo", parent: trigger, tint: o.triggerTint, tintAmount: 0.6, onClick: () => this.open() });
    const id = "ld" + Math.random().toString(36).slice(2, 7);
    this.scrim = h("div", { class: "lg-scrim" });
    this.pane = h("div", { class: "lg-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": id },
      h("h3", { id, text: o.title ?? "Delete this photo?" }), h("p", { text: o.body ?? "It will be removed from all your devices. You can restore it for 30 days." }));
    const row = h("div", { class: "lg-row" });
    this.pane.append(row);
    stage.ui.append(this.scrim, this.pane);
    this.glass(this.pane, { refraction: 26, frost: 8, radius: 30, group: "pane", ...material(o) });
    const acts = o.actions ?? [{ label: "Cancel" }, { label: "Delete", tint: "#ff453a", tintAmount: 0.8 }];
    this.btns = acts.map((a, i) => new GlassButton(stage, { size: "sm", ...a, parent: row, group: "act" + i, pull: false,
      onClick: () => { a.onClick?.(); this.close(); } }));
    this.btns.forEach((b) => (b.root.style.height = "40px"));
    this.scrim.addEventListener("click", () => this.close());
    this.pane.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.close();
      if (e.key === "Tab") { const f = this.btns.map((b) => b.root); const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
    });
    this.close(true);
  }
  open() { this.scrim.classList.add("lg-show"); this.pane.classList.add("lg-show"); this.pane.inert = false; this.btns[0].root.focus(); this.stage.wake(); }
  close(silent) { this.scrim.classList.remove("lg-show"); this.pane.classList.remove("lg-show"); this.pane.inert = true; if (!silent) this.openBtn.root.focus(); this.stage.wake(); }
  destroy() { this.openBtn.destroy(); this.btns.forEach((b) => b.destroy()); this.scrim.remove(); this.pane.remove(); super.destroy(); }
}

/** A toast that drops in from the top while the content behind it leans in. */
export class GlassToast extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-toast", role: "status", "aria-live": "polite" });
    super(stage, o, el);
    this.glass(el, { refraction: 20, frost: 5, ...material(o) });
  }
  show(text = this.o.text ?? "Saved to your library", ms = this.o.duration ?? 2600) {
    this.root.innerHTML = `<i>${icon(this.o.icon ?? "check", 16, 2.6)}</i><span>${esc(text)}</span>`;
    const lean = this.o.lean;
    if (lean) { lean.classList.add("lg-lean"); lean.style.transform = "scale(.97) translateY(8px)"; }
    this.root.classList.add("lg-show");
    clearTimeout(this._t);
    this._t = setTimeout(() => { this.root.classList.remove("lg-show"); if (lean) lean.style.transform = ""; this.stage.wake(); }, ms);
    this.stage.wake();
  }
}

/** A text field. Focus warms the glass; a clear button buds off when there is text. */
export class GlassInput extends Component {
  constructor(stage, o = {}) {
    const input = h("input", { type: o.type ?? "text", placeholder: o.placeholder ?? "Your name", "aria-label": o.label ?? o.placeholder ?? "Text" });
    const clear = h("button", { type: "button", class: "lg-clear", "aria-label": "Clear", html: icon("close", 14, 2.6) });
    const box = h("div", { class: "lg-input" }, o.icon ? h("span", { html: icon(o.icon, 18) }) : null, input, clear);
    const el = o.label ? h("label", { class: "lg-field" }, h("span", { text: o.label }), box) : box;
    super(stage, o, el);
    this.input = input;
    const g = this.glass(box, material(o, { refraction: 14, frost: 4, radius: o.radius ?? 14, group: "field" }), true);
    this.glass(clear, { refraction: 10, frost: 1, tint: "#ffffff", tintAmount: 0.25, group: "clear" });
    this.f = new Spring(0, SPRINGS.hoverHeight);
    const sync = () => clear.classList.toggle("lg-show", !!input.value);
    input.addEventListener("input", () => { sync(); o.onInput?.(input.value); });
    input.addEventListener("focus", () => { this.f.to(1); stage.wake(); });
    input.addEventListener("blur", () => { this.f.to(0); stage.wake(); });
    clear.addEventListener("click", () => { input.value = ""; sync(); input.focus(); o.onInput?.(""); });
    this.g = g;
  }
  tick(dt) {
    this.f.step(dt);
    const f = Math.max(0, this.f.x);
    Object.assign(this.g.mat, { tint: this.o.tint ?? "#0a84ff", tintAmount: (this.o.tintAmount ?? 0) + f * 0.18, refraction: 14 + f * 8 });
    return !this.f.idle;
  }
}

/** A search button that opens into a field; its cancel button buds off as its own drop. */
export class GlassSearch extends Component {
  constructor(stage, o = {}) {
    const input = h("input", { type: "search", placeholder: o.placeholder ?? "Search", "aria-label": o.label ?? "Search", tabindex: "-1" });
    const box = h("div", { class: "lg-input", role: "search" }, h("span", { html: icon("search", 18, 2.2) }), input);
    const cancel = h("button", { type: "button", class: "lg-btn lg-icon lg-cancel", "aria-label": "Close search", html: icon("close", 18, 2.4) });
    const el = h("div", { class: "lg-search" }, box, cancel);
    super(stage, o, el);
    const g = "sr" + Math.random().toString(36).slice(2, 7);
    this.glass(box, material(o, { refraction: 16, frost: 4, group: g, merge: 18 }), true);
    this.glass(cancel, material(o, { refraction: 16, frost: 2, group: g, merge: 18 }));
    const open = () => { if (el.classList.contains("lg-open")) return; el.classList.add("lg-open"); input.tabIndex = 0; setTimeout(() => input.focus(), 60); stage.wake(); };
    const close = () => { el.classList.remove("lg-open"); input.value = ""; input.tabIndex = -1; stage.wake(); };
    box.addEventListener("click", open);
    box.tabIndex = 0;
    box.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.target === box && (e.preventDefault(), open()));
    cancel.addEventListener("click", close);
    input.addEventListener("keydown", (e) => e.key === "Escape" && close());
    input.addEventListener("input", () => o.onSearch?.(input.value));
    this.input = input;
  }
}

/** Slide to confirm: drag the glass thumb to the end of its track. */
export class GlassSlideToConfirm extends Component {
  constructor(stage, o = {}) {
    const thumb = h("div", { class: "lg-thumb", "data-glass-slide": "disc", html: icon("arrow", 22, 2.4) });
    const label = h("span", { class: "lg-label", text: o.label ?? "Slide to confirm" });
    const el = h("div", { class: "lg-confirm", role: "slider", tabindex: "0", "aria-label": o.label ?? "Slide to confirm", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, label, thumb);
    if (o.width) el.style.width = o.width + "px";
    super(stage, o, el);
    this.thumb = thumb; this.label = label;
    this.glass(el, material(o, { refraction: 14, frost: 5, group: "track" }), true);
    this.tg = this.glass(thumb, { tint: "#ffffff", tintAmount: 0.9, refraction: 26, chroma: 2.5, magnify: 0.12, frost: 1, group: "thumb" });
    this.x = new Spring(0, SPRINGS.drag); this.a = new Spring(0, SPRINGS.press);
    this.done = false;
    let start = null;
    const max = () => el.offsetWidth - thumb.offsetWidth - 12;
    thumb.addEventListener("pointerdown", (e) => { if (this.done) return; thumb.setPointerCapture(e.pointerId); start = e.clientX - this.x.t; this.a.to(1); stage.wake(); });
    thumb.addEventListener("pointermove", (e) => {
      if (start == null) return;
      const v = Math.max(0, Math.min(max(), e.clientX - start));
      this.x.to(v); o.onProgress?.(v / max()); stage.wake();
    });
    const end = () => {
      if (start == null) return;
      start = null; this.a.to(0);
      if (this.x.t >= max() * 0.92) this.confirm(); else this.x.to(0);
      stage.wake();
    };
    thumb.addEventListener("pointerup", end); thumb.addEventListener("pointercancel", end);
    el.addEventListener("keydown", (e) => {
      if (this.done) return;
      if (e.key === "ArrowRight") { e.preventDefault(); this.x.to(Math.min(max(), this.x.t + max() / 4)); if (this.x.t >= max()) this.confirm(); stage.wake(); }
      if (e.key === "Enter" || e.key === "End") { e.preventDefault(); this.x.to(max()); this.confirm(); }
    });
  }
  confirm() {
    if (this.done) return;
    this.done = true;
    this.x.to(this.root.offsetWidth - this.thumb.offsetWidth - 12);
    this.thumb.innerHTML = icon("check", 22, 2.6);
    Object.assign(this.tg.mat, { tint: this.o.tint ?? "#30d158", tintAmount: 0.85 });
    this.thumb.style.color = "#fff";
    this.label.textContent = this.o.doneLabel ?? "Confirmed";
    this.o.onConfirm?.(this.thumb);
    this.stage.wake();
  }
  reset() {
    this.done = false; this.x.to(0);
    this.thumb.innerHTML = icon("arrow", 22, 2.4); this.thumb.style.color = "";
    Object.assign(this.tg.mat, { tint: "#ffffff", tintAmount: 0.9 });
    this.label.textContent = this.o.label ?? "Slide to confirm";
    this.stage.wake();
  }
  tick(dt) {
    this.x.step(dt); this.a.step(dt);
    const a = Math.max(0, this.a.x), m = Math.max(1, this.root.offsetWidth - this.thumb.offsetWidth - 12);
    const st = Math.min(0.25, Math.abs(this.x.v) / 3000);
    this.thumb.style.transform = `translateX(${this.x.x.toFixed(2)}px) scale(${(1 + a * 0.12 + st).toFixed(3)},${(1 + a * 0.12 - st * 0.5).toFixed(3)})`;
    this.label.style.opacity = this.done ? 1 : Math.max(0, 1 - this.x.x / (m * 0.6));
    this.root.setAttribute("aria-valuenow", Math.round((this.x.x / m) * 100));
    if (!this.done) this.tg.mat.tintAmount = 0.9 * (1 - a);
    return !allIdle(this.x, this.a);
  }
}

/** An accordion of glass panels; the glass follows each panel as it opens. */
export class GlassAccordion extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-acc" });
    super(stage, o, el);
    const items = o.items ?? [
      { title: "What is liquid glass?", body: "A material that bends what is behind it at the rim, frosts it a little and catches light along its edge." },
      { title: "Does it work without WebGL?", body: "Yes. Every stage falls back to CSS backdrop filters, and the controls underneath are real HTML." },
      { title: "Can I use it in React?", body: "Wrap a stage in a component that creates it on mount and destroys it on unmount." },
    ];
    items.forEach((it, i) => {
      const id = "la" + Math.random().toString(36).slice(2, 7);
      const btn = h("button", { type: "button", "aria-expanded": "false", "aria-controls": id, html: `<span>${esc(it.title)}</span>${icon("chevron", 18).replace("<svg", '<svg class="lg-chev"')}` });
      const body = h("div", { class: "lg-acc-body", id, role: "region" }, h("div", {}, h("p", { text: it.body })));
      const item = h("div", { class: "lg-acc-item" }, btn, body);
      btn.addEventListener("click", () => {
        const open = !item.classList.contains("lg-open");
        if (o.single !== false) el.querySelectorAll(".lg-acc-item.lg-open").forEach((x) => { x.classList.remove("lg-open"); x.firstChild.setAttribute("aria-expanded", "false"); });
        item.classList.toggle("lg-open", open);
        btn.setAttribute("aria-expanded", open);
      });
      el.append(item);
      this.glass(item, material(o, { refraction: 16, frost: 5, radius: 20, group: "acc" + i }), true);
    });
  }
}

/** Badges: small pills of glass, clear or tinted, with an optional dot. */
export class GlassBadge extends Component {
  constructor(stage, o = {}) {
    const el = h("span", { class: "lg-badge" + (o.dot ? " lg-dot" : "") + tintText(o), text: o.text ?? "New" });
    super(stage, o, el);
    this.glass(el, material(o, { refraction: 10, frost: 3 }), true);
  }
  setText(t) { this.root.textContent = t; this.stage.wake(); }
}

/** A count bubble on any element; it bumps when the number changes. */
export class GlassCount extends Component {
  constructor(stage, o = {}) {
    const el = h("span", { class: "lg-count", "aria-live": "polite", text: o.value ?? 1 });
    o.target.style.position = "relative";
    super(stage, { ...o, parent: o.target }, el);
    this.glass(el, { tint: o.tint ?? "#ff453a", tintAmount: 0.85, refraction: 8, frost: 1 });
  }
  set value(v) { this.root.textContent = v; this.root.classList.add("lg-bump"); setTimeout(() => this.root.classList.remove("lg-bump"), 180); this.stage.wake(); }
}

/** A progress bar: a glass track with a tinted fill, determinate or not. */
export class GlassProgress extends Component {
  constructor(stage, o = {}) {
    const fill = h("div", { class: "lg-fill" });
    const track = h("div", { class: "lg-track", role: "progressbar", "aria-label": o.label ?? "Progress", "aria-valuemin": "0", "aria-valuemax": "100" }, fill);
    const meta = h("div", { class: "lg-meta" }, h("span", { text: o.label ?? "Uploading" }), h("span", {}));
    const el = h("div", { class: "lg-progress" + (o.indeterminate ? " lg-indet" : "") }, meta, track);
    if (o.width) el.style.width = o.width + "px";
    super(stage, o, el);
    this.fill = fill; this.track = track; this.meta = meta;
    this.glass(track, { refraction: 6, frost: 4, group: "track" });
    this.glass(fill, { tint: o.tint ?? "#0a84ff", tintAmount: 0.85, refraction: 4, frost: 1, group: "fill" });
    this.value = o.value ?? 40;
  }
  set value(v) {
    this._v = Math.max(0, Math.min(100, v));
    this.fill.style.width = Math.max(4, this._v) + "%";
    this.track.setAttribute("aria-valuenow", Math.round(this._v));
    this.meta.lastChild.textContent = this.o.indeterminate ? "" : Math.round(this._v) + "%";
    this.stage.wake();
  }
  get value() { return this._v; }
  tick() { return !!this.o.indeterminate; }
}

/** A date reel: three wheels you flick; the middle row sits under a band of glass. */
export class GlassDateReel extends Component {
  constructor(stage, o = {}) {
    const el = h("div", { class: "lg-reel", role: "group", "aria-label": o.label ?? "Date" });
    super(stage, o, el);
    this.glass(el, material(o, { refraction: 16, frost: 6, radius: 24, group: "reel" }), true);
    const band = h("div", { class: "lg-reel-band", "aria-hidden": "true" });
    el.append(band);
    this.glass(band, { refraction: 20, frost: 0.5, chroma: 2.5, magnify: 0.12, tint: "#ffffff", tintAmount: 0.08, group: "band" });
    const d = o.value ?? new Date();
    const months = o.months ?? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const years = Array.from({ length: 21 }, (_, i) => d.getFullYear() - 10 + i);
    this.cols = [
      { name: "Month", items: months, idx: d.getMonth() },
      { name: "Day", items: Array.from({ length: 31 }, (_, i) => i + 1), idx: d.getDate() - 1 },
      { name: "Year", items: years, idx: 10 },
    ].map((c) => {
      const ol = h("ol", { role: "listbox", "aria-label": c.name, tabindex: "0" });
      c.lis = c.items.map((t, i) => { const li = h("li", { role: "option", text: t }); li.addEventListener("click", () => ol.scrollTo({ top: i * 44, behavior: "smooth" })); ol.append(li); return li; });
      el.insertBefore(ol, band);
      c.ol = ol;
      ol.addEventListener("scroll", () => this.paint(c), { passive: true });
      ol.addEventListener("keydown", (e) => {
        const dd = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (dd) { e.preventDefault(); ol.scrollTo({ top: (c.idx + dd) * 44, behavior: "smooth" }); }
      });
      return c;
    });
    requestAnimationFrame(() => this.cols.forEach((c) => { c.ol.scrollTop = c.idx * 44; this.paint(c); }));
  }
  paint(c) {
    const pos = c.ol.scrollTop / 44;
    const i = Math.round(pos);
    if (i !== c.idx) { c.idx = Math.max(0, Math.min(c.items.length - 1, i)); this.o.onChange?.(this.value); }
    c.lis.forEach((li, j) => {
      const d = j - pos;
      if (Math.abs(d) > 4) return;
      li.style.transform = `perspective(400px) rotateX(${(-d * 18).toFixed(1)}deg) scale(${(1 - Math.min(0.25, Math.abs(d) * 0.08)).toFixed(3)})`;
      li.setAttribute("aria-selected", j === c.idx);
    });
    this.stage.wake();
  }
  get value() { const [m, d, y] = this.cols; return { month: m.idx, day: d.idx + 1, year: y.items[y.idx] }; }
}
/** Gooey droplets: a blob that splits apart and merges back with a smooth minimum. */
export class GlassDroplets extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("div");
    el.className = "lg-drops";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", o.label ?? "Split and merge droplets");
    el.tabIndex = 0;
    super(stage, o, el);
    this.n = Math.min(o.count ?? 4, MAX_SHAPES - 2);
    this.split = false;
    this.drops = Array.from({ length: this.n }, () => ({ x: new Spring(0, SPRINGS.dropletIn), y: new Spring(0, SPRINGS.dropletIn) }));
    this.cursor = { x: new Spring(0, [9, 0.6]), y: new Spring(0, [9, 0.6]), r: new Spring(0, SPRINGS.press) };
    this.breath = new Spring(1, SPRINGS.press);
    const toggle = () => {
      this.split = !this.split;
      this.breath.v += this.split ? -2 : 2;
      this.place();
      o.onToggle?.(this.split);
    };
    el.addEventListener("click", toggle);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    el.addEventListener("pointermove", (e) => {
      const b = el.getBoundingClientRect();
      const c = this.centre();
      this.cursor.x.to(e.clientX - b.left - c.x);
      this.cursor.y.to(e.clientY - b.top - c.y);
      this.cursor.r.to(1);
      stage.wake();
    });
    el.addEventListener("pointerleave", () => { this.cursor.x.to(0); this.cursor.y.to(0); this.cursor.r.to(0); stage.wake(); });
    this._init = false;
  }
  centre() { const r = this.rect(); return { x: r.w / 2, y: r.h / 2, r }; }
  size() { const r = this.rect(); return this.o.size ?? Math.max(36, Math.min(r.w, r.h) * 0.2); }
  place() {
    const R = this.size(), dist = R * (this.o.spread ?? 1.95);
    this.drops.forEach((d, i) => {
      const a = (i / this.n) * Math.PI * 2 - Math.PI / 2;
      const preset = this.split ? SPRINGS.dropletOut : SPRINGS.dropletIn;
      d.x.to(this.split ? Math.cos(a) * dist : 0, preset);
      d.y.to(this.split ? Math.sin(a) * dist * 0.8 : 0, preset);
    });
    this.stage.wake();
  }
  update(dt) {
    const springs = [this.breath, this.cursor.x, this.cursor.y, this.cursor.r];
    this.breath.to(1);
    for (const d of this.drops) springs.push(d.x, d.y);
    springs.forEach((s) => s.step(dt));
    return !allIdle(...springs);
  }
  shapes() {
    const { r } = this.centre(), R = this.size(), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const base = { tint: this.o.tint ?? null, tintAmount: this.o.tint ? this.o.tintAmount ?? 0.3 : 0, refraction: 28, frost: 1.5,
      chroma: 2.5, magnify: 0.1, group: "drops", merge: this.o.merge ?? 34 };
    const b = this.breath.x;
    const out = [{ ...base, x: cx, y: cy, w: R * 2 * b, h: R * 2 * (2 - b) }];
    for (const d of this.drops) {
      const s = R * 0.95;
      out.push({ ...base, x: cx + d.x.x, y: cy + d.y.x, w: s, h: s });
    }
    const cr = R * 0.8 * Math.max(0, this.cursor.r.x);
    if (cr > 1) out.push({ ...base, x: cx + this.cursor.x.x, y: cy + this.cursor.y.x, w: cr, h: cr });
    return out;
  }
}

/** A free lens you can drag over anything; handy for heroes and playgrounds. */
export class GlassLens extends Component {
  constructor(stage, o = {}) {
    const el = document.createElement("div");
    el.className = "lg-lens";
    el.setAttribute("aria-hidden", "true");
    super(stage, o, el);
    this.x = new Spring(0, SPRINGS.drag);
    this.y = new Spring(0, SPRINGS.drag);
    this.sw = new Spring(1, SPRINGS.hoverWidth);
    this.sh = new Spring(1, SPRINGS.hoverHeight);
    this._init = false;
    let start = null;
    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      start = { x: e.clientX - this.x.t, y: e.clientY - this.y.t };
      el.classList.add("dragging");
      this.sw.to(1.08, SPRINGS.hoverWidth); this.sh.to(0.94, SPRINGS.hoverHeight);
      stage.wake();
    });
    el.addEventListener("pointermove", (e) => {
      if (!start) return;
      this.x.to(Math.max(0, Math.min(stage.width, e.clientX - start.x)));
      this.y.to(Math.max(0, Math.min(stage.height, e.clientY - start.y)));
      stage.wake();
    });
    const end = () => { start = null; el.classList.remove("dragging"); this.sw.to(1); this.sh.to(1); stage.wake(); };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  moveTo(x, y, instant) {
    if (instant) { this.x.snap(x); this.y.snap(y); } else { this.x.to(x); this.y.to(y); }
    this._init = true;
    this.stage.wake();
  }
  update(dt) {
    if (!this._init && this.stage.width) {
      this.moveTo(this.stage.width * (this.o.at?.[0] ?? 0.5), this.stage.height * (this.o.at?.[1] ?? 0.5), true);
    }
    [this.x, this.y, this.sw, this.sh].forEach((s) => s.step(dt));
    const v = Math.hypot(this.x.v, this.y.v);
    this._stretch = Math.min(0.12, v / 8000);
    const w = this.w(), h = this.h();
    Object.assign(this.root.style, { left: this.x.x - w / 2 + "px", top: this.y.x - h / 2 + "px", width: w + "px", height: h + "px" });
    return !allIdle(this.x, this.y, this.sw, this.sh);
  }
  w() { return (this.o.width ?? 220) * this.sw.x * (1 + (this._stretch || 0)); }
  h() { return (this.o.height ?? 120) * this.sh.x * (1 - (this._stretch || 0) * 0.5); }
  shapes() {
    return [{ refraction: 34, frost: 1.5, chroma: 2.5, magnify: 0.12, ...material(this.o), x: this.x.x, y: this.y.x, w: this.w(), h: this.h() }];
  }
}


/* ------------------------------------------------------------------ *
 * Sweep: the page turns behind a wave of colour.
 *
 *   1. While `work` runs, the page leans a little toward where the wave
 *      will leave from. If there is no work, it gathers for a moment.
 *   2. `change` runs inside a view transition, so the new page exists
 *      at once. A wavy clip opens it from the control (a ring) or from
 *      an edge, with the old page still ahead of the front.
 *   3. Four stripes of colour ride just behind the front, pale at the
 *      leading edge to deep at the back, over a strip of blurred page.
 *   4. When the front has left, the colours linger on the screen edges
 *      and fade.
 * Without view transitions the band covers the screen, the change runs
 * under it and the band moves on. Under reduced motion it cross-fades.
 * ------------------------------------------------------------------ */

export const SWEEP_PALETTES = {
  aurora: ["#effcff", "#8fdcff", "#4f7dff", "#6a3dff"],
  sunset: ["#fff3d6", "#ffc371", "#ff5f6d", "#9b2fae"],
  mint: ["#f0fff7", "#8ff0c4", "#21c992", "#0b6e6a"],
  candy: ["#fff0fa", "#ff9bd2", "#c86bff", "#5b3dff"],
  ocean: ["#e9fbff", "#5ad1ff", "#1a73ff", "#1b2a8f"],
  mono: ["#ffffff", "#cfd3da", "#80869a", "#2b2f38"],
};

/** Defaults every sweep reads. Change them once for your whole app. */
export const SWEEP = { colors: SWEEP_PALETTES.aurora, stripe: 56, gather: 260 };

const SWEEP_FRAG = /* glsl */ `
precision highp float;
uniform vec2  uRes;     // viewport, CSS px
uniform vec2  uPx;      // canvas, device px
uniform vec2  uOrigin;  // ring centre, or a point on the starting edge
uniform vec2  uDir;     // edge mode: direction of travel
uniform int   uMode;    // 0 ring, 1 edge
uniform float uFront;   // front distance from the origin
uniform float uStripe;
uniform float uTime;
uniform float uGlow;    // 0..1, colour left on the edges
uniform float uFill;    // 1: fill behind the band (cover mode)
uniform vec3  uC[4];    // front (pale) to back (deep)
out vec4 fragColor;

float waveRing(float a, float t) { return sin(a * 5.0 + t * 2.6) * 14.0 + sin(a * 9.0 - t * 1.7 + 1.3) * 6.0; }
float waveEdge(float s, float t) { return sin(s * 0.012 + t * 2.6) * 14.0 + sin(s * 0.023 - t * 1.7 + 1.3) * 6.0; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uPx.y - gl_FragCoord.y) * (uRes / uPx);
  float r, w;
  if (uMode == 0) { vec2 d = p - uOrigin; r = length(d); w = waveRing(atan(d.y, d.x), uTime); }
  else { r = dot(p - uOrigin, uDir); w = waveEdge(dot(p, vec2(-uDir.y, uDir.x)), uTime); }
  float s = uFront + w - r;                 // depth behind the front
  vec4 band = vec4(0.0);
  if (s > -1.0) {
    vec3 col = uC[3];
    for (int i = 2; i >= 0; i--) {
      float edge = uStripe * float(i + 1) + sin(r * 0.02 + float(i) * 2.1 + uTime * 2.0) * 6.0;
      col = mix(col, uC[i], 1.0 - smoothstep(edge - 1.0, edge + 1.0, s));
    }
    float rim = exp(-max(s, 0.0) * 0.45);
    col = mix(col, vec3(1.0), rim * 0.55);
    float a = smoothstep(-0.8, 0.8, s) * mix((1.0 - smoothstep(uStripe * 4.0, uStripe * 5.6, s)) * 0.9, 1.0, uFill);
    band = vec4(col * a, a);
  }
  // Colour that lingers on the screen edges.
  float e = min(min(p.x, uRes.x - p.x), min(p.y, uRes.y - p.y));
  float g = exp(-e / 70.0) * uGlow * 0.75;
  vec3 gc = mix(uC[1], uC[2], 0.5 + 0.5 * sin((p.x + p.y) * 0.006 + uTime));
  vec4 glow = vec4(gc * g, g);
  fragColor = band + glow * (1.0 - band.a);
}
`;

function waveRingJS(a, t) { return Math.sin(a * 5 + t * 2.6) * 14 + Math.sin(a * 9 - t * 1.7 + 1.3) * 6; }
function waveEdgeJS(s, t) { return Math.sin(s * 0.012 + t * 2.6) * 14 + Math.sin(s * 0.023 - t * 1.7 + 1.3) * 6; }

let leanStyled = false;
function lean(page, origin, amount) {
  if (!page) return;
  if (!leanStyled) {
    const s = document.createElement("style");
    s.textContent = `.lg-leaning{transition:transform .45s cubic-bezier(.3,1.3,.5,1),filter .45s}`;
    document.head.appendChild(s);
    leanStyled = true;
  }
  page.classList.add("lg-leaning");
  if (!amount) { page.style.transform = ""; page.style.filter = ""; return; }
  const b = page.getBoundingClientRect();
  const ox = origin.x - b.left, oy = origin.y - b.top;
  const nx = (origin.x / innerWidth - 0.5) * 2, ny = (origin.y / innerHeight - 0.5) * 2;
  page.style.transformOrigin = `${ox}px ${oy}px`;
  page.style.transform = `perspective(1400px) rotateY(${(nx * 2.5 * amount).toFixed(2)}deg) rotateX(${(-ny * 2.5 * amount).toFixed(2)}deg) scale(${(1 - 0.018 * amount).toFixed(4)})`;
  page.style.filter = `saturate(${1 - 0.15 * amount})`;
}

/** Where a sweep starts for a control: a ring from under it, or a front from one side, in line with it. */
export function sweepFrom(control, side = "center") {
  const b = control.getBoundingClientRect();
  const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
  if (side === "center") return { mode: 0, origin: { x: cx, y: cy }, lean: { x: cx, y: cy } };
  const W = innerWidth, H = innerHeight;
  const m = {
    top: { origin: { x: 0, y: 0 }, dir: [0, 1], lean: { x: cx, y: 0 } },
    bottom: { origin: { x: 0, y: H }, dir: [0, -1], lean: { x: cx, y: H } },
    left: { origin: { x: 0, y: 0 }, dir: [1, 0], lean: { x: 0, y: cy } },
    right: { origin: { x: W, y: 0 }, dir: [-1, 0], lean: { x: W, y: cy } },
  }[side];
  return { mode: 1, ...m };
}

function geometry(o) {
  if (o.from && typeof o.from === "object" && "mode" in o.from) return o.from;
  if (o.from instanceof Element) return sweepFrom(o.from, o.side ?? "center");
  if (typeof o.from === "string") {
    const fake = { getBoundingClientRect: () => ({ left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 }) };
    return sweepFrom(fake, o.from);
  }
  const pt = o.from ?? { x: innerWidth / 2, y: innerHeight / 2 };
  return { mode: 0, origin: pt, lean: pt };
}

function farthest(g) {
  const W = innerWidth, H = innerHeight;
  if (g.mode === 0) return Math.max(...[[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => Math.hypot(x - g.origin.x, y - g.origin.y))) + 24;
  return (g.dir[0] ? W : H) + 24;
}

/** The front's distance over time, from a spring, as a lookup table. */
function frontTable(target) {
  const s = new Spring(0, [5.2, 0.92]).to(target * 1.04);
  const out = [0];
  const dt = 1 / 60;
  while (s.x < target && out.length < 240) { s.step(dt); out.push(Math.min(s.x, target)); }
  return out;
}

function clipPolygon(g, F, t) {
  const pts = [];
  if (g.mode === 0) {
    const N = 96;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 - Math.PI;
      const r = Math.max(0, F + waveRingJS(a, t));
      pts.push(`${(g.origin.x + Math.cos(a) * r).toFixed(1)}px ${(g.origin.y + Math.sin(a) * r).toFixed(1)}px`);
    }
  } else {
    const [dx, dy] = g.dir, W = innerWidth, H = innerHeight, N = 94;
    const len = dx ? H : W;
    // The side the front starts from, then the wavy front back across.
    const at = (u, depth) => {
      if (dy) { const y = dy > 0 ? depth : H - depth; return `${u.toFixed(1)}px ${y.toFixed(1)}px`; }
      const x = dx > 0 ? depth : W - depth; return `${x.toFixed(1)}px ${u.toFixed(1)}px`;
    };
    pts.push(at(-10, -10), at(len + 10, -10));
    for (let i = 0; i < N; i++) {
      const u = len + 10 - (i / (N - 1)) * (len + 20);
      // along = dot(p, perp(dir)) in the shader; match its sign here
      const p = dy ? { x: u, y: 0 } : { x: 0, y: u };
      const along = p.x * -dy + p.y * dx;
      pts.push(at(u, Math.max(-10, F + waveEdgeJS(along, t))));
    }
  }
  return `polygon(${pts.join(",")})`;
}

function sweepCanvas(colors, stripe) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const cv = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  Object.assign(cv.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", zIndex: 2147483000, pointerEvents: "none" });
  cv.width = Math.round(innerWidth * dpr);
  cv.height = Math.round(innerHeight * dpr);
  const gl = cv.getContext("webgl2", { premultipliedAlpha: true, alpha: true });
  if (!gl) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, "#version 300 es\n" + GLASS_VERT));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, "#version 300 es\n" + SWEEP_FRAG));
  gl.bindAttribLocation(prog, 0, "position");
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const u = (n) => gl.getUniformLocation(prog, n);
  gl.uniform2f(u("uRes"), innerWidth, innerHeight);
  gl.uniform2f(u("uPx"), cv.width, cv.height);
  gl.uniform1f(u("uStripe"), stripe);
  gl.uniform3fv(u("uC"), new Float32Array(colors.flat()));
  const draw = (g, F, t, glow = 0) => {
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform1i(u("uMode"), g.mode);
    gl.uniform2f(u("uOrigin"), g.origin.x, g.origin.y);
    gl.uniform2f(u("uDir"), ...(g.dir || [0, 1]));
    gl.uniform1f(u("uFront"), F);
    gl.uniform1f(u("uTime"), t);
    gl.uniform1f(u("uGlow"), glow);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  draw.fill = (v) => gl.uniform1f(u("uFill"), v ? 1 : 0);
  draw.canvas = cv;
  draw.destroy = () => { gl.getExtension("WEBGL_lose_context")?.loseContext(); cv.remove(); };
  return draw;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let sweeping = false;

/**
 * Turn the page behind a wave of colour.
 * @param {{from?: Element|string|{x:number,y:number}, side?: 'center'|'top'|'bottom'|'left'|'right',
 *   work?: Promise<any>|(() => Promise<any>), change?: (result:any) => any, apply?: (result:any) => any,
 *   page?: HTMLElement, colors?: string[], stripe?: number}} o
 * @returns {Promise<boolean>} false when the work failed or another sweep was playing.
 */
export async function sweep(o = {}) {
  if (sweeping) return false;
  sweeping = true;
  const change = o.change ?? o.apply ?? (() => {});
  const page = o.page ?? document.querySelector("main") ?? document.body;
  const g = geometry(o);
  const colors = (o.colors ?? SWEEP.colors).map(parseColor);
  const stripe = o.stripe ?? SWEEP.stripe;
  try {
    let result;
    if (o.work) {
      lean(page, g.lean, 1);
      try { result = await (typeof o.work === "function" ? o.work() : o.work); }
      catch { lean(page, g.lean, 0); return false; }
    } else if (!reducedMotion) {
      lean(page, g.lean, 1);
      await wait(SWEEP.gather);
    }

    if (reducedMotion) {
      lean(page, g.lean, 0);
      if (document.startViewTransition) await document.startViewTransition(() => change(result)).finished;
      else { page.style.transition = "opacity .18s"; page.style.opacity = "0"; await wait(180); await change(result); page.style.opacity = "1"; await wait(200); page.style.transition = ""; }
      return true;
    }

    const draw = supportsWebGL2() ? sweepCanvas(colors, stripe) : null;
    const far = farthest(g);
    const table = frontTable(far + stripe * 5.6);
    const T = table.length / 60;
    const at = (t) => { const i = Math.min(table.length - 1, t * 60); const a = Math.floor(i), b = Math.min(table.length - 1, a + 1); return table[a] + (table[b] - table[a]) * (i - a); };

    if (document.startViewTransition && draw) {
      const style = document.createElement("style");
      style.textContent = `::view-transition-group(root){animation:none}
        ::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
        ::view-transition-new(root){clip-path:${clipPolygon(g, 0, 0)}}`;
      document.head.appendChild(style);
      const blur = document.createElement("div");
      Object.assign(blur.style, { position: "fixed", inset: "0", zIndex: 2147482999, pointerEvents: "none",
        backdropFilter: "blur(7px) saturate(150%)", webkitBackdropFilter: "blur(7px) saturate(150%)" });
      const vt = document.startViewTransition(async () => {
        lean(page, g.lean, 0);
        page.classList.remove("lg-leaning");
        await change(result);
        document.body.append(blur, draw.canvas);
        draw(g, 0, 0);
      });
      try { await vt.ready; } catch { style.remove(); blur.remove(); draw.destroy(); return true; }
      const frames = [];
      const K = Math.max(12, Math.round(T * 30));
      for (let k = 0; k <= K; k++) frames.push({ clipPath: clipPolygon(g, at((k / K) * T), (k / K) * T), offset: k / K });
      const anim = document.documentElement.animate(frames, { duration: T * 1000, easing: "linear", fill: "forwards", pseudoElement: "::view-transition-new(root)" });
      const ringMask = (F) => g.mode === 0
        ? `radial-gradient(circle at ${g.origin.x}px ${g.origin.y}px, transparent ${Math.max(0, F - stripe * 4.4)}px, #000 ${Math.max(0, F - stripe * 3.6)}px, #000 ${F - 6}px, transparent ${F + 4}px)`
        : `linear-gradient(${{ "0,1": 180, "0,-1": 0, "1,0": 90, "-1,0": 270 }[g.dir.join()]}deg, transparent ${Math.max(0, F - stripe * 4.4)}px, #000 ${Math.max(0, F - stripe * 3.6)}px, #000 ${F - 6}px, transparent ${F + 4}px)`;
      await new Promise((done) => {
        const frame = () => {
          const t = Math.min(T, (anim.currentTime ?? 0) / 1000);
          const F = at(t);
          draw(g, F, t);
          blur.style.maskImage = blur.style.webkitMaskImage = ringMask(F);
          if (t >= T || anim.playState === "finished") done(); else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      blur.remove();
      vt.skipTransition?.();
      style.remove();
      const t0 = performance.now();
      await new Promise((done) => {
        const fade = (now) => {
          const k = (now - t0) / 700;
          draw(g, 1e5, T + k * 0.7, Math.max(0, 1 - k) * Math.min(1, k * 6 + 0.4));
          if (k >= 1) done(); else requestAnimationFrame(fade);
        };
        requestAnimationFrame(fade);
      });
      draw.destroy();
      return true;
    }

    // No view transitions: cover, change underneath, fade the cover away.
    lean(page, g.lean, 0);
    const cover = draw || cssBand(colors, stripe);
    cover.fill?.(true);
    document.body.append(cover.canvas);
    const t0 = performance.now();
    await new Promise((done) => {
      const frame = (now) => {
        const t = (now - t0) / 1000;
        cover(g, at(Math.min(t, T)), t);
        if (t < T) requestAnimationFrame(frame); else done();
      };
      requestAnimationFrame(frame);
    });
    await change(result);
    cover.canvas.style.transition = "opacity .55s";
    cover.canvas.style.opacity = "0";
    await wait(560);
    cover.destroy();
    return true;
  } finally {
    sweeping = false;
  }
}

/* A CSS stand-in for the band where WebGL2 is missing: radial or linear stops, not wavy. */
function cssBand(colors, stripe) {
  const div = document.createElement("div");
  Object.assign(div.style, { position: "fixed", inset: "0", zIndex: 2147483000, pointerEvents: "none" });
  const css = colors.map((c) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`);
  const f = (g, F, t, glow) => {
    const stops = [];
    for (let i = 3; i >= 0; i--) stops.push(`${css[i]} ${Math.max(0, F - stripe * (i + 1))}px`, `${css[i]} ${Math.max(0, F - stripe * i)}px`);
    stops.push(`rgba(255,255,255,.7) ${F}px`, `transparent ${F + 2}px`);
    div.style.background = g.mode === 0
      ? `radial-gradient(circle at ${g.origin.x}px ${g.origin.y}px, ${css[3]} 0, ${stops.join(",")})`
      : `linear-gradient(${{ "0,1": 180, "0,-1": 0, "1,0": 90, "-1,0": 270 }[g.dir.join()]}deg, ${css[3]} 0, ${stops.join(",")})`;
  };
  f.canvas = div;
  f.destroy = () => div.remove();
  return f;
}
