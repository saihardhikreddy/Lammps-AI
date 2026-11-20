/**
 * 2D trajectory viewer for flat dumps (the active-liquid model and any dump without z).
 *
 * - Top-down orthographic camera: drag to pan, wheel to zoom about the cursor. No orbit.
 * - Draws the WRAPPED x, y columns inside the box outline (unwrapped xu, yu drift many box lengths).
 * - Interpolates between dump frames with the minimum-image convention, so a disc crossing a
 *   periodic boundary does not streak across the box. Frames are labelled simulated / interpolated.
 * - Discs of diameter 1.0 sigma (`set group all diameter 1.0`) as instanced quads, shaded in the
 *   fragment shader; optional heading arrows from (mux, muy).
 * - Colour modes are offered only for columns present in the dump. Perceptually uniform viridis /
 *   plasma, a cyclic map for the heading angle, a colourbar with ticks in LJ units, auto range or
 *   a locked range.
 *
 * Same public surface as TrajectoryViewer (addFrame, reset, play, pause, togglePlay, seek,
 * setMetadata, setColorMode, setNormMode, setPlaybackSpeed, resetCamera, _resize), so the
 * Runner's play / scrub controls drive either viewer.
 */
(function () {
  const DISC_DIAMETER = 1.0;
  const TIMESTEP = 0.005;          // reference script: timestep 0.005 tau
  const BASE_FPS = 8;              // dump frames per second at 1x

  // Colormap stops (matplotlib viridis / plasma / twilight), interpolated into 256-entry LUTs
  const STOPS = {
    viridis: ["#440154", "#482878", "#3e4a89", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"],
    plasma: ["#0d0887", "#46039f", "#7201a8", "#9c179e", "#bd3786", "#d8576b", "#ed7953", "#fb9f3a", "#fdca26", "#f0f921"],
    twilight: ["#e2d9e2", "#a6bdd0", "#7b95c3", "#6466b3", "#5a3a92", "#3f1c4c", "#5d1b47", "#8f3150", "#b65e5a", "#cb9681", "#d8c3b8", "#e2d9e2"],
  };

  // Colour modes: id -> definition. `needs` lists the dump columns required.
  const MODES = {
    uniform: { label: "Uniform", needs: [], map: null },
    speed: { label: "Speed |v|", needs: ["vx", "vy"], map: "viridis", units: "σ/τ",
      value: (f, i) => Math.hypot(f.vx[i], f.vy[i]) },
    kinetic: { label: "Kinetic energy ½m|v|²", needs: ["vx", "vy"], map: "viridis", units: "ε",
      value: (f, i) => 0.5 * (f.vx[i] * f.vx[i] + f.vy[i] * f.vy[i]) },
    hexatic: { label: "Local hexatic order |ψ6|", needs: ["f_f5[1]", "f_f5[2]"], map: "viridis", units: "",
      fixed: [0, 1], value: (f, i) => Math.hypot(f["f_f5[1]"][i], f["f_f5[2]"][i]) },
    pe: { label: "Per-atom potential energy", needs: ["c_peratom"], map: "viridis", units: "ε",
      value: (f, i) => f.c_peratom[i] },
    virial_p: { label: "Per-atom virial −(sxx+syy)/2 (energy units)", needs: ["c_lstress[1]", "c_lstress[2]"],
      map: "plasma", units: "ε", value: (f, i) => -0.5 * (f["c_lstress[1]"][i] + f["c_lstress[2]"][i]) },
    virial_s: { label: "Per-atom virial, shear sxy (energy units)", needs: ["c_lstress[4]"], map: "plasma", units: "ε",
      value: (f, i) => f["c_lstress[4]"][i] },
    heading: { label: "Heading angle atan2(muy, mux)", needs: ["mux", "muy"], map: "twilight", units: "°",
      cyclic: true, fixed: [-180, 180], value: (f, i) => Math.atan2(f.muy[i], f.mux[i]) * 180 / Math.PI },
  };

  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function buildLut(name) {
    const stops = STOPS[name].map(hexToRgb);
    const out = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = (i / 255) * (stops.length - 1);
      const k = Math.min(stops.length - 2, Math.floor(t));
      const u = t - k;
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(stops[k][c] * (1 - u) + stops[k + 1][c] * u);
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  const LUTS = Object.fromEntries(Object.keys(STOPS).map((k) => [k, buildLut(k)]));

  function decodeFields(frame) {
    if (!frame.fields) return null;
    if (frame.fields_encoding !== "float32-le-base64") return frame.fields;
    const out = {};
    for (const [name, b64] of Object.entries(frame.fields)) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const dv = new DataView(bytes.buffer);
      const arr = new Float32Array(bytes.length / 4);
      for (let i = 0; i < arr.length; i++) arr[i] = dv.getFloat32(i * 4, true);
      out[name] = arr;
    }
    return out;
  }

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  const DISC_VS = `#version 300 es
    layout(location=0) in vec2 a_corner;    // quad corner in [-1, 1]
    layout(location=1) in vec2 a_pos;       // disc centre (sigma)
    layout(location=2) in float a_t;        // colour coordinate in [0, 1], or -1 for uniform
    uniform vec2 u_center; uniform vec2 u_scale; uniform float u_radius;
    out vec2 v_local; out float v_t;
    void main() {
      v_local = a_corner; v_t = a_t;
      vec2 world = a_pos + a_corner * u_radius;
      gl_Position = vec4((world - u_center) * u_scale, 0.0, 1.0);
    }`;
  const DISC_FS = `#version 300 es
    precision highp float;
    in vec2 v_local; in float v_t;
    uniform sampler2D u_lut; uniform int u_cyclic; uniform vec3 u_uniformColor;
    out vec4 o;
    void main() {
      float r2 = dot(v_local, v_local);
      if (r2 > 1.0) discard;
      float t = u_cyclic == 1 ? fract(v_t) : clamp(v_t, 0.0, 1.0);
      vec3 base = v_t < -0.5 ? u_uniformColor : texture(u_lut, vec2(t, 0.5)).rgb;
      // shaded disc: lit like a sphere seen from above, dark rim so neighbours stay distinct
      vec3 n = vec3(v_local, sqrt(1.0 - r2));
      float diff = max(dot(n, normalize(vec3(-0.4, 0.5, 0.8))), 0.0);
      float rim = smoothstep(1.0, 0.82, sqrt(r2));
      o = vec4(base * (0.45 + 0.65 * diff) * (0.55 + 0.45 * rim), 1.0);
    }`;
  const LINE_VS = `#version 300 es
    layout(location=0) in vec2 a_pos;
    uniform vec2 u_center; uniform vec2 u_scale;
    void main() { gl_Position = vec4((a_pos - u_center) * u_scale, 0.0, 1.0); }`;
  const LINE_FS = `#version 300 es
    precision highp float; uniform vec4 u_color; out vec4 o; void main() { o = u_color; }`;

  const CONTROLS_INSET = 76;  // playback bar: bottom-3 (12 px) + ~60 px tall, plus a small gap

  class ActiveLiquidViewer2D {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.options = options;
      this.gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
      if (!this.gl) throw new Error("WebGL2 not available");
      this.frames = [];
      this.isPlaying = false;
      this.isLiveFollowing = true;
      this.currentIndex = 0;
      this.speed = 1.0;
      this.colorMode = "speed";
      this.showArrows = false;
      this.rangeLocked = false;
      this.range = [0, 1];
      this.isSynthetic = false;
      this.view = { cx: 0, cy: 0, zoom: 1 };
      this.viewFitted = false;
      this._initGL();
      this._initInput();
      this._resize();
      this._lastT = performance.now();
      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
      new ResizeObserver(() => this._resize()).observe(canvas);
    }

    // ── GL setup ────────────────────────────────────────────────────────────
    _initGL() {
      const gl = this.gl;
      this.discProg = program(gl, DISC_VS, DISC_FS);
      this.lineProg = program(gl, LINE_VS, LINE_FS);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(1, 1);
      this.tBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.tBuf);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);

      this.lineVao = gl.createVertexArray();
      gl.bindVertexArray(this.lineVao);
      this.lineBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      this.lutTex = {};
      for (const [name, data] of Object.entries(LUTS)) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, name === "twilight" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.lutTex[name] = tex;
      }
    }

    _initInput() {
      const c = this.canvas;
      let drag = null;
      c.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); });
      c.addEventListener("pointerup", () => { drag = null; });
      c.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const s = this._pxToWorld();
        this.view.cx -= (e.clientX - drag.x) * s;
        this.view.cy += (e.clientY - drag.y) * s;
        drag = { x: e.clientX, y: e.clientY };
        this.dirty = true;
      });
      c.addEventListener("wheel", (e) => {
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        const s = this._pxToWorld();
        const wx = this.view.cx + (e.clientX - rect.left - rect.width / 2) * s;
        const midY = (rect.height - this._bottomInset(rect)) / 2;  // centre of the area above the playback bar
        const wy = this.view.cy - (e.clientY - rect.top - midY) * s;
        const f = Math.exp(-e.deltaY * 0.0015);
        this.view.zoom = Math.min(40, Math.max(0.2, this.view.zoom * f));
        const s2 = this._pxToWorld();
        this.view.cx = wx - (e.clientX - rect.left - rect.width / 2) * s2;
        this.view.cy = wy + (e.clientY - rect.top - midY) * s2;
        this.dirty = true;
      }, { passive: false });
    }

    // world units per CSS pixel
    _pxToWorld() {
      const rect = this.canvas.getBoundingClientRect();
      const box = this._box();
      const span = box ? Math.max(box[0][1] - box[0][0], box[1][1] - box[1][0]) * 1.08 : 50;
      return span / Math.max(1, Math.min(rect.width, rect.height - this._bottomInset(rect))) / this.view.zoom;
    }

    _box() { return this.frames.length ? this.frames[0].box : null; }

    // CSS px at the bottom of the canvas covered by the playback bar; the box is fitted above it
    _bottomInset(rect) { return Math.min(CONTROLS_INSET, rect.height * 0.25); }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.dirty = true;
    }

    resetCamera() {
      const box = this._box();
      this.view.zoom = 1;
      if (box) {
        this.view.cx = (box[0][0] + box[0][1]) / 2;
        this.view.cy = (box[1][0] + box[1][1]) / 2;
      }
      this.dirty = true;
    }

    // ── data ────────────────────────────────────────────────────────────────
    setMetadata(meta) {
      this.isSynthetic = !!(meta && meta.is_synthetic);
    }

    reset() {
      this.frames = [];
      this.currentIndex = 0;
      this.isPlaying = false;
      this.isLiveFollowing = true;
      this.viewFitted = false;
      this.rangeLocked = false;
      this.dirty = true;
      this._emitFrame(false);
    }

    addFrame(frame) {
      const fields = decodeFields(frame);
      if (!fields || !fields.x || !fields.y) return;
      const n = fields.x.length;
      const f = { timestep: frame.timestep, box: frame.box, n, fields, columns: Object.keys(fields) };
      this.frames.push(f);
      if (!this.viewFitted) { this.viewFitted = true; this.resetCamera(); }
      if (this.options.onModesChange && this.frames.length === 1) this.options.onModesChange(this.availableModes());
      if (this.isLiveFollowing && !this.isPlaying) this.currentIndex = this.frames.length - 1;
      this.dirty = true;
      this._emitFrame(false);
    }

    availableModes() {
      const cols = new Set(this.frames.length ? this.frames[0].columns : []);
      return Object.entries(MODES).filter(([, m]) => m.needs.every((c) => cols.has(c)))
        .map(([id, m]) => ({ id, label: m.label }));
    }

    setColorMode(mode) {
      if (!MODES[mode]) return;  // 3D-only modes (element, von_mises_stress) do not apply here
      this.colorMode = mode;
      this.rangeLocked = false;
      this.dirty = true;
    }
    setNormMode() {}
    setLockRange(locked) { this.rangeLocked = !!locked; this.dirty = true; }
    setShowArrows(on) { this.showArrows = !!on; this.dirty = true; }
    setPlaybackSpeed(s) { this.speed = s; }

    play() {
      if (this.frames.length < 2) return;
      if (this.currentIndex >= this.frames.length - 1) this.currentIndex = 0;
      this.isPlaying = true;
      this.isLiveFollowing = false;
    }
    pause() { this.isPlaying = false; }
    togglePlay() { this.isPlaying ? this.pause() : this.play(); }
    seek(idx) {
      this.currentIndex = Math.max(0, Math.min(this.frames.length - 1, Number(idx) || 0));
      this.dirty = true;
      this._emitFrame(this.currentIndex % 1 > 1e-3);
    }

    _emitFrame(interp) {
      const total = this.frames.length;
      const i = Math.floor(this.currentIndex);
      if (this.options.onFrameChange) this.options.onFrameChange(Math.min(i, Math.max(0, total - 1)), total);
      if (total && this.options.onTimestepChange) {
        const a = this.frames[i], b = this.frames[Math.min(i + 1, total - 1)];
        const ts = interp ? Math.round(a.timestep + (b.timestep - a.timestep) * (this.currentIndex - i)) : a.timestep;
        this.options.onTimestepChange(ts, interp, i, total, ts * TIMESTEP);
      }
    }

    // ── per-frame state: interpolated positions and colour values ───────────
    _state() {
      const total = this.frames.length;
      const i = Math.floor(this.currentIndex);
      const alpha = this.currentIndex - i;
      const a = this.frames[i];
      const b = this.frames[Math.min(i + 1, total - 1)];
      const interp = alpha > 1e-3 && b !== a && b.n === a.n;
      const [[xlo, xhi], [ylo, yhi]] = a.box;
      const Lx = xhi - xlo, Ly = yhi - ylo;
      const n = a.n;
      const pos = new Float32Array(2 * n);
      const ax = a.fields.x, ay = a.fields.y;
      for (let k = 0; k < n; k++) {
        let x = ax[k], y = ay[k];
        if (interp) {
          // minimum image: a disc that crossed the boundary moves the short way round
          let dx = b.fields.x[k] - x, dy = b.fields.y[k] - y;
          dx -= Lx * Math.round(dx / Lx);
          dy -= Ly * Math.round(dy / Ly);
          x += alpha * dx;
          y += alpha * dy;
          x = xlo + (((x - xlo) % Lx) + Lx) % Lx;
          y = ylo + (((y - ylo) % Ly) + Ly) % Ly;
        }
        pos[2 * k] = x;
        pos[2 * k + 1] = y;
      }
      // colour from the nearer real frame (no interpolation of physical fields)
      const src = interp && alpha >= 0.5 ? b : a;
      const mode = MODES[this.colorMode] && MODES[this.colorMode].needs.every((c) => src.fields[c]) ? this.colorMode : "uniform";
      const m = MODES[mode];
      const vals = new Float32Array(n);
      if (m.value) for (let k = 0; k < n; k++) vals[k] = m.value(src.fields, k);
      return { a, b, alpha, interp, pos, vals, mode, src };
    }

    _updateRange(state) {
      const m = MODES[state.mode];
      if (!m.value) return;
      if (m.fixed) { this.range = m.fixed.slice(); return; }
      if (this.rangeLocked) return;
      // auto: 1st-99th percentile of this frame, so a few outliers do not wash out the map
      const sorted = Array.from(state.vals).sort((p, q) => p - q);
      let lo = sorted[Math.floor(0.01 * (sorted.length - 1))], hi = sorted[Math.ceil(0.99 * (sorted.length - 1))];
      if (!(hi > lo)) { lo -= 0.5; hi += 0.5; }
      this.range = [lo, hi];
    }

    // ── render loop ─────────────────────────────────────────────────────────
    _loop(t) {
      const dt = Math.min(0.1, (t - this._lastT) / 1000);
      this._lastT = t;
      if (this.isPlaying && this.frames.length > 1) {
        this.currentIndex += dt * BASE_FPS * this.speed;
        if (this.currentIndex >= this.frames.length - 1) {
          this.currentIndex = this.frames.length - 1;
          this.isPlaying = false;
        }
        this.dirty = true;
        this._emitFrame(this.currentIndex % 1 > 1e-3);
      }
      if (this.dirty && this.canvas.offsetParent !== null) {
        this.dirty = false;
        this._draw();
      }
      requestAnimationFrame(this._loop);
    }

    _draw() {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.02, 0.03, 0.06, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!this.frames.length) return;
      const st = this._state();
      this._updateRange(st);
      const m = MODES[st.mode];

      const rect = this.canvas.getBoundingClientRect();
      const s = this._pxToWorld();
      const scale = [2 / (rect.width * s), 2 / (rect.height * s)];
      // view.cy is drawn at the centre of the area above the playback bar, not of the whole canvas
      const center = [this.view.cx, this.view.cy - this._bottomInset(rect) / 2 * s];

      // box outline
      const [[xlo, xhi], [ylo, yhi]] = st.a.box;
      this._lines([xlo, ylo, xhi, ylo, xhi, ylo, xhi, yhi, xhi, yhi, xlo, yhi, xlo, yhi, xlo, ylo],
                  center, scale, [0.6, 0.65, 0.75, 0.9]);

      // discs
      const n = st.a.n;
      const tv = new Float32Array(n);
      if (m.value) {
        const [lo, hi] = this.range;
        for (let k = 0; k < n; k++) tv[k] = (st.vals[k] - lo) / (hi - lo);
      } else tv.fill(-1);
      gl.useProgram(this.discProg);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, st.pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.tBuf);
      gl.bufferData(gl.ARRAY_BUFFER, tv, gl.DYNAMIC_DRAW);
      gl.uniform2fv(gl.getUniformLocation(this.discProg, "u_center"), center);
      gl.uniform2fv(gl.getUniformLocation(this.discProg, "u_scale"), scale);
      gl.uniform1f(gl.getUniformLocation(this.discProg, "u_radius"), DISC_DIAMETER / 2);
      gl.uniform1i(gl.getUniformLocation(this.discProg, "u_cyclic"), m.cyclic ? 1 : 0);
      gl.uniform3fv(gl.getUniformLocation(this.discProg, "u_uniformColor"), [0.22, 0.74, 0.97]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex[m.map || "viridis"]);
      gl.uniform1i(gl.getUniformLocation(this.discProg, "u_lut"), 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.bindVertexArray(null);

      // heading arrows: shaft from the centre along (mux, muy), plus a two-segment head
      if (this.showArrows && st.src.fields.mux && st.src.fields.muy) {
        const mux = st.src.fields.mux, muy = st.src.fields.muy;
        const seg = new Float32Array(n * 12);
        for (let k = 0; k < n; k++) {
          const norm = Math.hypot(mux[k], muy[k]) || 1;
          const ux = mux[k] / norm, uy = muy[k] / norm;
          const x0 = st.pos[2 * k], y0 = st.pos[2 * k + 1];
          const tx = x0 + 0.45 * ux, ty = y0 + 0.45 * uy;
          const o = k * 12;
          seg.set([x0 - 0.25 * ux, y0 - 0.25 * uy, tx, ty,
                   tx, ty, tx - 0.18 * ux + 0.12 * uy, ty - 0.18 * uy - 0.12 * ux,
                   tx, ty, tx - 0.18 * ux - 0.12 * uy, ty - 0.18 * uy + 0.12 * ux], o);
        }
        this._lines(seg, center, scale, [1, 1, 1, 0.85]);
      }
      this._emitColorbar(st);
    }

    _lines(coords, center, scale, color) {
      const gl = this.gl;
      gl.useProgram(this.lineProg);
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, coords instanceof Float32Array ? coords : new Float32Array(coords), gl.DYNAMIC_DRAW);
      gl.uniform2fv(gl.getUniformLocation(this.lineProg, "u_center"), center);
      gl.uniform2fv(gl.getUniformLocation(this.lineProg, "u_scale"), scale);
      gl.uniform4fv(gl.getUniformLocation(this.lineProg, "u_color"), color);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.LINES, 0, coords.length / 2);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    }

    // ── export helpers (viewer-export.js) ───────────────────────────────────
    // Draw simulated frame idx right now (no interpolation), so the canvas can be copied in the same task
    renderFrameNow(idx) {
      this.isPlaying = false;
      this.currentIndex = Math.max(0, Math.min(this.frames.length - 1, Math.round(Number(idx) || 0)));
      this._emitFrame(false);
      this._draw();
      this.dirty = false;
    }

    // The simulation box on the canvas in canvas pixels (plus a margin), clipped to the canvas.
    // Same projection as _draw: css px = centre + (world - view) / s, with the playback-bar offset.
    boxRectPx(marginCss = 10) {
      const W = this.canvas.width, H = this.canvas.height;
      const box = this._box();
      const rect = this.canvas.getBoundingClientRect();
      if (!box || !rect.width) return { x: 0, y: 0, w: W, h: H };
      const dpr = W / rect.width;
      const s = this._pxToWorld();
      const cy = this.view.cy - this._bottomInset(rect) / 2 * s;
      const px = (x) => rect.width / 2 + (x - this.view.cx) / s;
      const py = (y) => rect.height / 2 - (y - cy) / s;
      const l = Math.max(0, (px(box[0][0]) - marginCss) * dpr), r = Math.min(W, (px(box[0][1]) + marginCss) * dpr);
      const t = Math.max(0, (py(box[1][1]) - marginCss) * dpr), b = Math.min(H, (py(box[1][0]) + marginCss) * dpr);
      return { x: Math.round(l), y: Math.round(t), w: Math.max(1, Math.round(r - l)), h: Math.max(1, Math.round(b - t)) };
    }

    // What the current frame shows, for export captions
    frameInfo() {
      const i = Math.min(Math.floor(this.currentIndex), this.frames.length - 1);
      const f = this.frames[i];
      const m = MODES[this.colorMode] || MODES.uniform;
      return { index: i, total: this.frames.length, timestep: f ? f.timestep : 0, time: f ? f.timestep * TIMESTEP : 0,
               mode: this.colorMode, label: m.label, units: m.units || "", isSynthetic: this.isSynthetic };
    }

    _emitColorbar(st) {
      if (!this.options.onColorbar2D) return;
      const m = MODES[st.mode];
      const key = `${st.mode}|${this.range[0]}|${this.range[1]}|${this.rangeLocked}`;
      if (key === this._cbKey) return;
      this._cbKey = key;
      this.options.onColorbar2D({
        mode: st.mode, label: m.label, units: m.units || "", map: m.map, lut: m.map ? LUTS[m.map] : null,
        range: this.range.slice(), fixed: !!m.fixed, cyclic: !!m.cyclic, locked: this.rangeLocked,
        isSynthetic: this.isSynthetic,
      });
    }
  }

  window.ActiveLiquidViewer2D = ActiveLiquidViewer2D;
  window.ActiveLiquidViewer2D.MODES = MODES;
})();
