# Active liquid (reference model): run diagnostics

Report only. Nothing in the reference script or its dynamics was changed to obtain these numbers.
The values `a_force = 1.0` and `damp = 1.0` are **development test values**, not confirmed defaults.

Environment: LAMMPS 22 Jul 2025 (Update 6, serial, DIPOLE + BROWNIAN installed), Linux, 2026-10-24.

## Commands

Runs were started through the app's HTTP API (`POST /api/active-liquid/run`), exactly as the Runner
page does, and the SSE stream was recorded. The analysis is
[`scripts/active_liquid_diagnostics.py`](../scripts/active_liquid_diagnostics.py) (standard library only):

```bash
python scripts/active_liquid_diagnostics.py simulations/runs/<run_id>
```

| Run | Parameters | LAMMPS arguments (from `params.json`) |
|---|---|---|
| Dev | a_force 1.0, damp 1.0, nequil 20 000, nprod 5 000, dump_every 100, thermo_every 100 | `lmp -in in.activeliquid.app -var input mips.ss.1000.2026.z0 -var a_force 1.0 -var damp 1.0 -var nequil 20000 -var nprod 5000 -var dump_every 100 -var thermo_every 100 -var dumpfile dump.activeliquid.lammpstrj -var output final.activeliquid.data -log log.lammps` |
| Original length | a_force 1.0, damp 1.0, nequil 500 000, nprod 100 000, dump_every 1000, thermo_every 100 | same, with `-var nequil 500000 -var nprod 100000 -var dump_every 1000` |

## 1. Heading dynamics: the headings are frozen

Angle between each disc's `(mux, muy)` in two snapshots, over all 1000 discs:

| Run | Compared | Max change | Mean change |
|---|---|---|---|
| Dev (step 20 100 → 25 000, 50 frames) | first vs last dump frame | **0.0°** | **0.0°** |
| Dev | initial data file vs last dump frame | 3.9 × 10⁻⁵° | 1.2 × 10⁻⁵° |
| Original length (step 501 000 → 600 000, 100 frames) | first vs last dump frame | **0.0°** | **0.0°** |
| Original length | initial data file vs last dump frame (600 037 steps, t ≈ 3000 τ) | 3.9 × 10⁻⁵° | 1.2 × 10⁻⁵° |

The residual 10⁻⁵° against the data file is print-precision rounding (the data file and the dump
write the same vector with different digit counts). **No disc's heading changes during the run.**

Why, from the script:

- `fix 2 all nve/sphere disc` is used **without** `update dipole`, so even a rotating disc would not
  carry its dipole vector with it.
- Nothing applies a torque: the pair style is `lj/cut` (WCA), with no dipolar interaction.
- `fix 1 all langevin 0.0 0.0 ${damp} 234567` runs at T = 0, which means no noise, and has no `angmom`
  keyword, so it gives no rotational noise or drag either.

So each disc is pushed along a fixed direction for the whole run. As asked, this has **not** been
changed. Whether that is intended is an open modelling question. Typical ways to add
reorientation are `update dipole` together with rotational noise (for example `fix langevin ...
angmom` at T > 0, or `fix brownian/sphere`). Any of these changes the dynamics, so none is applied.

## 2. Speed check

The expected steady speed of a free disc is v0 = a_force × damp / m = 1.0 × 1.0 / 1 = **1.0 σ/τ**.

| Run | Mean \|v\| (all discs, all production frames) | Median \|v\| | Share of samples with \|v\| > 0.9 v0 |
|---|---|---|---|
| Dev | **0.537** σ/τ | 0.512 | 12.6 % |
| Original length | **0.515** σ/τ | 0.482 | 12.1 % |

The mean speed is about half of v0. Only about 12 % of discs move near v0. The rest are slowed by
collisions in the dense clusters that form (visible in the 2D viewer: slow, closely packed discs
next to fast isolated ones). With frozen headings, discs pushing into a cluster from opposite sides
stay jammed.

## 3. MSD

`compute msd all msd com yes`, last thermo line of each run (reference: positions when the compute
was defined, before minimization):

| Run | Step | t = step × 0.005 | c_msd[4] (MSD total) |
|---|---|---|---|
| Dev | 25 037 | 125.2 τ | **2 223.5 σ²** |
| Original length | 600 037 | 3000.2 τ | **1 024 280.8 σ²** |

The two values scale almost as t² (2223.5 × (3000.2/125.2)² ≈ 1.28 × 10⁶): the motion stays
**ballistic** up to t ≈ 3000 τ. An effective drift speed of √MSD / t ≈ 0.34 σ/τ is consistent with
headings that never decorrelate (with rotational diffusion the MSD would cross over to ∝ t).

## 4. Two output columns that do not measure what their names suggest

Found while building parameter sweeps (dev run above, last frame). Report only: the script is unchanged.

**Hexatic order `f_f5[1]`, `f_f5[2]` is zero for every disc in every frame.** `compute ord all
hexorder/atom` uses its default cutoff, the force cutoff of the single `pair_coeff` (1.1224 σ), and
its default `nnn 6`, which sets q6 = 0 unless a disc has 6 neighbours inside that cutoff. Counting
neighbours in the last frame with periodic images:

