# ⚛️ LAMMPS-AI: Deep Learning & Molecular Dynamics Integration

LAMMPS-AI is an open research and development framework for **liquid-state** molecular dynamics with **LAMMPS (Large-scale Atomic/Molecular Massively Parallel Simulator)**: simple fluids, water, molten metals and active liquids, with a path towards **Machine Learning Interatomic Potentials (MLIPs)** for liquids.

---

## 🎯 Project Overview

Molecular Dynamics (MD) gives liquid structure and transport at atomistic resolution, but it is computationally bottlenecked by ab initio Quantum Mechanics (DFT) or limited by empirical force field inaccuracies. LAMMPS-AI focuses on liquids only and explores:

* **Neural Network Potentials (NNPs)**: Integration with frameworks like DeepMD-kit, NequIP, Allegro, and MACE.
* **Active Learning Trajectory Sampling**: Automated uncertainty estimation to identify configurations requiring DFT single-point calculations.
* **Surrogate Property Modeling**: Predicting thermodynamic and transport properties of liquids (density, diffusion, viscosity) directly from simulation trajectories.
* **Analysis & Informatics**: Automated extraction of Radial Distribution Functions ($g(r)$), Mean Squared Displacement (MSD), diffusion coefficients and Green–Kubo viscosity.

---

## 🏗️ Architecture & Roadmap

```
lammps-ai/
├── potentials/          # Trained ML potential weights & descriptors
├── workflows/           # Automated LAMMPS run generators & parsers
├── models/              # PyTorch/JAX models for surrogate property prediction
├── scripts/             # Trajectory conversion (dump -> ASE / PyG datasets)
├── examples/            # Benchmark cases (LJ fluids, water, molten metals, active liquids)
├── app/                 # Local LAMMPS liquid research assistant (see below)
├── api/                 # Vercel entry point for the assistant UI
└── tests/               # Assistant test suite
```

### Planned Milestones
- [x] Initial repository scaffolding and research documentation.
- [x] Local LAMMPS liquid research assistant (script generation, runner, trajectory viewer).
- [ ] Automated input generation (`in.*` scripts) with parameter templates.
- [ ] Integration pipeline for parsing LAMMPS `.dump` outputs to ASE/NetworkX graphs.
- [ ] Benchmark comparison: EAM vs MLIP for liquid copper (g(r), diffusion, viscosity).

## 🧪 Local LAMMPS Liquid Research Assistant

> Local-first assistant for liquid-state molecular dynamics with LAMMPS: validated script generation, local execution with live streaming, and transport-property analysis.

---

### 1. Project Overview & Scope

The assistant focuses on **liquid-state statistical mechanics and transport properties**. Solid mechanics (tensile deformation, stress-strain curves) is out of scope and is refused explicitly.

**What runs where**

| Layer | Dependencies | Network |
|---|---|---|
| Script generation, validation, local LAMMPS execution, log/trajectory parsing, web UI server | Python 3.9+ standard library only | none |
| Optional Google Gemini answers for documentation and general questions | `google-genai`, a `GEMINI_API_KEY` | sends the question and retrieved context to Google's API |
| Optional local LLM (Ollama) | a running `ollama serve` | localhost only |
| Optional OVITO post-run rendering | `ovito` (see `requirements-visualization.txt`) | none; needs a display/GPU |
| Web UI styling | Tailwind CSS loaded from its CDN | the page layout needs internet access; the app still works without it, unstyled |

Script requests for supported liquids **always** use the deterministic, validated templates, never an LLM. An LLM is only used for questions and for systems the templates do not cover, and any script it writes is labelled **"Unverified script"** in the answer.

#### Core Capabilities

1. **Liquid script generation** (all verified to run in LAMMPS 22 Jul 2025):
   - **Lennard-Jones fluid / liquid argon** (`units lj`; argon temperatures in K are mapped to T* = T / 119.8 K)
   - **Rigid SPC/E water** (`units real`): real three-site molecules built from a molecule template with charges −0.8476 e / +0.4238 e, bonds and angle, held rigid by SHAKE, PPPM long-range electrostatics. The configurational energy (≈ −11.3 kcal/mol per molecule) and D (≈ 2.3×10⁻⁵ cm²/s) match published SPC/E values.
   - **Molten metals** (Al, Cu, Ni, Fe; EAM potentials): the starting crystal is superheated at zero pressure to max(1.5 T_m, T + 300 K) so it actually melts, then cooled to the target temperature and equilibrated before production.
