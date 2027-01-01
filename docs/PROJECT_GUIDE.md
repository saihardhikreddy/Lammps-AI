# γLAMMPS project guide

As of 24 Dec 2026.

## Overview

γLAMMPS turns one plain-English sentence into a validated LAMMPS simulation, runs it on the user’s own machine, and streams the console, thermo charts and 3D trajectory back while it runs. This guide describes the code on `main` at commit `f3d51db`.

- **Who it is for:** students, researchers and graders who want correct liquid-state MD without writing LAMMPS input by hand.
- **What it simulates:** a Lennard-Jones fluid, liquid argon, rigid SPC/E water, molten Al, Cu, Ni and Fe, and a 2D active-matter reference model (self-propelled discs).
- **What it measures:** self-diffusion from the MSD slope, shear viscosity by Green-Kubo, and structure g(r), all computed by LAMMPS inside the run.
- **How it stays honest:** scripts for supported systems always come from deterministic templates, never a language model. Every parameter the user states is used or its override is explained, and anything a model writes is labelled “Unverified script”.
- **What it refuses:** solid mechanics (tensile tests, stress-strain curves). Quench and cooling-rate protocols are not implemented; such requests get a liquid equilibration at the final temperature, and the answer says so.
- **Footprint:** the core runs on the Python 3.9+ standard library alone. LAMMPS is a separate GPL program the app calls as `lmp`; it is not bundled or linked.
- **Licence:** GPL-3.0-or-later, copyright 2026 Sai Hardhik Reddy. Bundled third-party code keeps its own MIT licence.

## How a request flows

```mermaid
flowchart LR
  req["Request<br/>chat, Studio, Runner"] --> intent["Intent<br/>intent.py, rules"] --> script["Script<br/>templates, no LLM"] --> val["Validator<br/>errors block Run"]
  req -- "log or question" --> logs["Logs, questions<br/>diagnoser, manual, Gemini"]
  am["Active matter<br/>params, start state"] --> derived["Derived script<br/>in.activeliquid.app"]
  val -- valid --> run["LAMMPS run<br/>sandboxed, timed"]
  derived --> run
  run --> stream["Live stream<br/>console, frames"] --> analysis["Analysis<br/>D, η, g(r), thermo"] --> viewer["Viewer, files<br/>player, XYZ, zip"]
```

Chat requests and the Studio and Runner forms share one intent reader, generator and validator. The active-matter form derives its script from the unmodified reference file. Every run then uses the same sandboxed runner, live stream, analysis and viewers.

## The assistant

Every chat message goes through one router (`app/chatbot/router.py`), which tries these branches in order and answers with the first that fits:

1. **Short greeting or “help”** (four words or fewer): a fixed reply from `conversational_ai.py`.
2. **An error log** (contains `ERROR:`, `illegal`, `lost atoms`, `cannot open` or `out of range atoms`): the crash diagnoser explains the cause and proposes a patch.
3. **A pasted LAMMPS script** (several lines, at least two of them known commands): it is validated and, if needed, repaired. Repairs add a missing `units`, `boundary` or `atom_style`, cut an unsafe metal timestep to 1 fs, put `thermo 50` before the first run and add `run 1000` if none exists. Each fix is listed.
4. **Solid mechanics** (tensile, deformation, strain, stress-strain): refused, with the supported workflows listed.
5. **A simulation request for a supported system**: always the validated templates, never a language model.
6. **Gemini** (only with a key set): answers questions and unsupported systems, with the LAMMPS manual and the user’s workspace as context. A script in its answer is validated and marked “Unverified script”.
7. **Local Ollama model** (optional, `127.0.0.1:11434`): same role as Gemini when it is running.
8. **A script request with no supported material**: asks which liquid to use.
9. **Documentation search**: the best-matching passage of the built-in LAMMPS manual, with citations and an example when one fits.
10. **Fallback**: suggestions for what to ask.

Conversations, messages and finished runs are stored in a local SQLite file (`memory.db`).

