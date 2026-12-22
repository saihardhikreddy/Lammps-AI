"""GPU (KOKKOS/CUDA) engine selection: style parsing, readiness, atom estimates, runner wiring."""
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app.generation.templates import template_lj_fluid, template_molten_metal, template_water_liquid
from app.lammps import accel
from app.lammps import runner as runner_mod
from app.lammps.active_liquid_script import build_app_script
from app.lammps.runner import SimulationRunner

HELP = """Large-scale Atomic/Molecular Massively Parallel Simulator - 22 Jul 2025

KOKKOS package API: CUDA Serial

* Pair styles:

lj/cut          lj/cut/kk       lj/cut/omp      eam/alloy       eam/alloy/kk
table

* Fix styles

nve             nve/kk          nvt             nvt/kk          propel/self
ave/atom        langevin        langevin/kk

* Compute styles:

ke/atom         msd             temp            temp/kk

* Region styles:

block
"""
FAKE = {"available": True, "executable": "/opt/lmp-gpu", "api": "CUDA Serial", "gpu_name": "Test GPU, 6 GiB",
        "reason": None, "kk_styles": {k: sorted(s[:-3] for s in v if s.endswith("/kk"))
                                      for k, v in accel.parse_styles(HELP).items()}}
NO_GPU = {"available": False, "executable": None, "api": None, "gpu_name": None, "kk_styles": {},
          "reason": "No GPU LAMMPS found"}


class TestParsing(unittest.TestCase):
    def test_parse_styles(self):
        s = accel.parse_styles(HELP)
        self.assertIn("lj/cut/kk", s["pair"])
        self.assertIn("propel/self", s["fix"])
        self.assertIn("temp/kk", s["compute"])
        self.assertNotIn("block", s.get("pair", set()))
        self.assertEqual(FAKE["kk_styles"]["fix"], ["langevin", "nve", "nvt"])

    def test_script_styles(self):
        script = "pair_style hybrid/overlay lj/cut 2.5 eam/alloy\nfix 1 all nvt temp 1 1 0.1 # c\n" \
                 "compute k all ke/atom\n# fix 9 all bogus\nkspace_style pppm 1e-4\nkspace_style none\n"
        self.assertEqual(accel.script_styles(script), [("pair", "lj/cut"), ("pair", "eam/alloy"), ("fix", "nvt"),
                                                       ("compute", "ke/atom"), ("kspace", "pppm")])


class TestReadiness(unittest.TestCase):
    def test_all_per_step_styles_on_gpu(self):
        r = accel.gpu_readiness("pair_style lj/cut 2.5\nfix 1 all nve\ncompute k all ke/atom\n", FAKE)
        self.assertTrue(r["recommended"])
        self.assertEqual(r["cpu_output_only"], ["compute ke/atom"])

    def test_cpu_only_fix_blocks_recommendation(self):
        r = accel.gpu_readiness("pair_style lj/cut 1.12\nfix 1 all nve\nfix a all propel/self dipole 1\n", FAKE)
        self.assertFalse(r["recommended"])
        self.assertEqual(r["cpu_per_step"], ["fix propel/self"])

    def test_unavailable(self):
        r = accel.gpu_readiness("pair_style lj/cut 2.5\n", NO_GPU)
        self.assertFalse(r["available"])
        self.assertFalse(r["recommended"])


class TestEstimateAtoms(unittest.TestCase):
    def test_templates_match_their_logged_counts(self):
        self.assertEqual(accel.estimate_atoms(template_water_liquid()), 648)
        self.assertEqual(accel.estimate_atoms(template_molten_metal()), 500)
        self.assertEqual(accel.estimate_atoms(template_lj_fluid()), 864)
        self.assertEqual(accel.estimate_atoms(template_lj_fluid(n_cells=15)), 13500)

    def test_other_forms(self):
        self.assertEqual(accel.estimate_atoms("region b block 0 10 0 10 0 10\ncreate_box 1 b\n"
                                              "create_atoms 1 random 5000 123 NULL\n"), 5000)
        self.assertEqual(accel.estimate_atoms("lattice bcc 3.0\nregion b block 0 4 0 4 0 4\ncreate_atoms 1 box\n"
                                              "replicate 2 2 1\n"), 512)
        d = Path(tempfile.mkdtemp())
        (d / "x.data").write_text("header\n\n1234 atoms\n1 atom types\n")
        self.assertEqual(accel.estimate_atoms("read_data x.data\n", work_dir=d), 1234)
        self.assertIsNone(accel.estimate_atoms("read_data ${input}\n"))
        self.assertIsNone(accel.estimate_atoms(build_app_script(
            (Path(__file__).resolve().parent.parent / "app/assets/active_liquid/in.activeliquid").read_text())))


