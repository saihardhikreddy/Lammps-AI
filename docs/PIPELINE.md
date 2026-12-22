# The pipeline, end to end

This note follows one request from the sentence a user types to the files they take away. Every
stage names the module that does it, so each claim can be checked in the code.

```text
 request ──► intent ──► script ──► validation ──► LAMMPS run ──► stream ──► analysis ──► viewer / export
 (chat,      (intent.py) (templates  (validator.py)  (runner.py)    (SSE)     (diffusion, viscosity,   (player, files,
  Studio,                 / builder)                                           thermo, active-liquid)   zip / XYZ)
  Runner)
```

There are two ways in: **generated scripts** for equilibrium liquids (stages 1–8) and the
**active-matter model**, a fixed reference script whose parameters and starting state the user sets
(section 9). Both end in the same runner, stream, viewer and exports.

---

## 1. The request

Three places start a run:

| Where | What the user gives | Sent to |
|---|---|---|
| Assistant (chat) | A sentence: "liquid copper at 1500 K, 500 atoms, NVT" | `POST /api/chat` |
| Studio → Builder | Sliders and fields: system, temperatures, timestep, steps, ensemble, box | `/api/generate/build` |
| Runner → Build a script | The same fields as a form, or a sentence parsed into them | `/api/generate/parse`, `/api/generate/build` |

All requests go to the local server (`app/ui/server.py`, Python standard library only). It checks
the Host and Origin headers, and every POST must carry the per-session token written into the page,
so another website cannot drive the app.

## 2. Intent: what is being asked

`app/chatbot/router.py` decides what kind of message it is, in this order:

1. **Greeting or a question about the app**: answered from fixed replies (`conversational_ai.py`).
2. **An error log** (`ERROR:`, `Lost atoms`, `Illegal ...`): sent to the error analyzer (stage 4).
3. **A pasted LAMMPS script**: validated and, if needed, repaired (stage 4).
4. **A simulation request**: `app/generation/intent.py` extracts the system, temperature, atom
   count or box, ensemble and the property wanted. Only explicit values count; anything not given is
   filled from defaults and listed back to the user as an *assumption*.
5. **Anything else**: answered from the LAMMPS manual index (`app/knowledge/retriever.py`), with
   citations, and by Gemini only if the user has set a key.

Requests the templates do not cover (for example tensile tests) are refused with a reason rather
than answered with an unvalidated script.

## 3. Script: from parameters to LAMMPS input

`app/generation/generator.py` and `templates.py` write the script. The model is not asked to write
LAMMPS input; the templates are, so the same request always gives the same script.

- **Systems**: Lennard-Jones (reduced units), argon, SPC/E water (rigid, SHAKE, PPPM), and the
  metals aluminium, copper, nickel and iron (EAM potentials, melted above T<sub>m</sub> and brought to
  the target temperature).
- **Ensembles**: NVE, NVT, NPT, Langevin.
- **Size**: an atom count, or a box Lx × Ly × Lz from which the count follows at liquid density.
- **What it measures** (`builder.py`):
  - equilibrium liquid;
  - self-diffusion from the mean-squared displacement;
  - shear viscosity by Green-Kubo;
  - structure g(r).
  The analysis commands come from `app/lammps/diffusion.py` and `viscosity.py`.

## 4. Validation and diagnosis

Before anything runs, `app/lammps/validator.py` checks the script statically. These are errors:
- no `units` line;
- no box, or a box with no atoms;
- a `pair_style` with no `pair_coeff`;
- `kspace_style` with no charges, or SHAKE with no bonds;
- a file path that leaves the run folder.

These are warnings:
- no time integration fix;
- no `run` line;
- no starting velocities;
- a timestep high for the units (over 3 fs in metal, 2.5 fs in real, 0.005 τ in LJ);
- transport properties sampled while a thermostat is on.

The runner also refuses `shell`, `python`, `system` and `quit` outright.

For a crash, `app/lammps/error_analyzer.py` matches the log against known LAMMPS failures:
- lost atoms;
- out-of-range atoms in PPPM;
- an illegal `pair_style` or `fix`;
- a file that cannot be opened;
- NaN coordinates.

It explains the cause and proposes a patched script. The Studio's Doctor and the Home page's script
doctor (`/api/validate`) use the same checks.

## 5. The LAMMPS run

`app/lammps/runner.py` runs the script in its own folder under `simulations/runs/<run_id>/`:

- **Finding LAMMPS** (`detector.py`):
  - `LAMMPS_EXECUTABLE` if set;
  - otherwise `lmp` on the PATH;
  - on Windows, `lmp` inside WSL.
  It also records the version and the installed packages.
- **WSL**: the script runs through `wsl.exe`. The potentials folder is passed explicitly, because
  environment variables do not cross into WSL.
- **CPU or GPU** (`accel.py`): GPU (KOKKOS) only when every per-step style has a GPU version and the
  system is large enough; otherwise CPU, with the reason shown.
- **Limits**: a timeout (default 900 s, `LAMMPS_EXECUTION_TIMEOUT`), and Cancel kills the whole
  process tree.
- **No LAMMPS at all**: a small built-in engine produces a preview. It is labelled *synthetic*
  everywhere it appears and is never presented as a LAMMPS result.

## 6. The stream

While LAMMPS runs, `GET /api/run/stream` sends Server-Sent Events to the page:
- console lines;
- thermo rows as they are printed;
- trajectory frames as the dump file grows;
- a final `done` event with the status, engine and run time.

