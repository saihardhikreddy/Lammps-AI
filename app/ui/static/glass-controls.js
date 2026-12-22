/* γLAMMPS: the app's controls drawn by Liquid Glass UI (vendor/liquid-glass-ui-full, MIT,
   Bilal Abdullah Gürşen), the same components as liquid-glass-builder.vercel.app, unmodified.

   Each native control stays in the page, hidden, as the source of truth: the app's own code keeps
   reading and setting it (value, checked, disabled, the "active" class, its text). The glass
   component next to it mirrors that state and writes user input back into it, firing the same
   input / change / click events the app already listens for.

   Sliders -> RangeSlider · selects -> GlassSelect · checkboxes -> Switch · button groups -> GlassTabs
   buttons -> GlassButton · long actions -> GlassActionButton · small cards -> GlassCard */
import {
  mount, h, GlassButton, GlassActionButton, GlassTabs, RangeSlider, Switch, GlassSelect, GlassCard,
  GlassButtonGroup, GlassButtonGroupItem,
} from "./vendor/liquid-glass-ui-full/liquid-glass-ui.js";

const SCOPE = ".app-body, #api-key-modal";   // the app tabs and the key dialog; the home view is the website and keeps its own glass
const done = new WeakSet();

/* ── plumbing ─────────────────────────────────────────────────────────────────────────── */

function host(native, cls, tag = "span") {
  const el = document.createElement(tag);
  el.className = `lg-host ${cls}`;
  native.before(el);
  native.dataset.lgNative = "";   // an attribute, not a class: the app rewrites some className strings
  return el;
}

// Hear the app setting .value / .checked from code, not only from the user.
function watchProp(el, prop, cb) {
  const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), prop)
    || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, prop);
  if (!d || !d.set) return (v) => { el[prop] = v; };
  Object.defineProperty(el, prop, {
    configurable: true,
    get() { return d.get.call(this); },
    set(v) { d.set.call(this, v); cb(); },
  });
  return (v) => d.set.call(el, v);   // write without echoing back
}

function fire(el, ...types) {
  for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
}

const hiddenByApp = (el) => el.classList.contains("hidden") || el.style.display === "none" || el.hidden;