### Reading the request

`app/generation/intent.py` uses rules, not a model. It extracts:

- **Material:** one of 17 names mapped to 7 systems (for example `al`, `aluminium`, `h2o`, `lj`).
- **Temperature:** in K, °C (converted) or reduced T\*. A temperature range or the words quench or cooling rate mark a quench request.
- **Size:** an atom count (“5000 atoms”, “32k atoms”, “N=10000”) or a box (“30 x 30 x 60 Å”, “box 20 sigma”, “Lx = 30…”).
- **Ensemble:** NVE, NVT, NPT or Langevin, and whether the user named one.
- **Timestep** with its unit (fs, ps or τ), and dump and thermo intervals.
- **What to measure:** viscosity, g(r), diffusion, melting or plain equilibration.

Anything not given gets a default that is listed back as an assumption: argon 85 K, water 300 K, metals T\_m + 100 K, LJ T\* = 1.0.

## Script generation

The same request always produces the same script: `generator.py` fills templates from `templates.py`, and the Studio and Runner forms (`builder.py`) call the same generator as the chat.

| System | Units | Model | Default size | Protocol |
| --- | --- | --- | --- | --- |
| Lennard-Jones fluid | lj | 12-6 LJ, cutoff 2.5 σ, ρ\* = 0.8442 | 864 atoms (6³ fcc cells) | minimize → NVT equilibration (2000 steps) → production |
| Liquid argon | lj | the LJ fluid, T\* = T / 119.8 K, τ = 2.156 ps, σ = 3.405 Å | 864 atoms | as the LJ fluid |
| SPC/E water | real | rigid, q\_O = −0.8476 e, SHAKE, PPPM, cutoff 9.8 Å | 216 molecules at 1.0 g/cm³ | minimize → SHAKE → NVT (5000 steps) → production |
| Molten Al, Cu, Ni, Fe | metal | EAM (Al and Cu Zhou alloy, Ni u3, Fe Mendelev FS) | 500 (fcc) or 432 (bcc Fe) atoms | heat at 0 bar to T\_hot, hold, cool, NPT equilibrate → production |

- **Production length:** 5000 steps by default. Diffusion runs are 20000 (LJ, water) or 10000 (metals), viscosity runs 50000 (LJ) or 20000.
- **Ensembles:** NVE, NVT, NPT or Langevin. Diffusion and viscosity default to NVE production after NVT equilibration, because a thermostat perturbs the dynamics being measured. An explicitly requested thermostatted production is honoured and flagged as biased.
- **Metals:** a perfect crystal superheats before it melts, so the melt stage runs at T\_hot = max(1.5 T\_m, T + 300 K). Requests below T\_m are simulated at T\_m + 100 K, and the answer says so.
- **Size:** an atom count is rounded to whole lattice cells (2 to 40 per side). A box in Å, nm or σ is rounded the same way; because each liquid’s density is fixed, a box wins over an atom count. Argon boxes in Å are converted to σ. Boxes shorter than twice the pair cutoff get a warning.
- **Timesteps:** converted between fs, ps and τ (argon only), with every conversion noted. Defaults: 0.005 τ, 1 fs, 0.001 ps.
- **Water without KSPACE:** if the detected LAMMPS lacks the package, Coulomb interactions are truncated at 9.8 Å and the answer warns that results are biased.

### What the scripts measure

- **Self-diffusion:** `compute msd`, with LAMMPS fitting D = slope(MSD) / 6 during the run and printing it as `v_D_fit` (σ²/τ, Å²/fs or Å²/ps).
- **Shear viscosity:** Green-Kubo, after LAMMPS `examples/VISCOSITY`. `fix ave/correlate` on pxy, pxz and pyz over 5 τ (LJ), 2 ps (water) or 1 ps (metals), integrated during the run and printed as `v_eta` (mPa·s for water and metals). One run is a rough estimate.
- **Structure:** g(r) time-averaged over production, written to an rdf output file.
- **Every production run** dumps a trajectory with per-atom kinetic energy for the viewer.

