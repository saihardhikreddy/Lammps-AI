"""The Lean proofs (lean/GammaLammps) are about the app's own numbers and formulas.

Each Lean file declares the constants it reasons about; this test reads them from the .lean sources
and checks them against the Python code, and checks the formula text the proofs model. A change to
either side that is not made to the other fails here, so the proofs cannot drift away from the app.
"""
import re
import unittest
from pathlib import Path

from app.generation import generator, templates
from app.lammps import active_liquid_config as cfg
from app.lammps import active_liquid_params as lp
from app.lammps import sweep

LEAN = Path(__file__).resolve().parent.parent / "lean" / "GammaLammps"


def lean_defs():
    """`def name : ℝ := value` and `def name : ℕ := value` across the Lean files."""
    out = {}
    for f in LEAN.glob("*.lean"):
        for name, value in re.findall(r"(?m)^def (\w+) : (?:ℝ|ℕ) := ([0-9.eE+-]+)\s*$", f.read_text(encoding="utf-8")):
            out[name] = float(value)
    return out


class TestLeanConstants(unittest.TestCase):
    def setUp(self):
        self.d = lean_defs()

    def check(self, name, python_value):
        self.assertIn(name, self.d, f"{name} is no longer declared in lean/GammaLammps")
        self.assertEqual(self.d[name], float(python_value), f"Lean {name} ≠ Python value {python_value}")

    def test_active_matter(self):
        self.check("maxStepDisplacement", lp.MAX_STEP_DISPLACEMENT)
        self.check("rotFrictionFactor", lp.ROT_FRICTION_FACTOR)
        self.check("mass", lp.MASS)
        self.check("diameter", lp.DIAMETER)

    def test_starting_state(self):
        self.check("refN", cfg.REF_N)
        self.check("refBox", cfg.REF_BOX)
        self.check("phiMaxLattice", cfg.PHI_MAX_LATTICE)

    def test_metals_and_argon(self):
        self.check("argonEpsK", generator.ARGON_EPS_K)
        self.check("argonTauPs", generator.ARGON_TAU_PS)

    def test_sweeps(self):
        self.check("maxValuesPerAxis", sweep.MAX_VALUES_PER_AXIS)
        self.check("maxSweepRuns", sweep.MAX_SWEEP_RUNS)


class TestFormulasTheProofsModel(unittest.TestCase):
    """The formula text in the Python code that the Lean definitions transcribe."""

    def src(self, module):
        return Path(module.__file__).read_text(encoding="utf-8")

    def test_v0_and_rot_temp(self):
        s = self.src(lp)
        self.assertIn('v0 = values["a_force"] * values["damp"] / MASS', s)
        self.assertIn("return d_r * MASS * DIAMETER ** 2 / (ROT_FRICTION_FACTOR * damp)", s)
        self.assertIn('out["translational_noise_d_t"] = t * values["damp"] / MASS', s)

    def test_msd_sampling_and_D_fit(self):
        s = self.src(templates)
        sample = int(LeanValue.get("msdSampleEvery"))
        factor = LeanValue.get("einsteinFactor")
        self.assertIn(f"fix             fMSDvec all vector {sample} c_cMSD[4]", s)
        self.assertIn(f"variable        D_fit equal slope(f_fMSDvec)/({factor:.1f}*{sample}*dt)", s)

    def test_box_from_packing_fraction(self):
        s = self.src(cfg)
        self.assertIn("disc_area = n * math.pi * DIAMETER ** 2 / 4", s)
        self.assertIn("lx = ly = math.sqrt(disc_area / phi)", s)
        self.assertIn("ly = disc_area / (phi * lx)", s)

    def test_metal_temperatures(self):
        s = self.src(generator)
        self.assertIn(f"liquid_target = round(t_melt + {LeanValue.get('belowMeltOffset'):.1f}, 2)", s)
        self.assertIn(f"t_hot = round(max({LeanValue.get('superheatFactor')} * t_melt, "
                      f"liquid_target + {LeanValue.get('superheatMargin'):.1f}), 1)", s)
        self.assertIn("target_t = round(temp / ARGON_EPS_K, 3)", s)

    def test_sweep_range_count(self):
        self.assertIn("n = int(math.floor((stop - start) / step + 1e-9)) + 1", self.src(sweep))
        self.assertEqual(sweep.parse_values("0.5:2:0.5"), [0.5, 1.0, 1.5, 2.0])

    def test_green_kubo_factors(self):
        self.assertAlmostEqual(templates._GK_UNITS["metal"][0], 1e-29, delta=1e-41)
        self.assertAlmostEqual(templates._GK_UNITS["real"][0], 101325 ** 2 * 1e-42, delta=1e-44)


class LeanValue:
    @staticmethod
    def get(name):
        return lean_defs()[name]


if __name__ == "__main__":
    unittest.main()
