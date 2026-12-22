# Active liquid: user guide

How to set up, run, look at and export an active-liquid simulation in the LAMMPS Research
Assistant. The physics and the exact script edits are described in the README
([Active-liquid mode](../README.md#8-active-liquid-mode)); this guide is about using the app.

## Contents

1. [Before you start](#1-before-you-start)
2. [Open the active-liquid runner](#2-open-the-active-liquid-runner)
3. [Choose a starting state](#3-choose-a-starting-state)
4. [Set the run parameters](#4-set-the-run-parameters)
5. [Run and watch](#5-run-and-watch)
6. [Download and export the results](#6-download-and-export-the-results)
7. [Open an existing dump file](#7-open-an-existing-dump-file)
8. [Parameter sweeps](#8-parameter-sweeps)
9. [Where files are kept](#9-where-files-are-kept)
10. [Troubleshooting](#10-troubleshooting)

## 1. Before you start

You need Python 3.9 or newer and a LAMMPS binary with the **DIPOLE** and **BROWNIAN** packages.
The conda-forge build has both:

```bash
conda create -p ~/.local/lammps-env -c conda-forge lammps     # or: micromamba create ...
mkdir -p ~/.local/bin && ln -s ~/.local/lammps-env/bin/lmp ~/.local/bin/lmp
```

If `lmp` is somewhere else, set `LAMMPS_EXECUTABLE=/path/to/lmp` in `.env` or the environment.
Then check everything at once:

```bash
./run.sh grader-check
```

It finds LAMMPS, makes a small starting state, runs it for 4000 steps and checks the result
(about 10 seconds). Start the app with `./run.sh` and open <http://127.0.0.1:8000>, or use the
desktop app (`./run_desktop.py`).

## 2. Open the active-liquid runner

Go to the **Runner** tab and click **Active liquid** in the mode switch. The navigation bar shows
**LAMMPS ready** when a binary is found. If the panel shows a red box instead, it names what is
missing (no binary, or a binary without DIPOLE or BROWNIAN).

## 3. Choose a starting state

The **Data file** field picks the configuration LAMMPS reads (`read_data`). The line under it shows
its number of discs, box size and packing fraction φ = N·π(d/2)² / (Lx·Ly).

- `mips.ss.1000.2026` is the reference file: 1000 discs in a 48.35 × 48.35 σ box, φ = 0.336.
- Every file you generate is added to the list (names start with `gen_`).

### Generate a new starting state

Open the **Starting state** section above the form. Its fields:

| Field | Meaning | Limits |
|---|---|---|
| Number of discs | N | 2 – 50 000 |
| Packing fraction φ | Sets the box when no box size is given | up to 0.50 (random positions) or 0.85 (lattice) |
| Box length Lx, Ly | Periodic box in σ | 5 – 5000 σ each |
| Positions | `random` (no two discs closer than one diameter) or `lattice` (triangular lattice) | |
| Headings | `random` or `aligned` (every disc points the same way) | |
| Heading angle | Direction for aligned headings: 0° = +x, 90° = +y | −360° to 360° |
| Random seed | Same seed and values give the same file | empty: drawn and recorded |

Give any two of N, box and φ; the third follows. If you give all three and they disagree by more
than 1 %, the form says so. With no box and no φ, the reference φ = 0.336 is used. The preview
under the fields shows the box and φ before anything is written.

Click **Generate data file**. The file is written to `simulations/configs/` with a `.json` record of
the values next to it, and it becomes the chosen Data file.

### Describe it in words

Type a description in **Describe it in words** and click **Interpret**. Examples that work:

- `400 discs at packing fraction 0.4, all pointing right, seed 7`
- `2000 active particles in a 60 by 80 box with random orientations`
- `a hexagonal lattice of 900 swimmers, 70% packing fraction, aligned at 45 degrees`
- `2k discs in a box of side 70, all moving up`

The interpreter is a fixed set of rules, not a language model. It reads:

| You write | It sets |
|---|---|
| a number before *discs, particles, atoms, swimmers, agents, bacteria…*, or `N = 500` | number of discs (`2k` = 2000, `10,000` = 10000) |
| `packing fraction 0.4`, `area fraction 0.4`, `phi = 0.4`, `40% packing` | φ |
| `60 by 80`, `60 x 80`, `Lx = 60`, `box of side 70` | box |
| `lattice`, `hexagonal`, `triangular`, `crystal` / `random positions`, `disordered` | positions |
| `aligned`, `all pointing…`, `polar`, `flocking` / `random orientations`, `isotropic` | headings |
| `right`/`+x`/`east` = 0°, `up`/`+y`/`north` = 90°, `left` = 180°, `down` = 270°, or `45 degrees` | heading angle |
| `seed 7` | seed |

It shows what it understood, what it filled with defaults, and what it could not use. It does not
guess from words like *dense* or *crowded*; give a number. The fields are filled in for you to check;
nothing is written until you click **Generate data file**.

## 4. Set the run parameters

| Field | Default | Notes |
|---|---|---|
| Self-propulsion force `a_force` | 1.0 | |
| Langevin damping time `damp` | 1.0 | Speed of a free disc: v0 = a_force × damp |
| Equilibration steps `nequil` | 500 000 | Not saved to the dump |
| Production steps `nprod` | 100 000 | Saved to the dump |
| Dump interval `dump_every` | 1000 | ~100 frames by default |
| Thermo interval `thermo_every` | 100 | |
| Rotational noise | off | Changes the dynamics; see the README |

The box on the right shows v0, the number of frames, the dump size (for the chosen file's N) and
the expected run time on one core (1.12×10⁻⁴ s per step per 1000 discs, measured; your machine may
differ). Runs that would move a disc more than 0.1 σ per step are refused. **Demo values** fills a
full-length run (about a minute for 1000 discs); **Reset to defaults** undoes your changes.

## 5. Run and watch

Click **Run in LAMMPS**. While it runs you see:

- the stage (Minimize → Equilibration → Production → Done) and a progress bar;
- a live thermo plot (MSD, energies, temperature, pressure);
- the LAMMPS console in the terminal panel;
- the trajectory in the 2D viewer as frames arrive. Drag to pan, scroll to zoom, colour by speed,
  heading, hexatic order and more. **Save PNG** and **Save GIF** export the view.

**Cancel run** stops LAMMPS.

## 6. Download and export the results

When a run finishes, a **Run files** box appears above the run summary. It lists every file in the
run folder with a link to download it:

| File | Contents |
|---|---|
| `dump.activeliquid.lammpstrj` | Trajectory (LAMMPS text dump, 18 columns per disc) |
| `log.lammps` | Full LAMMPS log |
| `final.activeliquid.data` | Final configuration (`write_data`) |
| `params.json` | Values, command line and checksums of the run |
| `in.activeliquid.app` | The script that ran |
| the starting data file | The run copy of the chosen Data file |
| `render.png` | OVITO image of the last frame (only when OVITO is installed) |

The buttons at the top export:

- **All files (.zip)**: the whole run folder.
- **Trajectory .xyz**: plain XYZ, one block per frame (`X x y z`). Opens in VMD, Jmol and most viewers.
- **Trajectory .extxyz**: extended XYZ with the box (`Lattice`, `Origin`), periodic boundaries
  (`pbc`), and per-disc `id`, `lmp_type`, `velo`, `dipole` (the heading) and every other dump column.
  Opens in OVITO and ASE (`ase.io.read(path, index=":")`).

In XYZ files the species is `X` (a placeholder for "no element"); the LAMMPS type is in `lmp_type`.

Files can be downloaded only after the run has finished. The desktop app asks where to save each
file.

## 7. Open an existing dump file

**Open dump** (top right of the trajectory viewer) shows any LAMMPS text dump from your computer
without running LAMMPS. Flat dumps (no z column, or a box thinner than 1 σ in z) open in the 2D
viewer with the same colour modes as a live run; others open in the 3D viewer. Positions come from
`x y z`, else from scaled `xs ys zs`, else from unwrapped `xu yu zu`. An incomplete last frame is
skipped, and at most 5000 frames are loaded. The file is read in the browser; it is not uploaded.

## 8. Parameter sweeps

The **Parameter sweep** section runs a grid of `a_force` × `damp` values in parallel, using all other
values from the form (including the Data file, so a sweep can use a generated starting state). Enter
lists (`0.5, 1, 2`) or ranges (`0.5:2:0.5`). Results appear as a heatmap and a table; **Download CSV**
saves them, and clicking a cell copies its values into the form.

## 9. Where files are kept

| Folder | Contents |
|---|---|
| `app/assets/active_liquid/` | Reference files. Never written to. |
| `simulations/configs/` | Generated starting states (`gen_*.data` + `.json`). Delete files here to remove them from the list. |
| `simulations/runs/<run id>/` | One folder per run |

## 10. Troubleshooting

| Message | What to do |
|---|---|
| *requires a real LAMMPS binary* | Install LAMMPS (section 1) or set `LAMMPS_EXECUTABLE`. |
| *lacks the DIPOLE and BROWNIAN packages* | Use a build with both, such as conda-forge's. |
| *φ = … is above 0.5 for random positions* | Random placement cannot pack that densely; use lattice positions or a bigger box. |
| *placed only … of … discs without overlap* | Same cause; lower φ or use lattice positions. |
| *a triangular lattice … less than one diameter* | The box is too small for N discs; make it bigger. |
| *The run is still going* when downloading | Wait for the run to finish. |
| The viewer stays empty | The browser has no WebGL2. Runs and downloads still work; try another browser or the desktop app. |