Measured with these templates: argon at 85 K gives D\* ≈ 0.034 (1.9 × 10⁻⁵ cm²/s); water at 300 K gives about −11.3 kcal/mol per molecule and D ≈ 2.3 × 10⁻⁵ cm²/s.

## Validation and crash diagnosis

No script runs until `app/lammps/validator.py` passes it: errors disable the Run button, warnings only inform. The same checks serve the chat, the Studio’s script doctor and `POST /api/validate`.

| Check | Level |
| --- | --- |
| No `units` line | error |
| No box (`create_box`, `read_data` or `read_restart`), or a box with no atoms | error |
| A `pair_style` with no `pair_coeff` | error |
| `kspace_style` with no charges in the system | error |
| SHAKE or RATTLE with no bonds to constrain | error |
| A file path that is absolute or contains `..` | error |
| A timestep that is not a positive number | error |
| `shell`, `python`, `system` or `quit` | error (the runner refuses them) |
| No time-integration fix, no `run`, no `thermo N`, no starting velocities | warning |
| Timestep above 3 fs (metal), 2.5 fs (real) or 0.005 τ (lj) | warning |
| Diffusion or viscosity sampled under a thermostat or barostat | warning |
| No `atom_style`, `boundary` or `timestep` stated | warning |

`app/lammps/error_analyzer.py` matches a crash log against nine known failure patterns and returns the command involved, the probable cause, the physics behind it and a patched example:

- lost atoms;
- out-of-range atoms in PPPM;
- an illegal `pair_style` or `fix` line;
- a file that cannot be opened (often a potential);
- a style from a package the binary was built without;
- bond, angle, dihedral or improper atoms missing;
- atoms not assigned correctly (outside the data-file box);
- NaN or non-numeric coordinates.

## Running LAMMPS

`app/lammps/runner.py` runs every script in its own folder, `simulations/runs/<run_id>/`, on a background thread, and the page follows it over a live stream.

- **Finding LAMMPS** (`detector.py`): `LAMMPS_EXECUTABLE` if set, else `lmp`, `lmp_serial` or `lmp_mpi` on the PATH, else inside WSL2 Ubuntu on Windows. It reads `lmp -h` once and caches the version and the installed packages.
- **Before launch:** the run ID must match `^[A-Za-z0-9_-]{1,64}$` and resolve inside the runs folder; any line with `shell`, `python`, `system` or `quit`, or a file path that leaves the folder, stops the run.
- **Potentials:** EAM and similar files named in `pair_coeff` are linked into the run folder from the LAMMPS potentials directory, and `LAMMPS_POTENTIALS` is set for the process. Through WSL the folder is passed explicitly, because environment variables do not cross into WSL.
- **CPU or GPU** (`accel.py`): a KOKKOS/CUDA build (`LAMMPS_GPU_EXECUTABLE`) is used only when every per-step style in the script has a GPU version and the system is large enough; otherwise the CPU, with the reason shown. Measured on an RTX 4050: the LJ benchmark ran 11 times faster at 32 000 atoms; the active-matter script ran 24 times slower at 1000 discs.
- **Limits:** a watchdog kills the whole process tree after `LAMMPS_EXECUTION_TIMEOUT` seconds (900 by default). Cancel stops it after a 5-second grace period. The last 20 finished runs stay in memory.
- **No LAMMPS installed:** a built-in engine produces an illustrative trajectory so the viewer can be shown. Its log starts with `# SYNTHETIC DATA … NOT by LAMMPS`, the page shows a persistent banner, and the active-matter mode never uses it.
- **After the run:** the thermo log is parsed (`parser.py`), the last frames are read, OVITO renders the final frame if installed, the first `ERROR:` line becomes the run’s error, and the run is saved to the local history.

### The live stream

`GET /api/run/stream` sends Server-Sent Events (it takes the session token in the query string, since a browser’s EventSource cannot set headers):

