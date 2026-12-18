// Runner tab, "Generated script" mode: build a liquid script from form fields or a plain-words
// description. The server validates the fields and writes the script with the same generator as
// the chatbot (/api/generate/build); this file only shows the form, the preview and runs it.
(function () {
    const $ = (id) => document.getElementById(id);
    const token = () => window.__SESSION_TOKEN__ || "";
    let fields = null;      // field definitions from /api/generate/schema
    let last = null;        // last successful build
    let timer = null;

    async function postJSON(url, body) {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": token() },
            body: JSON.stringify({ ...body, session_token: token() }),
        });
        return { res, data: await res.json() };
    }

    function fieldHtml(f) {
        const id = `gen-f-${f.name}`;
        let input;
        if (f.type === "enum") {
            input = `<select id="${id}" class="input-glass w-full font-mono text-xs">` + f.choices.map((c) =>
                `<option value="${escapeHtml(c)}"${c === f.default ? " selected" : ""}>${escapeHtml((f.labels || {})[c] || c || "(default)")}</option>`).join("") + `</select>`;
        } else {
            input = `<input id="${id}" class="input-glass w-full font-mono text-xs" type="text" inputmode="decimal" spellcheck="false" value="">`;
        }
        return `
          <label class="flex justify-between gap-2 text-xs font-bold text-gray-200 mb-1" for="${id}" title="${escapeHtml(f.help)}">
            <span>${escapeHtml(f.label)}</span><span class="text-gray-500 font-normal font-mono">${escapeHtml(f.units || "")}</span>
          </label>
          ${input}
          ${f.help ? `<div class="text-[11px] text-gray-400 mt-1">${escapeHtml(f.help)}</div>` : ""}
          <div id="gen-e-${f.name}" class="text-[11px] text-red-300 mt-1" role="alert"></div>`;
    }

    async function init() {
        if (fields) return;
        try {
            const res = await fetch("/api/generate/schema", { headers: { "X-Session-Token": token() } });
            fields = (await res.json()).fields;
        } catch (err) {
            $("gen-fields").innerHTML = `<div class="text-xs text-red-300 font-mono">Could not load the form: ${escapeHtml(err.message)}</div>`;
            return;
        }
        const box = $("gen-fields");
        for (const f of fields) {
            const wrap = document.createElement("div");
            wrap.innerHTML = fieldHtml(f);
            box.appendChild(wrap);
            const el = $(`gen-f-${f.name}`);
            el.addEventListener("input", schedule);
            el.addEventListener("change", schedule);
        }
        schedule();
    }

    function values() {
        const out = {};
        for (const f of fields) {
            const raw = $(`gen-f-${f.name}`).value.trim();
            if (raw !== "") out[f.name] = raw;
        }
        return out;
    }

    function schedule() {
        $("gen-run-btn").disabled = true;
        clearTimeout(timer);
        timer = setTimeout(preview, 250);
    }

    async function preview() {
        let r;
        try {
            r = await postJSON("/api/generate/build", { fields: values() });
        } catch (err) {
            showErr(err.message);
            return;
        }
        const { data } = r;
        for (const f of fields) $(`gen-e-${f.name}`).textContent = (data.errors || {})[f.name] || "";
        const other = Object.entries(data.errors || {}).filter(([k]) => !fields.some((f) => f.name === k));
        showErr(other.map(([k, m]) => `${k}: ${m}`).join("; "));
        if (!data.ok) {
            last = null;
            $("gen-summary").innerHTML = "";
            $("gen-copy-btn").disabled = true;
            return;
        }
        last = data;
        const si = data.system_info || {};
        const rows = [];
        if (si.n_atoms) {
            rows.push(`<b>${si.n_atoms}</b> atoms in a <b>${si.box.join(" × ")}</b> ${si.length_unit === "sigma" ? "σ" : "Å"} box ` +
                      `(${si.cells.join(" × ")} lattice cells, ${si.units} units)`);
        }
        for (const a of data.assumptions || []) {
            const warn = /WARNING|Warning|not used|cannot/.test(a);
            rows.push(`<span class="${warn ? "text-amber-300" : "text-gray-400"}">${escapeHtml(a)}</span>`);
        }
        for (const e of (data.validation || {}).errors || []) rows.push(`<span class="text-red-300">✗ ${escapeHtml(e)}</span>`);
        $("gen-summary").innerHTML = rows.map((x) => `<div>${x}</div>`).join("");
        $("gen-script").textContent = data.script;
        $("gen-run-btn").disabled = !(data.validation ? data.validation.valid !== false : true);
        $("gen-copy-btn").disabled = false;
    }

    function showErr(msg) {
        const el = $("gen-error");
        el.textContent = msg || "";
        el.classList.toggle("hidden", !msg);
    }

    window.genInterpret = async function () {
        await init();
        const out = $("gen-parse");
        let data;
        try {
            ({ data } = await postJSON("/api/generate/parse", { text: $("gen-text").value }));
        } catch (err) {
            out.innerHTML = `<div class="text-red-300">Could not interpret: ${escapeHtml(err.message)}</div>`;
            return;
        }
        const list = (title, items, cls) => items.length
            ? `<div class="${cls}"><span class="font-bold">${title}</span><ul class="list-disc ml-5">${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul></div>` : "";
        out.innerHTML = list("Understood:", data.understood, "text-emerald-300") +
            list("Not stated, so defaulted:", data.defaulted, "text-gray-400") +
            list("Not used:", data.unclear, "text-amber-300");
        if (!data.understood.length) return;
        for (const f of fields) $(`gen-f-${f.name}`).value = f.name in data.fields ? data.fields[f.name] : (f.default ?? "");
        schedule();
    };

    window.genRun = function () {
        if (!last) return;
        executeFromChat(last.script);
    };

    window.genCopy = function () {
        if (!last) return;
        navigator.clipboard.writeText(last.script).then(() => showToast("Script copied"), () => showToast("Could not copy", "error"));
    };

    // Build the form the first time the panel is opened
    document.addEventListener("DOMContentLoaded", () => {
        $("gen-panel")?.addEventListener("toggle", (e) => { if (e.target.open) init(); });
    });
})();
