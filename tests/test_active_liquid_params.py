"""Active-liquid parameter schema, validation, estimates and command construction."""
import unittest

from app.lammps import active_liquid_params as lp

GOOD = {"a_force": 1.0, "damp": 1.0}


class TestSchema(unittest.TestCase):
    def test_entries_have_required_fields(self):
        for e in lp.schema():
            for key in ("name", "type", "default", "label", "units", "help", "default_confirmed"):
                self.assertIn(key, e, e["name"])
            if e["type"] in ("int", "float"):
                self.assertIn("min", e)
                self.assertIn("max", e)

    def test_a_force_and_damp_have_project_defaults_not_active_liquid_confirmed(self):
        by = {e["name"]: e for e in lp.schema()}
        for name in ("a_force", "damp"):
            self.assertEqual(by[name]["default"], 1.0)
            self.assertFalse(by[name]["default_confirmed"])
            self.assertEqual(by[name]["default_source"], "project")
        self.assertEqual(by["dump_every"]["default"], 1000)
        self.assertEqual(by["nequil"]["default"], 500000)
        self.assertEqual(by["input"]["choices"][0], "mips.ss.1000.2026")   # then any generated states


class TestValidation(unittest.TestCase):
    def test_defaults_fill_in_and_user_values_override_them(self):
        res = lp.validate({})
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual((res["values"]["a_force"], res["values"]["damp"]), (1.0, 1.0))
        res = lp.validate({"a_force": "2.5", "damp": "0.5"})
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual((res["values"]["a_force"], res["values"]["damp"]), (2.5, 0.5))
        res = lp.validate(GOOD)
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual(res["values"], {"a_force": 1.0, "damp": 1.0, "nequil": 500000, "nprod": 100000,
                                         "dump_every": 1000, "thermo_every": 100, "input": "mips.ss.1000.2026", "script": "in.activeliquid",
                                         "rot_noise": False})

    def test_rejections(self):
        bad = {
            "a_force": [0, -1, 50.0001, float("nan"), float("inf"), float("-inf"), "nan", "inf", "1e999",
                        "1; shell rm", "1 # x", "abc", True, False, [1], {"x": 1}],
            "damp": [0.0, 100.5, "1; shell rm -rf /", "0x10"],
            "nequil": [999, 5_000_001, 1.5, "10 20", "1e5", True],
            "nprod": [0, 2_000_001],
            "dump_every": [9, 100_001],
            "thermo_every": [5],
            "input": ["../x", "/etc/passwd", "in.activeliquid", "xl2", "MANIFEST.json", 1],
        }
        for name, values in bad.items():
            for value in values:
                with self.subTest(name=name, value=value):
                    res = lp.validate({**GOOD, name: value})
                    self.assertFalse(res["ok"])
                    self.assertIn(name, res["errors"])

    def test_unknown_key_rejected(self):
        res = lp.validate({**GOOD, "dumpfile": "x.lammpstrj", "shell": "rm"})
        self.assertFalse(res["ok"])
        self.assertEqual(res["errors"]["dumpfile"], "unknown parameter")
        self.assertEqual(res["errors"]["shell"], "unknown parameter")

    def test_numeric_strings_from_forms_accepted(self):
        res = lp.validate({"a_force": "2.5", "damp": " 1 ", "nprod": "20000"})
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual((res["values"]["a_force"], res["values"]["damp"], res["values"]["nprod"]), (2.5, 1.0, 20000))

    def test_not_a_dict(self):
        self.assertFalse(lp.validate([1, 2])["ok"])

    def test_v0_guard(self):
        # v0 * dt = 25 * 1 * 0.005 = 0.125 sigma/step > 0.1
        res = lp.validate({"a_force": 25.0, "damp": 1.0})
        self.assertFalse(res["ok"])
        self.assertIn("σ per step", res["errors"]["v0"])
        # exactly 0.1 sigma/step is allowed
        self.assertTrue(lp.validate({"a_force": 20.0, "damp": 1.0})["ok"])

    def test_estimates_and_frame_warning(self):
        res = lp.validate({**GOOD, "nprod": 100000, "dump_every": 1000})
        self.assertEqual(res["estimates"]["frames"], 100)
        self.assertEqual(res["estimates"]["dump_bytes"], 100 * 1000 * 18 * 12)
        self.assertEqual(res["estimates"]["v0"], 1.0)
        self.assertEqual(res["estimates"]["total_steps"], 600000)
        self.assertEqual(res["warnings"], [])
        res = lp.validate({**GOOD, "nprod": 100000, "dump_every": 40})
        self.assertTrue(res["ok"])  # a warning does not block
        self.assertEqual(res["estimates"]["frames"], 2500)
        self.assertIn("2500 dump frames", res["warnings"][0])