The Runner shows the console, plots temperature, energy, pressure and density live, and plays the
frames in the 3D player while the run is still going.

## 7. Analysis

After the run:

- **Thermo**: `app/lammps/parser.py` reads `log.lammps` into columns. The results table gives each
  quantity's initial, final, minimum, maximum, mean and standard deviation.
- **Diffusion**: `diffusion.py` fits the Einstein relation to the mean-squared displacement.
- **Viscosity**: `viscosity.py` integrates the stress autocorrelation (Green-Kubo). LAMMPS itself
  computes it in the run and prints it as `v_eta`.
- **Trajectory**: `trajectory_parser.py` reads the dump frames, in 2D or 3D, with velocities,
  dipoles and per-atom stress when present.
- **Images** (optional): OVITO renders a picture of the final frame if it is installed
  (`ovito_renderer.py`).

## 8. Viewer and export

- **3D player** (`trajectory-viewer.js`, WebGL2, instanced spheres). It has play, scrub, speed,
  orbit and zoom. It colours atoms by element, by kinetic energy, or by von Mises stress when the
  dump has it. 2D runs use a top-down player (`trajectory-viewer-2d.js`).
- **Open dump**: any LAMMPS dump file can be loaded into the player, not only the app's own runs.
- **Files of a run** (`app/lammps/run_files.py`, `/api/run/files`):
  - the input script, `log.lammps`, the dump and the render, each downloadable;
  - the whole folder as a zip;
  - the trajectory as XYZ or extended XYZ.
- **Player exports**: PNG of the current frame and an animated GIF.

## 9. The active-matter model

The second path runs the reference active-matter model, and it is the Runner's default mode: 2D
self-propelled discs, with atom_style hybrid dipole sphere and the BROWNIAN and DIPOLE packages. The
reference files sit unmodified in `app/assets/active_liquid/` (`MANIFEST.json` records their hashes):

| File | What it is |
|---|---|
| `in.activeliquid` | Reference script A (the default): timestep 0.005, 500 000 + 100 000 steps |
| `in.activeliquid.long` | Reference script B, the earlier version: timestep 0.001, 50 000 + 500 000 steps |
| `mips.ss.1000.2026` | Starting state, 1000 discs, φ ≈ 0.34 (the default) |
| `input.file` | Starting state, 80 000 discs, φ ≈ 0.34 |
| `xl2`, `xlog.dt` | Helper lists the scripts read with `variable ... file` |

Each run works on copies in its own folder. The copy of the script (`in.activeliquid.app`) differs only
in marked lines:
- run lengths and output intervals as `${...}` variables, whose defaults are the script's own values;
- optional rotational noise, or a different timestep, when the user asks for them;
- for script B, the `reset_timestep 0` after the minimization is commented out, as script A already
  has it, because current LAMMPS refuses it while `fix ave/atom` is defined.

The copy of the data file has z = 0 (LAMMPS rejects non-zero z in 2D) and no `Pair Coeffs` section
(the script sets `pair_coeff` itself).

**Parameters** (`active_liquid_params.py`):
- which reference script; choosing one fills in its step counts and intervals;
- the propulsion force `a_force` and damping `damp`;
- equilibration and production steps, dump and thermo intervals;
- the timestep (empty: the script's own);
- the data file.

All of them are checked against a schema. Before the run, the user sees estimates: swim speed,
displacement per step, packing fraction and run time.

**Starting state.** Three ways to supply it:
- **Generate one** (`active_liquid_config.py`). Set N, the box or the packing fraction, random or
  lattice positions, random or aligned headings, and a seed. These can also come from a sentence
  ("2000 discs at packing fraction 0.4, all pointing up, seed 7"). The same values always give the
  same file.
- **Upload your own**. A LAMMPS data file in the same format is checked first:
  - one atom type;
  - every disc inside the box;
  - an in-plane dipole for each disc (its swimming direction);
  - N matching the Atoms section (up to 100 000 discs);
  - only Atoms, Velocities, Masses and Pair Coeffs sections.
  Close overlaps are flagged as warnings. The file is stored as `simulations/configs/user_<name>.data`
  and becomes a Data file choice.
- **A reference file**: `mips.ss.1000.2026` (1000 discs) or `input.file` (80 000 discs).

**Run.** The script is written with the chosen values, run like any other (stages 5–6), and
streamed into the 2D player.

**Analysis** (`active_liquid_analysis.py`):
- swim speed;
- mean-squared displacement;
- hexatic order;
- how far headings turned.

**Sweeps** (`sweep.py`) run a grid of `a_force` × `damp` in parallel. The results go in a table and
a CSV.

## 10. Where things are kept

| What | Where |
|---|---|
| Runs (script, log, dump, render, params) | `simulations/runs/<run_id>/` |
| Generated and uploaded starting states | `simulations/configs/` |
| Conversations | `memory.db`, a local SQLite file in the app's data folder (never sent anywhere) |
| Gemini key (optional) | `.env`, ignored by git and never sent to the page |
| Reference assets (the active-matter script and data file) | `app/assets/active_liquid/` |

Paths are relative to the app's data folder: the project folder when run from source, and
`%LOCALAPPDATA%\LiquidLAMMPS` for the installed Windows app.

Nothing leaves the machine unless the user sets a Gemini key and asks a question outside the
templates. Script generation, validation, runs and analysis are all local.
