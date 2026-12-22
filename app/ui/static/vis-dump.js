// 3D viewer tab: "Open dump file". A LAMMPS text dump from disk is read in the browser with the
// Runner's parser (run-files.js) and shown in this tab's own viewer, 3D or 2D (flat box), with its
// own player. The built-in structure comes back with "Built-in structure". Nothing is uploaded.
(function () {
    "use strict";
    const $ = (id) => document.getElementById(id);
    const show = (id, on) => { const el = $(id); if (el) el.classList.toggle("hidden", !on); };
    const COLOR_3D = { element: "Element", kinetic_energy: "Kinetic energy", von_mises_stress: "Von Mises stress" };

    let v3 = null, v2 = null;   // created on first use, kept for the next file
    let viewer = null;          // the one showing the current file
    let frameText = { idx: 0, total: 0, step: null };

    function callbacks() {
        return {
            onFrameChange: (idx, total) => {
                frameText.idx = idx; frameText.total = total;
                const scrub = $("vis-dump-scrub");
                if (scrub) { scrub.max = String(Math.max(0, total - 1)); scrub.value = String(idx); }
                drawFrameText();
            },
            onTimestepChange: (ts, interp, idx, total) => {
                frameText.step = total ? ts : null;
                drawFrameText();
            },
            onModesChange: (modes) => fillColors(modes.map((m) => [m.id, m.label]), v2 && v2.colorMode),
        };
    }

    function drawFrameText() {
        const el = $("vis-dump-frame");
        if (!el) return;
        const { idx, total, step } = frameText;
        el.textContent = total ? `Frame ${idx + 1} / ${total}${step !== null ? ` · step ${step}` : ""}` : "–";
        const label = $("vis-dump-play-label");
        if (label && viewer) label.textContent = viewer.isPlaying ? "Pause" : "Play";
    }

    function fillColors(entries, current) {
        const sel = $("vis-dump-color");
        if (!sel) return;
        sel.innerHTML = entries.map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join("");
        const pick = entries.some(([id]) => id === current) ? current : (entries.find(([id]) => id === "speed") || entries[0] || [""])[0];
        sel.value = pick;
        if (pick && viewer) viewer.setColorMode(pick);
        show("vis-dump-color", entries.length > 1);
    }

    function setMode(dumpOn, dim) {
        show("standalone-vis-canvas", !dumpOn);
        show("vis-dump-canvas", dumpOn && dim === 3);
        show("vis-dump-canvas-2d", dumpOn && dim === 2);
        show("vis-dump-player", dumpOn);
        show("vis-dump-close-btn", dumpOn);
        show("vis-builtin-controls", !dumpOn);
        show("vis-runner-launch", !dumpOn);
        const auto = $("vis-autorotate-btn");
        if (auto) auto.disabled = dumpOn;
        const hint = $("vis-view-hint");
        if (hint) hint.textContent = dumpOn && dim === 2 ? "Drag to pan · scroll to zoom" : "Drag to rotate · scroll to zoom";
        if (!dumpOn) { const t = $("vis-view-title"); if (t) t.textContent = ""; }
    }

    async function openFile(file) {
        if (!file) return;
        if (typeof window.parseLammpsDump !== "function") {
            showToast("The dump reader did not load.", "error");
            return;
        }
        let parsed;
        try {
            parsed = window.parseLammpsDump(await file.text());
        } catch (err) {
            showToast(`Could not read ${file.name}: ${err.message}`, "error");
            return;
        }
        if (!parsed.frames.length) {
            showToast(`${file.name}: no complete frame found. Is it a LAMMPS text dump (ITEM: TIMESTEP …)?`, "error");
            return;
        }
        const dim = parsed.dim === 2 ? 2 : 3;
        if (viewer) viewer.pause();
        setMode(true, dim);   // the canvas is on screen before a viewer measures it
        try {
            if (dim === 3) {
                if (!v3) {
                    v3 = new TrajectoryViewer($("vis-dump-canvas"), callbacks());
                    if (!v3.gl) { v3 = null; throw new Error("WebGL2 is needed"); }
                }
                viewer = v3;
            } else {
                if (!v2) v2 = new ActiveLiquidViewer2D($("vis-dump-canvas-2d"), callbacks());
                viewer = v2;
            }
        } catch (err) {
            setMode(false);
            showToast(`The viewer is not available here (${err.message}).`, "error");
            return;
        }

        viewer.reset();
        const f0 = parsed.frames[0];
        const fields = ["element"];
        if (f0.has_ke) fields.push("kinetic_energy");
        if (f0.has_stress) fields.push("von_mises_stress");
        viewer.setMetadata({ dimension: dim, is_synthetic: false, available_fields: fields,
                             box_size: f0.box.map((b) => b[1] - b[0]) });
        if (dim === 3) fillColors(fields.map((f) => [f, COLOR_3D[f]]), "element");
        for (const f of parsed.frames) viewer.addFrame(f);   // a 2D viewer fills the colours from its first frame
        viewer.isLiveFollowing = false;
        viewer.resetCamera();
        viewer.seek(0);

        const n = parsed.frames.length;
        const title = $("vis-view-title");
        if (title) title.textContent = `${file.name} · ${n} frame${n > 1 ? "s" : ""} · ${f0.natoms.toLocaleString()} atoms · ${dim}D`;
        const info = $("vis-dump-info");
        if (info) info.textContent = `Showing ${file.name}. Open another file to replace it.`;
        let note = `Loaded ${n} frame${n > 1 ? "s" : ""} from ${file.name}`;
        if (parsed.truncated) note += " (the last, incomplete frame was skipped)";
        if (parsed.capped) note += ` (first ${window.LAMMPS_DUMP_MAX_FRAMES} frames only)`;
        showToast(note, parsed.truncated || parsed.capped ? "warning" : "success");
    }

    window.visOpenDump = function (event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = "";   // choosing the same file again fires change again
        openFile(file);
    };

    window.visCloseDump = function () {
        if (viewer) viewer.pause();
        viewer = null;
        frameText = { idx: 0, total: 0, step: null };
        setMode(false);
        const info = $("vis-dump-info");
        if (info) info.textContent = "Open a LAMMPS dump (.lammpstrj, .dump) or drop it on the view. No LAMMPS run needed.";
        if (typeof updateStandalone3D === "function") updateStandalone3D();
    };

    window.visDumpTogglePlay = function () {
        if (!viewer) return;
        if (!viewer.isPlaying && frameText.total && frameText.idx >= frameText.total - 1) viewer.seek(0);   // replay from the start
        viewer.togglePlay();
        drawFrameText();
    };

    window.visDumpSeek = function (val) {
        if (!viewer) return;
        viewer.pause();
        viewer.seek(parseFloat(val));
        drawFrameText();
    };

    window.visDumpColor = function (mode) {
        const sel = $("vis-dump-color");
        if (sel && sel.value !== mode) sel.value = mode;
        if (viewer) viewer.setColorMode(mode);
    };

    // The camera buttons act on the dump view while it is shown
    const wrap = (name, onDump) => {
        const orig = window[name];
        if (typeof orig !== "function") return;
        window[name] = function () { return viewer ? onDump.apply(this, arguments) : orig.apply(this, arguments); };
    };
    wrap("resetStandaloneView", () => viewer.resetCamera());
    wrap("adjustStandaloneZoom", (factor) => {
        if (viewer === v3) { viewer.camera.distance /= factor; viewer._dirty = true; }
        else { viewer.view.zoom *= factor; viewer.dirty = true; }
    });
    wrap("toggleStandaloneAutoRotate", () => {});

    // Drop a file on the view
    const card = $("vis-view-card");
    if (card) {
        card.addEventListener("dragover", (e) => {
            if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
            e.preventDefault();
            card.classList.add("vis-drop");
        });
        card.addEventListener("dragleave", (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove("vis-drop"); });
        card.addEventListener("drop", (e) => {
            card.classList.remove("vis-drop");
            const file = e.dataTransfer?.files?.[0];
            if (!file) return;
            e.preventDefault();
            openFile(file);
        });
    }
})();
