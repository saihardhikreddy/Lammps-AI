/-
Temperatures for molten metals and the argon ↔ Lennard-Jones mapping.
Python: app/generation/generator.py (`liquid_target`, `t_hot`, `ARGON_EPS_K`, `ARGON_TAU_PS`,
`_convert_timestep`) and app/generation/templates.py (`template_molten_metal`).
-/
import Mathlib

namespace GammaLammps.MetalsArgon

/-! ### Constants of the Python code (checked against it by tests/test_lean_constants.py) -/

/-- `ARGON_EPS_K`: ε / k_B for argon (K). -/
def argonEpsK : ℝ := 119.8
/-- `ARGON_TAU_PS`: the LJ time unit for argon (ps). -/
def argonTauPs : ℝ := 2.156
/-- Below the melting point the liquid is simulated this far above it (K). -/
def belowMeltOffset : ℝ := 100
/-- The melt stage runs at least this far above the liquid target (K). -/
def superheatMargin : ℝ := 300
/-- ... and at least this multiple of the melting point. -/
def superheatFactor : ℝ := 1.5

/-! ### Molten metals

Requested temperature `T`, melting point `Tm`. Below the melting point the liquid target is
`Tm + 100`; the crystal is first melted at `t_hot = max(1.5 Tm, target + 300)`, rounded to 0.1 K. -/

/-- `liquid_target`. -/
noncomputable def liquidTarget (T Tm : ℝ) : ℝ := if T < Tm then Tm + belowMeltOffset else T

/-- `t_hot` before rounding. -/
noncomputable def tHot (T Tm : ℝ) : ℝ := max (superheatFactor * Tm) (liquidTarget T Tm + superheatMargin)

/-- The liquid is never simulated below the melting point. -/
theorem target_not_below_melt (T Tm : ℝ) : Tm ≤ liquidTarget T Tm := by
  unfold liquidTarget belowMeltOffset
  split_ifs with h <;> linarith

/-- A temperature at or above the melting point is used as requested. -/
theorem target_as_requested (T Tm : ℝ) (h : Tm ≤ T) : liquidTarget T Tm = T := by
  unfold liquidTarget
  simp [not_lt.mpr h]

/-- The melt stage is at least 300 K above the liquid target and at least 1.5 Tm, so above the
melting point by at least 50 % (the crystal really melts before it is cooled to the target). -/
theorem tHot_bounds (T Tm : ℝ) (hTm : 0 < Tm) :
    liquidTarget T Tm + superheatMargin ≤ tHot T Tm ∧ superheatFactor * Tm ≤ tHot T Tm ∧
      Tm < tHot T Tm := by
  refine ⟨le_max_right _ _, le_max_left _ _, ?_⟩
  have := le_max_left (superheatFactor * Tm) (liquidTarget T Tm + superheatMargin)
  unfold tHot
  unfold superheatFactor at this ⊢
  linarith

/-- Rounding `t_hot` to 0.1 K (an error of at most 0.05 K) keeps it well above the liquid target. -/
theorem rounded_tHot_above_target (T Tm r : ℝ) (hr : |r - tHot T Tm| ≤ 0.05) :
    liquidTarget T Tm + 299 < r := by
  have h1 := le_max_right (superheatFactor * Tm) (liquidTarget T Tm + superheatMargin)
  have h2 := (abs_le.mp hr).1
  unfold tHot at h2
  unfold superheatMargin at h1 h2
  linarith

/-! ### Argon in reduced Lennard-Jones units -/

/-- `T* = T / (ε / k_B)` as the generator computes it. -/
noncomputable def tStar (T : ℝ) : ℝ := T / argonEpsK

/-- The mapping loses nothing: `T* · ε / k_B` gives back the temperature in kelvin. -/
theorem tStar_inverse (T : ℝ) : tStar T * argonEpsK = T := by
  unfold tStar argonEpsK
  field_simp

/-- The README's example, argon at 85 K, is T* = 0.7095… (the generator prints 0.71). -/
theorem tStar_85K : 0.7095 < tStar 85 ∧ tStar 85 < 0.7096 := by
  unfold tStar argonEpsK
  constructor <;> norm_num

/-- `ARGON_TAU_PS = 2.156` is the LJ time unit `τ = σ √(m / ε)` for argon (σ = 3.405 Å,
m = 39.948 u, ε / k_B = 119.8 K), to the four digits given: 2.1555 ps < τ < 2.1565 ps. -/
theorem argon_tau_value :
    let σ : ℝ := 3.405e-10            -- m
    let m : ℝ := 39.948 * 1.66053906660e-27   -- kg
    let ε : ℝ := 119.8 * 1.380649e-23        -- J
    2.1555e-12 < σ * √(m / ε) ∧ σ * √(m / ε) < 2.1565e-12 := by
  intro σ m ε
  have hq : 0 < m / ε := by positivity
  have hs := Real.sqrt_nonneg (m / ε)
  have hsq := Real.sq_sqrt hq.le
  constructor
  · by_contra h
    rw [not_lt] at h
    have : √(m / ε) ≤ 2.1555e-12 / σ := by rw [le_div_iff₀ (by norm_num)]; linarith
    have h2 : m / ε ≤ (2.1555e-12 / σ) ^ 2 := by rw [← hsq]; gcongr
    norm_num [σ, m, ε] at h2
  · by_contra h
    rw [not_lt] at h
    have : 2.1565e-12 / σ ≤ √(m / ε) := by rw [div_le_iff₀ (by norm_num)]; linarith
    have h2 : (2.1565e-12 / σ) ^ 2 ≤ m / ε := by rw [← hsq]; gcongr
    norm_num [σ, m, ε] at h2

/-- A timestep given in fs for argon is converted to `dt_ps / ARGON_TAU_PS` τ; multiplying back by
τ gives the original timestep. -/
theorem argon_timestep_roundtrip (dtFs : ℝ) : dtFs / 1000 / argonTauPs * argonTauPs * 1000 = dtFs := by
  unfold argonTauPs
  field_simp

end GammaLammps.MetalsArgon
