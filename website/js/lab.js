/* LAMMPS-AI site: WebGL liquid glass from Liquid Glass Builder (lib/liquid-glass.js, MIT).
   The hero's melting crystal, and the install view that opens behind a wave of water. */
import { GlassStage, GlassSurface, sweep } from "../lib/liquid-glass.js";

const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s) => document.querySelector(s);
const STOPS = [[0, [40, 170, 190]], [0.35, [92, 225, 230]], [0.6, [210, 250, 247]], [0.8, [255, 176, 143]], [1, [255, 110, 80]]];
const cmap = (t) => {
  t = Math.max(0, Math.min(1, t));
  for (let k = 1; k < STOPS.length; k++) if (t <= STOPS[k][0]) {
    const [a, ca] = STOPS[k - 1], [b, cb] = STOPS[k], u = (t - a) / (b - a);
    return ca.map((v, i) => Math.round(v + (cb[i] - v) * u));
  }
  return STOPS[STOPS.length - 1][1];
};

/* ---------- Atom sprites: one pre-rendered glow per colour bucket ---------- */
const BUCKETS = 12;
function sprites(R) {
  return Array.from({ length: BUCKETS }, (_, i) => {
    const [r, g, b] = cmap(i / (BUCKETS - 1)), S = Math.ceil(R * 4), c = document.createElement("canvas");
    c.width = c.height = S * 2;
    const x = c.getContext("2d"), gr = x.createRadialGradient(S - R * 0.35, S - R * 0.4, 0, S, S, S);
    gr.addColorStop(0, "rgba(255,255,255,.95)");
    gr.addColorStop(0.16, `rgba(${r},${g},${b},.95)`);
    gr.addColorStop(0.26, `rgba(${r},${g},${b},.55)`);
    gr.addColorStop(0.5, `rgba(${r},${g},${b},.12)`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, S * 2, S * 2);
    return c;
  });
}

