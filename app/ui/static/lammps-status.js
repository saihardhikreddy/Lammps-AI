// LAMMPS status indicator in the navigation bar: is LAMMPS installed (version, DIPOLE/BROWNIAN),
// and which simulations are running right now (stage, step, elapsed). Data: GET /api/lammps/status.
// Polls every 2 s while a run is going or the panel is open, every 10 s otherwise, and not at all
// while the window is hidden.
(function () {
    "use strict";

    const $ = (id) => document.getElementById(id);
    const FAST_MS = 2000;
    const SLOW_MS = 10000;
    let last = null;          // last /api/lammps/status payload
    let failed = false;       // last request failed
    let timer = null;

    function escapeHtml(s) {
        return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    function fmtElapsed(sec) {
        sec = Math.max(0, Math.round(sec || 0));
        const m = Math.floor(sec / 60), s = sec % 60;
        return m ? `${m} min ${String(s).padStart(2, "0")} s` : `${s} s`;
    }

    function modeLabel(mode) {
        return mode === "active_liquid" ? "Active matter" : mode === "generated" ? "Generated script" : (mode || "Run");
    }

    function panelOpen() { return !$("lmp-status-panel").classList.contains("hidden"); }

    // ── pill ─────────────────────────────────────────────────────────────────
    function renderPill() {
        const dot = $("lmp-status-dot"), text = $("lmp-status-text"), pill = $("lmp-status-pill");
        let cls = "lmp-dot-unknown", label = "Checking LAMMPS…", title = "LAMMPS status";
        if (failed) {
            cls = "lmp-dot-bad"; label = "App server offline"; title = "The app's local server did not answer";
        } else if (last) {
            const l = last.lammps, runs = last.runs || [];
            if (runs.length) {
                const r = runs[0];
                cls = "lmp-dot-run";
                label = runs.length > 1 ? `${runs.length} runs running`
                    : (r.percent != null ? `Running · ${Math.floor(r.percent)}%` : (r.stage && r.stage !== "Running" ? `Running · ${r.stage}` : "Running"));
                title = `${modeLabel(r.mode)}: ${r.stage}` + (r.step != null ? `, step ${r.step.toLocaleString()}` : "");
            } else if (!l.detected) {
                cls = "lmp-dot-bad"; label = "LAMMPS not found"; title = "No LAMMPS binary found on this computer";
            } else if (l.builtin_engine_selected) {
                cls = "lmp-dot-warn"; label = "Built-in engine"; title = "The built-in (synthetic) engine is selected instead of LAMMPS";
            } else if (!l.active_liquid_ready) {
                const missing = Object.entries(l.required_packages).filter(([, ok]) => !ok).map(([p]) => p);
                cls = "lmp-dot-warn"; label = `LAMMPS: no ${missing.join(", ")}`;
                title = `LAMMPS found, but the active-matter script needs ${missing.join(" and ")}`;
            } else {
                cls = "lmp-dot-ok"; label = "LAMMPS ready";
                title = `LAMMPS ${l.version_short || ""} connected, DIPOLE and BROWNIAN installed`;
            }
        }
        dot.className = `lmp-dot ${cls}`;
        text.textContent = label;
        pill.title = title;
    }

    // ── details panel ────────────────────────────────────────────────────────
    function renderPanel() {
        const panel = $("lmp-status-panel");
        if (!panelOpen()) return;
        if (failed || !last) {
            panel.innerHTML = `<h4>LAMMPS</h4><div>${failed ? "The app's local server did not answer. Restart the app." : "Checking…"}</div>`;
            return;
        }
        const l = last.lammps;
        const yes = (ok) => ok ? '<span style="color:#34d399">installed</span>' : '<span style="color:#f87171">missing</span>';
        const rows = [
            ["Status", l.detected ? '<span style="color:#34d399">Connected</span>' : '<span style="color:#f87171">Not found</span>'],
        ];
        if (l.detected) {
            rows.push(["Program", `<span class="lmp-mono">${escapeHtml(l.executable)}</span>`]);
            rows.push(["Version", escapeHtml(l.version_short || l.version || "unknown")]);
            rows.push(["Packages", `${l.package_count} installed`]);
            for (const [p, ok] of Object.entries(l.required_packages)) rows.push([p, yes(ok)]);
        }
        rows.push(["Active-matter runs", l.active_liquid_ready ? '<span style="color:#34d399">Ready</span>'
            : '<span style="color:#fbbf24">Not available</span>']);
        if (l.builtin_engine_selected) rows.push(["Engine", '<span style="color:#fbbf24">Built-in (synthetic) selected</span>']);

        const runs = (last.runs || []).map((r) => {
            const pct = r.percent != null ? r.percent : null;
            const stepTxt = r.step != null
                ? `step ${r.step.toLocaleString()}` + (r.total_steps ? ` / ${r.total_steps.toLocaleString()}` : "")
                : "waiting for first output";
            return `<div class="lmp-run">
                <div class="lmp-row"><span style="color:#fff;font-weight:600">● ${escapeHtml(modeLabel(r.mode))}</span>
                  <span>${escapeHtml(r.stage)}</span></div>
                ${pct != null ? `<div class="lmp-bar"><div style="width:${pct.toFixed(1)}%"></div></div>` : ""}
                <div class="lmp-row"><span>${escapeHtml(stepTxt)}</span><span>${fmtElapsed(r.elapsed_seconds)}</span></div>
                <div class="lmp-row"><span>Frames received</span><span>${r.frames}</span></div>
                <div class="lmp-row"><span>Engine</span><span>${escapeHtml(r.engine || "")}${r.is_synthetic ? ' <b style="color:#fbbf24">SYNTHETIC DATA</b>' : ""}</span></div>
                <div class="lmp-mono" style="text-align:left;color:#6b7280">${escapeHtml(r.run_id)}</div>
              </div>`;
        }).join("");

        panel.innerHTML = `
          <h4>LAMMPS</h4>
          ${rows.map(([k, v]) => `<div class="lmp-row"><span>${k}</span><span>${v}</span></div>`).join("")}
          ${runs || '<div class="lmp-run" style="color:#9ca3af">No simulation running.</div>'}
          <div class="lmp-actions">
            <button type="button" class="btn btn-secondary btn-sm" onclick="lmpStatusRefresh()">Check again</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="lmpStatusToggle(false); activateTab('tab-runner');">Open Runner</button>
          </div>
          <div style="margin-top:8px;color:#6b7280;font-size:11px">Checked ${new Date(last.checked_at * 1000).toLocaleTimeString()}</div>`;
    }

    // ── polling ──────────────────────────────────────────────────────────────
    async function poll(refresh) {
        clearTimeout(timer);
        try {
            const res = await fetch(`/api/lammps/status${refresh ? "?refresh=1" : ""}`,
                { headers: { "X-Session-Token": window.__SESSION_TOKEN__ || "" } });
            if (!res.ok) throw new Error(String(res.status));
            last = await res.json();
            failed = false;
        } catch (e) {
            failed = true;
        }
        renderPill();
        renderPanel();
        schedule();
    }

    function schedule() {
        clearTimeout(timer);
        if (document.hidden) return;
        const busy = panelOpen() || (last && last.runs && last.runs.length);
        timer = setTimeout(() => poll(false), busy ? FAST_MS : SLOW_MS);
    }

    window.lmpStatusRefresh = function () {
        $("lmp-status-text").textContent = "Checking LAMMPS…";
        poll(true);
    };

    window.lmpStatusToggle = function (open) {
        const panel = $("lmp-status-panel");
        const show = typeof open === "boolean" ? open : panel.classList.contains("hidden");
        panel.classList.toggle("hidden", !show);
        $("lmp-status-pill").setAttribute("aria-expanded", String(show));
        if (show) { renderPanel(); poll(false); } else schedule();
    };

    // A run started anywhere in the app shows up at once instead of after the slow interval
    window.lmpStatusPoke = () => poll(false);

    document.addEventListener("click", (e) => {
        if (panelOpen() && !$("lmp-status").contains(e.target)) window.lmpStatusToggle(false);
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && panelOpen()) { window.lmpStatusToggle(false); $("lmp-status-pill").focus(); }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(false); else clearTimeout(timer); });

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => poll(false));
    else poll(false);
})();
