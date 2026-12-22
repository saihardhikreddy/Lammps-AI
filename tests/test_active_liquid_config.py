"""Generated active-liquid starting states and the plain-words parser."""
import math
import random
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app.lammps import active_liquid_config as cfg
from app.lammps import active_liquid_params as lp
from app.lammps.detector import detect_lammps


def _min_distance(pts, lx, ly):
    best = math.inf
    for i, (x1, y1) in enumerate(pts):
        for x2, y2 in pts[i + 1:]:
            dx = x1 - x2 - lx * round((x1 - x2) / lx)
            dy = y1 - y2 - ly * round((y1 - y2) / ly)
            best = min(best, math.hypot(dx, dy))
    return best


class TestResolve(unittest.TestCase):
    def test_box_from_phi_is_square(self):
        r = cfg.resolve({"n_atoms": 400, "phi": 0.4})
        self.assertTrue(r["ok"], r["errors"])
        v = r["values"]
        self.assertAlmostEqual(v["lx"], v["ly"])
        self.assertAlmostEqual(400 * math.pi / 4 / (v["lx"] * v["ly"]), 0.4)

    def test_box_given_sets_phi(self):
        v = cfg.resolve({"n_atoms": 1000, "lx": 48.3537, "ly": 48.3537})["values"]
        self.assertAlmostEqual(v["phi"], cfg.REF_PHI, places=6)

    def test_lx_and_phi_give_ly(self):
        v = cfg.resolve({"n_atoms": 500, "phi": 0.3, "lx": 50})["values"]
        self.assertAlmostEqual(500 * math.pi / 4 / (50 * v["ly"]), 0.3)

    def test_overdetermined_must_agree(self):
        r = cfg.resolve({"n_atoms": 1000, "lx": 40, "ly": 40, "phi": 0.2})
        self.assertFalse(r["ok"])
        self.assertIn("phi", r["errors"])

    def test_defaults_to_reference_density(self):
        r = cfg.resolve({})
        self.assertTrue(r["ok"])
        self.assertEqual(r["values"]["n_atoms"], 1000)
        self.assertAlmostEqual(r["values"]["lx"], cfg.REF_BOX, places=3)

    def test_limits(self):
        self.assertIn("phi", cfg.resolve({"phi": 0.6})["errors"])                      # random positions jam
        self.assertTrue(cfg.resolve({"phi": 0.6, "placement": "lattice"})["ok"])
        self.assertIn("n_atoms", cfg.resolve({"n_atoms": 1})["errors"])
        self.assertIn("n_atoms", cfg.resolve({"n_atoms": "12.5"})["errors"])
        self.assertIn("lx", cfg.resolve({"n_atoms": 2, "phi": 0.5})["errors"])         # box too small
        self.assertIn("bogus", cfg.resolve({"bogus": 1})["errors"])
        self.assertIn("placement", cfg.resolve({"placement": "../x"})["errors"])


