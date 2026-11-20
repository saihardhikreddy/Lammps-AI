// Save the 2D trajectory viewer as a PNG (current frame) or an animated GIF (every simulated frame).
// Each image is cropped to the simulation box and gets a caption bar with the colour mode, step,
// simulated time and the colourbar, so it can go straight onto a slide. Interpolated sub-frames are
// never exported; the GIF uses one colour range for all frames so colours do not flicker.
(function () {
    "use strict";

    const $ = (id) => document.getElementById(id);
    const MAX_GIF_FRAMES = 200;
    const GIF_WIDTH = 560;
    const GIF_DELAY_CS = 12;   // ~8 frames per second, the viewer's 1x speed

    function viewer() {
        const v = window.traj2DViewer;
        return v && window.activeTrajViewer === v && v.frames.length ? v : null;
    }

    function fileStem(info) {
        const mode = info.mode.replace(/[^a-z0-9]+/gi, "-");
        return `active-liquid_step${info.timestep}_${mode}`;
    }

    function download(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // Copy the box region of the WebGL canvas (drawn in this same task) plus a caption bar
    function composite(v, maxWidth) {
        const src = v.canvas;
        const r = v.boxRectPx(10);
        const scale = Math.min(1, maxWidth / r.w);
        const W = Math.max(2, Math.round(r.w * scale)), Himg = Math.max(2, Math.round(r.h * scale));
        const fs = Math.max(11, Math.round(W / 46));
        const cb = $("traj-2d-colorbar-canvas");
        const hasBar = cb && !$("traj-2d-colorbar").classList.contains("hidden") && v.frameInfo().mode !== "uniform";
        const footer = Math.round(fs * 2.2) + (hasBar ? Math.round(W * cb.height / cb.width) + 6 : 0);
        const out = document.createElement("canvas");
        out.width = W;
        out.height = Himg + footer;
        const ctx = out.getContext("2d");
        ctx.fillStyle = "#05080f";
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, Himg);

        const info = v.frameInfo();
        const left = `Active liquid · ${info.label}${info.units ? ` [${info.units}]` : ""}${info.isSynthetic ? " · SYNTHETIC DATA" : ""}`;
        const right = `step ${info.timestep.toLocaleString()} · t = ${info.time.toFixed(2)} τ · frame ${info.index + 1}/${info.total}`;
        ctx.font = `${fs}px sans-serif`;
        ctx.textBaseline = "middle";
        const y = Himg + Math.round(fs * 1.1);
        ctx.fillStyle = "#e5e7eb";
        ctx.textAlign = "left";
        ctx.fillText(left, 8, y, W * 0.55);
        ctx.fillStyle = "#9ca3af";
        ctx.textAlign = "right";
        ctx.fillText(right, W - 8, y, W * 0.44);
        if (hasBar) ctx.drawImage(cb, 0, 0, cb.width, cb.height, 4, Himg + Math.round(fs * 2.2), W - 8, Math.round((W - 8) * cb.height / cb.width));
        return out;
    }

    function setBusy(btnId, text) {
        const b = $(btnId);
        if (!b) return;
        if (text === null) { b.disabled = false; b.textContent = b.dataset.label; return; }
        b.dataset.label = b.dataset.label || b.textContent;
        b.disabled = true;
        b.textContent = text;
    }

    window.trajSavePNG = function () {
        const v = viewer();
        if (!v) { window.showToast && showToast("Run a simulation first: there is no frame to save", "error"); return; }
        v.renderFrameNow(Math.floor(v.currentIndex));   // a real frame, not an interpolated one
        const img = composite(v, 1600);
        const info = v.frameInfo();
        img.toBlob((blob) => {
            if (!blob) { window.showToast && showToast("Could not create the PNG", "error"); return; }
            download(blob, `${fileStem(info)}.png`);
            window.showToast && showToast(`Saved PNG of step ${info.timestep.toLocaleString()}`);
        }, "image/png");
    };

    window.trajSaveGIF = async function () {
        const v = viewer();
        if (!v) { window.showToast && showToast("Run a simulation first: there are no frames to save", "error"); return; }
        if (!window.GifEncoder) return;
        const total = v.frames.length;
        const stride = Math.max(1, Math.ceil(total / MAX_GIF_FRAMES));
        const frames = [];
        for (let i = 0; i < total; i += stride) frames.push(i);
        if (frames[frames.length - 1] !== total - 1) frames.push(total - 1);

        const before = { index: v.currentIndex, playing: v.isPlaying, locked: v.rangeLocked, follow: v.isLiveFollowing };
        v.isLiveFollowing = false;
        // one colour range for the whole animation: the one shown on the current frame
        v.renderFrameNow(Math.floor(before.index));
        v.setLockRange(true);
        let enc = null;
        try {
            for (let k = 0; k < frames.length; k++) {
                setBusy("traj-save-gif", `Recording ${k + 1}/${frames.length}…`);
                v.renderFrameNow(frames[k]);
                const img = composite(v, GIF_WIDTH);
                if (!enc) enc = new window.GifEncoder(img.width, img.height);
                enc.addFrame(img.getContext("2d").getImageData(0, 0, img.width, img.height).data, GIF_DELAY_CS);
                await new Promise((r) => setTimeout(r, 0));   // keep the window responsive
            }
            const bytes = enc.finish();
            const info = v.frameInfo();
            download(new Blob([bytes], { type: "image/gif" }), `${fileStem(info).replace(/_step\d+/, "")}_${frames.length}frames.gif`);
            window.showToast && showToast(`Saved GIF: ${frames.length} frames, ${(bytes.length / 1e6).toFixed(1)} MB`);
        } finally {
            v.setLockRange(before.locked);
            v.isLiveFollowing = before.follow;
            v.renderFrameNow(Math.floor(before.index));
            if (before.playing) v.play();
            setBusy("traj-save-gif", null);
        }
    };
})();