/* ---------- A soft-sphere fluid: a crystal that can melt, periodic walls, a pointer that pushes ---------- */
function Fluid(o) {
  const F = { W: 0, H: 0, s: o.spacing, melt: o.melt ?? 1, t: 0, kick: 0, atoms: [], pairs: [], ptr: { x: -1e4, y: -1e4 }, R: o.radius ?? 3.2 };
  F.spr = sprites(F.R);
  F.resize = (W, H, s) => {
    if (s) F.s = s;
    if (Math.abs(W - F.W) < 2 && Math.abs(H - F.H) < 2) return;
    F.W = W; F.H = H; F.pairs.length = 0;
    const sp = F.s, dy = sp * 0.866, rows = Math.ceil(H / dy), cols = Math.ceil(W / sp);
    F.atoms = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const hx = (c + 0.5) * sp + (r % 2 ? sp / 2 : 0), hy = (r + 0.5) * dy;
      const th = o.front ? o.front(hx / W, hy / H) : 0;
      const free = F.melt > th;
      F.atoms.push({ hx, hy, x: hx + (free ? (Math.random() - 0.5) * sp * 0.5 : 0), y: hy + (free ? (Math.random() - 0.5) * sp * 0.5 : 0),
        vx: 0, vy: 0, free, th, ph: Math.random() * 6.283, heat: 0 });
    }
  };
  F.step = (dt) => {
    F.t += dt;
    const A = F.atoms, sp = F.s, d0 = sp * 0.8, rc = sp * 1.3, W = F.W, H = F.H;
    // cell list
    const cs = rc, nx = Math.max(1, Math.floor(W / cs)), ny = Math.max(1, Math.floor(H / cs)), cells = new Map();
    for (let i = 0; i < A.length; i++) {
      const a = A[i];
      a.cx = Math.min(nx - 1, Math.max(0, Math.floor(a.x / W * nx)));
      a.cy = Math.min(ny - 1, Math.max(0, Math.floor(a.y / H * ny)));
      const k = a.cy * nx + a.cx;
      (cells.get(k) || cells.set(k, []).get(k)).push(i);
    }
    F.pairs.length = 0;
    for (let i = 0; i < A.length; i++) {
      const a = A[i];
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const cx = (a.cx + ox + nx) % nx, cy = (a.cy + oy + ny) % ny, list = cells.get(cy * nx + cx);
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const b = A[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          if (dx > W / 2) dx -= W; else if (dx < -W / 2) dx += W;
          if (dy > H / 2) dy -= H; else if (dy < -H / 2) dy += H;
          const r = Math.hypot(dx, dy);
          if (r >= rc || r < 0.01) continue;
          F.pairs.push(i, j, r);
          if (!a.free && !b.free) continue;
          const f = r < d0 ? 70 * (d0 - r) : -2.2 * (r - d0);
          const fx = (dx / r) * f, fy = (dy / r) * f;
          if (a.free) { a.vx -= fx * dt; a.vy -= fy * dt; }
          if (b.free) { b.vx += fx * dt; b.vy += fy * dt; }
        }
      }
    }
    const P = F.ptr;
    F.kick *= 0.9;
    for (const a of A) {
      if (!a.free) {
        const amp = 0.8 + F.melt * 7;
        a.x = a.hx + Math.sin(F.t * 12 + a.ph) * amp;
        a.y = a.hy + Math.cos(F.t * 10.6 + a.ph * 1.7) * amp;
        a.heat = Math.min(1, F.melt * 0.9);
        if (F.melt > a.th) { a.free = true; a.vx = (Math.random() - 0.5) * 140; a.vy = (Math.random() - 0.5) * 140; a.heat = 1; }
        continue;
      }
      const kk = 46 + F.kick; a.vx += (Math.random() - 0.5) * kk; a.vy += (Math.random() - 0.5) * kk;
      const dx = a.x - P.x, dy = a.y - P.y, d = Math.hypot(dx, dy);
      if (d < 130 && d > 0.1) { const k = (1 - d / 130) * 1600 * dt; a.vx += (dx / d) * k; a.vy += (dy / d) * k; }
      a.vx *= 0.955; a.vy *= 0.955;
      const v = Math.hypot(a.vx, a.vy);
      if (v > 260) { a.vx *= 260 / v; a.vy *= 260 / v; }
      a.x = (a.x + a.vx * dt + W) % W; a.y = (a.y + a.vy * dt + H) % H;
      a.heat += (Math.min(1, v / 150) - a.heat) * 0.06;
    }
  };
  F.draw = (ctx, bonds = 0.4) => {
    const A = F.atoms, rb = F.s * 1.25, paths = [new Path2D(), new Path2D(), new Path2D()];
    for (let k = 0; k < F.pairs.length; k += 3) {
      const r = F.pairs[k + 2];
      if (r > rb) continue;
      const a = A[F.pairs[k]], b = A[F.pairs[k + 1]];
      if (!a || !b) continue;
      if (Math.abs(a.x - b.x) > F.W / 2 || Math.abs(a.y - b.y) > F.H / 2) continue;
      const q = Math.min(2, Math.floor((r / rb) * 3));
      paths[q].moveTo(a.x, a.y); paths[q].lineTo(b.x, b.y);
    }
    ctx.lineWidth = 1;
    paths.forEach((p, q) => { ctx.strokeStyle = `rgba(150,235,242,${(bonds * (1 - q / 3)).toFixed(3)})`; ctx.stroke(p); });
    const S = F.spr[0].width / 2;
    for (const a of A) ctx.drawImage(F.spr[Math.min(BUCKETS - 1, Math.round(a.heat * (BUCKETS - 1)))], a.x - S, a.y - S);
  };
  return F;
}

/* Paint straight into the stage's background canvas and hand it to the glass as a texture. */
function animateStage(stage, paint, fps = 30) {
  const st = { on: true, last: 0 };
  const cv = stage.bgCanvas;
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (!stage.visible || document.hidden || RM) return;
    if (now - st.last < 1000 / fps - 2) return;
    const dt = Math.min(1 / 20, (now - (st.last || now)) / 1000) || 1 / fps;
    st.last = now;
    const ctx = cv.getContext("2d");
    ctx.setTransform(stage.dpr, 0, 0, stage.dpr, 0, 0);
    paint(ctx, stage.width, stage.height, dt);
    stage.backend.background(cv);
    stage.wake();
  };
  requestAnimationFrame(frame);
}