2. **Parameter honesty**: every stated parameter (ensemble, temperature, timestep with fs/ps units, atom count, dump and thermo intervals) is used in the script or reported as overridden, with the reason. The simulation plan always matches the script.
3. **Transport-aware ensembles**: diffusion and viscosity runs default to **NVE production** after NVT equilibration, because a thermostat perturbs the dynamics being measured. An explicitly requested NVT/NPT/Langevin production is honored and flagged as biased.
4. **Transport properties computed by LAMMPS itself**:
   - **Self-diffusion** D = slope(MSD)/6, fitted in-run and printed as `v_D_fit`
   - **Shear viscosity** by Green-Kubo (after LAMMPS `examples/VISCOSITY`): stress autocorrelation over 5 τ (LJ), 2 ps (water) or 1 ps (metals), integrated in-run and printed as `v_eta` (mPa·s for water/metals). A single run gives a rough estimate; converge with longer runs and several seeds.
   - **Structure**: time-averaged g(r)
   - `app/lammps/diffusion.py` and `app/lammps/viscosity.py` provide the same analyses for post-processing output files: `read_msd_file` reads a `fix ave/time` MSD file and `read_correlate_file` reads a `fix ave/correlate` file such as `profile.gk.2d` (its last complete block), ready for `calculate_diffusion_coefficient` and `calculate_green_kubo_viscosity`.
5. **Phase sanity checks**: warnings when the requested temperature is below the melting/triple point, with the temperature actually simulated stated explicitly.
6. **Static validation**: units, box/atoms, force field, integrators, velocity and timestep checks, plus: long-range solver with no charges, SHAKE with no bonds, transport measured under a thermostat, and file paths that leave the run folder.
7. **Live execution streaming**: Server-Sent Events stream LAMMPS stdout and complete trajectory frames while the run is in progress; a configurable timeout (`LAMMPS_EXECUTION_TIMEOUT`, default 900 s) kills the whole process tree.
8. **WebGL2 trajectory player** (`trajectory-viewer.js`): instanced rendering, play/pause/scrub, orbit/pan/zoom, coloring by element or per-atom kinetic energy.
9. **Synthetic-data labelling**: without a LAMMPS binary, a built-in engine produces an illustrative trajectory so the viewer can be demonstrated. Its log file starts with `# SYNTHETIC DATA … NOT by LAMMPS`, and the UI shows a persistent banner. These numbers are not simulation results.
10. **Optional OVITO rendering**: final-frame image and coordination histogram when `ovito` is installed and a display is available; skipped gracefully otherwise.
11. **Error diagnostics** for common LAMMPS failures (lost atoms, PPPM out-of-range, illegal fix/pair_style, missing files, NaN coordinates, a style from a package missing from the binary, bond atoms missing, atoms outside the data-file box).
12. **Pluggable Shah adapter** (`app/adapters/shah_adapter.py`) wrapping the diffusion module.

#### Intentional design boundaries
- No tensile/deformation or other solid-mechanics workflows.
- No quench/cooling-rate protocols yet (such requests are answered with a liquid equilibration at the final temperature, and the answer says so).
- The viewer does not draw bonds, clipping planes, or color by computed properties other than kinetic energy.

---

### 2. Layered Architecture

For the whole path from a typed request to exported files, stage by stage, see
[docs/PIPELINE.md](docs/PIPELINE.md).

```text
┌────────────────────────────────────────────────────────┐
│                   Web Chatbot UI                       │
│    (Vanilla JS + HTML5 + CSS3 + Confirmation Modal)    │
└───────────────────────────▲────────────────────────────┘
                            │ REST + SSE (/api/chat, /api/run, /api/run/stream, /api/preset)
                            │ Host + Origin checked, per-session token on every POST
┌───────────────────────────▼────────────────────────────┐
│                    Chatbot Router                      │
│   templates first for supported liquids; LLM optional  │
└─────────┬──────────────┬──────────────┬────────────────┘
          │              │              │
┌─────────▼────────┐ ┌───▼───────────┐ ┌▼────────────────┐
│  Knowledge Base  │ │ Liquid Script │ │ Error Diagnostic│
│  & Retriever     │ │ Generator +   │ │   & Validation  │
│                  │ │ Planner       │ │     Engine      │
└─────────┬────────┘ └───┬───────────┘ └┬────────────────┘
          │              │              │
┌─────────▼──────────────▼──────────────▼────────────────┐
│                 Liquid Transport Core                  │
│   diffusion.py (Einstein MSD) · viscosity.py (GK)      │
│   parser.py (thermo) · trajectory_parser.py (dumps)    │
└───────────────────────────▲────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│                 Local LAMMPS Engine                    │
│  detection (version + packages), sandboxed runner,     │
│  timeout watchdog, synthetic fallback (labelled)       │
└────────────────────────────────────────────────────────┘
```

