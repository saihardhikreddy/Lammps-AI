/-
Parameter-sweep ranges, run estimates and unit conversions.
Python: app/lammps/sweep.py (`parse_values`), app/lammps/active_liquid_params.py (`estimates`),
app/generation/templates.py (`_GK_UNITS`).
-/
import Mathlib

namespace GammaLammps.SweepsEstimates

/-! ### Constants of the Python code (checked against it by tests/test_lean_constants.py) -/

/-- `MAX_VALUES_PER_AXIS`. -/
def maxValuesPerAxis : ℕ := 16
/-- `MAX_SWEEP_RUNS`. -/
def maxSweepRuns : ℕ := 64

/-! ### `start:stop:step` ranges

`parse_values` turns `start:stop:step` (step > 0, stop ≥ start) into
`n = floor((stop - start) / step + 1e-9) + 1` values `start + k·step`. The `1e-9` lets a stop that
should be reached exactly, like 2 in `0.5:2:0.5`, survive floating-point rounding. -/

/-- The number of values. -/
noncomputable def count (start stop step ε : ℝ) : ℕ := ⌊(stop - start) / step + ε⌋₊ + 1

/-- Every value lies in `[start, stop]`, up to the tolerance `ε · step`. -/
theorem values_in_range (start stop step ε : ℝ) (hstep : 0 < step) (hle : start ≤ stop) (hε : 0 ≤ ε)
    (k : ℕ) (hk : k < count start stop step ε) :
    start ≤ start + k * step ∧ start + k * step ≤ stop + ε * step := by
  constructor
  · have : (0 : ℝ) ≤ k * step := by positivity
    linarith
  · unfold count at hk
    have hk' : k ≤ ⌊(stop - start) / step + ε⌋₊ := Nat.lt_succ_iff.mp hk
    have hpos : 0 ≤ (stop - start) / step + ε := by
      have : 0 ≤ (stop - start) / step := div_nonneg (by linarith) hstep.le
      linarith
    have hfl : (k : ℝ) ≤ (stop - start) / step + ε :=
      le_trans (by exact_mod_cast hk') (Nat.floor_le hpos)
    have := mul_le_mul_of_nonneg_right hfl hstep.le
    rw [add_mul, div_mul_cancel₀ _ hstep.ne'] at this
    linarith

/-- No value is left out: the next one would pass the stop (by more than the tolerance). -/
theorem next_value_past_stop (start stop step ε : ℝ) (hstep : 0 < step) (hle : start ≤ stop)
    (hε : 0 ≤ ε) : stop + ε * step < start + count start stop step ε * step := by
  unfold count
  have hpos : 0 ≤ (stop - start) / step + ε := by
    have : 0 ≤ (stop - start) / step := div_nonneg (by linarith) hstep.le
    linarith
  have hlt := Nat.lt_floor_add_one ((stop - start) / step + ε)
  push_cast
  have := mul_lt_mul_of_pos_right hlt hstep
  rw [add_mul, div_mul_cancel₀ _ hstep.ne'] at this
  linarith

/-- The axis limit keeps a two-axis grid within the run limit: 16 × 16 = 256 is refused by
`MAX_SWEEP_RUNS`, so the grid check, not the axis check, is what bounds a sweep. -/
theorem axis_limits_need_grid_check : maxSweepRuns < maxValuesPerAxis * maxValuesPerAxis := by
  unfold maxSweepRuns maxValuesPerAxis
  norm_num

/-! ### Run estimates (`estimates`) -/

/-- Dump frames of the production run: `frames = nprod // dump_every`. Every frame is inside the run
and no further frame fits. -/
theorem frames_fit (nprod dumpEvery : ℕ) (hd : 0 < dumpEvery) :
    nprod / dumpEvery * dumpEvery ≤ nprod ∧ nprod < (nprod / dumpEvery + 1) * dumpEvery := by
  constructor
  · exact Nat.div_mul_le_self nprod dumpEvery
  · rw [add_mul, one_mul]
    have := Nat.lt_div_mul_add (a := nprod) hd
    linarith

/-- The reference script's own counts: 600 000 steps in all; with the form's default dump interval
of 1000 the production run gives 100 frames. -/
theorem reference_counts : 500000 + 100000 = 600000 ∧ 100000 / 1000 = 100 := by norm_num

/-! ### Green-Kubo unit conversion (`_GK_UNITS`)

`eta = convert / (kB T) · V · s · dt · ∫⟨P(0)P(t)⟩`, with `convert` turning the LAMMPS pressure,
time and volume units into SI and the result into mPa·s. -/

/-- metal units: bar → Pa squared, ps → s, Å³ → m³, Pa·s → mPa·s gives 10⁻²⁹. -/
theorem gk_convert_metal : ((1.0e5 : ℝ) ^ 2 * 1.0e-12 * 1.0e-30 * 1.0e3) = 1e-29 := by norm_num

/-- real units: atm → Pa squared, fs → s, Å³ → m³, Pa·s → mPa·s gives 101325² × 10⁻⁴². -/
theorem gk_convert_real : ((101325.0 : ℝ) ^ 2 * 1.0e-15 * 1.0e-30 * 1.0e3) = 101325 ^ 2 * 1e-42 := by
  norm_num

end GammaLammps.SweepsEstimates
