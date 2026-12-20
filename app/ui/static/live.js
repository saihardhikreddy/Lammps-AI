/* LiquidLAMMPS: makes the website's demos real inside the app.
   site-page.js (the website's own page script) calls these instead of its browser-only ports:
   the assistant asks /api/chat, the script doctor asks /api/validate, Run hands the script to
   the app's runner. Also links the website's nav to the app sections. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const token = () => window.__SESSION_TOKEN__ || "";
  let conversation = null;

  async function post(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Session-Token": token() },
      body: JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) throw new Error((data && (data.error || data.message)) || `The app answered ${res.status}`);
    return data || {};
  }

  const md = (text) => (typeof window.renderMarkdown === "function"
    ? window.renderMarkdown(text || "")
    : String(text || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])));

  // The assistant: one request, the app's real answer, shaped for the website's chat panel
  window.liveAsk = async (q) => {
    const d = await post("/api/chat", { message: q, conversation_id: conversation });
    conversation = d.conversation_id || conversation;
    const v = d.validation || null;
    const valid = !!(v && v.valid);
    const steps = [[`Intent: ${String(d.intent || "answer").toLowerCase().replace(/_/g, " ")}`, true]];
    if (d.source) steps.push([d.source, !/unverified/i.test(d.source)]);
    if (d.script) steps.push([valid ? "Validator: passed" : "Validator: problems found", valid]);
    const plan = [], notes = [];
    for (const a of d.assumptions || []) {
      const i = a.indexOf(":");
      const v = a.slice(i + 1).trim();
      if (i > 0 && i < 28 && v.length <= 44 && plan.length < 8) plan.push([a.slice(0, i), v]);
      else notes.push(["info", a]);
    }
    for (const e of (v && v.errors) || []) notes.push(["stop", e]);
    for (const w of (v && v.warnings) || []) notes.push(["warn", w]);
    if (d.script && /unverified/i.test(d.source || "")) notes.push(["warn", "Written by the model, not from a validated template: check it before trusting the numbers."]);
    return {
      steps, plan, notes, valid,
      script: d.script || "",
      file: "in.lammps",
      html: d.script && plan.length ? "" : md(d.answer),
    };
  };

  // The script doctor: the app's validator (app/lammps/validator.py)
  window.liveValidate = async (script) => {
    const v = await post("/api/validate", { script });
    return { errors: v.errors || [], warnings: v.warnings || [], assumptions: v.assumptions || [] };
  };

  // Crash diagnosis: the assistant reads a pasted error or log tail
  window.liveDiagnose = async (text) => {
    const d = await post("/api/chat", { message: text, conversation_id: conversation });
    conversation = d.conversation_id || conversation;
    return md(d.answer || "No diagnosis came back.");
  };

  // Run: the app's runner, the same path as the assistant's Run button
  window.liveRun = (script) => {
    if (!script || !script.trim()) return;
    if (typeof window.executeFromChat === "function") window.executeFromChat(script);
    else if (typeof executeFromChat === "function") executeFromChat(script); // eslint-disable-line no-undef
  };

  window.liveOpenChat = (q) => {
    window.activateTab?.("tab-chatbot");
    const box = $("#user-prompt");
    if (box && q) { box.value = q; box.focus(); }
  };

  // The hero's slide: the kit's glass sweep rolls out from the slider, then the assistant opens
  window.liveStart = (from) => {
    let done = false;
    const open = () => {
      if (done) return;
      done = true;
      window.activateTab?.("tab-chatbot");
      setTimeout(() => $("#user-prompt")?.focus(), 350);
    };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!still && typeof window.__kitSweep === "function" && window.__kitSweep(from, open)) {
      setTimeout(open, 2500); // the sweep calls open(); this only covers a sweep that never finishes
      return;
    }
    open();
  };

  // Hero request box: asks in the assistant section of the home view
  $("#heroAsk")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#heroAskIn").value.trim();
    if (!q) return;
    $("#assistant")?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.siteAsk?.(q);
  });
  $("#heroAsk b")?.addEventListener("click", () => $("#heroAsk").requestSubmit());

  // Nav: app sections are links with data-tab; keep "#" out of the address and tell the home view
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-tab]");
    if (!a) return;
    e.preventDefault();
    if (document.documentElement.classList.contains("iv-open")) window.closeView?.(a);
    if (a.dataset.tab === "tab-overview") dispatchEvent(new Event("lammps:home"));
  }, true);

  // The website's own section links (#assistant, #doctor ...) live in the home view
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#"]:not([data-tab])');
    if (!a) return;
    const id = a.getAttribute("href").slice(1);
    if (!id || id === "docs" || id === "install") return;
    const target = document.getElementById(id);
    if (target && target.closest("#tab-overview") && !$("#tab-overview").classList.contains("active")) {
      window.activateTab?.("tab-overview");
      setTimeout(() => target.scrollIntoView({ behavior: "smooth" }), 80);
    }
  }, true);
})();
