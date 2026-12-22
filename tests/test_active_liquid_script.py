"""Derivation of in.activeliquid.app from the unmodified reference script."""
import re
import unittest
from pathlib import Path

from app.lammps import active_liquid_script as ls

ORIGINAL = (Path(__file__).resolve().parent.parent / "app" / "assets" / "active_liquid" / "in.activeliquid").read_text(encoding="utf-8")


def _code_lines(text):
    """Non-empty, non-comment lines (code part, inline comment kept) as a multiset-ish list."""
    return [l for l in text.split("\n") if l.split("#", 1)[0].strip()]


def _resolve_defaults(text):
    """Substitute the header's index-variable defaults, as LAMMPS does with no -var given."""
    defaults = dict(re.findall(r"^variable\s+(\w+)\s+index\s+(\S+)", text, re.MULTILINE))
    return re.sub(r"\$\{(\w+)\}", lambda m: defaults.get(m.group(1), m.group(0)), text), defaults


class TestBuildAppScript(unittest.TestCase):
    def setUp(self):
        self.app = ls.build_app_script(ORIGINAL)

    def test_header_prepended(self):
        self.assertTrue(self.app.startswith("\n".join(ls.HEADER) + "\n"))
        for name, value in (("nequil", 500000), ("nprod", 100000), ("dump_every", 50), ("thermo_every", 100)):
            self.assertRegex(self.app, rf"(?m)^variable {name}\s+index {value}$")

    def test_each_edit_present(self):
        self.assertRegex(self.app, r"(?m)^run   \$\{nequil\}$")
        self.assertRegex(self.app, r"(?m)^run\t         \$\{nprod\}  #\t    730868$")  # comment preserved
        self.assertRegex(self.app, r"(?m)^dump_modify     id sort 1 every \$\{dump_every\} #v_ns$")
        self.assertRegex(self.app, r"(?m)^  thermo            \$\{thermo_every\}$")

    def test_live_thermo_inserted_right_before_equilibration_run(self):
        lines = self.app.split("\n")
        i = lines.index("run   ${nequil}")
        self.assertEqual(lines[i - 4], ls.LIVE_THERMO_MARK)
        self.assertEqual(lines[i - 3].split(), ["thermo", "${thermo_every}"])
        original_style = next(l for l in ORIGINAL.split("\n") if l.strip().startswith("thermo_style"))
        self.assertEqual(lines[i - 2], original_style.split("#")[0].strip())
        self.assertEqual(lines[i - 1], ls.LIVE_THERMO_END)

    def test_every_other_code_line_unchanged(self):
        edited_originals = {"run   500000", "dump_modify     id sort 1 every 50 #v_ns", "  thermo            100",
                            "run\t         100000  #\t    730868"}
        before = [l for l in _code_lines(ORIGINAL) if l not in edited_originals]
        added = set(ls.HEADER[1:-1]) | {"thermo          ${thermo_every}", "run   ${nequil}",
                                         "dump_modify     id sort 1 every ${dump_every} #v_ns",
                                         "  thermo            ${thermo_every}", "run\t         ${nprod}  #\t    730868"}
        after = [l for l in _code_lines(self.app) if l not in added]
        # the inserted thermo_style copy is the one duplicate
        after.remove(next(l for l in after if l.startswith("thermo_style")))
        self.assertEqual(after, before)
        self.assertEqual(len(_code_lines(self.app)), len(_code_lines(ORIGINAL)) + 4 + 2)

    def test_defaults_reproduce_original_counts_and_intervals(self):
        resolved, defaults = _resolve_defaults(self.app)
        self.assertEqual(defaults, {"nequil": "500000", "nprod": "100000", "dump_every": "50", "thermo_every": "100"})
        runs = re.findall(r"(?m)^\s*run\s+(\d+)", resolved)
        self.assertEqual(runs, re.findall(r"(?m)^\s*run\s+(\d+)", ORIGINAL))
        self.assertIn("every 50 #v_ns", resolved)
        self.assertRegex(resolved, r"(?m)^  thermo            100$")

    def test_physics_lines_identical(self):
        for pattern in (r"pair_style", r"pair_coeff", r"pair_modify", r"fix\s", r"timestep", r"compute\s", r"velocity",
                        r"set\s", r"minimize", r"read_data", r"write_data", r"dump\s"):
            orig = [l for l in _code_lines(ORIGINAL) if re.match(r"\s*" + pattern, l)]
            new = [l for l in _code_lines(self.app) if re.match(r"\s*" + pattern, l)]
            self.assertEqual(orig, new, pattern)

    def test_zero_or_multiple_matches_raise(self):
        with self.assertRaisesRegex(ls.ScriptDerivationError, "run 500000.*found 0"):
            ls.build_app_script(ORIGINAL.replace("run   500000", "run   400000"))
        with self.assertRaisesRegex(ls.ScriptDerivationError, "run 100000.*found 2"):
            ls.build_app_script(ORIGINAL + "\nrun 100000\n")
        with self.assertRaisesRegex(ls.ScriptDerivationError, "thermo 100.*found 0"):
            ls.build_app_script(ORIGINAL.replace("  thermo            100", "  thermo            200"))
        with self.assertRaisesRegex(ls.ScriptDerivationError, "dump_modify"):
            ls.build_app_script(ORIGINAL.replace("every 50 #v_ns", "every 60 #v_ns"))

    def test_commented_lines_are_not_matched(self):
        # '#run 500000' style lines must not count as a second match
        out = ls.build_app_script(ORIGINAL.replace("run   500000", "#run 500000\nrun   500000"))
        self.assertIn("#run 500000", out)

    def test_pure(self):
        self.assertEqual(ls.build_app_script(ORIGINAL), self.app)


class TestRotationalNoise(unittest.TestCase):
    """Optional rotational noise (off by default): exactly two marked edits on top of the app script."""

    def setUp(self):
        self.app = ls.build_app_script(ORIGINAL)
        self.rot = ls.add_rotational_noise(self.app)

    def test_only_the_two_fix_lines_change(self):
        removed = sorted(set(_code_lines(self.app)) - set(_code_lines(self.rot)))
        added = sorted(set(_code_lines(self.rot)) - set(_code_lines(self.app)))
        self.assertEqual([l.split() for l in removed],
                         [["fix", "1", "all", "langevin", "0.0", "0.0", "${damp}", "234567"],
                          ["fix", "2", "all", "nve/sphere", "disc"]])
        self.assertEqual([l.split() for l in added],
                         [["fix", "1", "all", "langevin", "${rot_temp}", "${rot_temp}", "${damp}", "234567", "omega", "yes"],
                          ["fix", "2", "all", "nve/sphere", "update", "dipole", "disc"]])
        self.assertEqual(self.rot.count(ls.ROT_NOISE_MARK), 2)

    def test_default_script_has_no_rotational_noise(self):
        self.assertNotIn("rot_temp", self.app)
        self.assertNotIn("update dipole", self.app)
        self.assertNotIn("omega yes", self.app)

    def test_applying_twice_raises(self):
        with self.assertRaises(ls.ScriptDerivationError):
            ls.add_rotational_noise(self.rot)


if __name__ == "__main__":
    unittest.main()
