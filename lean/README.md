# Formal proofs of the maths behind γLAMMPS

Lean 4 + Mathlib proofs of the formulas the app uses to build scripts, check parameters and report
results. The app does not use these files at run time; they are checked by `lake build` and in CI
(`.github/workflows/lean.yml`). `tests/test_lean_constants.py` checks that the constants and formula
text here match the Python code, so the proofs stay about the app as it is.

| File | What is proved | Python it models |
|---|---|---|
| `ActiveMatter.lean` | `v0 = a_force·damp/m` is the one steady speed of a Langevin disc with a constant push, and a disc started at rest approaches it; the 0.1 σ/step check bounds the displacement; `ROT_FRICTION_FACTOR = 3` is LAMMPS's rotational drag; `rot_temp` gives back the requested `D_r`, with side effect `D_t = D_r d²/3` | `active_liquid_params.py`: `estimates`, `rot_temp`, `validate` |
| `StartingState.lean` | the square box `√(disc_area/φ)` and the box from `lx` both have the requested packing fraction; `REF_PHI` is 0.3359; `PHI_MAX_LATTICE = 0.85` is below close packing `π/(2√3)` | `active_liquid_config.py`: `resolve` |
| `Diffusion.lean` | the least-squares slope of linear data is its exact slope, so `D_fit = slope(f_fMSDvec)/(6·10·dt)` returns `D` for an Einstein-regime MSD sampled every 10 steps | `templates.py`: MSD block |
| `MetalsArgon.lean` | the liquid target is never below the melting point; `t_hot = max(1.5 Tm, target + 300)` (also after rounding) melts the crystal; `T* = T / 119.8 K` is invertible and 85 K is T* = 0.7095…; `ARGON_TAU_PS = 2.156` is `σ√(m/ε)` for argon | `generator.py`: `liquid_target`, `t_hot`, argon mapping, timestep conversion |
| `SweepsEstimates.lean` | `start:stop:step` gives every value in range and leaves none out; frame counts fit in the production run; the Green-Kubo unit factors | `sweep.py`: `parse_values`; `active_liquid_params.py`: `estimates`; `templates.py`: `_GK_UNITS` |

## Building

```bash
cd lean
lake exe cache get   # Mathlib's prebuilt files (about 6 GB in .lake/, ignored by git)
lake build
```

Needs [elan](https://github.com/leanprover/elan); `lean-toolchain` pins Lean 4.37.1 and `lakefile.toml`
pins Mathlib v4.37.1.