/* ================= Hero: a crystal melts into a liquid behind real glass ================= */
const heroEl = $("#heroStage"), hero = $(".hero");
let heroF = null;
if (heroEl) {
  const narrow = () => innerWidth < 960;
  // The melt starts beside the app window and spreads left, the way a heated crystal gives way.
  heroF = Fluid({ spacing: narrow() ? 46 : 58, radius: 3.1, melt: RM ? 2 : 0,
    front: (u, v) => 0.12 + (narrow() ? v * 0.75 : (1 - u) * 0.75) + Math.random() * 0.14 });
  const paintHero = (ctx, W, H, dt) => {
    heroF.resize(W, H, narrow() ? 46 : 58);
    if (dt) heroF.step(dt);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#03161c"); g.addColorStop(0.55, "#052a33"); g.addColorStop(1, "#041b22");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.72, H * 0.45, 0, W * 0.72, H * 0.45, Math.max(W, H) * 0.6);
    glow.addColorStop(0, "rgba(31,181,196,.22)"); glow.addColorStop(0.5, "rgba(255,122,89,.05)"); glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    heroF.draw(ctx, 0.34);
    // Keep the words readable: the liquid fades out behind the text column.
    let v;
    if (!narrow()) {
      v = ctx.createLinearGradient(0, 0, W, 0);
      v.addColorStop(0, "rgba(3,22,28,.9)"); v.addColorStop(0.34, "rgba(3,22,28,.78)"); v.addColorStop(0.56, "rgba(3,22,28,.1)"); v.addColorStop(1, "rgba(3,22,28,0)");
    } else {
      v = ctx.createLinearGradient(0, 0, 0, H);
      v.addColorStop(0, "rgba(3,22,28,.86)"); v.addColorStop(0.5, "rgba(3,22,28,.7)"); v.addColorStop(1, "rgba(3,22,28,.35)");
    }
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    const top = ctx.createLinearGradient(0, 0, 0, 110);
    top.addColorStop(0, "rgba(3,22,28,1)"); top.addColorStop(1, "rgba(3,22,28,0)");
    ctx.fillStyle = top; ctx.fillRect(0, 0, W, 110);
  };
  const stage = new GlassStage(heroEl, { renderer: "webgl2", maxDpr: 1.5, light: { rim: 1, shadow: 0.2, edge: 18 },
    background: (ctx, w, h) => paintHero(ctx, w, h, 0) });
  if (stage.renderer === "webgl2") {
    document.documentElement.classList.add("wgl");
    const panel = { tint: "#06323c", tintAmount: 0.42, refraction: 26, frost: 9, chroma: 1.8, magnify: 0.04 };
    const demo = $(".hero .demo");
    if (demo) new GlassSurface(stage, demo, { ...panel, radius: 26 });
    for (const el of document.querySelectorAll(".hero .badge,.hero .cmdpill,.hero .btn.ghost")) {
      el.style.backdropFilter = el.style.webkitBackdropFilter = "";
      new GlassSurface(stage, el, { tint: "#0a3b45", tintAmount: 0.28, refraction: 20, frost: 2.5, chroma: 2, magnify: 0.08 });
    }
  }
  hero.addEventListener("pointermove", (e) => { const r = heroEl.getBoundingClientRect(); heroF.ptr.x = e.clientX - r.left; heroF.ptr.y = e.clientY - r.top; }, { passive: true });
  hero.addEventListener("pointerleave", () => { heroF.ptr.x = heroF.ptr.y = -1e4; });
  // Landing: the crystal starts to melt as the intro parts, and is fully liquid about 2.6 s later.
  if (!RM) {
    const start = () => {
      const t0 = performance.now() + 150;
      const heat = (now) => { heroF.melt = Math.max(0, (now - t0) / 2600) * 1.15; if (heroF.melt < 1.15) requestAnimationFrame(heat); };
      requestAnimationFrame(heat);
    };
    if (document.documentElement.classList.contains("go")) start(); else addEventListener("lammps:go", start, { once: true });
    // Scrolling stirs the liquid: faster scrolls put more energy into the atoms.
    let ly = scrollY, lt = performance.now();
    addEventListener("scroll", () => {
      const now = performance.now(), v = Math.abs(scrollY - ly) / Math.max(8, now - lt) * 1000;
      ly = scrollY; lt = now; heroF.kick = Math.min(260, Math.max(heroF.kick, v * 0.35));
    }, { passive: true });
  }
  animateStage(stage, paintHero, 30);
}