class TestChoose(unittest.TestCase):
    def test_choices(self):
        big = template_lj_fluid(n_cells=15)
        with mock.patch.object(accel, "gpu_backend", return_value=FAKE):
            self.assertEqual(accel.choose("cpu", big)[0], "cpu")
            self.assertEqual(accel.choose("auto", big)[0], "gpu")
            choice, r = accel.choose("auto", template_lj_fluid())  # 864 atoms: too small to gain
            self.assertEqual(choice, "cpu")
            self.assertIn("864 atoms", r["auto_note"])
            self.assertEqual(accel.choose("gpu", template_lj_fluid())[0], "gpu")  # forcing is allowed
        with mock.patch.object(accel, "gpu_backend", return_value=NO_GPU):
            self.assertEqual(accel.choose("auto", big)[0], "cpu")
            with self.assertRaisesRegex(ValueError, "not available"):
                accel.choose("gpu", big)
        with self.assertRaises(ValueError):
            accel.choose("tpu", big)


class TestRunnerWiring(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(runner_mod, "RUNS_DIR", self.tmp / "runs")
        p.start()
        self.addCleanup(p.stop)
        self.script = self.tmp / "in.big"
        self.script.write_text(template_lj_fluid(n_cells=15))

    def test_gpu_launch_arguments(self):
        with mock.patch.object(accel, "gpu_backend", return_value=FAKE), \
                mock.patch.object(SimulationRunner, "_launch", return_value={"success": True}) as launch:
            SimulationRunner().run_script(self.script, "gpu_wiring", accelerator="auto")
        kw = launch.call_args.kwargs
        self.assertEqual(kw["launch"]["executable"], "/opt/lmp-gpu")
        self.assertEqual(kw["launch"]["lmp_args"], ["-in", "in.run", "-log", "log.lammps", *accel.KOKKOS_GPU_ARGS])
        self.assertTrue(kw["launch"]["write_in_run"])
        self.assertEqual(kw["extra_state"]["accelerator"], "gpu")

    def test_cpu_default_and_unavailable_gpu(self):
        with mock.patch.object(SimulationRunner, "_launch", return_value={"success": True}) as launch:
            SimulationRunner().run_script(self.script, "cpu_default")
        self.assertIsNone(launch.call_args.kwargs["launch"])
        with mock.patch.object(accel, "gpu_backend", return_value=NO_GPU):
            res = SimulationRunner().run_script(self.script, "gpu_missing", accelerator="gpu")
        self.assertFalse(res["success"])
        self.assertIn("not available", res["error"])


@unittest.skipUnless(accel.gpu_backend()["available"], "no KOKKOS/CUDA LAMMPS build with a visible GPU")
class TestRealGpuRun(unittest.TestCase):
    def test_lj_template_on_gpu(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        script = tmp / "in.lj"
        script.write_text(template_lj_fluid(n_cells=8, nsteps=300, eq_steps=200, dump_freq=100))
        with mock.patch.object(runner_mod, "RUNS_DIR", tmp / "runs"), \
                mock.patch.object(runner_mod, "render_final_frame", return_value={"available": False}):
            res = SimulationRunner().run_script(script, "gpu_real", accelerator="gpu", sync=True)
        self.assertEqual(res["status"], "completed", res.get("error"))
        self.assertEqual(res["accelerator"], "gpu")
        self.assertIn("GPU: KOKKOS/CUDA", res["engine"])
        self.assertIn("KOKKOS mode with Kokkos version", res["stdout"])


if __name__ == "__main__":
    unittest.main()