function mirrorVisibility(native, hostEl) {
  const sync = () => { hostEl.style.display = hiddenByApp(native) ? "none" : ""; };
  new MutationObserver(sync).observe(native, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
  sync();
}

/* Mount a component and return sync(): it re-reads the native control and re-renders only when a
   value changed. Callbacks are made once, so the component keeps its glass instead of rebuilding it. */
function live(el, Comp, build, text) {
  let props = build(), kid = text?.(), key = JSON.stringify([props, kid]);
  const m = text ? mount(el, Comp, props, kid) : mount(el, Comp, props);
  return () => {
    const next = build(), k = text?.(), nk = JSON.stringify([next, k]);
    if (nk === key) return;
    props = next; kid = k; key = nk;
    text ? m.update(next, k) : m.update(next);
  };
}

/* ── RangeSlider ──────────────────────────────────────────────────────────────────────── */

function glassRange(input) {
  const el = host(input, "lg-range", "div");
  const n = (v, d) => (v === "" || v == null || isNaN(+v) ? d : +v);
  let write = (v) => { input.value = v; };
  const onChange = (v) => { write(String(v)); fire(input, "input", "change"); sync(); };
  const sync = live(el, RangeSlider, () => ({
    value: n(input.value, 0), min: n(input.min, 0), max: Math.max(n(input.max, 100), n(input.min, 0) + 1e-9),
    step: input.step === "any" ? 0.01 : n(input.step, 1), label: "", showValue: false, size: "sm",
    disabled: input.disabled, onChange,
  }));
  write = watchProp(input, "value", () => sync());
  new MutationObserver(() => sync())
    .observe(input, { attributes: true, attributeFilter: ["min", "max", "step", "value", "disabled"] });
  mirrorVisibility(input, el);
}

/* ── GlassSelect ──────────────────────────────────────────────────────────────────────── */

function glassSelect(sel) {
  const wide = sel.classList.contains("w-full");
  const el = host(sel, wide ? "lg-select" : "lg-select-inline", wide ? "div" : "span");
  let write = (v) => { sel.value = v; };
  const onValueChange = (v) => { if (v == null) return; write(v); fire(sel, "input", "change"); sync(); };
  const sync = live(el, GlassSelect, () => ({
    label: "", "aria-label": sel.getAttribute("aria-label") || sel.title || sel.id,
    options: [...sel.options].map((o) => ({ value: o.value, label: o.textContent.trim(), disabled: o.disabled })),
    value: sel.value || null, disabled: sel.disabled, className: wide ? "lg-select-field" : "lg-select-compact",
    onValueChange,
  }));
  write = watchProp(sel, "value", () => sync());
  new MutationObserver(() => sync())
    .observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled"] });
  sel.addEventListener("change", () => sync());
  mirrorVisibility(sel, el);
}

/* ── Switch ───────────────────────────────────────────────────────────────────────────── */

function glassSwitch(box) {
  const el = host(box, "lg-switch");
  let write = (v) => { box.checked = v; };
  const onChange = (on) => { write(on); fire(box, "input", "change"); sync(); };
  const sync = live(el, Switch, () => ({ checked: box.checked, label: "", size: "sm", disabled: box.disabled, onChange }));
  write = watchProp(box, "checked", () => sync());
  new MutationObserver(() => sync()).observe(box, { attributes: true, attributeFilter: ["disabled"] });
  mirrorVisibility(box, el);
}

/* ── GlassTabs: a row of buttons where one is "active" ────────────────────────────────── */

const isActive = (b) => b.classList.contains("active") || b.classList.contains("text-accent");

function glassTabs(group, items, label) {
  if (items.some((b) => done.has(b))) return;
  items.forEach((b) => done.add(b));
  // The app rebuilt this group's buttons: replace its glass tabs, never stack a second row
  if (group.__lgTabs) { group.__lgTabs.mo.disconnect(); group.__lgTabs.outer.remove(); }
  // a caption in the same row ("Color:", "Speed:") stays visible beside the glass tabs
  const captions = [...group.children].filter((c) => !items.includes(c) && c.textContent.trim());
  const outer = host(group, "lg-tabs");
  let el = outer;
  if (captions.length) {
    outer.classList.add("lg-tabs-captioned");
    for (const c of captions) { const t = document.createElement("span"); t.className = c.className; t.textContent = c.textContent.trim(); outer.append(t); }
    el = document.createElement("span");
    outer.append(el);
  }
  const onValueChange = (v) => { const b = items[+v]; if (b && !isActive(b)) b.click(); };
  const sync = live(el, GlassTabs, () => ({
    "aria-label": label, size: "sm", value: String(Math.max(0, items.findIndex(isActive))),
    options: items.map((b, i) => ({ value: String(i), label: b.textContent.trim() })),
    onValueChange,
  }));
  const mo = new MutationObserver(() => sync());
  items.forEach((b) => mo.observe(b, { attributes: true, attributeFilter: ["class"], childList: true, characterData: true, subtree: true }));
  group.__lgTabs = { outer, mo };
  mirrorVisibility(group, outer);
}

/* ── GlassButton / GlassActionButton ──────────────────────────────────────────────────── */

const LAYOUT = /^(w-full|flex-1|grow|shrink-0|ml-auto|mr-auto|mx-auto|self-\w+|justify-self-\w+|col-span-\d+|m[trblxy]?-[\d.]+)$/;
// Buttons whose work is one promise: the glass shows pending, then the real outcome. The app's
// handlers resolve even when they fail, so each one checks what it was meant to do.
const shown = (id) => { const e = document.getElementById(id); return !!e && !e.classList.contains("hidden") && e.style.display !== "none"; };
const ACTIONS = {
  "btn-doctor-run": {
    label: "Analyse and fix", pending: "Analysing", success: "Repaired", error: "Nothing to analyse",
    run: async () => {
      if (!document.getElementById("doctor-input")?.value.trim()) { window.submitDoctorScript?.(); throw new Error("empty"); }
      await window.submitDoctorScript?.();
    },
  },
  "btn-save-key": {
    pending: "Connecting", success: "Connected", error: "Not connected",
    run: async () => { await window.saveApiKey?.(); if (shown("api-key-modal")) throw new Error("rejected"); },
  },
};

function label(btn) {
  return (btn.textContent || "").replace(/\s+/g, " ").trim() || btn.title || btn.getAttribute("aria-label") || "";
}

const PRIMARY = { background: "#fff", color: "#171717" };
const SECONDARY = { fontSize: 13 };

function glassButton(btn) {
  const primary = btn.classList.contains("btn-primary");
  const small = btn.classList.contains("btn-sm") || /\btext-(xs|\[1[01]px\])\b/.test(btn.className);
  const layout = [...btn.classList].filter((c) => LAYOUT.test(c)).join(" ");
  const el = host(btn, `lg-button ${layout}`);
  const wide = layout.includes("w-full") ? "w-full" : "";
  const look = primary ? { material: "tinted", style: PRIMARY, className: wide } : { material: "clear", style: SECONDARY, className: wide };
  const size = primary && !small ? "md" : "sm";
  const action = ACTIONS[btn.id];
  const text = action?.label ? () => action.label : () => label(btn);
  if (action) {
    // The action button sizes its label when it mounts: in a hidden panel that reads as zero and
    // the label stays clipped, so it mounts the first time its row is on screen.
    const start = () => {
      const onAction = () => action.run();
      const sync = live(el, GlassActionButton, () => ({
        ...look, size, disabled: btn.disabled, type: "button", resetAfter: 1600,
        pendingLabel: action.pending, successLabel: action.success, errorLabel: action.error, onAction,
      }), text);
      new MutationObserver(() => sync()).observe(btn, { attributes: true, attributeFilter: ["disabled"] });
    };
    const row = el.parentElement;
    if (row.offsetParent && row.getBoundingClientRect().width > 0) start();
    else {
      const io = new IntersectionObserver((seen) => {
        if (seen.some((e) => e.boundingClientRect.width > 0)) { io.disconnect(); start(); }
      });
      io.observe(row);
    }
  } else {
    const onClick = () => btn.click();
    const sync = live(el, GlassButton, () => ({
      ...look, size, disabled: btn.disabled, type: "button",
      title: btn.title || undefined, onClick,
    }), text);
    new MutationObserver(() => sync())
      .observe(btn, { attributes: true, attributeFilter: ["disabled", "title"], childList: true, characterData: true, subtree: true });
  }
  mirrorVisibility(btn, el);
}

/* ── GlassButtonGroup: 2 to 5 related small actions in one row share one body of glass ──── */

const smallBtn = (b) => b.classList.contains("btn-sm") || /\btext-(xs|\[1[01]px\])\b/.test(b.className);

function glassToolbar(items, name) {
  items.forEach((b) => done.add(b));
  const el = host(items[0], "lg-toolbar");
  items.slice(1).forEach((b) => { b.dataset.lgNative = ""; });
  const clicks = items.map((b) => () => b.click());
  let key = null, m = null;
  const render = () => {
    const shown = items.map((b, i) => [b, i]).filter(([b]) => !hiddenByApp(b));
    const next = JSON.stringify(shown.map(([b, i]) => [i, label(b), b.disabled, b.title]));
    if (next === key) return;
    key = next;
    el.style.display = shown.length ? "" : "none";
    const props = { "aria-label": name, size: "sm", className: "bg-neutral-900 text-white", style: SECONDARY };
    const kids = shown.map(([b, i]) => h(GlassButtonGroupItem,
      { key: i, onClick: clicks[i], disabled: b.disabled, title: b.title || undefined }, label(b)));
    if (m) m.update(props, ...kids); else m = mount(el, GlassButtonGroup, props, ...kids);
  };
  render();
  const mo = new MutationObserver(render);
  items.forEach((b) => mo.observe(b, { attributes: true, attributeFilter: ["class", "style", "hidden", "disabled", "title"], childList: true, characterData: true, subtree: true }));
}

/* ── GlassCard: the small cards (stats, quick starts, links) ──────────────────────────── */

function glassCard(card) {
  // The card's contents stay in the page (the app looks them up by id) until the kit's card has
  // rendered; then the same nodes move into it.
  const inner = [...card.classList].filter((c) => !/^(glass-card|tilt-card|quick-prompt-card)$/.test(c) && !LAYOUT.test(c));
  const outer = [...card.classList].filter((c) => LAYOUT.test(c));
  if (card.classList.contains("quick-prompt-card")) card.dataset.lgCard = "starter";
  if (!inner.some((c) => /^p[xytrbl]?-/.test(c))) inner.push("p-5");
  card.className = `lg-card-host ${outer.join(" ")}`;
  const holder = document.createElement("div");
  holder.className = "lg-card-mount";
  card.prepend(holder);
  const fill = (node) => {
    if (!node || node.dataset.filled) return;
    node.dataset.filled = "1";
    for (const kid of [...card.childNodes]) if (kid !== holder) node.append(kid);
  };
  mount(holder, GlassCard, { className: "lg-card w-full h-full rounded-2xl" },
    h("div", { ref: fill, className: `lg-card-body ${inner.join(" ")}` }));
}

/* ── find and convert ─────────────────────────────────────────────────────────────────── */

// Controls inside a glass host belong to the kit (its own hidden inputs): never convert those again
const mine = (s, sel) => [...s.querySelectorAll(sel)].filter((x) => !done.has(x) && !x.closest(".lg-host, .lgui"));

function enhance() {
  for (const s of document.querySelectorAll(SCOPE)) {
    mine(s, 'input[type="range"]').forEach((x) => { done.add(x); glassRange(x); });
    mine(s, "select").forEach((x) => { done.add(x); glassSelect(x); });
    mine(s, 'input[type="checkbox"]').forEach((x) => { done.add(x); glassSwitch(x); });

    // groups of buttons with one "active": runner mode, colour modes, chart modes, speeds, studio and OS sub-tabs
    const groups = new Map();
    mine(s, '.pill-tab-btn, .ensemble-btn, .sub-dock-item, button[onclick^="setTrajSpeed"]').forEach((b) => {
      const g = b.parentElement;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(b);
    });
    for (const [g, items] of groups) {
      if (items.length < 2) continue;
      const name = g.closest(".glass-card, section")?.querySelector(".step-title, h3, h2")?.textContent?.trim() || "Options";
      glassTabs(g, items, name);
    }

    const bars = new Map();
    mine(s, 'button.btn, #tab-chatbot .glass-card button[class*="rounded-xl"]').forEach((b) => {
      if (!bars.has(b.parentElement)) bars.set(b.parentElement, []);
      bars.get(b.parentElement).push(b);
    });
    for (const [p, btns] of bars) {
      if (btns.length >= 2 && btns.length <= 5 && btns.every((b) => !b.classList.contains("btn-primary") && smallBtn(b))) {
        const name = p.closest(".glass-card, section")?.querySelector(".step-title, h3, h2")?.textContent?.trim() || "Actions";
        glassToolbar(btns, name);
      }
    }
    mine(s, "button.btn").forEach((b) => { done.add(b); glassButton(b); });
    // the chat header's two small buttons (Workspace, API key)
    mine(s, '#tab-chatbot .glass-card button[class*="rounded-xl"]').forEach((b) => {
      done.add(b); b.classList.add("btn-sm"); glassButton(b);
    });

    mine(s, ".quick-prompt-card, a.glass-card, #tab-workspace .md\\:grid-cols-4 > .glass-card").forEach((c) => {
      done.add(c); glassCard(c);
    });
  }
}

/* ── the main nav: the same GlassTabs, so the selection slides as glass like every other tab row ── */

function glassNav() {
  const bar = document.getElementById("appLinks");
  const links = bar ? [...bar.querySelectorAll("a[data-tab]")] : [];
  if (links.length < 2) return;
  const el = document.createElement("span");
  el.className = "lg-host lg-nav";
  bar.prepend(el);
  // the app keeps driving the hidden links (activateTab sets their "active" class)
  links.forEach((a) => { a.dataset.lgNative = ""; });
  bar.querySelector("#nav-pill-active")?.setAttribute("data-lg-native", "");
  const current = () => (links.find((a) => a.classList.contains("active")) || links[0]).dataset.tab;
  const onValueChange = (v) => { const a = links.find((x) => x.dataset.tab === v); if (a && !a.classList.contains("active")) a.click(); };
  const sync = live(el, GlassTabs, () => ({
    "aria-label": "Sections", size: "sm", className: "lg-nav-tabs", value: current(),
    options: links.map((a) => ({ value: a.dataset.tab, label: a.textContent.trim() })),
    onValueChange,
  }));
  const mo = new MutationObserver(() => sync());
  links.forEach((a) => mo.observe(a, { attributes: true, attributeFilter: ["class"] }));
}

enhance();
glassNav();
// Forms the app builds later (the active-matter form, the script builder, chart chips, run files):
// one scan per frame, after the app has added a whole group, not one per node
let queued = false;
new MutationObserver((records) => {
  if (queued) return;
  const fresh = records.some((r) => !r.target.closest?.(".lg-host, .lgui") && [...r.addedNodes].some((n) => n.nodeType === 1));
  if (!fresh) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; enhance(); });
}).observe(document.body, { childList: true, subtree: true });