1. `handshake`: the engine, units, the colour fields available, run mode, accelerator, parameters, total steps and estimates.
2. `log`: each new console line.
3. `frame`: each complete trajectory frame as the dump file grows, sent as compact base64 arrays.
4. `done`: the status, runtime, error, parsed thermo, and the OVITO image and coordination histogram when available.

The Runner turns this into the console, live charts of temperature, energy, pressure and density, a progress card with stage, percentage and time left, and frames playing in the viewer while the run continues.

## The active-matter reference model

The Runner’s default mode runs the course’s 2D active-liquid script: self-propelled WCA discs that form clusters without any attraction (motility-induced phase separation). It needs a real LAMMPS with the DIPOLE and BROWNIAN packages and never falls back to the synthetic engine.

### Reference files, never edited

`app/assets/active_liquid/` holds the files exactly as received; `MANIFEST.json` records their SHA-256 hashes and a test fails if any changes.

| File | What it is |
| --- | --- |
| `in.activeliquid` | Script A (default): timestep 0.005, 500 000 + 100 000 steps |
| `in.activeliquid.long` | Script B: timestep 0.001, 50 000 + 500 000 steps |
| `mips.ss.1000.2026` | 1000 discs, box 48.35 σ, packing fraction about 0.34 (default) |
| `input.file` | 80 000 discs |
| `xlog.dt`, `xl2` | helper lists the scripts open with `variable … file` |

### The derived run copy

Each run writes `in.activeliquid.app` into its own folder. It differs from the original only in marked lines, each of which must match exactly once or the run is refused:

1. a header of `index` variables (`nequil`, `nprod`, `dump_every`, `thermo_every`) whose defaults are the script’s own values;
2. the two `run` lines, the dump interval and the thermo interval read from those variables;
3. thermo output switched on before equilibration, so the first stage prints live (printed output only, not dynamics);
4. for script B, the `reset_timestep 0` after minimisation commented out, because current LAMMPS refuses it while `fix ave/atom` is defined.

The data file is copied with z set to 0 (LAMMPS rejects non-zero z in 2D) and without its Pair Coeffs section. Values reach LAMMPS only as `-var NAME VALUE` arguments built from validated numbers, never a shell string. Every run folder gets `params.json`: the values, the exact command, and the hashes of the original and derived scripts.

### Parameters

| Name | Range | Default | Meaning |
| --- | --- | --- | --- |
| `script` | A or B | A | which reference script; choosing one fills its step counts |
| `a_force` | > 0 to 50 | 1.0 (project choice) | self-propulsion force along each disc’s dipole |
| `damp` | > 0 to 100 | 1.0 (project choice) | Langevin damping time; temperature 0, so drag only |
| `nequil` | 1000 to 5 000 000 | 500 000 | equilibration steps, not dumped |
| `nprod` | 1000 to 2 000 000 | 100 000 | production steps, dumped |
| `dump_every` | 10 to 100 000 | 1000 (original 50) | steps between frames |
| `thermo_every` | 10 to 100 000 | 100 | steps between thermo lines |
| `timestep` | 0.0001 to 0.01 | the script’s own | optional; changes the dynamics |
| `input` | listed data files | `mips.ss.1000.2026` | starting state |
| `rot_noise` | on or off | off | optional rotational noise; changes the dynamics |
| `d_r` | > 0 to 5 per τ | none | rotational diffusion rate, used only with noise on |

- **Physics guard:** the steady swim speed is v0 = a\_force × damp / m. A run is refused when v0 × Δt exceeds 0.1 σ per step, because WCA discs (range 1.12 σ) could jump into each other between force evaluations.
- **Rotational noise:** off, every heading stays fixed, as in the reference script. On, the app adds `update dipole` and `omega yes`, and passes T = D\_r · m · d² / (3 · damp) so headings decorrelate as exp(−D\_r t). Measured: D\_r = 0.1 requested gave 0.1005. The same T adds a small translational noise D\_t = D\_r · d² / 3.
- **Estimates shown before a run:** swim speed, displacement per step, packing fraction, frame count, dump size (about 22 MB for the defaults; a warning above 2000 frames) and run time (about 70 s for the defaults on one core).

