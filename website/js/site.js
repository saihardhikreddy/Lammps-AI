/* LAMMPS-AI site module.
   The glass is Liquid Glass UI (vendor/liquid-glass-ui, MIT, Bilal Abdullah Gürşen), used the way the
   Liquid Glass Builder site uses it: GlassSlideToConfirm, sweepPage and pullPage, with its landing values.
   The hero's background is a live liquid on the same plain, grid-lined backdrop that site uses. */
const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s) => document.querySelector(s);
const STOPS = [[0, [150, 152, 160]], [0.45, [214, 216, 222]], [0.7, [244, 244, 245]], [0.85, [124, 176, 255]], [1, [50, 145, 255]]];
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
    paths.forEach((p, q) => { ctx.strokeStyle = `rgba(220,222,230,${(bonds * (1 - q / 3)).toFixed(3)})`; ctx.stroke(p); });
    const S = F.spr[0].width / 2;
    for (const a of A) ctx.drawImage(F.spr[Math.min(BUCKETS - 1, Math.round(a.heat * (BUCKETS - 1)))], a.x - S, a.y - S);
  };
  return F;
}


/* ================= Hero backdrop: the reference site's plain grid, with a liquid living on it ================= */
const cv = $("#heroBg");
if (cv) {
  const ctx = cv.getContext("2d"), hero = $(".hero");
  const narrow = () => innerWidth < 960;
  const F = Fluid({ spacing: narrow() ? 52 : 64, radius: 2.6, melt: RM ? 2 : 0,
    front: (u, v) => 0.12 + Math.hypot(u - 0.5, v - 0.42) * 1.2 + Math.random() * 0.12 });
  let W = 0, H = 0, dpr = 1;
  const fit = () => {
    const r = cv.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; cv.width = Math.max(1, W * dpr | 0); cv.height = Math.max(1, H * dpr | 0);
    F.resize(W, H, narrow() ? 52 : 64); paint(0);
  };
  function paint(dt) {
    if (!W) return;
    if (dt) F.step(dt);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#08090a"; ctx.fillRect(0, 0, W, H);
    // The fine grid, centred and fading to nothing at its edge (plainBackdrop on the reference site).
    const cell = 40, cols = Math.ceil(W / cell) + 1, rows = Math.ceil(H / cell) + 1;
    const x0 = Math.round(W / 2 - (cols * cell) / 2), y0 = Math.round(H * 0.42 - (rows * cell) / 2);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const d = Math.hypot((c - (cols - 1) / 2) / (cols / 2), (r - (rows - 1) / 2) / (rows / 2));
      const a = Math.min(1, Math.max(0, (1 - d) / 0.45)) * 0.1;
      if (a <= 0) continue;
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      ctx.fillRect(x0 + c * cell, y0 + r * cell, cell, 1);
      ctx.fillRect(x0 + c * cell, y0 + r * cell, 1, cell);
    }
    ctx.globalAlpha = 0.55;
    F.draw(ctx, 0.22);
    ctx.globalAlpha = 1;
    // Keep the headline and the slide calm: the liquid thins out behind them.
    const g = ctx.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.max(W * 0.42, 320));
    g.addColorStop(0, "rgba(8,9,10,.82)"); g.addColorStop(0.7, "rgba(8,9,10,.45)"); g.addColorStop(1, "rgba(8,9,10,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const b = ctx.createLinearGradient(0, H - 160, 0, H);
    b.addColorStop(0, "rgba(8,9,10,0)"); b.addColorStop(1, "rgba(8,9,10,1)");
    ctx.fillStyle = b; ctx.fillRect(0, H - 160, W, 160);
  }
  new ResizeObserver(fit).observe(cv);
  let vis = true;
  new IntersectionObserver(([e]) => { vis = e.isIntersecting; }).observe(cv);
  hero.addEventListener("pointermove", (e) => { const r = cv.getBoundingClientRect(); F.ptr.x = e.clientX - r.left; F.ptr.y = e.clientY - r.top; }, { passive: true });
  hero.addEventListener("pointerleave", () => { F.ptr.x = F.ptr.y = -1e4; });
  if (!RM) {
    const start = () => {
      const t0 = performance.now() + 150;
      const heat = (now) => { F.melt = Math.max(0, (now - t0) / 2600) * 1.4; if (F.melt < 1.4) requestAnimationFrame(heat); };
      requestAnimationFrame(heat);
    };
    if (document.documentElement.classList.contains("go")) start(); else addEventListener("lammps:go", start, { once: true });
    let ly = scrollY, lt = performance.now();
    addEventListener("scroll", () => {
      const now = performance.now(), v = Math.abs(scrollY - ly) / Math.max(8, now - lt) * 1000;
      ly = scrollY; lt = now; F.kick = Math.min(260, Math.max(F.kick, v * 0.35));
    }, { passive: true });
    let last = 0;
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (!vis || document.hidden || now - last < 31) return;
      const dt = Math.min(1 / 20, (now - (last || now)) / 1000) || 1 / 30; last = now;
      paint(dt);
    };
    requestAnimationFrame(loop);
  }
}

/* ================= Liquid Glass UI: the slide and the page turn, exactly as on the reference site ================= */
const LANDING_TURN = { from: "center", colors: null, tune: { edge: 30, tones: 0.15, linger: 0.3, sink: 1, beat: 380 } };
import("../vendor/liquid-glass-ui/kit.js").then((kit) => {
  // The page's open and close go through this: it returns true when the kit's sweep is playing and will call change().
  window.__kitSweep = (el, change) => {
    try {
      const work = new Promise((r) => setTimeout(r, kit.SWEEP.gather));
      const from = el && el.isConnected ? el : document.body;
      return !!kit.sweepPage({ ...kit.sweepFrom(from, LANDING_TURN.from), under: null, colors: LANDING_TURN.colors, tune: LANDING_TURN.tune, work, change });
    } catch { return false; }
  };
  const host = $("#heroSlide");
  if (!host) return;
  let unmount = () => {}, unpull = () => {};
  const mount = () => {
    unmount(); unpull();
    host.replaceChildren();
    const keep = document.createElement("div");
    keep.className = "hero-keep";
    keep.setAttribute("data-sweep-keep", "");
    host.append(keep);
    const el = kit.createElement(kit.GlassSlideToConfirm, { size: "xl", fill: false, pendingLabel: "Opening", successLabel: "Opening",
      onConfirm: () => window.openInstall?.(keep.querySelector('[role="slider"]')) }, "Slide to install");
    unmount = kit.mountElement(keep, el);
    requestAnimationFrame(() => {
      const pill = keep.querySelector('[role="slider"]');
      if (pill) unpull = kit.pullPage(pill, LANDING_TURN.from);
    });
  };
  mount();
  // After the install view closes, the slide is put back at the start.
  addEventListener("lammps:install-closed", () => setTimeout(mount, 60));
  document.documentElement.classList.add("kit-ready");
}).catch(() => {});
