<p align="center">
  <img src="docs/readme/banner.webp" alt="γLAMMPS: Describe a system. Watch it come alive." width="100%">
</p>

<p align="center">
  <a href="https://github.com/saihardhikreddy/Lammps-AI/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/saihardhikreddy/Lammps-AI?style=flat-square&color=7cb0ff&labelColor=0d0e10&label=release"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-4fd6a0?style=flat-square&labelColor=0d0e10"></a>
  <a href="https://github.com/saihardhikreddy/Lammps-AI/actions/workflows/tests.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/saihardhikreddy/Lammps-AI/tests.yml?branch=main&style=flat-square&labelColor=0d0e10&label=387%20tests"></a>
  <a href="https://github.com/saihardhikreddy/Lammps-AI/actions/workflows/lean.yml"><img alt="Lean proofs" src="https://img.shields.io/github/actions/workflow/status/saihardhikreddy/Lammps-AI/lean.yml?branch=main&style=flat-square&labelColor=0d0e10&label=Lean%204%20proofs"></a>
  <img alt="Python 3.9+" src="https://img.shields.io/badge/python-3.9%2B%20·%20stdlib%20only-e4e4e7?style=flat-square&labelColor=0d0e10">
  <img alt="Runs LAMMPS" src="https://img.shields.io/badge/runs-LAMMPS-a1a1aa?style=flat-square&labelColor=0d0e10">
</p>

<p align="center">
  <b><a href="https://gamma-lammps.vercel.app">Website</a></b> ·
  <b><a href="https://github.com/saihardhikreddy/Lammps-AI/releases/latest">Download</a></b> ·
  <b><a href="#quick-start">Quick start</a></b> ·
  <b><a href="#maths-you-can-check">Proofs</a></b> ·
  <b><a href="#documentation">Docs</a></b>
</p>

<br>