### Starting states

- **Generate one** (`active_liquid_config.py`): N discs from 2 to 50 000, a box set directly or from the packing fraction, random positions (φ ≤ 0.5, no overlaps) or a triangular lattice (φ ≤ 0.85), random or aligned headings, and a seed. The same values always give the same file. A plain-words box (“400 discs at packing fraction 0.4, all pointing right”) fills the fields by rules and lists what it used, defaulted and ignored.
- **Upload one:** a LAMMPS data file of up to 100 000 discs is checked (one atom type, every disc inside the box, an in-plane dipole each, only allowed sections); close overlaps are warned about.
- Generated and uploaded files go to `simulations/configs/` and become choices for `input`.

### Sweeps and analysis

- **Sweeps** (`sweep.py`): a grid of `a_force` × `damp` values (a list or start:stop:step), up to 16 per axis and 64 runs, run in parallel (half the CPU cores by default). Each run uses the same validation and sandbox as a single run, skips in-memory frames and the OVITO render, and is summarised when it ends. Results go to a table, a heatmap and a CSV.
- **Analysis** (`active_liquid_analysis.py`): measured speed against v0, mean-squared displacement, hexatic order |ψ₆|, and how far headings turned.

## Viewers and exports

Every run, and any LAMMPS dump file opened from disk, plays in a viewer while it streams and afterwards.

- **3D player** (`trajectory-viewer.js`, WebGL2 instanced spheres): play, pause, scrub, speed, orbit, pan, zoom, auto-rotate. Colour by element, per-atom kinetic energy or von Mises stress (when the dump has `stress/atom`), with frame or run min/max scaling. It draws only when something changed and is on screen.
- **2D player** (`trajectory-viewer-2d.js`) for active-matter runs: top-down, wrapped positions inside the box, frames interpolated with the minimum image. Colour by speed, kinetic energy, hexatic order |ψ₆|, per-atom potential energy, per-atom virial or heading angle (cyclic colours).
- **Open dump:** any LAMMPS text dump (2D or 3D, wrapped, scaled or unwrapped coordinates) loads into the player with no run needed.
- **Run files** (`run_files.py`, `/api/run/files`): each file in the run folder for download, the whole folder as a zip, and the trajectory as XYZ or extended XYZ (box, periodicity, id, type, velocities, dipoles and every dump column; read by OVITO and ASE). Files are offered only after the run ends.
- **Player exports:** a PNG of the current frame and an animated GIF (`gif-encoder.js`).
- **OVITO (optional):** after each run, an image of the final frame and a coordination-number histogram, with the cutoff taken from the first minimum of g(r). It runs in a separate worker process and is skipped quietly when OVITO or a display is missing.

## The app’s tabs

The interface is one page with seven tabs, served from `app/ui/static/`.

| Tab | What it does |
| --- | --- |
| Overview | The product page: what the app does, an example assistant preview, the script doctor, features, architecture, security and roadmap |
| Assistant | The chat: requests become validated scripts, errors and logs are diagnosed, questions are answered from the manual or Gemini; a confirmation window shows the script before it runs |
| Script studio | A builder with sliders and fields (system, temperatures, timestep, steps, ensemble, box) that shows the script as it changes, and a doctor for pasted scripts and crash logs, with sample bugs |
| Runner | Two modes, Reference model and Generated script: forms, starting states, sweeps, the live console, thermo charts, progress, files and cancel |
| 3D viewer | Built-in structures of each supported system, Open dump, colour modes and exports |
| Workspace | Opens a research folder and indexes its scripts, data files and potentials so the assistant can cite them |
| Setup | Where LAMMPS comes from, the packages each mode needs, the manuals, the docs, and “What is LAMMPS?” |

A status indicator in the navigation bar shows whether LAMMPS was found, whether the active-matter packages are there, and any run in progress.

## Security and privacy

