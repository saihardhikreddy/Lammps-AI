/* Run progress: the stages of a run (Minimize → each `run N` → Done) with an overall percentage,
   a bar split by stage, elapsed time and an estimate of the time left. Works for generated scripts
   (stages read from the script) and the reference model (stages from its form). Reads the same
   event stream as the console; nothing is sent to the server. */
(function () {
    "use strict";
    const $ = (id) => document.getElementById(id);
    const THERMO_ROW = /^\s*\d+(\s+[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?){2,}\s*$/;
    const ENSEMBLE = { nvt: "NVT", npt: "NPT", nve: "NVE", nph: "NPH", langevin: "Langevin", "brownian": "Brownian",
                       "brownian/sphere": "Brownian", "nve/limit": "NVE (limited)", "rigid/nvt": "NVT", "rigid/nve": "NVE" };

    // ── the plan: stages from the script text ────────────────────────────────
    function planFromScript(text) {
        const vars = {};
        const fixes = new Map();   // fix id -> ensemble label
        const stages = [];
        const value = (tok) => {
            const m = /^\$\{?(\w+)\}?$/.exec(tok || "");
            const v = m ? vars[m[1]] : tok;
            const n = Number(v);
            return Number.isFinite(n) ? Math.round(n) : null;
        };
        for (const raw of String(text || "").split("\n")) {
            const t = raw.split("#", 1)[0].trim().split(/\s+/);
            if (!t[0]) continue;
            if (t[0] === "variable" && t.length >= 4 && /^(index|equal|string)$/.test(t[2])) vars[t[1]] = t[3];
            else if (t[0] === "fix" && t.length >= 4 && ENSEMBLE[t[3]]) fixes.set(t[1], ENSEMBLE[t[3]]);
            else if (t[0] === "unfix") fixes.delete(t[1]);
            else if (t[0] === "minimize") stages.push({ kind: "min", label: "Minimize", steps: 0 });
            else if (t[0] === "run" && t[1]) {
                const n = value(t[1]);
                if (n === null || n <= 0) continue;
                const ens = [...new Set(fixes.values())].join(" + ");
                stages.push({ kind: "run", ens, steps: n });
            }
        }
        const runs = stages.filter((s) => s.kind === "run");
        runs.forEach((s, i) => {
            const role = runs.length === 1 ? "Run" : i === runs.length - 1 ? "Production" : runs.length === 2 || i === 0 ? "Equilibration" : `Stage ${i + 1}`;
            s.label = s.ens ? `${s.ens} ${role.toLowerCase()}` : role;
            s.label = s.label.charAt(0).toUpperCase() + s.label.slice(1);
        });
        return stages;
    }

    function planForActive() {
        const num = (id, d) => { const v = Number($(id)?.value); return Number.isFinite(v) && v > 0 ? Math.round(v) : d; };
        return [
            { kind: "min", label: "Minimize", steps: 0 },
            { kind: "run", label: "Equilibration", steps: num("liq-f-nequil", 500000) },
            { kind: "run", label: "Production", steps: num("liq-f-nprod", 100000) },
        ];
    }

    // ── state ────────────────────────────────────────────────────────────────
    let run = null;          // { id, stages, cur, runIdx, stageStart, step, t0, tRun0, status, runDoneSteps }
    let pendingScript = null;
    let tick = null;

    const fmtInt = (n) => Math.round(n).toLocaleString();
    function fmtTime(s) {
        if (!Number.isFinite(s) || s < 0) return "–";
        s = Math.round(s);
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
        return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
    }

    function totals() {
        const runs = run.stages.filter((s) => s.kind === "run");
        const total = runs.reduce((a, s) => a + s.steps, 0);
        let done = 0;
        runs.forEach((s) => { done += Math.min(s.steps, s.done || 0); });
        return { total, done };
    }

    // ── stream ───────────────────────────────────────────────────────────────
    function onLine(line) {
        if (!run || run.status !== "running") return;
        if (/^Setting up \w+ style minimization/.test(line)) {
            const i = run.stages.findIndex((s, k) => k >= run.cur && s.kind === "min");
            if (i >= 0) run.cur = i;
            run.inRun = false;
        } else if (/^Setting up Verlet run/.test(line)) {
            run.runIdx += 1;
            // the n-th Verlet run is the n-th `run` stage; earlier stages (a minimize) are complete
            let seen = 0;
            const i = run.stages.findIndex((s) => s.kind === "run" && ++seen === run.runIdx);
            if (i >= 0) {
                for (let k = 0; k < i; k++) run.stages[k].complete = true;
                run.cur = i;
            } else {
                // more runs than the plan knows (a loop or an included file): add one
                run.stages.push({ kind: "run", label: `Run ${run.runIdx}`, steps: 0 });
                run.cur = run.stages.length - 1;
            }
            run.stageStart = null;
            run.inRun = true;
            if (run.tRun0 === null) { run.tRun0 = performance.now(); run.doneAtRun0 = totals().done; }
        } else if (/^Loop time/.test(line.trim())) {
            const s = run.stages[run.cur];
            if (s) { s.complete = true; if (s.kind === "run" && s.steps) s.done = s.steps; }
            run.inRun = false;
        } else if (run.inRun && THERMO_ROW.test(line)) {
            const step = parseInt(line, 10);
            if (run.stageStart === null) run.stageStart = step;
            const s = run.stages[run.cur];
            if (s && s.kind === "run") s.done = Math.max(0, step - run.stageStart);
        } else return;
        schedule();
    }

    function start(stages, id) {
        run = { id, stages: stages.map((s) => ({ ...s })), cur: 0, runIdx: 0, stageStart: null, inRun: false,
                t0: performance.now(), tRun0: null, doneAtRun0: 0, status: "running" };
        const box = $("run-progress");
        if (box) box.classList.remove("hidden");
        clearInterval(tick);
        tick = setInterval(schedule, 1000);   // elapsed time keeps moving between thermo lines
        schedule(true);
    }

    function finish(status) {
        if (!run) return;
        run.status = status;
        if (status === "completed") run.stages.forEach((s) => { s.complete = true; if (s.kind === "run" && s.steps) s.done = s.steps; });
        run.tEnd = performance.now();
        clearInterval(tick);
        schedule(true);
    }

    // ── draw ─────────────────────────────────────────────────────────────────
    let pending = false;
    function schedule(now) {
        if (now) { draw(); return; }
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; draw(); });
    }

    function draw() {
        const box = $("run-progress");
        if (!box || !run) return;
        const { total, done } = totals();
        const pct = run.status === "completed" ? 100 : total ? Math.min(100, (100 * done) / total) : 0;
        const elapsed = ((run.tEnd || performance.now()) - run.t0) / 1000;
        let left = NaN;
        if (run.status === "running" && run.tRun0 !== null && done > run.doneAtRun0) {
            const rate = (done - run.doneAtRun0) / ((performance.now() - run.tRun0) / 1000);
            if (rate > 0) left = (total - done) / rate;
        }
        const cur = run.stages[run.cur];
        const stateWord = { running: "Running", completed: "Completed", failed: "Failed", cancelled: "Cancelled",
                            error: "Error", timeout: "Timed out" }[run.status] || run.status;
        const curText = run.status === "completed" ? `${fmtInt(total)} steps in ${run.stages.filter((s) => s.kind === "run").length} run${run.stages.filter((s) => s.kind === "run").length === 1 ? "" : "s"}`
            : !cur ? ""
            : cur.kind === "min" ? "Minimize: relaxing the starting positions"
            : `${cur.label}: step ${fmtInt(cur.done || 0)} / ${fmtInt(cur.steps)}`;

        const pills = run.stages.map((s, i) => {
            const st = s.complete ? "done" : i === run.cur ? (run.status === "running" ? "now" : "stop") : "todo";
            const sub = s.kind === "run" ? `${fmtInt(s.steps)} steps` : "energy min";
            return `<li class="rp-stage rp-${st}"><span class="rp-dot"></span><span class="rp-name">${esc(s.label)}</span><span class="rp-sub">${sub}</span></li>`;
        }).join("") + `<li class="rp-stage rp-${run.status === "completed" ? "done" : "todo"}"><span class="rp-dot"></span><span class="rp-name">Done</span><span class="rp-sub">${run.status === "completed" ? fmtTime(elapsed) : "–"}</span></li>`;

        const segs = run.stages.filter((s) => s.kind === "run").map((s) => {
            const w = total ? (100 * s.steps) / total : 0;
            const f = s.steps ? Math.min(100, (100 * (s.done || 0)) / s.steps) : 0;
            return `<span class="rp-seg" style="flex-basis:${w.toFixed(3)}%"><i style="width:${f.toFixed(2)}%"></i></span>`;
        }).join("");

        box.dataset.status = run.status;
        box.innerHTML = `
          <div class="rp-head">
            <div class="rp-pct"><b>${Math.floor(pct)}</b><small>%</small></div>
            <div class="rp-meta">
              <div class="rp-state"><span class="rp-live"></span>${stateWord}</div>
              <div class="rp-current">${esc(curText)}</div>
            </div>
            <div class="rp-times">
              <div><span>Elapsed</span><b>${fmtTime(elapsed)}</b></div>
              <div><span>Left</span><b>${run.status === "running" ? (Number.isFinite(left) ? "~" + fmtTime(left) : "…") : "–"}</b></div>
            </div>
          </div>
          <div class="rp-bar" role="progressbar" aria-label="Run progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(pct)}">${segs || '<span class="rp-seg" style="flex-basis:100%"><i style="width:0"></i></span>'}</div>
          <ol class="rp-stages">${pills}</ol>`;
    }

    function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

    // ── hooks: remember the script, then follow the same events the console gets ──
    const origExec = window.executeFromChat;
    if (typeof origExec === "function") {
        window.executeFromChat = function (script, startRun) {
            pendingScript = startRun ? null : script;
            return origExec.apply(this, arguments);
        };
    }
    const prev = window.onRunnerEvent;
    window.onRunnerEvent = function (type, payload, runId) {
        if (typeof prev === "function") { try { prev(type, payload, runId); } catch (e) { console.warn(e); } }
        if (type === "start") {
            start(pendingScript !== null ? planFromScript(pendingScript) : planForActive(), runId);
            pendingScript = null;
        } else if (!run || run.id !== runId) {
            return;
        } else if (type === "log" && payload && payload.line) {
            onLine(payload.line);
        } else if (type === "done") {
            const s = String((payload && payload.status) || "completed").toLowerCase();
            finish(s === "success" || s === "completed" ? "completed" : s);
        } else if (type === "closed" && run.status === "running") {
            finish("error");
        }
    };

    window.runProgressPlan = planFromScript;   // for tests and the console
})();
