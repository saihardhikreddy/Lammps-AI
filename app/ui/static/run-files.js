// Runner tab: files of the last finished run (download each one, a zip of the run folder, or the
// trajectory as XYZ / extended XYZ), and "Open dump": a LAMMPS dump from disk shown in the viewer.
// Download links are plain same-origin links with the session token in the query string, so a
// large file streams to disk instead of through memory.
(function () {
    const $ = (id) => document.getElementById(id);
    const token = () => window.__SESSION_TOKEN__ || "";
    const q = encodeURIComponent;

    function size(n) {
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        return `${(n / 1024 / 1024).toFixed(1)} MB`;
    }

    window.hideRunFiles = function () {
        const box = $("runner-files");
        if (box) { box.classList.add("hidden"); box.innerHTML = ""; }
    };

    window.showRunFiles = async function (runId) {
        const box = $("runner-files");
        if (!box || !runId) return;
        let data;
        try {
            const res = await fetch(`/api/run/files?run_id=${q(runId)}`, { headers: { "X-Session-Token": token() } });
            data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
        } catch (err) {
            box.innerHTML = `<div class="text-xs font-mono text-red-300">Could not list the run's files: ${escapeHtml(err.message)}</div>`;
            box.classList.remove("hidden");
            return;
        }
        if (!data.files.length) { window.hideRunFiles(); return; }
        const base = (path, extra) => `${path}?run_id=${q(runId)}&token=${q(token())}${extra || ""}`;
        const dump = data.files.find((f) => f.dump);
        const exportBtn = (fmt, label, title) =>
            `<a class="btn btn-secondary btn-sm" href="${base("/api/run/export", `&format=${fmt}`)}" download title="${title}">${label}</a>`;
        box.innerHTML = `
          <div class="flex items-center justify-between gap-2 flex-wrap mb-2">
            <span class="text-xs font-bold text-gray-300 uppercase tracking-widest">Run files <span class="normal-case font-mono font-normal text-gray-500">${escapeHtml(runId)}</span></span>
            <span class="flex gap-2 flex-wrap">
              ${exportBtn("zip", "All files (.zip)", "Every file of this run in one zip")}
              ${dump ? exportBtn("xyz", "Trajectory .xyz", "Plain XYZ: species and positions per frame (VMD, Jmol, most tools)") : ""}
              ${dump ? exportBtn("extxyz", "Trajectory .extxyz", "Extended XYZ: box, periodicity, ids, velocities, dipoles and every dump column (OVITO, ASE)") : ""}
            </span>
          </div>
          <table class="w-full text-[11px] font-mono text-gray-300">
            <tbody>${data.files.map((f) => `
              <tr class="border-t border-white/5">
                <td class="py-1 pr-2"><a class="text-accent underline" href="${base("/api/run/file", `&name=${q(f.name)}`)}" download="${escapeHtml(f.name)}">${escapeHtml(f.name)}</a></td>
                <td class="py-1 pr-2 text-gray-400">${escapeHtml(f.description || "")}</td>
                <td class="py-1 text-right whitespace-nowrap">${size(f.size)}</td>
              </tr>`).join("")}
            </tbody>
          </table>`;
        box.classList.remove("hidden");
    };

    // ── Open dump: parse a LAMMPS text dump in the browser ───────────────────
    const COLUMNS_2D = ["id", "x", "y", "vx", "vy", "mux", "muy", "c_lstress[1]", "c_lstress[2]", "c_lstress[4]",
                        "f_f5[1]", "f_f5[2]", "c_peratom"];
    const KE_COLS = ["c_atomke", "atomke", "ke", "c_ke", "ke/atom"];
    const STRESS_COLS = ["v_vonmises", "vonmises", "stress", "v_stress", "c_atomstress"];
    const FLAT_Z_EXTENT = 1.0;     // same rule as the server: a thinner box in z is a 2D system
    const MAX_FRAMES = 5000;

    // Column index for an axis: wrapped, then scaled (converted with the box), then unwrapped
    function axisReader(idx, axis, box) {
        if (axis in idx) return (r) => parseFloat(r[idx[axis]]);
        if (axis + "s" in idx) {
            const [lo, hi] = box[{ x: 0, y: 1, z: 2 }[axis]];
            return (r) => lo + parseFloat(r[idx[axis + "s"]]) * (hi - lo);
        }
        if (axis + "u" in idx) return (r) => parseFloat(r[idx[axis + "u"]]);
        return null;
    }

    function parseDump(text) {
        const lines = text.split("\n");
        const frames = [];
        let i = 0, dim = null, truncated = false;
        while (i < lines.length && frames.length < MAX_FRAMES) {
            if (!lines[i].startsWith("ITEM: TIMESTEP")) { i++; continue; }
            const step = parseInt(lines[i + 1], 10);
            if (!lines[i + 2] || !lines[i + 2].startsWith("ITEM: NUMBER OF ATOMS")) break;
            const n = parseInt(lines[i + 3], 10);
            if (!lines[i + 4] || !lines[i + 4].startsWith("ITEM: BOX BOUNDS")) break;
            const box = [];
            let j = i + 5;
            while (j < lines.length && !lines[j].startsWith("ITEM:")) {
                const p = lines[j].trim().split(/\s+/);
                box.push([parseFloat(p[0]), parseFloat(p[1])]);
                j++;
            }
            if (j >= lines.length || !lines[j].startsWith("ITEM: ATOMS") || box.length < 2 || box.length > 3) break;
            if (box.length === 2) box.push([-0.5, 0.5]);
            const cols = lines[j].trim().split(/\s+/).slice(2);
            const idx = Object.fromEntries(cols.map((c, k) => [c.toLowerCase(), k]));
            const rows = [];
            for (let k = 1; k <= n; k++) {
                const r = (lines[j + k] || "").trim().split(/\s+/);
                if (r.length < cols.length) { truncated = true; break; }
                rows.push(r);
            }
            if (truncated) break;
            i = j + n + 1;
            const hasZ = ["z", "zs", "zu"].some((c) => c in idx);
            const fdim = hasZ && box[2][1] - box[2][0] >= FLAT_Z_EXTENT ? 3 : 2;
            if (dim === null) dim = fdim;
            const rx = axisReader(idx, "x", box), ry = axisReader(idx, "y", box);
            if (!rx || !ry) throw new Error("the dump has no x and y (or xs/xu, ys/yu) columns");
            if (dim === 2) {
                const fields = {};
                for (const name of COLUMNS_2D) {
                    if (name === "x" || name === "y") continue;
                    const c = idx[name.toLowerCase()];
                    if (c === undefined) continue;
                    fields[name] = Float32Array.from(rows, (r) => parseFloat(r[c]));
                }
                fields.x = Float32Array.from(rows, rx);
                fields.y = Float32Array.from(rows, ry);
                frames.push({ timestep: step, box, fields, natoms: n, dimension: 2 });
            } else {
                const rz = axisReader(idx, "z", box);
                const ke = KE_COLS.find((c) => c in idx), st = STRESS_COLS.find((c) => c in idx);
                const atoms = rows.map((r, k) => [
                    "id" in idx ? parseInt(r[idx.id], 10) : k + 1, "type" in idx ? parseInt(r[idx.type], 10) : 1,
                    rx(r), ry(r), rz ? rz(r) : 0,
                    ke ? parseFloat(r[idx[ke]]) : null, st ? parseFloat(r[idx[st]]) : null,
                ]);
                frames.push({ timestep: step, box, natoms: n, dimension: 3, atoms, has_ke: !!ke, has_stress: !!st,
                              columns: ["id", "type", "x", "y", "z", "ke", "von_mises_stress"] });
            }
        }
        return { frames, dim, truncated, capped: frames.length >= MAX_FRAMES };
    }

    // the 3D viewer tab reads dumps with the same parser (vis-dump.js)
    window.parseLammpsDump = parseDump;
    window.LAMMPS_DUMP_MAX_FRAMES = MAX_FRAMES;

    window.trajOpenDump = async function (event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = "";  // choosing the same file again fires change again
        if (!file) return;
        let parsed;
        try {
            parsed = parseDump(await file.text());
        } catch (err) {
            showToast(`Could not read ${file.name}: ${err.message}`, "error");
            return;
        }
        if (!parsed.frames.length) {
            showToast(`${file.name}: no complete frame found. Is it a LAMMPS text dump (ITEM: TIMESTEP …)?`, "error");
            return;
        }
        if (typeof initTrajViewerIfNeeded === "function") initTrajViewerIfNeeded();
        setTrajViewerDimension(parsed.dim);
        const viewer = window.activeTrajViewer;
        if (!viewer) {
            showToast("The trajectory viewer is not available (WebGL2 is needed).", "error");
            return;
        }
        viewer.reset();
        const f0 = parsed.frames[0];
        const fields = ["element"];
        if (f0.has_ke) fields.push("kinetic_energy");
        if (f0.has_stress) fields.push("von_mises_stress");
        viewer.setMetadata({
            dimension: parsed.dim, is_synthetic: false, available_fields: fields,
            box_size: f0.box.map((b) => b[1] - b[0]),
        });
        if (parsed.dim === 3) updateTrajFieldModeButtons(fields, false);
        for (const f of parsed.frames) viewer.addFrame(f);
        viewer.isLiveFollowing = false;
        viewer.seek(0);
        const banner = $("runner-synthetic-banner");
        if (banner) banner.classList.add("hidden");
        const sub = $("traj-player-subtitle");
        if (sub) sub.textContent = `Loaded from file: ${file.name} · ${parsed.frames.length} frame${parsed.frames.length > 1 ? "s" : ""} · ${f0.natoms} atoms`;
        let note = `Loaded ${parsed.frames.length} frame${parsed.frames.length > 1 ? "s" : ""} from ${file.name}`;
        if (parsed.truncated) note += " (the last, incomplete frame was skipped)";
        if (parsed.capped) note += ` (first ${MAX_FRAMES} frames only)`;
        showToast(note, parsed.truncated || parsed.capped ? "warning" : "success");
    };
})();