| Cutoff | Max neighbours of any disc | Discs with ≥ 6 neighbours |
|---|---|---|
| 1.1224 σ (what the compute uses) | 5 | **0** |
| 1.5 σ | 7 | 93 |

A cutoff between the first and second neighbour shells (for example `compute ord all hexorder/atom
cutoff 1.5`, or one taken from the first g(r) minimum, 1.56–1.69 σ here) would give a meaningful
|ψ6|. This is a script change, so it is left as an open choice.

**Per-atom virial `c_lstress[*]` (and the thermo `Press`) are dominated by the self-propulsion
force acting at unwrapped positions.** `compute lstress all stress/atom NULL virial` includes the
virial contribution of `fix propel/self`, −r·F with the *unwrapped* position r. Example, disc 3 in
the last frame: xu = 1088.68, F = a_force·μ = (0.99938, −0.03521):

| Column | Dump value | −xu·Fx, −yu·Fy, −yu·Fx |
|---|---|---|
| c_lstress[1] (xx) | −1088.0 | −1088.0 |
| c_lstress[2] (yy) | −3.497 | −3.497 |
| c_lstress[4] (xy) | 99.24 | 99.24 |

These values grow as discs travel (headings are frozen, so the motion is ballistic) and depend on
where the unwrapped coordinates started. The global pressure in the thermo output rises steadily for
the same reason (215 → 426 over the original-length run). The app's "per-atom virial" colour modes
show these columns as they are. To exclude the fix contribution one could, for example,
switch off the fix's virial (`fix_modify active virial no`, if that fix supports it) or use
`compute stress/atom NULL pair`; again a script change, left as an open choice.

## 5. Optional rotational noise (opt-in; changes the dynamics)

Added after the frozen-heading finding above, as a switch that is **off by default**. With it off,
the script and the results are the ones in sections 1–4. With it on, the derived script gets
`nve/sphere update dipole disc` and `langevin ${rot_temp} ${rot_temp} ${damp} 234567 omega yes`
(details in the README). The app takes a rotational diffusion rate D_r and passes
T = D_r·m·d²/(3·damp).

**Calibration.** The relation D_r = 3·T·damp/(m·d²) comes from LAMMPS's `omega` drag on a sphere,
γ_r = (10/3)·0.4·m·r²/damp = m·d²/(3·damp). It was checked by fitting ⟨cos Δθ(t)⟩ = exp(−D_r t) over
all 1000 discs for t ≥ 5 τ:

| Run | Langevin T | Expected D_r | Measured D_r |
|---|---|---|---|
| Direct `lmp`, damp 1, 40 000 production steps | 0.01 | 0.030 | 0.0299 |
| Direct `lmp`, damp 1, 40 000 production steps | 0.002 | 0.006 | 0.0056 |
| App run (`POST /api/active-liquid/run`), d_r = 0.1 | 0.0333 | 0.100 | **0.1005** |

**App run with rotational noise** (a_force 1.0, damp 1.0, d_r 0.1, nequil 20 000, nprod 20 000,
dump_every 100; 200 frames):

| Quantity | Frozen headings (dev run, section 1–3) | Rotational noise, D_r = 0.1 |
|---|---|---|
| Heading change, first → last frame (mean / max) | 0.0° / 0.0° | 90.9° / 179.9° |
| Mean \|v\| (v0 = 1.0) | 0.537 | 0.578 |
| Share of samples with \|v\| > 0.9 v0 | 12.6 % | 14.5 % |
| c_msd[4] at the end | 2 223.5 σ² at t = 125 τ | 605.6 σ² at t = 200 τ |

With headings that decorrelate (persistence time 1/D_r = 10 τ) the MSD is far below the ballistic
value and crosses over towards diffusive growth. The side effect is a translational noise
D_t = D_r·d²/3 = 0.033 σ²/τ (thermal speed 0.18 σ/τ), small next to the active contribution
v0²/(2 D_r) = 5 σ²/τ. Whether this is the intended model, and with which D_r, is still an open
modelling choice.

## Other observations

- **Data file.** LAMMPS 22 Jul 2025 rejects `mips.ss.1000.2026` in 2D because every disc has z = −0.1
  (`ERROR: Read_data atom z coord is non-zero for 2d simulation`). The app runs a copy with z = 0
  (`mips.ss.1000.2026.z0` in the run folder). All discs share one z and `fix enforce2d` keeps it,
  so this has no effect on the dynamics. The asset itself is unchanged.
- **Timing.** The original length (600 000 steps) took 1 min 07 s of wall time on one core
  (equilibration 56.0 s, production 11.6 s). The minimization converged in 37 steps.
- **Dump size.** At dump_every = 1000 there were 100 frames and 13.2 MB on disk. The UI estimate
  (frames × 1000 × 18 × 12 bytes = 21.6 MB) is about 1.6× high, so it errs on the safe side.
- **Coordination.** OVITO's cutoff from the first g(r) minimum was 1.69 σ (dev) and 1.56 σ (original
  length). Both sit between the contact peak at 2^(1/6) ≈ 1.12 σ and the next hexagonal shell at
  ≈ 1.94 σ, inside the lj search window 1.20–1.85 σ. Area fraction: 1000 · π/4 / 48.3537² = 0.336.
- **Group B.** `group B type 2` is empty (the data file has one atom type), so `c_ke2` is always 0.