---

### 3. Requirements

- **Python** 3.9+ (standard library only for the core).
- **LAMMPS** (optional for execution): `lmp`, `lmp_serial`, `lmp_mpi`, a WSL2 Ubuntu install, or a path in `LAMMPS_EXECUTABLE`. SPC/E water needs the **MOLECULE**, **RIGID** and **KSPACE** packages; without KSPACE the generator falls back to truncated Coulomb and says so. Metal potentials are found via `LAMMPS_POTENTIALS` or the standard install locations.
- **Optional**: `pip install -r requirements.txt` (.env support), `pip install -r requirements-gemini.txt` (Gemini), `pip install -r requirements-visualization.txt` (OVITO).

Configuration lives in `.env` (see `.env.example`). `.env` is git- and Vercel-ignored; never commit it.

---

### 4. Quick Start

#### Linux / macOS / WSL

```bash
./run.sh check         # LAMMPS binary and package detection
./run.sh test          # full test suite
./run.sh grader-check  # short active-liquid and generated-script runs end to end, PASS/FAIL per step (~15 s)
./run.sh               # start the web server
./run.sh package       # build the grader package (dist/lammps-ai-grader-<date>-<commit>.zip)
```

Or directly:

```bash
python3 scripts/check_lammps.py
python3 -m unittest discover -s tests -p "test_*.py" -v
python3 run.py
```

#### Windows (PowerShell)

```powershell
python scripts\check_lammps.py
python -m unittest discover -s tests -p "test_*.py" -v
python run.py
```

Then open `http://127.0.0.1:8000`.

When LAMMPS is installed, `tests/test_review_regressions.py` also runs every template in it and checks the physics (SPC/E energy and density, aluminium actually melting, Green-Kubo output); those tests are skipped otherwise.

---

### 5. Usage Examples

**A. SPC/E water** — *"Generate a liquid water simulation at 300 K using NVT ensemble"*
216 rigid SPC/E molecules at 1.0 g/cm³: minimization → SHAKE → NVT equilibration (5 ps) → NVT production.

**B. Self-diffusion** — *"Calculate the diffusion coefficient of liquid argon at 85 K"*
LJ fluid at T* = 0.71: NVT equilibration → **NVE** production with `compute msd`; LAMMPS prints D (σ²/τ) as `v_D_fit`. (Measured: D* ≈ 0.034 ≈ 1.9×10⁻⁵ cm²/s.)

**C. Shear viscosity** — *"Calculate shear viscosity using Green-Kubo for Lennard-Jones liquid"*
NVE production with `fix ave/correlate` on pxy, pxz, pyz; the Green-Kubo integral is evaluated in-run and printed as `v_eta`.

**D. Molten metal** — *"Simulate molten copper at 1450 K"*
Superheat melt of the fcc crystal at 0 bar, cool to 1450 K, NPT equilibration, then production. Requests below T_m are simulated just above T_m, and the answer states the temperature used.

**E. Out of scope** — *"Simulate tensile deformation of copper"*
Explains that solid mechanics is not supported and lists the supported liquid workflows.

---

**F. Number of atoms and box size** — *"molten copper at 1500 K in a 30 x 30 x 60 A box, diffusion"*
The box is rounded to whole lattice cells (8 × 8 × 17, 4352 atoms) and may be non-cubic; units Å, nm
or σ (argon boxes in Å are converted with σ = 3.405 Å). A box fixes the atom count, because each
liquid's density is part of the model. The same phrases work in the chatbot and in the Runner's
*Build a liquid script* panel (fields, or a description in words), with every rounding and override
listed. See [`docs/generated_scripts_guide.md`](docs/generated_scripts_guide.md).

Run files (downloads, zip, XYZ / extended XYZ export) and *Open dump* work for generated scripts as
well as for the active-liquid mode.

