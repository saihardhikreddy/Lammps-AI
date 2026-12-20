"""The two reference scripts, the optional timestep and the 80 000-disc reference data file."""
import re
import unittest
from pathlib import Path

from app.lammps import active_liquid_config as cfg
from app.lammps import active_liquid_params as lp
from app.lammps import active_liquid_script as ls

ASSETS = Path(__file__).resolve().parent.parent / "app" / "assets" / "active_liquid"


def _code(text):
    return [l for l in text.split("\n") if l.split("#", 1)[0].strip()]


class TestScriptB(unittest.TestCase):
    def setUp(self):
        self.orig = (ASSETS / "in.activeliquid.long").read_text(encoding="utf-8")
        self.app = lp.derive_script(self.orig, {"script": "in.activeliquid.long"})

    def test_header_defaults_are_script_b_values(self):
        defaults = dict(re.findall(r"(?m)^variable\s+(\w+)\s+index\s+(\S+)$", self.app))
        self.assertEqual(defaults, {"nequil": "50000", "nprod": "500000", "dump_every": "50000", "thermo_every": "100"})

    def test_physics_lines_identical(self):
        for pattern in (r"pair_", r"fix\s", r"timestep", r"compute\s", r"minimize", r"read_data", r"dump\s"):
            self.assertEqual([l for l in _code(self.orig) if re.match(r"\s*" + pattern, l)],
                             [l for l in _code(self.app) if re.match(r"\s*" + pattern, l)], pattern)

    def test_rotational_noise_applies_to_script_b(self):
        rot = lp.derive_script(self.orig, {"script": "in.activeliquid.long", "rot_noise": True})
        self.assertIn("nve/sphere update dipole disc", rot)
        self.assertIn("omega yes", rot)

    def test_defaults_follow_the_chosen_script(self):
        res = lp.validate({"script": "in.activeliquid.long"})
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual((res["values"]["nequil"], res["values"]["nprod"]), (50_000, 500_000))
        self.assertEqual(res["estimates"]["timestep"], 0.001)

    def test_unknown_script_refused(self):
        for bad in ("in.activeliquid.app", "../in.activeliquid", "mips.ss.1000.2026", 3):
            self.assertIn("script", lp.validate({"script": bad})["errors"])


class TestCompatibility(unittest.TestCase):
    def test_script_b_reset_after_minimize_commented_like_script_a(self):
        orig = (ASSETS / "in.activeliquid.long").read_text(encoding="utf-8")
        app = lp.derive_script(orig, {"script": "in.activeliquid.long"})
        live = [l for l in _code(app) if re.match(r"\s*reset_timestep", l)]
        self.assertEqual(len(live), 1)          # the early one, before any fix, stays
        self.assertIn(ls.RESET_MARK, app)
        a = lp.derive_script((ASSETS / "in.activeliquid").read_text(encoding="utf-8"), {})
        self.assertNotIn(ls.RESET_MARK, a)       # script A already has it commented

    def test_pair_coeffs_left_out_of_the_run_copy(self):
        from app.lammps.runner import drop_pair_coeffs
        text = (ASSETS / "input.file").read_text(encoding="utf-8")
        out = drop_pair_coeffs(text)
        self.assertNotIn("Pair Coeffs", out)
        self.assertIn("\nAtoms # hybrid", out)
        self.assertIn("\nMasses", out)
        self.assertEqual(out.count("\n"), text.count("\n") - 4)   # heading, blank, '1 1 1', blank


class TestTimestep(unittest.TestCase):
    def test_empty_keeps_the_script_timestep(self):
        res = lp.validate({})
        self.assertNotIn("timestep", res["values"])
        self.assertNotIn("timestep", lp.build_command("lmp", res["values"]))
        orig = (ASSETS / "in.activeliquid").read_text(encoding="utf-8")
        self.assertNotIn("${timestep}", lp.derive_script(orig, res["values"]))

    def test_value_replaces_the_timestep_line(self):
        res = lp.validate({"timestep": "0.002"})
        self.assertTrue(res["ok"], res["errors"])
        cmd = lp.build_command("lmp", res["values"])
        self.assertEqual(cmd[cmd.index("timestep") + 1], "0.002")
        orig = (ASSETS / "in.activeliquid").read_text(encoding="utf-8")
        text = lp.derive_script(orig, res["values"])
        self.assertEqual(re.findall(r"(?m)^\s*timestep\s+(\S+)", text), ["${timestep}"])
        self.assertIn(ls.TIMESTEP_MARK, text)

    def test_timestep_enters_the_speed_limit(self):
        # v0 = 10 * 1 = 10; at dt 0.005 that is 0.05 per step (fine), at dt 0.01 it is 0.1 (fine), at 0.011 refused by range
        self.assertIn("timestep", lp.validate({"timestep": "0.02"})["errors"])
        self.assertIn("v0", lp.validate({"a_force": "30", "timestep": "0.01"})["errors"])


class TestReferenceDataFile(unittest.TestCase):
    def test_80000_disc_file_is_a_choice_and_passes_the_check(self):
        self.assertEqual(lp.reference_data_files()[0], "mips.ss.1000.2026")
        self.assertIn("input.file", lp.data_files())
        info = lp.data_info("input.file")
        self.assertEqual(info["n_atoms"], 80_000)
        res = cfg.check_upload((ASSETS / "input.file").read_text(encoding="utf-8"))
        self.assertTrue(res["ok"], res["errors"])


if __name__ == "__main__":
    unittest.main()