The server is built for one user on one machine: it binds to `127.0.0.1` and assumes nothing else on the network should drive it.

- **Host and Origin checks:** a request whose `Host` or `Origin` is not this server is refused, which blocks other websites and DNS rebinding. CORS headers go back only to the server’s own origin.
- **Session token:** a random 48-character token is minted at startup and written into the page. Every POST and the live stream must carry it.
- **Input limits:** POST bodies are capped at 5 MB (25 MB for a data-file upload), scripts sent to the validator at 500 kB, and every field is type-checked.
- **Run folders:** run IDs are whitelisted and resolved inside `simulations/`, in both the server and the runner.
- **Script sandbox:** `shell`, `python`, `system` and `quit` are refused, and file paths that are absolute or contain `..` are rejected, so a script can only write inside its run folder. Active-matter runs pass an extra scan that limits which files the script may open.
- **Human confirmation:** the script and its validation are shown before anything runs.
- **Timeout:** runs are killed with their whole process tree.
- **Cloud is opt-in:** nothing leaves the machine unless a Gemini key is set, and then only questions routed to Gemini, never script generation for supported systems. The key is stored in `.env`, never sent to the page, and checked against a strict format.
- **Local data:** conversations, runs and settings stay in the app’s data folder; workspace search refuses key and database files.

If `LAMMPS_ASSISTANT_HOST` is changed to listen beyond localhost, the session token is the only remaining guard.

## Install, run and configure

The app needs Python 3.9 or newer; LAMMPS is optional but required for real results. The conda-forge build of LAMMPS (22 Jul 2025) has every package the app uses.

```bash
git clone https://github.com/saihardhikreddy/Lammps-AI.git
cd Lammps-AI
./run.sh check          # find LAMMPS and list its packages
./run.sh test           # the test suite
./run.sh grader-check   # short end-to-end runs, PASS or FAIL per step (~15 s)
./run.sh                # start the server, then open http://127.0.0.1:8000
./run.sh package        # build the grader package in dist/
```

| LAMMPS package | Needed for |
| --- | --- |
| DIPOLE, BROWNIAN | the active-matter model (`atom_style dipole`, `fix propel/self`) |
| MOLECULE, RIGID, KSPACE | SPC/E water (without KSPACE: truncated Coulomb, with a warning) |
| MANYBODY | EAM potentials for the molten metals |

Optional extras: `requirements.txt` (.env files), `requirements-gemini.txt` (Gemini), `requirements-visualization.txt` (OVITO).

### Settings