**γLAMMPS** turns one sentence into a validated [LAMMPS](https://www.lammps.org) simulation, runs it on
your own machine and streams it back live: console, thermo charts and a 3D trajectory you can rotate.
Lennard-Jones fluids, argon, SPC/E water, molten metals and a 2D active-matter model, with diffusion and
viscosity computed by LAMMPS itself. No cloud, no input-script writing, and the core needs nothing
beyond the Python standard library.

<p align="center">
  <img src="docs/readme/home.webp" alt="The γLAMMPS home page" width="100%">
</p>

## Highlights

<table>
<tr>
<td width="33%" valign="top">

**Plain English in, LAMMPS out**<br>
*"argon at 85 K, diffusion"* becomes a validated script from tested templates, never a language model.
Every parameter you state is used or the override is explained.

</td>
<td width="33%" valign="top">

**Live from the first step**<br>
Console, thermo charts and the trajectory stream while LAMMPS runs, with a progress card that shows
each stage, the percentage and the time left.

</td>
<td width="33%" valign="top">

**Physics that is measured, not assumed**<br>
Self-diffusion from the MSD slope and shear viscosity by Green-Kubo, fitted inside the run. Transport
runs use NVE production so no thermostat biases them.

</td>
</tr>
<tr>
<td valign="top">

**Active matter, the reference model**<br>
A 2D self-propelled disc model that forms clusters without any attraction (MIPS). Change the push,
the drag or the noise, sweep a grid in parallel and compare on a heatmap.

</td>
<td valign="top">

**A real 3D viewer**<br>
WebGL2 instanced rendering of every frame, coloured by element, kinetic energy or stress. Open any
LAMMPS dump file from disk, no run needed.

</td>
<td valign="top">

**Maths you can check**<br>
The formulas behind the app are proved in Lean 4 with Mathlib and checked in CI against the Python
constants. Scripts are sandboxed and validated before they run.

</td>
</tr>
</table>

## See it

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/assistant.webp" alt="The Assistant answering a request">
<p align="center"><sub><b>Assistant.</b> A request becomes a plan and a validated script: argon mapped to T* = 0.71, NVE production, D fitted in the run.</sub></p>
</td>
<td width="50%" valign="top">
<img src="docs/readme/viewer-mips.webp" alt="1000 active discs forming clusters">
<p align="center"><sub><b>Active matter.</b> 1000 self-propelled discs after 600 000 steps, coloured by speed: slow, dense clusters inside a fast gas.</sub></p>
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/readme/runner.webp" alt="The Runner with the reference model form, live MSD chart and script">
<p align="center"><sub><b>Runner.</b> The reference model's parameters, live thermo and the exact script that runs, with the app's few changes marked.</sub></p>
</td>
<td valign="top">
<img src="docs/readme/viewer-crack.webp" alt="A crack opening in a copper slab, coloured by von Mises stress">
<p align="center"><sub><b>3D viewer.</b> A crack tearing through 14 534 copper atoms (EAM), coloured by von Mises stress, opened from a dump file.</sub></p>
</td>
</tr>
</table>

## Install

| Platform | Get it | Notes |
|---|---|---|
| **Windows** | [`LiquidLAMMPS-Setup.exe`](https://github.com/saihardhikreddy/Lammps-AI/releases/latest) or the portable `.zip` | Native window (Edge WebView2) |
| **Fedora / RHEL** | [`liquidlammps-*.noarch.rpm`](https://github.com/saihardhikreddy/Lammps-AI/releases/latest) | `sudo dnf install ./liquidlammps-*.rpm`, then `liquidlammps` |
| **Ubuntu, other Linux, macOS** | from source, below | `python3 run.py`; on Linux the launcher opens it as an app window of Helium, Chrome, Chromium, Brave or Edge |

LAMMPS itself is a separate GPL program: install it from conda-forge (`lammps`) or your distribution and
the app finds `lmp`. The reference active-matter model needs the **DIPOLE** and **BROWNIAN** packages;
SPC/E water needs **MOLECULE**, **RIGID** and **KSPACE**.

## Quick start

```bash
git clone https://github.com/saihardhikreddy/Lammps-AI.git
cd Lammps-AI
python3 scripts/check_lammps.py   # finds your LAMMPS and lists its packages
python3 run.py                    # then open http://127.0.0.1:8000
```

Nothing to `pip install` for the core. Optional extras: `requirements.txt` (.env files),
`requirements-gemini.txt` (Gemini answers for questions outside the templates),
`requirements-visualization.txt` (OVITO renders). On Linux, start it in its own app window with
`LIQUIDLAMMPS_APP="$PWD" sh packaging/rpm/liquidlammps.sh`.

## Ask it like you'd ask a colleague

| You type | You get |
|---|---|
| *Calculate the diffusion coefficient of liquid argon at 85 K* | LJ fluid at T* = 0.71, NVT equilibration then NVE production; LAMMPS prints D* ≈ 0.034 (1.9 × 10⁻⁵ cm²/s) |
| *Generate a liquid water simulation at 300 K using NVT* | 216 rigid SPC/E molecules, SHAKE, PPPM; about −11.3 kcal/mol per molecule, D ≈ 2.3 × 10⁻⁵ cm²/s |
| *Calculate shear viscosity using Green-Kubo for a Lennard-Jones liquid* | NVE production with the stress autocorrelation integrated in the run, printed as `v_eta` |
| *Simulate molten copper at 1450 K* | The crystal is superheated to melt, cooled to 1450 K and equilibrated before production |
| *molten copper at 1500 K in a 30 x 30 x 60 Å box, diffusion* | The box rounded to whole lattice cells (4352 atoms), every rounding listed |
| *ERROR: Lost atoms …* (paste a log) | The likely cause, the physics behind it and a fix |

Requests outside the supported liquids are answered honestly: solid mechanics is refused with the
supported workflows listed, and anything written by Gemini is labelled **unverified**.

## Maths you can check

[`lean/`](lean) holds Lean 4 + Mathlib proofs of what the app relies on, built on every push by the
[`Lean proofs`](https://github.com/saihardhikreddy/Lammps-AI/actions/workflows/lean.yml) workflow.
[`tests/test_lean_constants.py`](tests/test_lean_constants.py) checks that the constants and formulas in the
proofs are the ones in the Python code, so the two cannot drift apart.

| Proved | So that |
|---|---|
| v0 = a_force · damp / m is the only steady speed, and a disc at rest approaches it | the speed the form reports is the physics, and the 0.1 σ/step check bounds every step |
| LAMMPS's rotational drag is m d² / (3 damp) | the temperature passed for rotational noise gives back exactly the requested D_r |
| the least-squares slope of linear data is exact | `D_fit = slope(MSD)/(6·10·dt)` returns D in the Einstein regime |
| a box √(N π d² / 4φ) has packing fraction φ; 0.85 < π / (2√3) | starting states have the density asked for, and the lattice cap always fits |
| t_hot = max(1.5 T_m, T + 300) stays above T_m, even after rounding | molten-metal runs really melt the crystal first |
| τ = σ √(m/ε) = 2.156 ps for argon | argon timesteps convert to reduced units correctly |

## How it works

```text
 request ──► Router ──► template generator ──► validator ──► sandboxed LAMMPS run ──► SSE stream ──► UI
              │          (never an LLM for      (units, box,   (timeout, run folder   (console,
              │           supported liquids)     force field,   only, no shell)        thermo,
              └─► error diagnosis · LAMMPS docs · optional Gemini                      frames)
```

Every stage, from the typed sentence to the exported files, is described with its module in
[docs/PIPELINE.md](docs/PIPELINE.md).

## Documentation

<details>
<summary><b>Scope and capabilities</b></summary>

<br>

The assistant focuses on **liquid-state statistical mechanics and transport properties**, plus the 2D
active-matter reference model. Solid mechanics (tensile deformation, stress-strain curves) is out of
scope and is refused explicitly.

**What runs where**

| Layer | Dependencies | Network |
|---|---|---|
| Script generation, validation, local LAMMPS execution, log/trajectory parsing, web UI server | Python 3.9+ standard library only | none |
| Optional Google Gemini answers for documentation and general questions | `google-genai`, a `GEMINI_API_KEY` | sends the question and retrieved context to Google's API |
| Optional local LLM (Ollama) | a running `ollama serve` | localhost only |
| Optional OVITO post-run rendering | `ovito` (see `requirements-visualization.txt`) | none; needs a display/GPU |
| Web UI styling | Tailwind CSS loaded from its CDN | the page layout needs internet access; the app still works without it, unstyled |

Script requests for supported liquids **always** use the deterministic, validated templates, never an LLM. An LLM is only used for questions and for systems the templates do not cover, and any script it writes is labelled **"Unverified script"** in the answer.

**Core capabilities**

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
8. **WebGL2 trajectory player** (`trajectory-viewer.js`): instanced rendering, play/pause/scrub, orbit/pan/zoom, coloring by element, per-atom kinetic energy or von Mises stress; the 3D viewer tab also opens dump files from disk.
9. **Synthetic-data labelling**: without a LAMMPS binary, a built-in engine produces an illustrative trajectory so the viewer can be demonstrated. Its log file starts with `# SYNTHETIC DATA … NOT by LAMMPS`, and the UI shows a persistent banner. These numbers are not simulation results.
10. **Optional OVITO rendering**: final-frame image and coordination histogram when `ovito` is installed and a display is available; skipped gracefully otherwise.
11. **Error diagnostics** for common LAMMPS failures (lost atoms, PPPM out-of-range, illegal fix/pair_style, missing files, NaN coordinates, a style from a package missing from the binary, bond atoms missing, atoms outside the data-file box).
12. **Pluggable Shah adapter** (`app/adapters/shah_adapter.py`) wrapping the diffusion module.

**Intentional design boundaries**
- No tensile/deformation or other solid-mechanics workflows.
- No quench/cooling-rate protocols yet (such requests are answered with a liquid equilibration at the final temperature, and the answer says so).
- The viewer does not draw bonds or clipping planes.

The box and atom-count rules for generated scripts are in [`docs/generated_scripts_guide.md`](docs/generated_scripts_guide.md).

</details>

<details>
<summary><b>Architecture</b></summary>

<br>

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

**Repository layout**

```text
Lammps-AI/
├── app/                 # the assistant: chatbot, generation, lammps (runner, parsers), ui, desktop
├── api/                 # Vercel entry point for the assistant UI
├── lean/                # Lean 4 + Mathlib proofs of the app's maths
├── scripts/             # LAMMPS detection, grader checks, dump parsing, desktop install
├── workflows/           # input generator for batch studies
├── packaging/           # Windows installer and Linux RPM
├── website/             # the product website (gamma-lammps.vercel.app)
├── docs/                # pipeline, user guides, diagnostics, grader notes
└── tests/               # 387 tests, run in CI on Python 3.9 and 3.12
```

</details>

<details>
<summary><b>Running, testing and configuration</b></summary>

<br>

- **Python** 3.9+ (standard library only for the core).
- **LAMMPS** (optional for execution): `lmp`, `lmp_serial`, `lmp_mpi`, a WSL2 Ubuntu install, or a path in `LAMMPS_EXECUTABLE`. SPC/E water needs the **MOLECULE**, **RIGID** and **KSPACE** packages; without KSPACE the generator falls back to truncated Coulomb and says so. Metal potentials are found via `LAMMPS_POTENTIALS` or the standard install locations.
- **Optional**: `pip install -r requirements.txt` (.env support), `pip install -r requirements-gemini.txt` (Gemini), `pip install -r requirements-visualization.txt` (OVITO).

Configuration lives in `.env` (see `.env.example`). `.env` is git- and Vercel-ignored; never commit it.

**Linux / macOS / WSL**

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

**Windows (PowerShell)**

```powershell
python scripts\check_lammps.py
python -m unittest discover -s tests -p "test_*.py" -v
python run.py
```

Then open `http://127.0.0.1:8000`. When LAMMPS is installed, `tests/test_review_regressions.py` also runs every template in it and checks the physics (SPC/E energy and density, aluminium actually melting, Green-Kubo output); those tests are skipped otherwise.

Run files (downloads, zip, XYZ / extended XYZ export) and *Open dump* work for generated scripts as well as for the active-liquid mode.

</details>

<details>
<summary><b>Active-liquid mode (the reference model)</b></summary>

<br>

**What it does.** The Runner tab has a mode switch: *Generated script* and *Reference model*. This mode
runs the reference 2D active-liquid script (`app/assets/active_liquid/in.activeliquid`) on a real LAMMPS
binary. The script is never edited by hand: for each run the app derives `in.activeliquid.app` in the
run's sandbox folder, passes the parameters with `lmp -var`, streams the console, thermo and trajectory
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
back. `dumpfile` and `output` are fixed names (`dump.activeliquid.lammpstrj`, `final.activeliquid.data`).
Unknown keys, non-numbers, NaN, ±inf, booleans and out-of-range values are rejected per field.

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

**Reference assets.** `app/assets/active_liquid/` holds the reference files exactly as received:

| File | What it is |
|---|---|
| `in.activeliquid` | LAMMPS input: 2D, `units lj`, `atom_style hybrid dipole sphere`, WCA discs, `fix nve/sphere disc` + `fix langevin 0.0 0.0 ${damp}` + `fix propel/self dipole ${a_force}` |
| `in.activeliquid.long` | The earlier reference script: dt 0.001, 50 000 + 500 000 steps |
| `mips.ss.1000.2026` | Data file: 1000 discs, one type, box 0–48.3537 in x and y |
| `input.file` | Data file: 80 000 discs |
| `xlog.dt`, `xl2` | Log-spaced integer lists the script opens with `variable … file` (not otherwise used, but they must exist in the run folder) |

These files are used **unmodified**. `MANIFEST.json` records each file's SHA-256 and size, and
`tests/test_active_liquid_assets.py` fails if any of them changes. The app never writes into this
folder: for every run it derives a run copy inside that run's own sandbox folder.

</details>

<details>
<summary><b>Security</b></summary>

<br>

The server binds to `127.0.0.1` by default and is meant for local, single-user use.

- **Host and Origin checks**: requests whose `Host` or `Origin` is not this server are rejected (blocks cross-site requests and DNS rebinding). CORS headers are only sent back to the server's own origin.
- **Session token**: a random token is minted at startup and injected into `index.html`; every POST (chat, run, API-key, workspace, preset) and the SSE stream require it.
- **Run IDs**: validated against `^[A-Za-z0-9_-]{1,64}$` and confirmed to resolve inside `simulations/` (checked in both the server and the runner).
- **Script sandbox**: `shell`, `python`, `system` and `quit` are blocked, and any file path that is absolute or contains `..` (e.g. in `print … file`, `dump`, `write_data`) is rejected, so scripts can only write inside their run folder.
- **Human confirmation**: the UI shows the script and validation result before running; the Run button is disabled when validation fails.
- **Timeout**: runs are killed, together with any child processes, after `LAMMPS_EXECUTION_TIMEOUT` seconds.
- **Cloud use is opt-in**: nothing leaves the machine unless a Gemini API key is configured, and then only questions routed to Gemini (never script generation for supported liquids).

</details>

<details>
<summary><b>Desktop apps (Windows and Linux)</b></summary>

<br>

**Windows.** The installer and the portable zip from the [releases](https://github.com/saihardhikreddy/Lammps-AI/releases/latest)
open the app in a native window (Edge WebView2); without WebView2 it opens in the default browser.

**Linux, browser app window.** `packaging/rpm/liquidlammps.sh` (installed as `liquidlammps` by the RPM)
serves the UI on a private `127.0.0.1` port and opens it as an app window of a Chromium-family browser
(Helium, Chrome, Chromium, Brave or Edge; `LIQUIDLAMMPS_BROWSER` picks one): its own window with no tabs
or address bar, closed together with the app. `--native` uses the GTK window below, `--browser` a
normal browser tab, `--server` the server only.

**Linux, native GTK window.** The assistant also runs in a GTK 4 + WebKitGTK window with exactly the
same interface: the same `app/ui/static` pages, served by the same request handler on a private port
(session token and Origin checks unchanged). Links to outside sites open in your default browser; file
pickers are the native GTK dialogs.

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
installs it. WebKit's sandbox stays on. With the NVIDIA driver loaded, WebKitGTK's GPU code can crash,
which is why the launcher prefers the browser app window.

Set `LAMMPS_POTENTIALS` before running the install script if your metal potentials live outside the
standard folders; it is written into the launcher. `./run_desktop.py --inspect` enables the
WebKit inspector, and `--screenshot DIR` saves every tab as a PNG and quits.

</details>

## Roadmap

- [x] Local LAMMPS research assistant: script generation, validation, sandboxed runner, live streaming
- [x] 2D active-matter reference model with parameter sweeps and starting states
- [x] 3D/2D trajectory viewer that opens any LAMMPS dump file
- [x] Lean 4 proofs of the app's formulas, checked in CI
- [x] Windows installer and Linux RPM
- [ ] Parsing LAMMPS dumps into ASE / graph datasets for machine-learning potentials
- [ ] Benchmark: EAM against a machine-learned potential for liquid copper (g(r), diffusion, viscosity)
- [ ] Quench and cooling-rate protocols

## License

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
