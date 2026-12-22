/-
The active-matter reference model: self-propulsion speed, the per-step displacement check, and the
optional rotational noise. Python: app/lammps/active_liquid_params.py (`estimates`, `rot_temp`,
`validate`). Reference script: app/assets/active_liquid/in.activeliquid
(`fix langevin 0.0 0.0 ${damp}`, `fix propel/self dipole ${a_force}`).
-/
import Mathlib

namespace GammaLammps.ActiveMatter

/-! ### Constants of the Python code (checked against it by tests/test_lean_constants.py) -/

/-- `MAX_STEP_DISPLACEMENT` (σ per step). -/
def maxStepDisplacement : ℝ := 0.1
/-- `ROT_FRICTION_FACTOR`. -/
def rotFrictionFactor : ℝ := 3
/-- `MASS` (`set group all mass 1.0`). -/
def mass : ℝ := 1.0
/-- `DIAMETER` (`set group all diameter 1.0`). -/
def diameter : ℝ := 1.0

/-! ### Self-propulsion speed

A disc of mass `m` is pushed by a constant force `F` (`fix propel/self`) and slowed by the Langevin
drag `-(m / damp) v` (`fix langevin` at temperature 0, i.e. drag only). The app reports
`v0 = a_force × damp / m`. -/

/-- The app's steady self-propulsion speed. -/
noncomputable def v0 (F damp m : ℝ) : ℝ := F * damp / m

/-- Acceleration of a disc moving at speed `v`: push minus drag. -/
noncomputable def accel (F damp m v : ℝ) : ℝ := F / m - v / damp

/-- At `v0` the push and the drag cancel: `v0` is a steady speed. -/
theorem v0_is_steady (F damp m : ℝ) (hm : m ≠ 0) (hd : damp ≠ 0) :
    accel F damp m (v0 F damp m) = 0 := by
  unfold accel v0
  field_simp
  ring

/-- ... and it is the only one. -/
theorem steady_speed_unique (F damp m v : ℝ) (hm : m ≠ 0) (hd : damp ≠ 0)
    (h : accel F damp m v = 0) : v = v0 F damp m := by
  unfold accel at h
  unfold v0
  field_simp at h ⊢
  linarith

/-- The velocity from rest, `v(t) = v0 (1 - exp(-t / damp))`, solves the equation of motion
`v' = F / m - v / damp`: a disc started at rest approaches `v0`. -/
theorem velocity_solves_equation (F damp m : ℝ) (hd : damp ≠ 0) (t : ℝ) :
    HasDerivAt (fun s => v0 F damp m * (1 - Real.exp (-s / damp)))
      (accel F damp m (v0 F damp m * (1 - Real.exp (-t / damp)))) t := by
  have hlin : HasDerivAt (fun s : ℝ => -s / damp) (-1 / damp) t := by
    simpa using ((hasDerivAt_id t).neg.div_const damp)
  have hexp := hlin.exp
  have h := ((hasDerivAt_const t (1 : ℝ)).sub hexp).const_mul (v0 F damp m)
  convert h using 1
  unfold accel v0
  field_simp
  ring

/-- The velocity from rest starts at 0 and never exceeds `v0` (for a forward push). -/
theorem velocity_below_v0 (F damp m t : ℝ) (hF : 0 ≤ F) (hd : 0 < damp) (hm : 0 < m) (ht : 0 ≤ t) :
    0 ≤ v0 F damp m * (1 - Real.exp (-t / damp)) ∧
      v0 F damp m * (1 - Real.exp (-t / damp)) ≤ v0 F damp m := by
  have hv : 0 ≤ v0 F damp m := by unfold v0; positivity
  have he : Real.exp (-t / damp) ≤ 1 := by
    rw [Real.exp_le_one_iff]
    exact div_nonpos_of_nonpos_of_nonneg (neg_nonpos.mpr ht) hd.le
  have he0 : 0 < Real.exp (-t / damp) := Real.exp_pos _
  constructor
  · exact mul_nonneg hv (by linarith)
  · nlinarith

/-! ### The per-step displacement check

`validate` rejects a combination when `v0 × dt > MAX_STEP_DISPLACEMENT`. Discs then move at most
0.1 σ per step at the steady speed (and less while they speed up). -/

/-- If the check passes, a disc moving at any speed up to `v0` moves at most 0.1 σ per step. -/
theorem step_displacement_bounded (F damp m dt v : ℝ) (hdt : 0 ≤ dt)
    (hcheck : v0 F damp m * dt ≤ maxStepDisplacement) (hv : v ≤ v0 F damp m) :
    v * dt ≤ maxStepDisplacement :=
  le_trans (mul_le_mul_of_nonneg_right hv hdt) hcheck

/-- With the reference values (`a_force = 1`, `damp = 1`, `m = 1`, `dt = 0.005`) the check passes
with room to spare: 0.005 σ per step. -/
theorem reference_values_pass : v0 1 1 mass * 0.005 ≤ maxStepDisplacement := by
  unfold v0 mass maxStepDisplacement
  norm_num

/-! ### Optional rotational noise

LAMMPS `fix langevin ... omega yes` applies the rotational drag `γ_r = (10/3) · 0.4 · m r² / damp`
to a sphere of radius `r`. The app takes the rotational diffusion `D_r` and passes the temperature
`rot_temp = D_r m d² / (ROT_FRICTION_FACTOR · damp)`. -/

/-- LAMMPS's rotational drag for a disc of diameter `d`. -/
noncomputable def rotDrag (m d damp : ℝ) : ℝ := (10 / 3) * (2 / 5) * m * (d / 2) ^ 2 / damp

/-- The app's `rot_temp`. -/
noncomputable def rotTemp (dR m d damp : ℝ) : ℝ := dR * m * d ^ 2 / (rotFrictionFactor * damp)

/-- LAMMPS's drag equals `m d² / (3 damp)`: this is where `ROT_FRICTION_FACTOR = 3` comes from. -/
theorem rotDrag_eq (m d damp : ℝ) (hd : damp ≠ 0) :
    rotDrag m d damp = m * d ^ 2 / (rotFrictionFactor * damp) := by
  unfold rotDrag rotFrictionFactor
  field_simp
  ring

/-- Einstein: the temperature the app passes gives back exactly the requested `D_r = T / γ_r`. -/
theorem rotTemp_gives_requested_Dr (dR m d damp : ℝ) (hm : m ≠ 0) (hdi : d ≠ 0) (hd : damp ≠ 0) :
    rotTemp dR m d damp / rotDrag m d damp = dR := by
  rw [rotDrag_eq m d damp hd]
  unfold rotTemp rotFrictionFactor
  field_simp

/-- The side effect the app reports: the same temperature adds translational noise
`D_t = T · damp / m = D_r d² / 3`. -/
theorem translational_side_effect (dR m d damp : ℝ) (hm : m ≠ 0) (hd : damp ≠ 0) :
    rotTemp dR m d damp * damp / m = dR * d ^ 2 / 3 := by
  unfold rotTemp rotFrictionFactor
  field_simp
  ring

end GammaLammps.ActiveMatter