### 6. Security Controls

The server binds to `127.0.0.1` by default and is meant for local, single-user use.

- **Host and Origin checks**: requests whose `Host` or `Origin` is not this server are rejected (blocks cross-site requests and DNS rebinding). CORS headers are only sent back to the server's own origin.
- **Session token**: a random token is minted at startup and injected into `index.html`; every POST (chat, run, API-key, workspace, preset) and the SSE stream require it.
- **Run IDs**: validated against `^[A-Za-z0-9_-]{1,64}$` and confirmed to resolve inside `simulations/` (checked in both the server and the runner).
- **Script sandbox**: `shell`, `python`, `system` and `quit` are blocked, and any file path that is absolute or contains `..` (e.g. in `print … file`, `dump`, `write_data`) is rejected, so scripts can only write inside their run folder.
- **Human confirmation**: the UI shows the script and validation result before running; the Run button is disabled when validation fails.
- **Timeout**: runs are killed, together with any child processes, after `LAMMPS_EXECUTION_TIMEOUT` seconds.
- **Cloud use is opt-in**: nothing leaves the machine unless a Gemini API key is configured, and then only questions routed to Gemini (never script generation for supported liquids).

### 7. Reference assets

`app/assets/active_liquid/` holds the reference active-liquid files exactly as received:

| File | What it is |
|---|---|
| `in.activeliquid` | LAMMPS input: 2D, `units lj`, `atom_style hybrid dipole sphere`, WCA discs, `fix nve/sphere disc` + `fix langevin 0.0 0.0 ${damp}` + `fix propel/self dipole ${a_force}` |
| `mips.ss.1000.2026` | Data file: 1000 discs, one type, box 0–48.3537 in x and y |
| `xlog.dt`, `xl2` | Log-spaced integer lists the script opens with `variable … file` (not otherwise used, but they must exist in the run folder) |

