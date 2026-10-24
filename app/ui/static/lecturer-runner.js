// Runner tab, "Lecturer: active liquid" mode. The form is built from /api/lecturer/schema and
// every value is validated again on the server. The run itself goes through the existing
// Runner (executeFromChat): same SSE stream, terminal and trajectory viewer. This file only
// subscribes to its events (window.onRunnerEvent) for the stage indicator, progress and live thermo.
(function () {
    const $ = (id) => document.getElementById(id);
    const THERMO_LABELS = {
        "Step": "Step", "Temp": "Temp (kinetic)", "TotEng": "Total energy", "PotEng": "Potential energy",
        "KinEng": "Kinetic energy", "c_ke1": "KE group A", "c_ke2": "KE group B", "Press": "Pressure",
        "Volume": "Volume", "c_msd[1]": "MSD x", "c_msd[2]": "MSD y", "c_msd[4]": "MSD (total)",
    };
    const PLOT_COLUMNS = ["c_msd[4]", "KinEng", "PotEng", "TotEng", "Temp", "Press"];
    const STAGES = ["minimize", "equilibration", "production", "done"];

    let info = null;          // schema response
    let validateTimer = null;
    let lastCheck = null;     // last /api/lecturer/validate result
    let run = null;           // live state of the lecturer run in progress
    let plotColumn = "c_msd[4]";

    const token = () => window.__SESSION_TOKEN__ || "";
    const fmt = (x, d = 4) => (typeof x === "number" ? Number(x.toPrecision(d)).toString() : String(x));

    async function postJSON(url, body) {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": token() },
            body: JSON.stringify({ ...body, session_token: token() }),
        });
        return { res, data: await res.json() };
    }

    // ── mode switch ──────────────────────────────────────────────────────────
    window.setRunnerMode = function (mode) {
        const lecturer = mode === "lecturer";
        $("runner-mode-generated").classList.toggle("active", !lecturer);
        $("runner-mode-lecturer").classList.toggle("active", lecturer);
        $("lect-panel").classList.toggle("hidden", !lecturer);
        // No free-text script in this mode: the derived script is shown read-only instead
        $("runner-load-script-btn").classList.toggle("hidden", lecturer);
        if (lecturer && !info) load();
    };

    // ── form ─────────────────────────────────────────────────────────────────
    function fieldHtml(e) {
        const id = `lect-f-${e.name}`;
        const range = e.type === "enum" ? "" :
            `${e.min_exclusive ? ">" : "≥"} ${e.min}, ≤ ${e.max}`;
        let input;
        if (e.type === "enum") {
            input = `<select id="${id}" class="input-glass w-full font-mono text-xs">` +
                (e.choices || []).map((c) => `<option value="${escapeHtml(c)}"${c === e.default ? " selected" : ""}>${escapeHtml(c)}</option>`).join("") +
                `</select>`;
        } else {
            const value = e.default === null || e.default === undefined ? "" : String(e.default);
            input = `<input id="${id}" class="input-glass w-full font-mono text-xs" type="text" inputmode="decimal" spellcheck="false"
                       value="${escapeHtml(value)}" placeholder="${e.default_confirmed ? "" : "enter a value"}" aria-describedby="lect-e-${e.name}">`;
        }
        const unconfirmed = e.default_confirmed ? "" :
            `<div class="text-[11px] text-amber-300 mt-1">default unconfirmed. Enter a value.</div>`;
        return `
          <label class="flex justify-between gap-2 text-xs font-bold text-gray-200 mb-1" for="${id}" title="${escapeHtml(e.help)}">
            <span>${escapeHtml(e.label)} <span class="font-mono text-gray-500 font-normal">${escapeHtml(e.name)}</span>
              <span class="text-gray-500 font-normal cursor-help" aria-hidden="true">ⓘ</span></span>
            <span class="text-gray-500 font-normal font-mono">${escapeHtml(e.units || "")}</span>
          </label>
          ${input}
          <div class="text-[11px] text-gray-400 mt-1">${escapeHtml(e.help)}${range ? ` <span class="font-mono text-gray-500">(${escapeHtml(range)})</span>` : ""}</div>
          ${unconfirmed}
          <div id="lect-e-${e.name}" class="text-[11px] text-red-300 mt-1" role="alert"></div>`;
    }

    function buildForm() {
        const box = $("lect-fields");
        box.innerHTML = "";
        for (const e of info.schema) {
            const wrap = document.createElement("div");
            wrap.innerHTML = fieldHtml(e);
            box.appendChild(wrap);
            const el = $(`lect-f-${e.name}`);
            el.addEventListener("input", scheduleValidate);
            el.addEventListener("change", scheduleValidate);
        }
        scheduleValidate();
    }

    function values() {
        const out = {};
        for (const e of info.schema) {
            const raw = $(`lect-f-${e.name}`).value.trim();
            if (raw !== "") out[e.name] = raw;
        }
        return out;
    }

    function scheduleValidate() {
        $("lect-run-btn").disabled = true;
        clearTimeout(validateTimer);
        validateTimer = setTimeout(validateNow, 200);
    }

    async function validateNow() {
        let data;
        try {
            ({ data } = await postJSON("/api/lecturer/validate", { params: values() }));
        } catch (err) {
            showError("Could not validate: " + err.message);
            return;
        }
        lastCheck = data;
        for (const e of info.schema) $(`lect-e-${e.name}`).textContent = (data.errors || {})[e.name] || "";
        renderEstimates(data);
        $("lect-run-btn").disabled = !data.ok || !info.preflight.ok || !!run;
    }

    function renderEstimates(data) {
        const est = data.estimates || {};
        const rows = [];
        if (est.v0 !== undefined) {
            rows.push(`v0 = a_force × damp / m ≈ <b>${fmt(est.v0)}</b> σ/τ → ${fmt(est.displacement_per_step)} σ per step ` +
                `(limit ${info.max_step_displacement} σ at Δt = ${info.timestep})`);
        } else {
            rows.push(`v0 = a_force × damp / m: enter a_force and damp`);
        }
        if (est.frames !== undefined) {
            rows.push(`Dump frames ≈ <b>${est.frames}</b> (production steps / dump interval)`);
            rows.push(`Estimated dump size ≈ <b>${(est.dump_bytes / 1e6).toFixed(1)} MB</b> (frames × 1000 atoms × 18 columns × ~12 bytes)`);
        }
        if (est.total_steps !== undefined) {
            rows.push(`Total MD steps: ${est.total_steps.toLocaleString()} (+ minimization) ≈ ${fmt(est.total_steps * info.timestep)} τ`);
        }
        if ((data.errors || {}).v0) rows.push(`<span class="text-red-300">${escapeHtml(data.errors.v0)}</span>`);
        for (const w of data.warnings || []) rows.push(`<span class="text-amber-300">⚠ ${escapeHtml(w)}</span>`);
        $("lect-estimates").innerHTML = rows.map((r) => `<div>${r}</div>`).join("");
    }

    function showError(msg) {
        const el = $("lect-error");
        el.textContent = msg || "";
        el.classList.toggle("hidden", !msg);
    }

    function renderScript() {
        $("lect-script-name").textContent = info.script_name;
        const edited = new Set(info.edited_lines);
        $("lect-script").innerHTML = info.script.split("\n").map((line, i) => {
            const n = String(i + 1).padStart(3, " ");
            const cls = edited.has(i + 1) ? ' class="bg-amber-400/25 text-amber-100"' : "";
            return `<span${cls}><span class="text-gray-600 select-none">${n}  </span>${escapeHtml(line)}</span>`;
        }).join("\n");
    }

    async function load() {
        try {
            const res = await fetch("/api/lecturer/schema", { headers: { "X-Session-Token": token() } });
            info = await res.json();
            if (!res.ok) throw new Error(info.error || res.status);
        } catch (err) {
            info = null;
            $("lect-fields").innerHTML = `<div class="text-xs text-red-300 font-mono">Could not load the lecturer schema: ${escapeHtml(err.message)}</div>`;
            return;
        }
        const pre = $("lect-preflight");
        pre.classList.toggle("hidden", info.preflight.ok);
        pre.textContent = info.preflight.ok ? "" : info.preflight.error;
        buildForm();
        renderScript();
        buildThermoModes();
    }

    // ── run, cancel ──────────────────────────────────────────────────────────
    window.lectRun = function () {
        if (!lastCheck || !lastCheck.ok) return;
        showError("");
        const params = values();
        run = { id: null, stage: null, verletRuns: 0, eqStartStep: null, total: lastCheck.estimates.total_steps,
                header: null, series: {}, done: false };
        resetStages();
        $("lect-run-btn").disabled = true;
        $("lect-cancel-btn").classList.remove("hidden");
        executeFromChat(null, async () => {
            const r = await postJSON("/api/lecturer/run", { params });
            if (!r.res.ok) {
                run = null;
                $("lect-cancel-btn").classList.add("hidden");
                for (const [k, msg] of Object.entries(r.data.fields || {})) {
                    const el = $(`lect-e-${k}`);
                    if (el) el.textContent = msg;
                }
                showError(r.data.error);
                validateNow();
            }
            return { ok: r.res.ok, json: async () => r.data };
        });
    };

    window.lectCancel = async function () {
        if (!run || !run.id) return;
        $("lect-cancel-btn").disabled = true;
        const { data } = await postJSON("/api/run/cancel", { run_id: run.id });
        if (!data.success) showToast("Cancel: " + (data.error || "failed"), "error");
        $("lect-cancel-btn").disabled = false;
    };

    // ── stage indicator and progress from the console ────────────────────────
    function resetStages() {
        setStage(null);
        $("lect-progress-fill").style.width = "0%";
        $("lect-progress-text").textContent = "Starting…";
        drawThermo();
    }

    function setStage(stage) {
        if (run) run.stage = stage;
        const idx = STAGES.indexOf(stage);
        document.querySelectorAll("#lect-stages .lect-stage").forEach((el) => {
            const i = STAGES.indexOf(el.dataset.stage);
            el.className = "lect-stage px-2 py-0.5 rounded border " + (
                i < idx || stage === "done" ? "border-emerald-500/40 text-emerald-300 bg-emerald-500/10" :
                i === idx ? "border-accent text-white bg-accent/20" : "border-white/10 text-gray-400");
        });
    }

    function onLog(line) {
        if (/Setting up \w+ style minimization/.test(line)) { setStage("minimize"); return; }
        if (/Setting up Verlet run/.test(line)) {
            run.verletRuns += 1;
            setStage(run.verletRuns === 1 ? "equilibration" : "production");
            run.header = null;
            return;
        }
        const toks = line.trim().split(/\s+/);
        if (toks[0] === "Step" && toks.length > 1) {
            // only the lecturer's thermo_style (the minimizer prints its own default columns)
            run.header = toks.includes("c_msd[4]") ? toks : null;
            return;
        }
        if (/^Loop time/.test(line.trim())) { run.header = null; return; }
        if (!run.header || toks.length !== run.header.length || !/^\d+$/.test(toks[0])) return;
        const nums = toks.map(Number);
        if (nums.some((x) => !Number.isFinite(x))) return;
        run.header.forEach((name, i) => { (run.series[name] = run.series[name] || []).push(nums[i]); });
        const step = nums[0];
        if (run.verletRuns >= 1 && run.eqStartStep === null) run.eqStartStep = step;
        if (run.eqStartStep !== null && run.total) {
            const done = Math.min(1, Math.max(0, (step - run.eqStartStep) / run.total));
            $("lect-progress-fill").style.width = (100 * done).toFixed(1) + "%";
            $("lect-progress-bar").setAttribute("aria-valuenow", (100 * done).toFixed(0));
            $("lect-progress-text").textContent =
                `${run.stage === "production" ? "Production" : "Equilibration"}: step ${(step - run.eqStartStep).toLocaleString()} / ${run.total.toLocaleString()} ` +
                `(${(100 * done).toFixed(1)}%), t = ${fmt((step - run.eqStartStep) * info.timestep)} τ`;
        }
        scheduleDraw();
    }

    window.onRunnerEvent = function (type, payload, runId) {
        if (!run) return;
        if (type === "start") { run.id = runId; return; }
        if (run.id !== runId) return;
        if (type === "handshake") {
            if (payload.mode !== "lecturer_active_liquid") return;
            const cmd = "lmp -in in.activeliquid.app -var … (see params.json)";
            const pre = $("runner-terminal-pre");
            if (pre) pre.innerText = pre.innerText.replace("lmp -in in.run -log log.lammps", cmd);
        } else if (type === "log") {
            if (payload.line) onLog(payload.line);
        } else if (type === "done" || type === "closed") {
            if (type === "done") {
                if (payload.status === "completed") {
                    setStage("done");
                    $("lect-progress-fill").style.width = "100%";
                    $("lect-progress-text").textContent = `Done in ${payload.runtime_seconds}s`;
                } else {
                    $("lect-progress-text").textContent = `${(payload.status || "error").toUpperCase()}: ${payload.error || ""}`;
                }
            }
            drawThermo();
            run = null;
            $("lect-cancel-btn").classList.add("hidden");
            validateNow();
        }
    };

    // ── live thermo plot ─────────────────────────────────────────────────────
    function buildThermoModes() {
        $("lect-thermo-modes").innerHTML = PLOT_COLUMNS.map((c) =>
            `<button type="button" class="pill-tab-btn${c === plotColumn ? " active" : ""}" data-col="${escapeHtml(c)}">${escapeHtml(THERMO_LABELS[c] || c)}</button>`).join("");
        $("lect-thermo-modes").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
            plotColumn = b.dataset.col;
            buildThermoModes();
            drawThermo();
        }));
    }

    let drawPending = false;
    function scheduleDraw() {
        if (drawPending) return;
        drawPending = true;
        requestAnimationFrame(() => { drawPending = false; drawThermo(); });
    }

    let lastSeries = {};
    function drawThermo() {
        const canvas = $("lect-thermo-canvas");
        if (!canvas) return;
        if (run) lastSeries = run.series;
        const ctx = canvas.getContext("2d");
        const W = canvas.width, H = canvas.height;
        ctx.clearRect(0, 0, W, H);
        const xs = lastSeries["Step"] || [], ys = lastSeries[plotColumn] || [];
        ctx.fillStyle = "#94a3b8";
        ctx.font = "12px 'JetBrains Mono', monospace";
        if (ys.length < 2) {
            ctx.fillText("Thermo output appears here while the run is going.", 24, 36);
            return;
        }
        const pad = { l: 72, r: 20, t: 24, b: 36 };
        const cw = W - pad.l - pad.r, ch = H - pad.t - pad.b;
        const minX = xs[0], maxX = xs[xs.length - 1];
        let minY = Math.min(...ys), maxY = Math.max(...ys);
        if (minY === maxY) { minY -= 1; maxY += 1; }
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.lineWidth = 1;
        for (let i = 0; i <= 4; i++) {
            const y = pad.t + (ch / 4) * i;
            ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
            ctx.fillText(fmt(maxY - ((maxY - minY) / 4) * i, 4), 8, y + 4);
        }
        ctx.fillText(`step ${minX}`, pad.l, H - 12);
        const lastTxt = `step ${maxX}`;
        ctx.fillText(lastTxt, W - pad.r - ctx.measureText(lastTxt).width, H - 12);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(THERMO_LABELS[plotColumn] || plotColumn, pad.l + 8, pad.t - 8);
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        const rx = (maxX - minX) || 1;
        ys.forEach((v, i) => {
            const x = pad.l + ((xs[i] - minX) / rx) * cw;
            const y = pad.t + ch - ((v - minY) / (maxY - minY)) * ch;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
    }
})();
