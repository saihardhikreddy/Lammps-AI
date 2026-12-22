/* Card thumbnails: a tiny live picture of each starter system (molten metal, water, a Lennard-Jones
   fluid, a stress autocorrelation decaying). Canvas 2D only; each one runs only while it is on
   screen and the page is visible, and stands still for prefers-reduced-motion. */
(function () {
    "use strict";
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const states = new WeakMap();
    const visible = new Set();
    let raf = 0;

    // deterministic noise so every thumbnail looks the same on each load
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

    const ACCENT = { metal: [255, 154, 92], water: [111, 211, 255], lj: [124, 176, 255], gk: [79, 214, 160] };
    const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    function backdrop(ctx, W, H, c) {
        ctx.clearRect(0, 0, W, H);
        const g = ctx.createRadialGradient(W * 0.3, H * 0.25, 0, W * 0.3, H * 0.25, W * 0.95);
        g.addColorStop(0, rgba(c, 0.10));
        g.addColorStop(1, "rgba(10,11,13,0)");
        ctx.fillStyle = "#0b0c0e";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = "rgba(255,255,255,0.045)";
        ctx.lineWidth = 1;
        for (let x = 20; x < W; x += 20) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
        for (let y = 20; y < H; y += 20) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
    }

    function ball(ctx, x, y, r, c, light) {
        const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
        g.addColorStop(0, light ? "#ffffff" : rgba([Math.min(255, c[0] + 80), Math.min(255, c[1] + 80), Math.min(255, c[2] + 80)], 1));
        g.addColorStop(0.55, rgba(c, 1));
        g.addColorStop(1, rgba([c[0] * 0.35, c[1] * 0.35, c[2] * 0.35], 1));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    // ── the four systems ─────────────────────────────────────────────────────
    const SYSTEMS = {
        metal: {
            init(W, H) {
                const atoms = [];
                const n = 5, a = W / (n + 1);
                for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
                    atoms.push({ x0: a * (i + 1) + (j % 2 ? a / 2 : 0) - a / 4, y0: a * (j + 1),
                                 px: rnd() * 6.28, py: rnd() * 6.28, fx: 0.7 + rnd(), fy: 0.7 + rnd(), dx: (rnd() - 0.5) * 2, dy: (rnd() - 0.5) * 2 });
                }
                return { atoms };
            },
            draw(ctx, W, H, t, s) {
                const c = ACCENT.metal;
                backdrop(ctx, W, H, c);
                // a 9 s cycle: crystal, heating (amplitude grows), liquid (atoms wander), quench
                const ph = (t / 9) % 1;
                const melt = ph < 0.25 ? 0 : ph < 0.5 ? (ph - 0.25) / 0.25 : ph < 0.8 ? 1 : 1 - (ph - 0.8) / 0.2;
                const amp = 1.2 + 4 * melt, wander = 14 * melt * melt;
                for (const p of s.atoms) {
                    const x = p.x0 + amp * Math.sin(t * 6 * p.fx + p.px) + wander * Math.sin(t * 0.7 * p.fy + p.px) * p.dx;
                    const y = p.y0 + amp * Math.cos(t * 6 * p.fy + p.py) + wander * Math.cos(t * 0.6 * p.fx + p.py) * p.dy;
                    ball(ctx, x, y, 7.2, [Math.round(c[0] - 40 * (1 - melt)), Math.round(c[1] - 30 * (1 - melt)), c[2] - 20]);
                }
            },
        },
        water: {
            init(W, H) {
                const mols = [];
                for (let k = 0; k < 7; k++) mols.push({ x: rnd() * W, y: rnd() * H, vx: (rnd() - 0.5) * 10, vy: (rnd() - 0.5) * 10, a: rnd() * 6.28, w: (rnd() - 0.5) * 1.6 });
                return { mols, last: null };
            },
            draw(ctx, W, H, t, s) {
                const c = ACCENT.water;
                backdrop(ctx, W, H, c);
                const dt = s.last === null ? 0 : Math.min(0.05, t - s.last);
                s.last = t;
                const half = 52.24 * Math.PI / 180;   // half of the 104.5 degree H-O-H angle
                for (const m of s.mols) {
                    m.x = (m.x + m.vx * dt + W) % W; m.y = (m.y + m.vy * dt + H) % H; m.a += m.w * dt;
                    const hx = (d) => m.x + 11 * Math.cos(m.a + d), hy = (d) => m.y + 11 * Math.sin(m.a + d);
                    ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 2;
                    for (const d of [half, -half]) { ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(hx(d), hy(d)); ctx.stroke(); }
                    ball(ctx, m.x, m.y, 7.5, c);
                    for (const d of [half, -half]) ball(ctx, hx(d), hy(d), 4, [235, 240, 245], true);
                }
            },
        },
        lj: {
            init(W, H) {
                const ps = [];
                for (let k = 0; k < 16; k++) ps.push({ x: 12 + rnd() * (W - 24), y: 12 + rnd() * (H - 24), vx: (rnd() - 0.5) * 50, vy: (rnd() - 0.5) * 50 });
                return { ps, last: null };
            },
            draw(ctx, W, H, t, s) {
                const c = ACCENT.lj, r = 7;
                backdrop(ctx, W, H, c);
                const dt = s.last === null ? 0 : Math.min(0.04, t - s.last);
                s.last = t;
                // soft repulsion between neighbours keeps it fluid-like, walls reflect
                for (let i = 0; i < s.ps.length; i++) for (let j = i + 1; j < s.ps.length; j++) {
                    const a = s.ps[i], b = s.ps[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, lim = (2.3 * r) ** 2;
                    if (d2 < lim && d2 > 0.01) {
                        const f = 900 * (1 - d2 / lim) / Math.sqrt(d2);
                        a.vx -= f * dx * dt; a.vy -= f * dy * dt; b.vx += f * dx * dt; b.vy += f * dy * dt;
                    }
                }
                for (const p of s.ps) {
                    const sp = Math.hypot(p.vx, p.vy), target = 38;
                    p.vx *= 1 + 0.6 * dt * (target / (sp || 1) - 1); p.vy *= 1 + 0.6 * dt * (target / (sp || 1) - 1);   // a thermostat
                    p.x += p.vx * dt; p.y += p.vy * dt;
                    if (p.x < r) { p.x = r; p.vx = Math.abs(p.vx); } if (p.x > W - r) { p.x = W - r; p.vx = -Math.abs(p.vx); }
                    if (p.y < r) { p.y = r; p.vy = Math.abs(p.vy); } if (p.y > H - r) { p.y = H - r; p.vy = -Math.abs(p.vy); }
                    ball(ctx, p.x, p.y, r, c);
                }
            },
        },
        gk: {
            init() { return {}; },
            draw(ctx, W, H, t) {
                const c = ACCENT.gk;
                backdrop(ctx, W, H, c);
                const x0 = 14, y0 = H * 0.62, w = W - 24, amp = H * 0.44;
                ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 1.2;
                ctx.beginPath(); ctx.moveTo(x0, 12); ctx.lineTo(x0, H - 12); ctx.moveTo(x0, y0); ctx.lineTo(W - 8, y0); ctx.stroke();
                const f = (u) => Math.exp(-u * 4.2) * Math.cos(u * 15);
                const prog = Math.min(1, ((t / 5) % 1.25));   // draw over 5 s, hold briefly
                const n = Math.max(2, Math.floor(80 * prog));
                // the running integral (shaded) is what Green-Kubo turns into a viscosity
                ctx.beginPath(); ctx.moveTo(x0, y0);
                for (let i = 0; i <= n; i++) { const u = i / 80; ctx.lineTo(x0 + u * w, y0 - amp * f(u)); }
                ctx.lineTo(x0 + (n / 80) * w, y0); ctx.closePath();
                ctx.fillStyle = rgba(c, 0.16); ctx.fill();
                ctx.beginPath();
                for (let i = 0; i <= n; i++) { const u = i / 80; const X = x0 + u * w, Y = y0 - amp * f(u); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }
                ctx.strokeStyle = rgba(c, 1); ctx.lineWidth = 2.4; ctx.lineJoin = "round"; ctx.stroke();
                const u = n / 80, hx = x0 + u * w, hy = y0 - amp * f(u);
                ctx.fillStyle = rgba(c, 0.25); ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill();
                ball(ctx, hx, hy, 3.6, c, true);
            },
        },
    };

    // ── lifecycle ────────────────────────────────────────────────────────────
    function setup(cv) {
        if (states.has(cv)) return;
        const sys = SYSTEMS[cv.dataset.thumb];
        if (!sys) return;
        const ctx = cv.getContext("2d");
        const st = { sys, ctx, data: sys.init(cv.width, cv.height), t: 0, speed: 1, prev: null };
        states.set(cv, st);
        const card = cv.closest(".qp, .lg-card-host, button");
        if (card) {
            card.addEventListener("pointerenter", () => { st.speed = 2.2; });
            card.addEventListener("pointerleave", () => { st.speed = 1; });
        }
        sys.draw(ctx, cv.width, cv.height, 0.8, st.data);   // a still frame first (and for reduced motion)
        io.observe(cv);
    }

    function frame(now) {
        raf = 0;
        if (document.hidden || reduce.matches || !visible.size) return;
        for (const cv of visible) {
            const st = states.get(cv);
            if (!st || !cv.isConnected) { visible.delete(cv); continue; }
            const dt = st.prev === null ? 0 : Math.min(0.05, (now - st.prev) / 1000);
            st.prev = now;
            st.t += dt * st.speed;
            st.sys.draw(st.ctx, cv.width, cv.height, st.t, st.data);
        }
        raf = requestAnimationFrame(frame);
    }
    const kick = () => { if (!raf && visible.size && !document.hidden && !reduce.matches) raf = requestAnimationFrame(frame); };

    const io = new IntersectionObserver((entries) => {
        for (const e of entries) {
            const st = states.get(e.target);
            if (e.isIntersecting) { visible.add(e.target); if (st) st.prev = null; } else visible.delete(e.target);
        }
        kick();
    });
    document.addEventListener("visibilitychange", () => { for (const cv of visible) { const st = states.get(cv); if (st) st.prev = null; } kick(); });
    reduce.addEventListener?.("change", kick);

    const scan = () => document.querySelectorAll("canvas.qp-thumb").forEach(setup);
    scan();
    // "New chat" puts the starter cards back as fresh nodes
    const chat = document.getElementById("chat-messages");
    if (chat) new MutationObserver(scan).observe(chat, { childList: true, subtree: true });
})();
