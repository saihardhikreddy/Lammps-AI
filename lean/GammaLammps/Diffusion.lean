/-
The Einstein self-diffusion coefficient in the generated scripts. Python: app/generation/templates.py:

    fix             fMSDvec all vector 10 c_cMSD[4]
    variable        D_fit equal slope(f_fMSDvec)/(6.0*10*dt)

`fix vector 10` stores the total MSD every 10 steps; LAMMPS's `slope()` is the least-squares slope of
those values against their index. In 3D the Einstein relation reads `MSD(t) = 6 D t` (plus a constant)
at long times. This file proves that the app's formula then returns exactly `D`.
-/
import Mathlib

namespace GammaLammps.Diffusion

open Finset

/-! ### Constants of the Python code (checked against it by tests/test_lean_constants.py) -/

/-- Steps between stored MSD values (`fix fMSDvec all vector 10`). -/
def msdSampleEvery : ℝ := 10
/-- `6.0` in `slope(...)/(6.0*10*dt)`: `2 × dimension` for a 3D system. -/
def einsteinFactor : ℝ := 6

/-! ### Least-squares slope -/

/-- Least-squares slope of the values `y 0, …, y (n-1)` against their index, as LAMMPS's `slope()`. -/
noncomputable def lsSlope (n : ℕ) (y : ℕ → ℝ) : ℝ :=
  ((n : ℝ) * (∑ k ∈ range n, (k : ℝ) * y k) - (∑ k ∈ range n, (k : ℝ)) * (∑ k ∈ range n, y k)) /
    ((n : ℝ) * (∑ k ∈ range n, (k : ℝ) ^ 2) - (∑ k ∈ range n, (k : ℝ)) ^ 2)

theorem sum_id (n : ℕ) : ∑ k ∈ range n, (k : ℝ) = n * (n - 1) / 2 := by
  induction n with
  | zero => simp
  | succ n ih => rw [sum_range_succ, ih]; push_cast; ring

theorem sum_sq (n : ℕ) : ∑ k ∈ range n, (k : ℝ) ^ 2 = n * (n - 1) * (2 * n - 1) / 6 := by
  induction n with
  | zero => simp
  | succ n ih => rw [sum_range_succ, ih]; push_cast; ring

/-- The denominator is `n² (n² - 1) / 12`, positive from two values on. -/
theorem denom_pos (n : ℕ) (hn : 2 ≤ n) :
    0 < (n : ℝ) * (∑ k ∈ range n, (k : ℝ) ^ 2) - (∑ k ∈ range n, (k : ℝ)) ^ 2 := by
  rw [sum_sq, sum_id]
  have h : (2 : ℝ) ≤ n := by exact_mod_cast hn
  nlinarith [sq_nonneg ((n : ℝ)), mul_pos (by linarith : (0 : ℝ) < n) (by linarith : (0 : ℝ) < n)]

/-- For values on a straight line `a + b k`, the least-squares slope is exactly `b`. -/
theorem lsSlope_linear (n : ℕ) (hn : 2 ≤ n) (a b : ℝ) :
    lsSlope n (fun k => a + b * k) = b := by
  have hd := denom_pos n hn
  unfold lsSlope
  rw [div_eq_iff hd.ne']
  have e1 : ∑ k ∈ range n, (k : ℝ) * (a + b * k) =
      a * ∑ k ∈ range n, (k : ℝ) + b * ∑ k ∈ range n, (k : ℝ) ^ 2 := by
    rw [mul_sum, mul_sum, ← sum_add_distrib]; congr 1; ext k; ring
  have e2 : ∑ k ∈ range n, (a + b * (k : ℝ)) = n * a + b * ∑ k ∈ range n, (k : ℝ) := by
    rw [sum_add_distrib, mul_sum]; simp
  rw [e1, e2]
  ring

/-! ### The app's `D_fit` -/

/-- The MSD stored at index `k` (step `10 k`, time `10 k dt`) when `MSD(t) = c + 6 D t`. -/
noncomputable def msdSample (c D dt : ℝ) (k : ℕ) : ℝ := c + einsteinFactor * D * (msdSampleEvery * k * dt)

/-- `D_fit = slope(f_fMSDvec) / (6.0 * 10 * dt)` returns exactly `D` for an Einstein-regime MSD,
whatever its offset, from two stored values on. -/
theorem D_fit_exact (n : ℕ) (hn : 2 ≤ n) (c D dt : ℝ) (hdt : dt ≠ 0) :
    lsSlope n (msdSample c D dt) / (einsteinFactor * msdSampleEvery * dt) = D := by
  have h : msdSample c D dt = fun k : ℕ => c + (einsteinFactor * D * msdSampleEvery * dt) * (k : ℝ) := by
    funext k; unfold msdSample; ring
  rw [h, lsSlope_linear n hn]
  unfold einsteinFactor msdSampleEvery
  field_simp
  try ring

end GammaLammps.Diffusion