/* ================= Install view: its own page, opened behind a wave of water ================= */
const WATER = ["#effefd", "#8ff0f3", "#1fb5c4", "#063a44"];
const BACK = ["#fff3ec", "#ffb08f", "#1fb5c4", "#03161c"];
const view = $("#installView"), ivEl = $("#ivStage");
let ivStage = null, ivOpenAt = 0, lastFocus = null, typing = 0;

/* Water fills the view from the bottom, then light plays through it and bubbles rise. */
const BUB = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random(), r: 1.5 + Math.random() * 6, v: 0.03 + Math.random() * 0.06, w: Math.random() * 6 }));
function paintWater(ctx, W, H, dt, t) {
  const k = RM ? 1 : Math.min(1, (performance.now() - ivOpenAt) / 1500), e = 1 - (1 - k) ** 3;
  const level = H * (1.12 - e * 1.3); // the surface rises from below the view to above it
  ctx.fillStyle = "#020d11"; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, Math.max(0, level), 0, H);
  g.addColorStop(0, "#0c5866"); g.addColorStop(0.45, "#063540"); g.addColorStop(1, "#03161c");
  ctx.fillStyle = g;
  const wave = (x) => level + Math.sin(x * 0.008 + t * 1.6) * 14 + Math.sin(x * 0.019 - t * 2.3) * 6;
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W + 12; x += 12) ctx.lineTo(x, wave(x));
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  if (level > -30) {
    ctx.beginPath();
    for (let x = 0; x <= W + 12; x += 12) x ? ctx.lineTo(x, wave(x)) : ctx.moveTo(x, wave(x));
    ctx.strokeStyle = "rgba(220,252,250,.75)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = "rgba(143,240,243,.18)"; ctx.lineWidth = 12; ctx.stroke();
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(0, Math.max(0, level), W, H); ctx.clip();
  // light shafts from the surface
  for (let i = 0; i < 6; i++) {
    const x0 = W * (i / 5) + Math.sin(t * 0.3 + i) * 60, sw = 70 + (i % 3) * 40;
    const sh = ctx.createLinearGradient(0, level, 0, H);
    sh.addColorStop(0, "rgba(160,245,248,.10)"); sh.addColorStop(1, "rgba(160,245,248,0)");
    ctx.fillStyle = sh; ctx.beginPath();
    ctx.moveTo(x0, level); ctx.lineTo(x0 + sw, level); ctx.lineTo(x0 + sw + 180, H); ctx.lineTo(x0 + 120, H); ctx.closePath(); ctx.fill();
  }
  // caustic lines
  ctx.lineWidth = 1.2;
  for (let k2 = 0; k2 < 7; k2++) {
    ctx.strokeStyle = `rgba(143,240,243,${0.05 + 0.03 * (k2 % 3)})`; ctx.beginPath();
    for (let x = 0; x <= W; x += 10) {
      const y = H * (k2 + 0.5) / 7 + Math.sin(x * 0.009 + t * 0.8 + k2) * 16 + Math.sin(x * 0.023 - t * 1.2 + k2 * 2) * 8;
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  // bubbles
  for (const b of BUB) {
    if (dt) { b.y -= b.v * dt * (1 + (1 - k) * 4); if (b.y < -0.05) { b.y = 1.05; b.x = Math.random(); } }
    const x = b.x * W + Math.sin(t * 1.2 + b.w) * 12, y = b.y * H;
    if (y < level) continue;
    ctx.strokeStyle = "rgba(190,248,250,.38)"; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.arc(x, y, b.r, 0, 7); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.beginPath(); ctx.arc(x - b.r * 0.35, y - b.r * 0.35, b.r * 0.22, 0, 7); ctx.fill();
  }
  ctx.restore();
  // keep the reading column calm
  const v = ctx.createLinearGradient(0, 0, W, 0);
  v.addColorStop(0, "rgba(2,13,17,.35)"); v.addColorStop(0.5, "rgba(2,13,17,.15)"); v.addColorStop(1, "rgba(2,13,17,.35)");
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}
function ensureStage() {
  if (ivStage || !ivEl) return;
  let t = 0;
  ivStage = new GlassStage(ivEl, { renderer: "webgl2", maxDpr: 1.5, background: (ctx, w, h) => paintWater(ctx, w, h, 0, t) });
  if (ivStage.renderer === "webgl2") {
    document.documentElement.classList.add("wgl-iv");
    const clear = { tint: "#0a3b45", tintAmount: 0.3, refraction: 22, frost: 3, chroma: 2, magnify: 0.06 };
    const panel = { tint: "#04262e", tintAmount: 0.5, refraction: 24, frost: 8, chroma: 1.6, magnify: 0.03 };
    for (const el of view.querySelectorAll(".ul")) new GlassSurface(ivStage, el, clear);
    for (const el of view.querySelectorAll(".req")) new GlassSurface(ivStage, el, { ...panel, radius: 24 });
  }
  animateStage(ivStage, (ctx, w, h, dt) => { t += dt; paintWater(ctx, w, h, dt, t); }, 30);
}

/* The commands type themselves once the view has settled. */
function typeCmds() {
  if (RM) return;
  const run = ++typing, pres = [...view.querySelectorAll(".cmd pre")];
  const texts = pres.map((p) => p.textContent);
  pres.forEach((p) => { p.textContent = ""; p.classList.add("typing"); });
  (async () => {
    await new Promise((r) => setTimeout(r, 500));
    for (let i = 0; i < pres.length; i++) {
      for (let c = 1; c <= texts[i].length; c += 3) {
        if (run !== typing || !pres[i].isConnected) { pres.forEach((p, j) => { if (p.isConnected) { p.textContent = texts[j]; p.classList.remove("typing"); } }); return; }
        pres[i].textContent = texts[i].slice(0, c);
        await new Promise((r) => setTimeout(r, 12));
      }
      pres[i].textContent = texts[i]; pres[i].classList.remove("typing");
    }
  })();
}

function openInstall(from, instant) {
  if (!view || !view.hidden) return Promise.resolve();
  lastFocus = document.activeElement;
  const show = () => {
    view.hidden = false;
    document.documentElement.classList.add("iv-open");
    view.scrollTop = 0;
    view.classList.remove("play"); void view.offsetWidth; view.classList.add("play");
    ivOpenAt = performance.now();
    ensureStage();
    ivStage?.resize(); ivStage?.wake();
  };
  const done = () => { view.querySelector(".iv-back")?.focus({ preventScroll: true }); typeCmds(); };
  try { history.replaceState(null, "", "#install"); } catch {}
  if (instant || RM) { show(); done(); return Promise.resolve(); }
  return sweep({ from, colors: WATER, stripe: 58, change: show }).then(done);
}
function closeInstall(from) {
  if (!view || view.hidden) return;
  typing++;
  const hide = () => { view.hidden = true; view.classList.remove("play"); document.documentElement.classList.remove("iv-open"); };
  const after = () => { lastFocus?.focus?.({ preventScroll: true }); try { history.replaceState(null, "", location.pathname + location.search); } catch {} };
  if (RM) { hide(); after(); return; }
  sweep({ from, colors: BACK, stripe: 58, page: view, change: hide }).then(after);
}
document.addEventListener("click", (e) => {
  const o = e.target.closest('[data-open-install],a[href="#install"]');
  if (o && !e.metaKey && !e.ctrlKey) { e.preventDefault(); openInstall(o); return; }
  const c = e.target.closest("[data-close-install]");
  if (c) { e.preventDefault(); closeInstall(c); }
});
addEventListener("keydown", (e) => {
  if (!view || view.hidden) return;
  if (e.key === "Escape") { closeInstall(view.querySelector(".iv-back")); return; }
  if (e.key === "Tab") {
    const f = [...view.querySelectorAll("a[href],button:not([disabled]),[tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
addEventListener("hashchange", () => { if (location.hash === "#install") openInstall(null, true); });
if (location.hash === "#install") {
  const go = () => openInstall(null, true);
  if (document.documentElement.classList.contains("go") || RM) go(); else addEventListener("lammps:go", go, { once: true });
}
document.documentElement.classList.add("lg-ready");