Read from the environment or a `.env` file in the data folder; the real environment wins.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LAMMPS_EXECUTABLE` | auto-detected | path to the LAMMPS binary |
| `LAMMPS_GPU_EXECUTABLE` | `~/.local/lammps-gpu-env/bin/lmp` | a KOKKOS/CUDA build for GPU runs |
| `LAMMPS_POTENTIALS` | standard locations | folder of EAM potential files |
| `LAMMPS_EXECUTION_TIMEOUT` | 900 | seconds before a run is killed |
| `LAMMPS_ASSISTANT_HOST`, `LAMMPS_ASSISTANT_PORT` | 127.0.0.1, 8000 | where the server listens |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | unset, gemini-2.5-flash | optional Gemini answers |
| `OLLAMA_URL`, `OLLAMA_MODEL` | 127.0.0.1:11434, gemma4:e4b | optional local model |
| `LIQUIDLAMMPS_HOME` | see below | where runs, history and settings are written |

### Where data goes

Run from source, the app writes next to its code. An installed copy writes to `~/.local/share/liquidlammps` on Linux (`$XDG_DATA_HOME` respected) or `%LOCALAPPDATA%\LiquidLAMMPS` on Windows. Inside it: `simulations/runs/` (one folder per run), `simulations/configs/` (starting states), `simulations/generated/` (scripts sent to run) and `data/memory.db` (history).

### Desktop apps

- **Linux RPM** (`packaging/rpm/`): installs the `liquidlammps` launcher. By default it serves the UI on a private port and opens it as an app window of a Chromium-family browser (Helium, Chrome, Chromium, Brave or Edge). `--native` uses the GTK 4 + WebKitGTK window, `--browser` a normal tab, `--server` the server only, `--check` the LAMMPS report.
- **Native GTK window** (`app/desktop/shell.py`, `./run_desktop.py`): the same pages and request handler in a WebKitGTK window. With the NVIDIA driver loaded WebKitGTK crashes, so the launcher prefers the browser window. On Ubuntu 23.10 and later, `scripts/install_desktop.sh` installs the AppArmor profile WebKit needs.
- **Windows** (`packaging/windows/`, release workflow): a PyInstaller build with an Inno Setup installer and a portable zip, in an Edge WebView2 window.

## Proofs, tests and CI

The formulas the app relies on are proved in Lean 4 with Mathlib (`lean/GammaLammps/`, 34 theorems), and a Python test checks that the proofs’ constants are the ones in the code, so the two cannot drift apart.

| File | Proved | So that |
| --- | --- | --- |
| `ActiveMatter.lean` | v0 = F · damp / m is the only steady speed, a disc at rest approaches it from below, and the step bound holds for the reference values | the speed the form reports is the physics, and the 0.1 σ-per-step guard bounds every step |
| `ActiveMatter.lean` | LAMMPS’s rotational drag is m d² / (3 damp), so the passed temperature gives the requested D\_r, with D\_t = D\_r d² / 3 | rotational noise runs at the rate asked for |
| `Diffusion.lean` | the least-squares slope of linear data is exact | `D_fit = slope(MSD) / (6 · 10 · dt)` returns D in the Einstein regime |
| `MetalsArgon.lean` | the liquid target is never below T\_m, and T\_hot stays above it even after rounding; T\* = T / 119.8; τ = 2.156 ps | metal runs really melt first, and argon converts correctly |
| `StartingState.lean` | a box of side √(Nπd² / 4φ) has packing fraction φ; the reference file is at about 0.3359; 0.85 < π / (2√3) | starting states have the density asked for, and the lattice cap always fits |
| `SweepsEstimates.lean` | sweep values stay in range; frame counts fit; Green-Kubo unit factors | sweeps and estimates are what the form says |

### Tests

The `tests/` folder holds 390 tests across 38 files: the generator and builder, intent parsing, the validator, the error analyzer, the runner and its parsers, streaming, the server’s endpoints and security checks, the active-matter scripts, parameters, starting states and sweeps, run files and exports, the OVITO worker, the knowledge retriever and workspace indexer, and the Lean constants. With LAMMPS installed, `test_review_regressions.py` also runs every template in LAMMPS and checks the physics (SPC/E energy and density, aluminium melting, Green-Kubo output); without LAMMPS, tests that need it are skipped.

On current `main` all 390 pass on Python 3.12 (15 skipped, no LAMMPS on the test machine).

### Continuous integration

| Workflow | Runs | On |
| --- | --- | --- |
| `tests.yml` | the standard-library test suite on Python 3.9 and 3.12, plus a pytest job with numpy | pushes to main and every pull request |
| `lean.yml` | builds the Lean proofs with Mathlib’s cache, then the Lean-constants test | every push and pull request, or by hand |
| `release.yml` | builds the Windows app (PyInstaller), a portable zip and an Inno Setup installer after a server smoke test | tags starting with v, or by hand |

## Code map

About 24 000 lines of source, excluding vendored libraries. Each module below is named with its job, so any claim in this guide can be checked in the code.

| Module | Job |
| --- | --- |
| `run.py`, `run.sh` | start the server; `check`, `test`, `grader-check` and `package` commands |
| `app/config.py` | paths, the data folder, `.env` loading and every setting |
| `app/ui/server.py` | the HTTP server: about 35 endpoints, security checks, the live stream, file downloads |
| `app/ui/static/` | the interface: `index.html`, `app.js` (main logic), `active-liquid-runner.js`, `trajectory-viewer.js`, `trajectory-viewer-2d.js`, `run-progress.js`, `run-files.js`, `viewer-export.js`, `gif-encoder.js`, the Liquid Glass components |
| `app/chatbot/router.py` | decides how each chat message is answered |
| `app/chatbot/conversational_ai.py`, `responder.py` | fixed replies and the formatting of technical answers |
| `app/chatbot/gemini_adapter.py`, `llm_adapter.py` | optional Gemini and Ollama clients |
| `app/chatbot/memory.py` | SQLite history of conversations, messages and runs |
| `app/generation/intent.py` | reads a sentence into parameters, by rules |
| `app/generation/generator.py`, `templates.py`, `planner.py` | write the script and the plan from parameters |
| `app/generation/builder.py` | the form and plain-words front end for the generator |
| `app/knowledge/retriever.py`, `builtins.py`, `indexer.py` | the built-in LAMMPS manual and its search |
| `app/knowledge/workspace_indexer.py` | indexes and searches a user’s research folder |
| `app/lammps/validator.py` | static checks before any run |
| `app/lammps/error_analyzer.py` | crash-log diagnosis |
| `app/lammps/detector.py`, `accel.py` | find LAMMPS, its packages and a GPU build |
| `app/lammps/runner.py` | sandboxed runs, the watchdog, the synthetic engine, run state |
| `app/lammps/parser.py`, `trajectory_parser.py` | read thermo logs and dump files (2D and 3D, incrementally) |
| `app/lammps/diffusion.py`, `viscosity.py` | Einstein and Green-Kubo analysis, also for existing output files |
| `app/lammps/active_liquid_script.py`, `active_liquid_params.py` | derive the active-matter run script; its parameters, validation and command line |
| `app/lammps/active_liquid_config.py`, `active_liquid_analysis.py` | starting states; per-run summaries |
| `app/lammps/sweep.py` | parallel parameter grids |
| `app/lammps/run_files.py`, `ovito_renderer.py` | downloads and XYZ export; optional OVITO images |
| `app/adapters/shah_adapter.py` | a pluggable adapter around the diffusion module |
| `app/desktop/` | the GTK window and the Windows and browser-window launchers |
| `api/index.py` | a serverless entry for the old Vercel deployment of the app |
| `scripts/` | LAMMPS check, grader check and package, dump parsing, desktop install, docs ingestion, the presentation PDF |
| `workflows/input_generator.py` | a batch script generator (tensile loading) |
| `lean/` | Lean 4 proofs |
| `packaging/` | the Linux RPM and the Windows installer |
| `website/` | the product website, deployed at [gamma-lammps.vercel.app](https://gamma-lammps.vercel.app) |
| `docs/` | the pipeline, user guides, active-matter diagnostics and grader notes |

## Known inconsistencies

Five places where the project disagrees with itself; none breaks the app, but each can confuse a reader or a grader.

| Area | What disagrees | Suggested fix |
| --- | --- | --- |
| Supported platforms | The website says Linux only. The README offers a Windows installer, macOS from source and WSL; the code still searches for LAMMPS inside WSL; a release workflow builds the Windows app. | Decide the platforms, then align the README, the website and the release workflow. |
| Product name | The brand is γLAMMPS, but packages, the launcher, environment variables and data folders are named LiquidLAMMPS (`liquidlammps`, `LIQUIDLAMMPS_HOME`). | Keep the internal names for compatibility and say so in the README, or rename them together. |
| Solid mechanics | The app refuses tensile tests, but `workflows/input_generator.py` still writes tensile-loading scripts. | Remove it or mark it as outside the app. |
| Vercel entry | `api/index.py` and the root `vercel.json` serve the old app as a serverless function; the Vercel project now deploys only `website/`. | Remove them, or note that they are unused. |
| Argon units | The material table lists argon in `real` units, while the generator always runs argon as the reduced LJ fluid. | Change the table entry to `lj` so the two agree. |
