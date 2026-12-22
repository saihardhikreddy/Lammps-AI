// Runner tab, "Active liquid" mode. The form is built from /api/active-liquid/schema and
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
    let lastCheck = null;     // last /api/active-liquid/validate result
    let run = null;           // live state of the active-liquid run in progress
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
        const active = mode === "active";
        $("runner-mode-generated").classList.toggle("active", !active);
        $("runner-mode-active").classList.toggle("active", active);
        $("liq-panel").classList.toggle("hidden", !active);
        $("gen-panel")?.classList.toggle("hidden", active);
        // No free-text script in this mode: the derived script is shown read-only instead
        $("runner-load-script-btn").classList.toggle("hidden", active);
        const eng = $("runner-engine-wrap");
        if (eng) eng.classList.toggle("hidden", active);  // the active-liquid script always runs on the CPU build
        if (active && !info) load();
    };

    // ── form ─────────────────────────────────────────────────────────────────
    // Default as shown in the form: float defaults keep a decimal point (1.0, not 1)
    function defaultText(e) {
        if (e.default === null || e.default === undefined) return "";
        return e.type === "float" && Number.isInteger(e.default) ? e.default.toFixed(1) : String(e.default);
    }

    function fieldHtml(e) {
        const id = `liq-f-${e.name}`;
        const range = e.type === "enum" ? "" :
            `${e.min_exclusive ? ">" : "≥"} ${e.min}, ≤ ${e.max}`;
        let input;
        if (e.type === "bool") {
            const warn = e.optional_dynamics
                ? `<div class="text-[11px] text-amber-300 mt-1">Optional, off by default. Turning it on changes the reference dynamics.</div>` : "";
            return `
          <label class="flex items-center gap-2 text-xs font-bold text-gray-200" for="${id}" title="${escapeHtml(e.help)}">
            <input id="${id}" type="checkbox"${e.default ? " checked" : ""} class="accent-blue-500">
            <span>${escapeHtml(e.label)} <span class="font-mono text-gray-500 font-normal">${escapeHtml(e.name)}</span></span>
          </label>
          <div class="liq-help text-[11px] text-gray-400 mt-1">${escapeHtml(e.help)}</div>
          ${warn}
          <div id="liq-e-${e.name}" class="text-[11px] text-red-300 mt-1" role="alert"></div>`;
        }
        if (e.type === "enum") {
            const text = (c) => (e.name === "script" && (e.choice_info || {})[c]) ? e.choice_info[c].label : c;
            input = `<select id="${id}" class="input-glass w-full font-mono text-xs">` +
                (e.choices || []).map((c) => `<option value="${escapeHtml(c)}"${c === e.default ? " selected" : ""}>${escapeHtml(text(c))}</option>`).join("") +
                `</select>`;
        } else {
            const value = defaultText(e);
            input = `<input id="${id}" class="input-glass w-full font-mono text-xs" type="text" inputmode="decimal" spellcheck="false"
                       value="${escapeHtml(value)}" placeholder="${e.optional ? "the script's own" : e.default_confirmed || e.default !== null ? "" : (e.requires ? "e.g. 0.1" : "enter a value")}" aria-describedby="liq-e-${e.name}">`;
        }
        const hasDefault = e.default !== null && e.default !== undefined;
        const unconfirmed = e.default_confirmed || e.requires ? "" : hasDefault
            ? `<div class="liq-default text-[11px] text-gray-500 mt-1">Default ${escapeHtml(defaultText(e))}</div>`
            : `<div class="text-[11px] text-amber-300 mt-1">default unconfirmed. Enter a value.</div>`;
        return `
          <label class="flex justify-between gap-2 text-xs font-bold text-gray-200 mb-1" for="${id}" title="${escapeHtml(e.help)}">
            <span>${escapeHtml(e.label)} <span class="font-mono text-gray-500 font-normal">${escapeHtml(e.name)}</span>
              <span class="text-gray-500 font-normal cursor-help" aria-hidden="true">ⓘ</span></span>
            <span class="text-gray-500 font-normal font-mono">${escapeHtml(e.units || "")}</span>
          </label>
          ${input}
          <div class="liq-help text-[11px] text-gray-400 mt-1">${escapeHtml(e.help)}${range ? ` <span class="font-mono text-gray-500">(${escapeHtml(range)})</span>` : ""}</div>
          ${unconfirmed}
          ${e.type === "enum" ? `<div id="liq-i-${e.name}" class="text-[11px] font-mono text-sky-200 mt-1"></div>` : ""}
          <div id="liq-e-${e.name}" class="text-[11px] text-red-300 mt-1" role="alert"></div>`;
    }

    // N, box and packing fraction of the chosen data file
    function describeInput() {
        const sel = $("liq-f-input"), out = $("liq-i-input");
        if (!sel || !out) return;
        const inp = info.schema.find((e) => e.name === "input");
        const d = ((inp && inp.choice_info) || {})[sel.value];
        out.textContent = d && d.n_atoms
            ? `${d.n_atoms} discs · box ${fmt(d.lx)} × ${fmt(d.ly)} σ · φ = ${fmt(d.phi, 3)}${d.generated ? " · generated" : " · reference"}`
            : "";
    }

    // The chosen reference script: what it is, and its own step counts and intervals in the form
    function scriptInfo() {
        return ((info && info.scripts) || {})[$("liq-f-script")?.value] || null;
    }

    function describeScript() {
        const out = $("liq-i-script"), s = scriptInfo();
        if (out) out.textContent = s ? `${s.help} Timestep ${s.timestep}.` : "";
    }

    function applyScriptDefaults() {
        const s = scriptInfo();
        if (!s || !s.defaults) return;
        for (const [k, v] of Object.entries(s.defaults)) {
            const el = $(`liq-f-${k}`);
            if (el) el.value = String(v);
        }
        scheduleValidate();
    }

    function buildForm() {
        const box = $("liq-fields");
        box.innerHTML = "";
        for (const e of info.schema) {
            const wrap = document.createElement("div");
            wrap.id = `liq-w-${e.name}`;
            wrap.className = "liq-field";
            wrap.dataset.type = e.type;
            wrap.innerHTML = fieldHtml(e);
            box.appendChild(wrap);
            const el = $(`liq-f-${e.name}`);
            el.addEventListener("input", scheduleValidate);
            el.addEventListener("change", scheduleValidate);
        }
        $("liq-f-rot_noise")?.addEventListener("change", syncOptional);
        $("liq-f-input")?.addEventListener("change", describeInput);
        $("liq-f-script")?.addEventListener("change", () => { applyScriptDefaults(); describeScript(); renderScript(); });
        $("liq-f-timestep")?.addEventListener("input", renderScript);
        describeInput();
        describeScript();
        syncOptional();
        scheduleValidate();
    }

    // Fields that only apply when their switch is on (d_r needs rot_noise) are hidden otherwise;
    // the derived-script view follows the switch
    function syncOptional() {
        describeScript();
        for (const e of info.schema) {
            if (!e.requires) continue;
            const sw = $(`liq-f-${e.requires}`);
            $(`liq-w-${e.name}`)?.classList.toggle("hidden", !(sw && sw.checked));
        }
        renderScript();
    }

    // Fill the form with the server's demo values (fields it does not list keep their defaults)
    window.liqDemoValues = function () {
        if (!info || !info.demo) return;
        for (const e of info.schema) {
            const el = $(`liq-f-${e.name}`);
            if (!el) continue;
            const v = e.name in info.demo ? info.demo[e.name] : e.default;
            if (e.type === "bool") el.checked = !!v;
            else el.value = v === null || v === undefined ? "" : defaultText({ ...e, default: v });
        }
        syncOptional();
        scheduleValidate();
    };

    // Put every field back to its schema default (the run form only; nothing is saved)
    window.liqResetDefaults = function () {
        if (!info) return;
        for (const e of info.schema) {
            const el = $(`liq-f-${e.name}`);
            if (!el) continue;
            if (e.type === "bool") el.checked = !!e.default;
            else el.value = defaultText(e);
        }
        syncOptional();
        scheduleValidate();
    };

    function values() {
        const out = {};
        for (const e of info.schema) {
            const el = $(`liq-f-${e.name}`);
            if (e.type === "bool") { out[e.name] = el.checked; continue; }
            const raw = el.value.trim();
            if (raw !== "") out[e.name] = raw;
        }
        return out;
    }

    function scheduleValidate() {
        $("liq-run-btn").disabled = true;
        clearTimeout(validateTimer);
        validateTimer = setTimeout(validateNow, 200);
    }

    async function validateNow() {
        let data;
        try {
            ({ data } = await postJSON("/api/active-liquid/validate", { params: values() }));
        } catch (err) {
            showError("Could not validate: " + err.message);
            return;
        }
        lastCheck = data;
        for (const e of info.schema) {
            const msg = (data.errors || {})[e.name] || "";
            // An empty field with an unconfirmed default already shows that note under the input
            $(`liq-e-${e.name}`).textContent = !e.default_confirmed && msg.startsWith("default unconfirmed") ? "" : msg;
        }
        renderEstimates(data);
        $("liq-run-btn").disabled = !data.ok || !info.preflight.ok || !!run;
        sweepSchedulePlan();
    }

    function renderEstimates(data) {
        const est = data.estimates || {};
        const rows = [];
        if (est.v0 !== undefined) {
            rows.push(`v0 = a_force × damp / m ≈ <b>${fmt(est.v0)}</b> σ/τ → ${fmt(est.displacement_per_step)} σ per step ` +
                `(limit ${info.max_step_displacement} σ at Δt = ${est.timestep ?? info.timestep})`);
        } else {
            rows.push(`v0 = a_force × damp / m: enter a_force and damp`);
        }
        if (est.frames !== undefined) {
            rows.push(`Dump frames ≈ <b>${est.frames}</b> (production steps / dump interval)`);
            rows.push(`Estimated dump size ≈ <b>${(est.dump_bytes / 1e6).toFixed(1)} MB</b> (frames × ${est.n_atoms} atoms × ${(scriptInfo() || {}).dump_columns || 18} columns × ~12 bytes)`);
        }
        if (est.rot_temp !== undefined) {
            rows.push(`<span class="text-amber-200">Rotational noise ON:</span> D_r → Langevin T = <b>${fmt(est.rot_temp)}</b>, ` +
                `heading persistence 1/D_r ≈ <b>${fmt(est.persistence_time)}</b> τ`);
            rows.push(`Side effect: translational noise D_t = ${fmt(est.translational_noise_d_t)} σ²/τ, ` +
                `thermal speed ≈ ${fmt(est.thermal_speed)} σ/τ (v0 unchanged)`);
        }
        if (est.total_steps !== undefined) {
            rows.push(`Total MD steps: ${est.total_steps.toLocaleString()} (+ minimization) ≈ ${fmt(est.total_steps * (est.timestep ?? info.timestep))} τ`);
            if (est.runtime_seconds !== undefined) {
                rows.push(`Expected run time on one core ≈ <b>${fmtDuration(est.runtime_seconds)}</b> ` +
                          `(measured 1.12×10⁻⁴ s per step per 1000 discs; your machine may differ)`);
            }
        }
        if ((data.errors || {}).v0) rows.push(`<span class="text-red-300">${escapeHtml(data.errors.v0)}</span>`);
        for (const w of data.warnings || []) rows.push(`<span class="text-amber-300">${escapeHtml(w)}</span>`);
        $("liq-estimates").innerHTML = rows.map((r) => `<div>${r}</div>`).join("");
    }

    function showError(msg) {
        const el = $("liq-error");
        el.textContent = msg || "";
        el.classList.toggle("hidden", !msg);
    }

    function renderScript() {
        const s = scriptInfo();
        $("liq-script-name").textContent = info.script_name + (s ? `  (from ${$("liq-f-script").value})` : "");
        const rot = !!$("liq-f-rot_noise")?.checked;
        const dt = !!($("liq-f-timestep")?.value || "").trim();
        const v = s && s.variants ? s.variants[`${+rot}${+dt}`] : null;
        const text = v ? v.script : (rot && info.script_rot_noise ? info.script_rot_noise : info.script);
        const edited = new Set(v ? v.edited_lines : (rot ? info.edited_lines_rot_noise : info.edited_lines));
        // Shown without comments: comment lines go, inline comments are cut, runs of blank lines
        // become one. The highlight follows each kept line's place in the full script.
        const kept = [];
        text.split("\n").forEach((line, i) => {
            const code = line.split("#", 1)[0].replace(/\s+$/, "");
            if (!code.trim()) {
                if (!line.trim() && kept.length && kept[kept.length - 1].code !== "") kept.push({ code: "", i });
                return;
            }
            kept.push({ code, i });
        });
        while (kept.length && kept[kept.length - 1].code === "") kept.pop();
        $("liq-script").innerHTML = kept.map(({ code, i }, k) => {
            const n = String(k + 1).padStart(3, " ");
            const cls = edited.has(i + 1) && code ? ' class="bg-amber-400/25 text-amber-100"' : "";
            return `<span${cls}><span class="text-gray-600 select-none">${n}  </span>${escapeHtml(code)}</span>`;
        }).join("\n");
    }

    async function load() {
        try {
            const res = await fetch("/api/active-liquid/schema", { headers: { "X-Session-Token": token() } });
            info = await res.json();
            if (!res.ok) throw new Error(info.error || res.status);
        } catch (err) {
            info = null;
            $("liq-fields").innerHTML = `<div class="text-xs text-red-300 font-mono">Could not load the active-liquid schema: ${escapeHtml(err.message)}</div>`;
            return;
        }
        const g = info.gpu || {};
        if (g.available) {
            const note = $("liq-engine-note");
            note.textContent = `Engine: CPU. The GPU build is not used for this script: ${g.reason} ` +
                "Measured on this machine: 24× slower at 1000 discs and no faster at 80 000. Parameter sweeps use all CPU cores instead.";
            note.classList.remove("hidden");
        }
        const pre = $("liq-preflight");
        pre.classList.toggle("hidden", info.preflight.ok);
        pre.textContent = info.preflight.ok ? "" : info.preflight.error;
        buildForm();
        renderScript();
        buildThermoModes();
        sweepInit();
        stateInit();
    }

    // ── run, cancel ──────────────────────────────────────────────────────────
    window.liqRun = function () {
        if (!lastCheck || !lastCheck.ok) return;
        showError("");
        const params = values();
        run = { id: null, stage: null, verletRuns: 0, eqStartStep: null, total: lastCheck.estimates.total_steps,
                header: null, series: {}, done: false };
        resetStages();
        $("liq-run-btn").disabled = true;
        $("liq-cancel-btn").classList.remove("hidden");
        executeFromChat(null, async () => {
            const r = await postJSON("/api/active-liquid/run", { params });
            if (!r.res.ok) {
                run = null;
                $("liq-cancel-btn").classList.add("hidden");
                for (const [k, msg] of Object.entries(r.data.fields || {})) {
                    const el = $(`liq-e-${k}`);
                    if (el) el.textContent = msg;
                }
                showError(r.data.error);
                validateNow();
            }
            return { ok: r.res.ok, json: async () => r.data };
        });
    };

    window.liqCancel = async function () {
        if (!run || !run.id) return;
        $("liq-cancel-btn").disabled = true;
        const { data } = await postJSON("/api/run/cancel", { run_id: run.id });
        if (!data.success) showToast("Cancel: " + (data.error || "failed"), "error");
        $("liq-cancel-btn").disabled = false;
    };

    // ── stage indicator and progress from the console ────────────────────────
    function resetStages() {
        setStage(null);
        $("liq-progress-fill").style.width = "0%";
        $("liq-progress-text").textContent = "Starting…";
        drawThermo();
    }

    function setStage(stage) {
        if (run) run.stage = stage;
        const idx = STAGES.indexOf(stage);
        document.querySelectorAll("#liq-stages .liq-stage").forEach((el) => {
            const i = STAGES.indexOf(el.dataset.stage);
            el.className = "liq-stage px-2 py-0.5 rounded border " + (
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
            // only the reference script's thermo_style (the minimizer prints its own default columns)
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
            // shown in the next animation frame with the chart (not once per console line)
            const done = Math.min(1, Math.max(0, (step - run.eqStartStep) / run.total));
            run.progress = {
                pct: 100 * done,
                text: `${run.stage === "production" ? "Production" : "Equilibration"}: step ${(step - run.eqStartStep).toLocaleString()} / ${run.total.toLocaleString()} ` +
                      `(${(100 * done).toFixed(1)}%), t = ${fmt((step - run.eqStartStep) * ((lastCheck && lastCheck.estimates.timestep) || info.timestep))} τ`,
            };
        }
        scheduleDraw();
    }

    window.onRunnerEvent = function (type, payload, runId) {
        if (!run) return;
        if (type === "start") { run.id = runId; return; }
        if (run.id !== runId) return;
        if (type === "handshake") {
            if (payload.mode !== "active_liquid") return;
            const cmd = "lmp -in in.activeliquid.app -var … (see params.json)";
            const pre = $("runner-terminal-pre");
            if (pre) pre.innerText = pre.innerText.replace("lmp -in in.run -log log.lammps", cmd);
        } else if (type === "log") {
            if (payload.line) onLog(payload.line);
        } else if (type === "done" || type === "closed") {
            run.progress = null;   // a queued progress update must not overwrite the final state
            if (type === "done") {
                if (payload.status === "completed") {
                    setStage("done");
                    $("liq-progress-fill").style.width = "100%";
                    $("liq-progress-text").textContent = `Done in ${payload.runtime_seconds}s`;
                } else {
                    $("liq-progress-text").textContent = `${(payload.status || "error").toUpperCase()}: ${payload.error || ""}`;
                }
            }
            drawThermo();
            run = null;
            $("liq-cancel-btn").classList.add("hidden");
            validateNow();
        }
    };

    // ── starting state: N, box, positions, headings (and the same in words) ───────
    let stateTimer = null;

    function stateFieldHtml(e) {
        const id = `st-f-${e.name}`;
        let input;
        if (e.type === "enum") {
            input = `<select id="${id}" class="input-glass w-full font-mono text-xs">` +
                e.choices.map((c) => `<option value="${c}"${c === e.default ? " selected" : ""}>${c}</option>`).join("") + `</select>`;
        } else {
            const v = e.default === null || e.default === undefined ? "" : String(e.default);
            input = `<input id="${id}" class="input-glass w-full font-mono text-xs" type="text" inputmode="decimal" spellcheck="false" value="${escapeHtml(v)}">`;
        }
        return `
          <label class="flex justify-between gap-2 text-xs font-bold text-gray-200 mb-1" for="${id}" title="${escapeHtml(e.help)}">
            <span>${escapeHtml(e.label)}</span><span class="text-gray-500 font-normal font-mono">${escapeHtml(e.units || "")}</span>
          </label>
          ${input}
          <div class="text-[11px] text-gray-400 mt-1">${escapeHtml(e.help)}</div>
          <div id="st-e-${e.name}" class="text-[11px] text-red-300 mt-1" role="alert"></div>`;
    }

    function stateInit() {
        const box = $("liq-state-fields");
        if (!box || !info.config_schema) return;
        box.innerHTML = "";
        for (const e of info.config_schema) {
            const wrap = document.createElement("div");
            wrap.id = `st-w-${e.name}`;
            wrap.innerHTML = stateFieldHtml(e);
            box.appendChild(wrap);
            const el = $(`st-f-${e.name}`);
            el.addEventListener("input", stateSchedule);
            el.addEventListener("change", stateSchedule);
        }
        stateSchedule();
    }

    function stateValues() {
        const out = {};
        for (const e of info.config_schema) {
            const raw = $(`st-f-${e.name}`).value.trim();
            if (raw !== "") out[e.name] = raw;
        }
        return out;
    }

    function stateSetValues(params) {
        for (const e of info.config_schema) {
            const el = $(`st-f-${e.name}`);
            const v = e.name in params ? params[e.name] : e.default;
            el.value = v === null || v === undefined ? "" : String(v);
        }
        stateSchedule();
    }

    function stateSchedule() {
        // heading angle only matters for aligned headings
        $("st-w-heading_angle")?.classList.toggle("hidden", $("st-f-heading")?.value !== "aligned");
        $("liq-state-gen-btn").disabled = true;
        clearTimeout(stateTimer);
        stateTimer = setTimeout(statePreview, 200);
    }

    function stateErrors(errors) {
        for (const e of info.config_schema) $(`st-e-${e.name}`).textContent = (errors || {})[e.name] || "";
        const other = Object.entries(errors || {}).filter(([k]) => !info.config_schema.some((e) => e.name === k));
        const el = $("liq-state-error");
        el.textContent = other.map(([k, m]) => `${k}: ${m}`).join("; ");
        el.classList.toggle("hidden", !other.length);
    }

    async function statePreview() {
        let data;
        try {
            ({ data } = await postJSON("/api/active-liquid/config/resolve", { config: stateValues() }));
        } catch (err) {
            stateErrors({ request: err.message });
            return;
        }
        stateErrors(data.errors);
        const v = data.values || {};
        const rows = [];
        if (v.lx && v.ly && v.phi) {
            rows.push(`${v.n_atoms} discs in a <b>${fmt(v.lx)} × ${fmt(v.ly)}</b> σ periodic box, packing fraction φ = <b>${fmt(v.phi, 3)}</b>`);
            rows.push(`Positions: ${v.placement === "lattice" ? "triangular lattice" : "random, no overlaps"} · ` +
                      `headings: ${v.heading === "aligned" ? `all at ${fmt(v.heading_angle)}° (0° = +x)` : "random"} · ` +
                      `seed: ${v.seed ?? "drawn on Generate"}`);
        }
        for (const n of data.notes || []) rows.push(`<span class="text-gray-400">${escapeHtml(n)}</span>`);
        $("liq-state-preview").innerHTML = rows.map((r) => `<div>${r}</div>`).join("");
        $("liq-state-gen-btn").disabled = !data.ok;
    }

    window.liqStateInterpret = async function () {
        const text = $("liq-state-text").value;
        const out = $("liq-state-parse");
        let data;
        try {
            ({ data } = await postJSON("/api/active-liquid/config/parse", { text }));
        } catch (err) {
            out.innerHTML = `<div class="text-red-300">Could not interpret: ${escapeHtml(err.message)}</div>`;
            return;
        }
        const list = (title, items, cls) => items.length
            ? `<div class="${cls}"><span class="font-bold">${title}</span><ul class="list-disc ml-5">${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul></div>` : "";
        out.innerHTML = list("Understood:", data.understood, "text-emerald-300") +
            list("Not stated, so defaulted:", data.defaulted, "text-gray-400") +
            list("Not used:", data.unclear, "text-amber-300") +
            (data.understood.length ? `<div class="text-gray-400">The fields below now hold these values. Check them, then Generate.</div>` : "");
        if (data.understood.length) stateSetValues(data.params);
    };

    window.liqStateGenerate = async function () {
        $("liq-state-gen-btn").disabled = true;
        const { res, data } = await postJSON("/api/active-liquid/config/generate", { config: stateValues() });
        if (!res.ok) {
            stateErrors(data.fields || { request: data.error });
            $("liq-state-gen-btn").disabled = false;
            return;
        }
        await chooseDataFile(data.name);
        if (data.values && data.values.seed) $("st-f-seed").value = data.values.seed;
        $("liq-state-preview").innerHTML += `<div class="text-emerald-300">Wrote <code>${escapeHtml(data.name)}</code> and chose it as the Data file.</div>`;
        showToast("Starting state generated", "success");
        $("liq-state-gen-btn").disabled = false;
    };

    // Reload the schema so a new file is a Data file choice, then select it (keeping the form's values)
    async function chooseDataFile(name) {
        const keep = values();
        try {
            const r = await fetch("/api/active-liquid/schema", { headers: { "X-Session-Token": token() } });
            if (r.ok) info.schema = (await r.json()).schema;
        } catch (err) { /* keep the old list; the file still exists */ }
        buildForm();
        for (const e of info.schema) {
            const el = $(`liq-f-${e.name}`);
            if (!el || !(e.name in keep)) continue;
            if (e.type === "bool") el.checked = !!keep[e.name]; else el.value = keep[e.name];
        }
        $("liq-f-input").value = name;
        describeInput();
        syncOptional();
        scheduleValidate();
    }

    // A data file of the user's own: checked by the server against what the script reads, then chosen
    window.liqStateUpload = async function (input) {
        const file = input.files && input.files[0];
        input.value = "";                         // the same file can be picked again after a fix
        if (!file) return;
        const box = $("liq-state-preview");
        if (file.size > 20_000_000) {
            box.innerHTML = `<div class="text-red-300">${escapeHtml(file.name)} is larger than 20 MB.</div>`;
            return;
        }
        box.innerHTML = `<div>Checking ${escapeHtml(file.name)}…</div>`;
        const { res, data } = await postJSON("/api/active-liquid/config/upload", { filename: file.name, text: await file.text() });
        if (!res.ok) {
            const problems = Object.values(data.fields || { request: data.error });
            box.innerHTML = `<div class="text-red-300">${escapeHtml(file.name)} cannot be used:</div>`
                + problems.map((p) => `<div class="text-red-300">· ${escapeHtml(String(p))}</div>`).join("");
            return;
        }
        await chooseDataFile(data.name);
        const i = data.info || {};
        const rows = [`<div class="text-emerald-300">Saved as <code>${escapeHtml(data.name)}</code> and chose it as the Data file.</div>`,
            `<div>N = ${i.n_atoms} · box ${fmt(i.lx)} × ${fmt(i.ly)} · φ = ${fmt(i.phi)}</div>`,
            ...(data.warnings || []).map((w) => `<div class="text-amber-300">${escapeHtml(w)}</div>`)];
        box.innerHTML = rows.join("");
        showToast("Data file added", "success");
    };

    // ── parameter sweep ──────────────────────────────────────────────────────
    const SECONDS_PER_STEP = 1.12e-4;  // measured: 600 000 steps of the 1000-disc script in 67.6 s, one core
    const VIRIDIS = ["#440154", "#482878", "#3e4a89", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"];
    let sweep = null;          // last snapshot
    let sweepTimer = null;
    let sweepPlanTimer = null;

    function sweepInit() {
        const s = info.sweep || { cpu_count: 4, default_parallel: 2 };
        const par = $("sweep-parallel");
        par.max = s.cpu_count;
        par.value = s.default_parallel;
        for (const id of ["sweep-a_force", "sweep-damp", "sweep-parallel"]) $(id).addEventListener("input", sweepSchedulePlan);
        sweepSchedulePlan();
    }

    function sweepBase() {
        const v = values();
        delete v.a_force;
        delete v.damp;
        return v;
    }

    function parseList(text) {
        const s = text.trim();
        const m = s.match(/^([-+.\deE]+)\s*:\s*([-+.\deE]+)\s*:\s*([-+.\deE]+)$/);
        if (m) {
            const [a, b, st] = [Number(m[1]), Number(m[2]), Number(m[3])];
            if (!(st > 0) || !(b >= a)) return null;
            return Math.floor((b - a) / st + 1e-9) + 1;
        }
        const parts = s.split(",").map((x) => x.trim()).filter(Boolean);
        if (!parts.length || parts.some((x) => !/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(x))) return null;
        return new Set(parts.map(Number)).size;
    }

    function sweepSchedulePlan() {
        clearTimeout(sweepPlanTimer);
        sweepPlanTimer = setTimeout(sweepPlan, 150);
    }

    async function sweepPlan() {
        const na = parseList($("sweep-a_force").value), nd = parseList($("sweep-damp").value);
        const par = Math.max(1, parseInt($("sweep-parallel").value || "1", 10));
        const running = sweep && !sweep.finished;
        let ok = na && nd && info.preflight.ok && !running;
        let txt;
        if (!na || !nd) {
            txt = "Enter a_force and damp values (comma-separated, or start:stop:step).";
        } else {
            const runs = na * nd;
            const check = await postJSON("/api/active-liquid/validate", { params: { ...sweepBase(), a_force: 1, damp: 1 } }).catch(() => null);
            const steps = check && check.data.estimates ? check.data.estimates.total_steps : null;
            const waves = Math.ceil(runs / par);
            txt = `${na} × ${nd} = ${runs} runs, ${par} at a time (${waves} wave${waves > 1 ? "s" : ""})`;
            if (steps) txt += ` · ${steps.toLocaleString()} steps each · ≈ ${fmtDuration(waves * steps * SECONDS_PER_STEP)} on this machine`;
            if (runs > (info.sweep ? info.sweep.max_runs : 64)) { txt += " · too many runs"; ok = false; }
            if (check && check.data.errors) {
                const other = Object.entries(check.data.errors).filter(([k]) => k !== "a_force" && k !== "damp" && k !== "v0");
                if (other.length) { txt += ` · fix the form first: ${other.map(([k, v]) => `${k}: ${v}`).join("; ")}`; ok = false; }
            }
        }
        $("sweep-plan").textContent = txt;
        $("sweep-start-btn").disabled = !ok;
    }

    function fmtDuration(s) {
        if (s < 90) return `${Math.round(s)} s`;
        if (s < 5400) return `${Math.round(s / 60)} min`;
        return `${(s / 3600).toFixed(1)} h`;
    }

    window.sweepStart = async function () {
        $("sweep-error").classList.add("hidden");
        const body = { params: sweepBase(), a_force: $("sweep-a_force").value, damp: $("sweep-damp").value,
                       parallel: parseInt($("sweep-parallel").value, 10) };
        const { res, data } = await postJSON("/api/active-liquid/sweep", body);
        if (!res.ok) {
            $("sweep-error").textContent = `${data.error}: ` + Object.entries(data.fields || {}).map(([k, v]) => `${k}: ${v}`).join("; ");
            $("sweep-error").classList.remove("hidden");
            return;
        }
        sweep = { sweep_id: data.sweep_id, finished: false, runs: [] };
        $("sweep-start-btn").disabled = true;
        $("sweep-cancel-btn").classList.remove("hidden");
        $("sweep-csv-btn").classList.add("hidden");
        $("sweep-results").classList.remove("hidden");
        sweepPoll();
    };

    window.sweepCancel = async function () {
        if (!sweep) return;
        await postJSON("/api/active-liquid/sweep/cancel", { sweep_id: sweep.sweep_id });
    };

    window.sweepCsv = async function () {
        if (!sweep) return;
        const res = await fetch(`/api/active-liquid/sweep?id=${encodeURIComponent(sweep.sweep_id)}&format=csv`,
                                { headers: { "X-Session-Token": token() } });
        const blob = await res.blob();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${sweep.sweep_id}.csv`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    };

    async function sweepPoll() {
        clearTimeout(sweepTimer);
        try {
            const res = await fetch(`/api/active-liquid/sweep?id=${encodeURIComponent(sweep.sweep_id)}`,
                                    { headers: { "X-Session-Token": token() } });
            if (res.ok) sweep = await res.json();
        } catch (e) { /* keep the last snapshot and try again */ }
        sweepRender();
        if (sweep.finished) {
            $("sweep-cancel-btn").classList.add("hidden");
            $("sweep-csv-btn").classList.remove("hidden");
            sweepPlan();
        } else {
            sweepTimer = setTimeout(sweepPoll, 1000);
        }
    }

    window.sweepRender = function () {
        if (!sweep || !sweep.runs) return;
        const c = sweep.counts || {};
        $("sweep-progress").textContent = `${sweep.done || 0} / ${sweep.total || 0} done` +
            (c.running ? ` · ${c.running} running` : "") + (c.pending ? ` · ${c.pending} waiting` : "") +
            (c.error ? ` · ${c.error} failed` : "") + (c.cancelled ? ` · ${c.cancelled} cancelled` : "") +
            ` · ${fmtDuration(sweep.elapsed_seconds || 0)} elapsed` + (sweep.finished ? " · finished" : "");
        const metric = $("sweep-metric").value;
        const val = (r) => metric === "runtime_seconds" ? r.runtime_seconds : (r.metrics ? r.metrics[metric] : null);
        $("sweep-table").innerHTML = sweep.runs.map((r, i) => {
            const m = r.metrics || {};
            const st = r.status === "completed" ? "text-emerald-300" : r.status === "running" ? "text-accent" :
                       r.status === "error" ? "text-red-300" : "text-gray-500";
            return `<tr class="border-t border-white/5 hover:bg-white/5 cursor-pointer" data-i="${i}" title="${escapeHtml(r.error || "Click to load these values into the form")}">
              <td class="px-2 py-1">${r.a_force}</td><td class="px-2 py-1">${r.damp}</td><td class="px-2 py-1">${fmt(r.v0)}</td>
              <td class="px-2 py-1 ${st}">${r.status}</td>
              <td class="px-2 py-1 text-right">${m.speed_ratio != null ? m.speed_ratio.toFixed(3) : ""}</td>
              <td class="px-2 py-1 text-right">${m.final_msd_total != null ? fmt(m.final_msd_total) : ""}</td>
              <td class="px-2 py-1 text-right">${r.runtime_seconds != null ? r.runtime_seconds + "s" : ""}</td></tr>`;
        }).join("");
        $("sweep-table").querySelectorAll("tr").forEach((tr) => tr.addEventListener("click", () => useRun(sweep.runs[+tr.dataset.i])));
        drawHeatmap(val);
    };

    function useRun(r) {
        const set = (n, v) => { const e = $(`liq-f-${n}`); e.value = v; e.dispatchEvent(new Event("input")); };
        set("a_force", r.a_force);
        set("damp", r.damp);
        showToast(`Loaded a_force = ${r.a_force}, damp = ${r.damp} into the form`);
    }

    function viridis(t) {
        t = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1);
        const k = Math.min(VIRIDIS.length - 2, Math.floor(t)), u = t - k;
        const a = parseInt(VIRIDIS[k].slice(1), 16), b = parseInt(VIRIDIS[k + 1].slice(1), 16);
        const ch = (s) => Math.round(((a >> s) & 255) * (1 - u) + ((b >> s) & 255) * u);
        return [ch(16), ch(8), ch(0)];
    }

    function drawHeatmap(val) {
        const cv = $("sweep-heatmap");
        const ctx = cv.getContext("2d");
        const W = cv.width, H = cv.height;
        ctx.clearRect(0, 0, W, H);
        const af = sweep.a_force_values || [], dm = sweep.damp_values || [];
        if (!af.length || !dm.length) return;
        const pad = { l: 64, r: 16, t: 16, b: 58 };
        const cw = (W - pad.l - pad.r) / dm.length, ch = (H - pad.t - pad.b) / af.length;
        const vals = sweep.runs.map(val).filter((v) => v != null && isFinite(v));
        const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
        ctx.font = "12px 'JetBrains Mono', monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        cv._cells = [];
        for (const r of sweep.runs) {
            const x = pad.l + dm.indexOf(r.damp) * cw, y = pad.t + (af.length - 1 - af.indexOf(r.a_force)) * ch;
            const v = val(r);
            if (v != null && isFinite(v)) {
                const [R, G, B] = viridis(hi > lo ? (v - lo) / (hi - lo) : 0.5);
                ctx.fillStyle = `rgb(${R},${G},${B})`;
                ctx.fillRect(x + 1, y + 1, cw - 2, ch - 2);
                ctx.fillStyle = (R * 0.299 + G * 0.587 + B * 0.114) > 140 ? "#0b0614" : "#f8fafc";
                ctx.fillText(fmt(v, 3), x + cw / 2, y + ch / 2);
            } else {
                ctx.fillStyle = "rgba(255,255,255,0.06)";
                ctx.fillRect(x + 1, y + 1, cw - 2, ch - 2);
                ctx.fillStyle = "#64748b";
                ctx.fillText(r.status === "running" ? "…" : r.status === "pending" ? "" : r.status, x + cw / 2, y + ch / 2);
            }
            cv._cells.push({ x, y, w: cw, h: ch, r });
        }
        ctx.fillStyle = "#94a3b8";
        dm.forEach((d, i) => ctx.fillText(String(d), pad.l + (i + 0.5) * cw, H - pad.b + 14));
        ctx.fillText("damp (τ)", pad.l + (W - pad.l - pad.r) / 2, H - 14);
        ctx.textAlign = "right";
        af.forEach((a, i) => ctx.fillText(String(a), pad.l - 8, pad.t + (af.length - 1 - i + 0.5) * ch));
        ctx.save();
        ctx.translate(14, pad.t + (H - pad.t - pad.b) / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "center";
        ctx.fillText("a_force", 0, 0);
        ctx.restore();
        if (!cv._wired) {
            cv._wired = true;
            cv.addEventListener("click", (e) => {
                const rect = cv.getBoundingClientRect();
                const x = (e.clientX - rect.left) * cv.width / rect.width, y = (e.clientY - rect.top) * cv.height / rect.height;
                const cell = (cv._cells || []).find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
                if (cell) useRun(cell.r);
            });
        }
    }

    // ── live thermo plot ─────────────────────────────────────────────────────
    // Built once: a click only moves the "active" class (the glass tabs follow it). Rebuilding the
    // buttons made the glass layer add a new row of tabs on every click.
    function buildThermoModes() {
        const box = $("liq-thermo-modes");
        if (box.dataset.built) return;
        box.dataset.built = "1";
        box.innerHTML = PLOT_COLUMNS.map((c) =>
            `<button type="button" class="pill-tab-btn${c === plotColumn ? " active" : ""}" data-col="${escapeHtml(c)}">${escapeHtml(THERMO_LABELS[c] || c)}</button>`).join("");
        box.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
            plotColumn = b.dataset.col;
            box.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b));
            drawThermo();
        }));
    }

    let drawPending = false;
    function scheduleDraw() {
        if (drawPending) return;
        drawPending = true;
        requestAnimationFrame(() => {
            drawPending = false;
            if (run && run.progress) {
                $("liq-progress-fill").style.width = run.progress.pct.toFixed(1) + "%";
                $("liq-progress-bar").setAttribute("aria-valuenow", run.progress.pct.toFixed(0));
                $("liq-progress-text").textContent = run.progress.text;
                run.progress = null;
            }
            drawThermo();
        });
    }

    let lastSeries = {};
    function drawThermo() {
        const canvas = $("liq-thermo-canvas");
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

// The reference model is the Runner's main mode: open in it (the Generated script tab is one click away)
(function () {
    const start = () => { if (typeof window.setRunnerMode === "function") window.setRunnerMode("active"); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