class TestGenerate(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_random_positions_do_not_overlap(self):
        v = cfg.resolve({"n_atoms": 600, "phi": 0.45})["values"]
        pts = cfg._random_positions(600, v["lx"], v["ly"], random.Random(1))
        self.assertEqual(len(pts), 600)
        self.assertGreaterEqual(_min_distance(pts, v["lx"], v["ly"]), cfg.DIAMETER)

    def test_lattice_positions_do_not_overlap(self):
        for n, phi in ((1000, 0.85), (37, 0.5), (300, 0.7)):
            v = cfg.resolve({"n_atoms": n, "phi": phi, "placement": "lattice"})["values"]
            pts = cfg._lattice_positions(n, v["lx"], v["ly"], random.Random(1))
            self.assertEqual(len(pts), n)
            self.assertGreaterEqual(_min_distance(pts, v["lx"], v["ly"]), cfg.DIAMETER - 1e-9)

    def test_file_format_and_determinism(self):
        params = {"n_atoms": 50, "phi": 0.3, "heading": "aligned", "heading_angle": 90, "seed": 4}
        a = cfg.generate(params, self.dir)
        text = (self.dir / a["name"]).read_text()
        self.assertEqual(text, cfg.data_text(a["values"]))           # same seed, same file
        self.assertEqual(a["info"]["n_atoms"], 50)
        lines = text.split("\n")
        self.assertIn("50 atoms", lines)
        self.assertIn("Atoms # hybrid", lines)
        atoms = [l.split() for l in lines[lines.index("Atoms # hybrid") + 2:] if l.strip()]
        self.assertEqual(len(atoms), 50)
        for row in atoms:
            self.assertEqual(len(row), 14)   # id type x y z q mux muy muz diameter density ix iy iz
            self.assertEqual(float(row[4]), 0.0)
            self.assertAlmostEqual(float(row[6]), 0.0, places=9)
            self.assertAlmostEqual(float(row[7]), 1.0)
        self.assertTrue(cfg.NAME_RE.match(a["name"]))
        self.assertTrue((self.dir / (a["name"] + ".json")).exists())

    def test_random_headings_are_unit_vectors(self):
        a = cfg.generate({"n_atoms": 30, "seed": 9}, self.dir)
        for line in (self.dir / a["name"]).read_text().split("Atoms # hybrid")[1].strip().split("\n"):
            r = line.split()
            self.assertAlmostEqual(math.hypot(float(r[6]), float(r[7])), 1.0)

    def test_seed_drawn_and_recorded(self):
        a = cfg.generate({"n_atoms": 10, "phi": 0.1}, self.dir)
        self.assertIsInstance(a["values"]["seed"], int)
        self.assertIn(f"_s{a['values']['seed']}.data", a["name"])

    def test_invalid_params_raise(self):
        with self.assertRaises(cfg.ConfigError) as ctx:
            cfg.generate({"n_atoms": 10_000_000}, self.dir)
        self.assertIn("n_atoms", ctx.exception.errors)

    def test_generated_file_becomes_a_data_choice(self):
        with mock.patch("app.config.CONFIGS_DIR", self.dir):
            self.assertEqual(lp.data_files(), ["mips.ss.1000.2026", "input.file"])
            a = cfg.generate({"n_atoms": 200, "phi": 0.3, "seed": 2}, self.dir)
            self.assertEqual(lp.data_files(), ["mips.ss.1000.2026", "input.file", a["name"]])
            self.assertEqual(lp.data_path(a["name"]), self.dir / a["name"])
            self.assertIsNone(lp.data_path("../../.env"))
            checked = lp.validate({"input": a["name"], "nprod": 10000, "dump_every": 1000})
            self.assertTrue(checked["ok"], checked["errors"])
            self.assertEqual(checked["estimates"]["n_atoms"], 200)
            self.assertEqual(checked["estimates"]["dump_bytes"], 10 * 200 * lp.DUMP_COLUMNS * lp.BYTES_PER_VALUE)

    def test_reference_header_info(self):
        info = cfg.header_info(lp.ASSETS_DIR / "mips.ss.1000.2026")
        self.assertEqual(info["n_atoms"], 1000)
        self.assertAlmostEqual(info["lx"], 48.3537)
        self.assertAlmostEqual(info["phi"], cfg.REF_PHI)


class TestDescription(unittest.TestCase):
    def parse(self, text):
        return cfg.parse_description(text)

    def test_full_sentence(self):
        r = self.parse("400 discs at packing fraction 0.4, all pointing right, seed 7")
        self.assertEqual(r["params"], {"n_atoms": 400, "phi": 0.4, "heading": "aligned", "heading_angle": 0, "seed": 7})
        self.assertTrue(r["resolved"]["ok"])

    def test_box_and_random_orientations(self):
        r = self.parse("2,000 active particles in a 60 by 80 box with random orientations")
        self.assertEqual(r["params"]["n_atoms"], 2000)
        self.assertEqual((r["params"]["lx"], r["params"]["ly"]), (60, 80))
        self.assertEqual(r["params"]["heading"], "random")

    def test_lattice_angle_percent(self):
        r = self.parse("a hexagonal lattice of 900 swimmers, 70% packing fraction, aligned at 45 degrees")
        p = r["params"]
        self.assertEqual((p["n_atoms"], p["phi"], p["placement"], p["heading_angle"]), (900, 0.7, "lattice", 45))

    def test_directions(self):
        self.assertEqual(self.parse("1000 discs all moving up")["params"]["heading_angle"], 90)
        self.assertEqual(self.parse("1000 discs facing left")["params"]["heading_angle"], 180)
        self.assertEqual(self.parse("1000 discs pointing -y")["params"]["heading_angle"], 270)

    def test_square_box_and_k(self):
        p = self.parse("2k discs in a box of side 70")["params"]
        self.assertEqual((p["n_atoms"], p["lx"], p["ly"]), (2000, 70, 70))

    def test_nothing_guessed(self):
        r = self.parse("a dense crowd of bacteria")
        self.assertEqual(r["params"], {})
        self.assertTrue(r["unclear"])
        r = self.parse("500 discs at high density")
        self.assertNotIn("phi", r["params"])
        self.assertTrue(any("density" in u for u in r["unclear"]))
        self.assertTrue(self.parse("")["unclear"])
        self.assertTrue(self.parse(None)["unclear"])

    def test_reports_defaults_and_errors(self):
        r = self.parse("3000 discs in a 30 x 30 box")
        self.assertFalse(r["resolved"]["ok"])            # phi 2.6: impossible
        self.assertIn("phi", r["resolved"]["errors"])
        self.assertTrue(any("positions" in d for d in r["defaulted"]))


@unittest.skipUnless(detect_lammps().get("executable") and
                     {"DIPOLE", "BROWNIAN"} <= {p.upper() for p in detect_lammps().get("packages") or []},
                     "needs LAMMPS with DIPOLE and BROWNIAN")
class TestGeneratedRunsInLammps(unittest.TestCase):
    def test_aligned_state_moves_along_heading(self):
        from app.lammps.runner import SimulationRunner
        from app.lammps.trajectory_parser import parse_dump_frames
        from app.config import RUNS_DIR
        d = Path(tempfile.mkdtemp())
        try:
            with mock.patch("app.config.CONFIGS_DIR", d):
                a = cfg.generate({"n_atoms": 200, "phi": 0.3, "heading": "aligned", "heading_angle": 90, "seed": 3}, d)
                r = SimulationRunner().run_active_liquid({"input": a["name"], "nequil": 1000, "nprod": 1000,
                                                          "dump_every": 500}, sync=True, render=False)
            self.assertEqual(r.get("status"), "completed", r.get("error"))
            frames, _ = parse_dump_frames(RUNS_DIR / r["run_id"] / "dump.activeliquid.lammpstrj", columns=["vx", "vy"])
            f = frames[-1]["fields"]
            self.assertAlmostEqual(sum(f["vy"]) / len(f["vy"]), 1.0, places=2)   # v0 = a_force x damp = 1
            self.assertAlmostEqual(sum(f["vx"]) / len(f["vx"]), 0.0, places=2)
            shutil.rmtree(RUNS_DIR / r["run_id"], ignore_errors=True)
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