These files are used **unmodified**. `MANIFEST.json` records each file's SHA-256 and size, and
`tests/test_active_liquid_assets.py` fails if any of them changes. The app never writes into this
folder: for every run it derives a run copy (`in.activeliquid.app`, see
[Active-liquid mode](#8-active-liquid-mode)) inside that run's own sandbox folder.

### 8. Active-liquid mode

**What it does.** The Runner tab has a mode switch: *Generated script* (the existing behaviour) and
*Active liquid*. This mode runs the reference 2D active-liquid script
(`app/assets/active_liquid/in.activeliquid`; "active liquid (reference model)") on a real LAMMPS binary.
The script is never edited by hand: for each run the app derives `in.activeliquid.app` in the run's
sandbox folder, passes the parameters with `lmp -var`, streams the console, thermo and trajectory
live, and shows the trajectory in a 2D viewer. Every run folder contains `params.json` (validated
values, SHA-256 of the derived and original scripts, the exact `lmp` arguments).

**Required LAMMPS packages:** **DIPOLE** (`atom_style dipole`) and **BROWNIAN** (`fix propel/self`).
The app checks the cached `lmp -h` output before starting and names any missing package.

**No synthetic fallback.** Without a LAMMPS binary this mode stops with
"The active-liquid script requires a real LAMMPS binary." The built-in synthetic engine is never used here.

**The derived script `in.activeliquid.app`** is the original plus exactly these output-control edits
(`app/lammps/active_liquid_script.py`; each must match exactly once or the run is refused):

1. a marked header defining `nequil` (500000), `nprod` (100000), `dump_every` (50) and
   `thermo_every` (100) as `index` variables, so `-var` overrides them and without overrides the
   original values apply;
2. `run 500000` → `run ${nequil}` and `run 100000` → `run ${nprod}` (inline comments kept);
3. `every 50` in the `dump_modify` line → `every ${dump_every}`;
4. `thermo 100` → `thermo ${thermo_every}`;
5. `thermo ${thermo_every}` and a copy of the original `thermo_style custom` line inserted just
   before the equilibration run, so the first stage prints thermo output live. In the original,
   nothing is printed during the 500 000 equilibration steps. **This changes printed output only,
   not the dynamics.**

Pair style, fixes, timestep, seeds and computes are untouched.

**Data file run copy.** `mips.ss.1000.2026` stores z = −0.1 for every disc, and current LAMMPS
refuses it in 2D (`Read_data atom z coord is non-zero for 2d simulation`). The run folder therefore
gets `mips.ss.1000.2026.z0`, identical except that the z column of the Atoms section is 0.0. All discs
share one z and `fix enforce2d` keeps it fixed, so this does not change the dynamics. The original
asset is unchanged.

**Parameters** (`app/lammps/active_liquid_params.py`; validated again on the server):

| Name | Type | Range | Default | Meaning |
|---|---|---|---|---|
| `a_force` | float | > 0, ≤ 50 | 1.0 (project default) | Self-propulsion force magnitude (LJ force units) |
| `damp` | float | > 0, ≤ 100 | 1.0 (project default) | Langevin damping time (LJ time). T = 0, so drag only |
| `nequil` | int | 1 000 – 5 000 000 | 500 000 | Equilibration steps (not dumped) |
| `nprod` | int | 1 000 – 2 000 000 | 100 000 | Production steps (dumped) |
| `dump_every` | int | 10 – 100 000 | 1000 (app); the original uses 50 | Dump interval |
| `thermo_every` | int | 10 – 100 000 | 100 | Thermo interval |
| `input` | choice | reference and generated data files | `mips.ss.1000.2026` | Starting state (see below) |
| `rot_noise` | bool | true / false | **false** | Optional rotational noise (changes the dynamics, see below) |
| `d_r` | float | > 0, ≤ 5 (1/τ) | none: enter a value | Rotational diffusion rate; used only when `rot_noise` is on |

`a_force` and `damp` start at 1.0, a project choice (v0 = 1 σ/τ, 0.005 σ per step), not a value taken from the
reference runs. Every field can be changed before each run, and **Reset to defaults** puts them
back. `dumpfile` and `output` are
fixed names (`dump.activeliquid.lammpstrj`, `final.activeliquid.data`). Unknown keys, non-numbers,
NaN, ±inf, booleans and out-of-range values are rejected per field.

**Physics guard.** The steady self-propulsion speed is v0 = a_force × damp / m (m = 1). With
Δt = 0.005, a run is refused when v0 × Δt > 0.1 σ per step, because WCA discs (range 1.12 σ) could
then jump into each other between force evaluations.

**Optional rotational noise (off by default).** In the reference script nothing turns the discs, so
every heading stays fixed (see `docs/active_liquid_diagnostics.md`). The *Rotational noise* switch is an
opt-in variant for when headings should diffuse. It is off unless ticked; with it off, the script and
the command line are exactly as described above. When it is on, two more marked edits are made:

1. `fix 2 all nve/sphere disc` → `fix 2 all nve/sphere update dipole disc` (the propulsion direction
   turns with the disc);
2. `fix 1 all langevin 0.0 0.0 ${damp} 234567` → `fix 1 all langevin ${rot_temp} ${rot_temp} ${damp} 234567 omega yes`
   (rotational drag and noise), with `-var rot_temp T` added to the command.

You give the rate D_r (1/τ); the app passes T = D_r·m·d² / (3·damp), because LAMMPS's `omega` drag on
a sphere is m·d²/(3·damp), so D_r = 3·T·damp/(m·d²). Measured: D_r = 0.1 requested → 0.1005 from the
heading autocorrelation ⟨cos Δθ(t)⟩ = exp(−D_r t). The translational drag and v0 are unchanged, but
LAMMPS has no rotation-only Langevin noise for spheres, so the same T also adds a small translational
noise D_t = D_r·d²/3 (thermal speed √T; 0.18 σ/τ at D_r = 0.1, damp = 1). Fix IDs, damping time and
seed are those of the reference script. `params.json` records `"model"`, `rot_noise`, `d_r` and `rot_temp`.

**Starting states.** The *Starting state* section writes a new data file in the format of
`mips.ss.1000.2026` (`app/lammps/active_liquid_config.py`): N discs (2 – 50 000) in a periodic
Lx × Ly box, set directly or from the packing fraction φ = N·π(d/2)²/(Lx·Ly); positions random
(no two centres closer than one diameter, φ ≤ 0.5) or on a triangular lattice (φ ≤ 0.85); headings
random or all at one angle; z = 0, q = 0, unit dipole, diameter 1, no velocities. The same values and
seed always give the same file. Files go to `simulations/configs/` (with a `.json` record) and become
choices for `input`; the reference assets are never touched. A plain-words box ("400 discs at packing
fraction 0.4, all pointing right") fills the same fields through fixed rules, not a language model,
and lists what it used, what it defaulted and what it ignored.

**Downloads and export.** After a run, *Run files* lists the run folder with a download link per file,
a zip of the folder, and the trajectory as XYZ or extended XYZ (box, pbc, id, type, velocities,
dipoles and every dump column; read by OVITO and ASE). *Open dump* in the viewer plays a LAMMPS text
dump from disk without running LAMMPS. Step-by-step instructions:
[`docs/active_liquid_user_guide.md`](docs/active_liquid_user_guide.md). For graders:
[`docs/GRADERS.md`](docs/GRADERS.md).

**Frames and dump size.** Frames ≈ nprod / dump_every, and the dump is about
frames × N atoms × 18 columns × ~12 bytes. At the app default (nprod 100 000, every 1000) that is
~100 frames and ~22 MB for 1000 discs. The original interval of 50 would give 2000 frames and ~430 MB. Above
2000 frames the form warns (without blocking).

**Viewer.** 2D dumps open in a top-down viewer that draws the wrapped `x y` (not `xu yu`) inside the
box, interpolates between frames with the minimum image, and colours by speed, kinetic energy,
local hexatic order |ψ6|, per-atom potential energy, per-atom virial (energy units; `stress/atom`
is pressure × volume, so it is not labelled pressure) or heading angle (cyclic colormap). There is
no per-atom temperature in this dump.

Diagnostics of the model's behaviour (heading dynamics, speed, MSD) are in
[`docs/active_liquid_diagnostics.md`](docs/active_liquid_diagnostics.md).

### 9. Native Linux app

The assistant also runs as a desktop application (GTK 4 + WebKitGTK), with **exactly the same
interface** as the browser version: the window renders the same `app/ui/static` pages, served by
the same request handler on a private `127.0.0.1` port inside the app (random free port, session
token and Origin checks unchanged). No browser opens; links to outside sites (LAMMPS docs, GitHub)
open in your default browser; file pickers are the native GTK dialogs. Trajectories and the 3D
views are drawn with WebGL on the GPU.

```bash
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0   # once
./run_desktop.py                            # start (uses the system Python)
scripts/install_desktop.sh                  # add it to the app launcher (--uninstall to remove)
```

**Ubuntu 23.10 and later.** These releases block unprivileged user namespaces for programs without
an AppArmor profile (`kernel.apparmor_restrict_unprivileged_userns = 1`). WebKitGTK needs one for its
sandbox, so without a profile the window stays empty (`bwrap: setting up uid map: Permission
denied` in the log) and the app shows a message instead. `scripts/install_desktop.sh` writes a profile
for this app's launcher file only, identical in form to Ubuntu's own profile for GNOME Web
(`/etc/apparmor.d/epiphany`: unconfined, plus `userns`), and prints the one `sudo` command that
installs it. WebKit's sandbox stays on. The launcher runs `run_desktop.py` directly so the profile
applies; `--uninstall` prints the command that removes the profile.

Set `LAMMPS_POTENTIALS` before running the install script if your metal potentials live outside the
standard folders; it is written into the launcher. `./run_desktop.py --inspect` enables the
WebKit inspector, and `--screenshot DIR` saves every tab as a PNG and quits.

---

## 🚀 Getting Started

### Prerequisites
* Python 3.10+
* LAMMPS (compiled with ML / Python interface support)
* PyTorch / PyTorch Geometric

```bash
git clone https://github.com/saihardhikreddy/Lammps-AI.git
cd Lammps-AI
python -m venv .venv
# On Windows:
.venv\Scripts\activate
# On Linux/macOS:
source .venv/bin/activate
```

---

## 📄 License
Copyright (C) 2026 Sai Hardhik Reddy.

γLAMMPS is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version (SPDX: `GPL-3.0-or-later`). It is distributed in
the hope that it will be useful, but WITHOUT ANY WARRANTY; see `LICENSE` for the full text.
Bundled third-party code keeps its own license (`app/ui/static/lib/LICENSE`, MIT).

- **LAMMPS** is GPL-licensed. The app runs it as a separate program (`lmp`) and does not link to or
  include it.
- **OVITO** (GPL or commercial, depending on the edition) is an optional external dependency. It is
  imported at runtime in a separate worker process when installed (`requirements-visualization.txt`)
  and is not bundled with this project.
- The reference files in `app/assets/active_liquid/` are course material, included unmodified.
