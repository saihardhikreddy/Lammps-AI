/* γLAMMPS: the Home feature cards open the tool they describe, as the old home's cards did
   (the Doctor opens with an example loaded, as openErrorAnalyzer / openScriptDoctor always have). */
(() => {
  const open = (tab) => () => window.activateTab?.(tab);
  const ROUTES = {
    "Transport properties computed by LAMMPS itself": open("tab-studio"),
    "Live execution, streamed": open("tab-runner"),
    "Transport-aware ensembles": open("tab-studio"),
    "Phase sanity checks": () => window.openScriptDoctor?.(),
    "WebGL2 trajectory player": open("tab-runner"),
    "Labels what it can't vouch for": open("tab-chatbot"),
    "Local first, AI optional": open("tab-chatbot"),
    "Optional OVITO rendering": open("tab-runner"),
    "Error diagnostics for real LAMMPS failures": () => window.openErrorAnalyzer?.(),
    "Analysis for files you already have": open("tab-runner"),
  };
  for (const card of document.querySelectorAll("#tab-overview article.card")) {
    const title = card.querySelector("h3")?.textContent.trim();
    const go = ROUTES[title];
    if (!go) continue;
    card.classList.add("card-link");
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.addEventListener("click", (e) => { if (!e.target.closest("a, button")) go(); });
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  }
})();
