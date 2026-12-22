/-
Starting states of the active-matter model: packing fraction, box size, and the caps the app uses.
Python: app/lammps/active_liquid_config.py (`resolve`, `REF_PHI`, `PHI_MAX_LATTICE`).
-/
import Mathlib

namespace GammaLammps.StartingState

open Real

/-! ### Constants of the Python code (checked against it by tests/test_lean_constants.py) -/

/-- `REF_N`: discs in mips.ss.1000.2026. -/
def refN : ℝ := 1000
/-- `REF_BOX`: side of the reference box (σ). -/
def refBox : ℝ := 48.3537
/-- `PHI_MAX_LATTICE`: the largest packing fraction the app allows for lattice positions. -/
def phiMaxLattice : ℝ := 0.85

/-- Area covered by `n` discs of diameter `d`: `n π d² / 4` (`disc_area`). -/
noncomputable def discArea (n d : ℝ) : ℝ := n * π * d ^ 2 / 4

/-- Packing fraction of `n` discs in an `lx × ly` box (`disc_area / (lx * ly)`). -/
noncomputable def phi (n d lx ly : ℝ) : ℝ := discArea n d / (lx * ly)

/-- Square box for a requested packing fraction: `lx = ly = √(disc_area / φ)`. -/
noncomputable def squareSide (n d φ : ℝ) : ℝ := √(discArea n d / φ)

/-- The square box the app builds has exactly the requested packing fraction. -/
theorem squareSide_gives_phi (n d φ : ℝ) (hn : 0 < n) (hd : 0 < d) (hφ : 0 < φ) :
    phi n d (squareSide n d φ) (squareSide n d φ) = φ := by
  have hA : 0 < discArea n d := by unfold discArea; positivity
  have hq : 0 ≤ discArea n d / φ := by positivity
  unfold phi squareSide
  rw [← sq, sq_sqrt hq]
  field_simp

/-- Given `lx` and `φ`, the app sets `ly = disc_area / (φ lx)`; that box has packing fraction `φ`. -/
theorem side_from_lx_gives_phi (n d lx φ : ℝ) (hn : 0 < n) (hd : 0 < d) (hlx : 0 < lx) (hφ : 0 < φ) :
    phi n d lx (discArea n d / (φ * lx)) = φ := by
  have hA : 0 < discArea n d := by unfold discArea; positivity
  unfold phi
  field_simp

/-- The reference file's packing fraction, `REF_PHI`, is 0.3359 to four places (the comment in the
code), using π between 3.141592 and 3.141593. -/
theorem refPhi_value : 0.33585 < phi refN 1 refBox refBox ∧ phi refN 1 refBox refBox < 0.33595 := by
  have h1 := pi_gt_d6
  have h2 := pi_lt_d6
  unfold phi discArea refN refBox
  constructor
  · rw [lt_div_iff₀ (by norm_num)]; nlinarith
  · rw [div_lt_iff₀ (by norm_num)]; nlinarith

/-- `PHI_MAX_LATTICE = 0.85` stays below close packing of discs, `π / (2√3) ≈ 0.9069`, so a
triangular lattice at the cap always fits. -/
theorem lattice_cap_below_close_packing : phiMaxLattice < π / (2 * √3) := by
  have hpi := pi_gt_d6
  have h3 : √3 < 1.7321 := by
    rw [sqrt_lt' (by norm_num)]; norm_num
  have h3pos : 0 < √3 := by positivity
  unfold phiMaxLattice
  rw [lt_div_iff₀ (by positivity)]
  nlinarith

end GammaLammps.StartingState
