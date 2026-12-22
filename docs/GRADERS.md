# LAMMPS Research Assistant: guide for graders

This package is the full app. Nothing is locked or limited. This page gets it running in about
ten minutes and walks through what to look at. `VERSION.txt` gives the commit it was built from.

## 1. Install

**Python 3.9 or newer.** The core uses only the standard library; no `pip install` is needed.

**LAMMPS with the DIPOLE and BROWNIAN packages** (for the active-liquid model). The conda-forge
build has both and was used for development (LAMMPS 22 Jul 2025):

```bash
conda create -p ~/.local/lammps-env -c conda-forge lammps     # micromamba works the same way
mkdir -p ~/.local/bin && ln -s ~/.local/lammps-env/bin/lmp ~/.local/bin/lmp
```

If your `lmp` is elsewhere, run `export LAMMPS_EXECUTABLE=/path/to/lmp` before starting the app.

**Optional:** `pip install -r requirements-visualization.txt` adds OVITO images after each run;
the desktop app needs `sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0`.

## 2. Check the install (15 seconds)

```bash
./run.sh grader-check
```

It finds LAMMPS and its packages, generates a 200-disc starting state with every disc pointing
along +y, runs it for 4000 steps in LAMMPS, checks that the discs move at the expected speed
v0 = a_force × damp = 1 along +y, and exports the trajectory to extended XYZ. Then it builds a
Lennard-Jones script from the words "Lennard-Jones fluid at T* = 1.2 in a 10 x 10 x 15 sigma box"
(1296 atoms, 6 × 6 × 9 lattice cells) and runs it. Every line should say PASS. It takes about
15 seconds and leaves no files behind.

The test suite (about 40 s; tests that need LAMMPS are skipped without it):

```bash
./run.sh test
```

## 3. Start the app

```bash
./run.sh                 # then open http://127.0.0.1:8000
./run_desktop.py         # or the native window (Linux, GTK 4)
```

The server listens on 127.0.0.1 only.

## 4. Suggested walkthrough

Steps 1–6 are in the **Runner** tab, **Active liquid** mode; step 7 is the **Generated script**
mode. User guides: `docs/active_liquid_user_guide.md` and `docs/generated_scripts_guide.md`.

1. **Starting state from words.** Open *Starting state*, type
   `2000 discs at packing fraction 0.3, all pointing right, seed 7` and click **Interpret**. The app
   lists what it understood (N = 2000, φ = 0.3, headings at 0°, seed 7) and what it defaulted
   (random positions). The fields fill in and the preview shows the box (72.36 × 72.36 σ). Click
   **Generate data file**; the new file becomes the Data file, with its N, box and φ shown under it.
2. **Run it.** Set *Equilibration steps* to 20 000 and *Production steps* to 20 000, *Dump interval*
   to 500. The estimate box shows 40 frames, the dump size and about 9 s of run time. Click **Run in LAMMPS** and
   watch the stages, the live thermo plot and the 2D viewer. Colour by *Heading angle*: with aligned
   headings every disc has the same colour and the whole system drifts to the right.
3. **Compare with random headings.** Generate `2000 discs at packing fraction 0.6 on a lattice` (random
   headings by default) and run it the same way (about 15 s). Colour by *Speed |v|*: the discs push
   against each other, and the mean speed falls far below v0 = 1 (0.26 at the end of our test run).
4. **Export.** After a run, *Run files* lists every output file. Download the zip, the plain `.xyz`
   or the `.extxyz` (box, periodicity, velocities and headings; opens in OVITO and ASE).
5. **Open a dump.** Click **Open dump** in the trajectory viewer and choose the
   `dump.activeliquid.lammpstrj` you downloaded. It plays back without running LAMMPS.
6. **Reference run.** Choose `mips.ss.1000.2026` and click **Demo values** for the full-length
   reference run (600 000 steps, about a minute).

7. **Generated scripts (the original mode).** Switch the Runner to **Generated script** and open
   *Build a liquid script*. Type `molten copper at 1500 K in a 30 x 30 x 60 A box, diffusion` and
   click **Interpret**: the summary shows 4352 atoms in a 28.92 × 28.92 × 61.46 Å box (8 × 8 × 17
   cells), NVE production for diffusion, and how the box was rounded. Or type
   `Lennard-Jones fluid at T* = 1.2 in a 10 x 10 x 15 sigma box` and click **Run in LAMMPS** (a few
   seconds). The same *Run files* box, XYZ export and **Open dump** (3D viewer) work here. The chatbot
   accepts the same phrases.

## 5. What to expect, and known limits

- Every script the app runs is the reference `in.activeliquid` plus marked output-control edits; the
  read-only *Derived script* panel highlights them. Each run folder holds a `params.json` with the
  exact command line and checksums.
- In the reference model the headings never change (nothing turns the discs). The optional
  *Rotational noise* switch changes that and is off by default.
- The word interpreter is rule-based. It reads numbers and a fixed list of key words, reports
  anything it did not use, and never guesses a number from words like *dense*.
- Random positions are limited to φ ≤ 0.5 (random packing jams near 0.55 in 2D); use lattice
  positions up to φ = 0.85.
- The trajectory viewer needs WebGL2. Without it, runs, plots and downloads still work.
- In generated scripts the liquid density is part of each model, so the number of atoms and the box
  cannot both be chosen; a given box wins and the summary says the atom count was not used.
- Run time grows about linearly with N: roughly 1.1×10⁻⁴ s per step per 1000 discs on one core.

## 6. Where to look in the code

| Feature | Code | Tests |
|---|---|---|
| Starting states and the word interpreter | `app/lammps/active_liquid_config.py` | `tests/test_active_liquid_config.py` |
| Parameters and validation | `app/lammps/active_liquid_params.py` | `tests/test_active_liquid_params.py` |
| Derived script | `app/lammps/active_liquid_script.py` | `tests/test_active_liquid_script.py` |
| Downloads, zip and XYZ export | `app/lammps/run_files.py` | `tests/test_run_files.py` |
| HTTP endpoints | `app/ui/server.py` | `tests/test_active_liquid_server.py`, `tests/test_run_files.py` |
| Generated scripts: box sizes, words, form | `app/generation/generator.py`, `intent.py`, `builder.py` | `tests/test_script_builder.py` |
| Runner UI | `app/ui/static/active-liquid-runner.js`, `script-builder.js`, `run-files.js` | |