class TestCommand(unittest.TestCase):
    def test_exact_argument_list(self):
        values = lp.validate({"a_force": 0.1, "damp": 3, "nequil": 20000, "nprod": 5000, "dump_every": 100})["values"]
        self.assertEqual(lp.build_command("/usr/bin/lmp", values), [
            "/usr/bin/lmp", "-in", "in.activeliquid.app",
            "-var", "input", "mips.ss.1000.2026", "-var", "a_force", "0.1", "-var", "damp", "3.0",
            "-var", "nequil", "20000", "-var", "nprod", "5000", "-var", "dump_every", "100",
            "-var", "thermo_every", "100", "-var", "dumpfile", "dump.activeliquid.lammpstrj",
            "-var", "output", "final.activeliquid.data", "-log", "log.lammps"])

    def test_floats_use_repr(self):
        values = lp.validate({"a_force": 1e-05, "damp": 0.30000000000000004})["values"]
        cmd = lp.build_command("lmp", values)
        self.assertEqual(cmd[cmd.index("a_force") + 1], "1e-05")
        self.assertEqual(cmd[cmd.index("damp") + 1], "0.30000000000000004")

    def test_every_argument_is_a_single_token(self):
        values = lp.validate(GOOD)["values"]
        for arg in lp.build_command("lmp", values, input_name="mips.ss.1000.2026.z0"):
            self.assertIsInstance(arg, str)
            self.assertNotRegex(arg, r"[\s;&|`$]")


class TestRotationalNoiseParams(unittest.TestCase):
    def test_off_by_default_and_command_unchanged(self):
        res = lp.validate(GOOD)
        self.assertTrue(res["ok"], res["errors"])
        self.assertIs(res["values"]["rot_noise"], False)
        self.assertNotIn("d_r", res["values"])
        self.assertNotIn("rot_temp", lp.build_command("lmp", res["values"]))
        self.assertNotIn("rot_temp", res["estimates"])

    def test_d_r_required_and_checked_only_when_on(self):
        self.assertTrue(lp.validate({**GOOD, "rot_noise": False, "d_r": "abc"})["ok"])
        res = lp.validate({**GOOD, "rot_noise": True})
        self.assertEqual(res["errors"], {"d_r": "enter a value (needed when rotational noise is on)"})
        for bad in (0, -1, 5.1, "nan", "inf", True, "0.1; shell rm"):
            with self.subTest(d_r=bad):
                self.assertIn("d_r", lp.validate({**GOOD, "rot_noise": True, "d_r": bad})["errors"])

    def test_rot_noise_must_be_a_boolean(self):
        for bad in ("yes", 1, "on", 0):
            with self.subTest(rot_noise=bad):
                self.assertIn("rot_noise", lp.validate({**GOOD, "rot_noise": bad})["errors"])
        self.assertIs(lp.validate({**GOOD, "rot_noise": "true", "d_r": "0.1"})["values"]["rot_noise"], True)

    def test_temperature_from_d_r_and_command(self):
        # D_r = 3 T damp / (m d^2), measured on this system (docs/active_liquid_diagnostics.md)
        res = lp.validate({"a_force": 1.0, "damp": 2.0, "rot_noise": True, "d_r": 0.3})
        self.assertTrue(res["ok"], res["errors"])
        self.assertAlmostEqual(res["estimates"]["rot_temp"], 0.05)
        self.assertAlmostEqual(res["estimates"]["persistence_time"], 1 / 0.3)
        self.assertAlmostEqual(res["estimates"]["translational_noise_d_t"], 0.1)
        self.assertAlmostEqual(res["estimates"]["v0"], 2.0)  # translational drag unchanged
        cmd = lp.build_command("lmp", res["values"])
        self.assertEqual(cmd[-4:], ["rot_temp", repr(lp.rot_temp(0.3, 2.0)), "-log", "log.lammps"])


class TestDemoValues(unittest.TestCase):
    def test_demo_values_are_valid_full_length_run(self):
        res = lp.validate(lp.DEMO_VALUES)
        self.assertTrue(res["ok"], res["errors"])
        self.assertEqual((res["values"]["nequil"], res["values"]["nprod"], res["values"]["dump_every"]), (500000, 100000, 1000))
        self.assertEqual(res["estimates"]["frames"], 100)
        self.assertIs(res["values"]["rot_noise"], False)
        self.assertEqual(set(lp.DEMO_VALUES) - {e["name"] for e in lp.schema()}, set())


if __name__ == "__main__":
    unittest.main()
