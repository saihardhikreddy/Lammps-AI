"""Runner mode active_liquid and the validator's active_liquid_script mode."""
import json
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from app.lammps import runner as runner_mod
from app.lammps import active_liquid_params as lp
from app.lammps.active_liquid_script import build_app_script, add_rotational_noise
from app.lammps.runner import SimulationRunner, cancel_run, get_run_state, zero_z_data_copy, NO_BINARY_ERROR
from app.lammps.validator import ScriptValidator

ASSETS = lp.ASSETS_DIR
ORIGINAL = (ASSETS / "in.activeliquid").read_text(encoding="utf-8")
DATA = (ASSETS / "mips.ss.1000.2026").read_text(encoding="utf-8")
GOOD = {"a_force": 1.0, "damp": 1.0, "nequil": 1000, "nprod": 1000, "dump_every": 100}
ALL_PACKAGES = ["ASPHERE", "BROWNIAN", "DIPOLE", "EXTRA-FIX", "MOLECULE"]


def _detection(exe="/opt/lammps/bin/lmp", packages=ALL_PACKAGES):
    return {"detected": bool(exe), "executable": exe, "packages": packages, "version": "test", "status_text": ""}


class _TmpRuns(unittest.TestCase):
    def setUp(self):
        self.runs = Path(tempfile.mkdtemp())
        p = mock.patch.object(runner_mod, "RUNS_DIR", self.runs)
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.runs, True)


class TestPreflight(_TmpRuns):
    def test_no_binary_is_an_error_not_synthetic(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection(exe=None)), \
                mock.patch.object(SimulationRunner, "_run_builtin_md_engine") as synth:
            res = SimulationRunner().run_active_liquid(GOOD, run_id="liq_nobin")
        self.assertFalse(res["success"])
        self.assertEqual(res["error"], NO_BINARY_ERROR)
        synth.assert_not_called()
        self.assertIsNone(get_run_state("liq_nobin"))
        self.assertFalse((self.runs / "liq_nobin").exists())

    def test_builtin_engine_setting_is_refused(self):
        res = SimulationRunner("builtin").run_active_liquid(GOOD, run_id="liq_builtin")
        self.assertEqual(res["error"], NO_BINARY_ERROR)

    def test_missing_package_named(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection(packages=["MOLECULE", "DIPOLE"])):
            res = SimulationRunner().run_active_liquid(GOOD, run_id="liq_nopkg")
        self.assertFalse(res["success"])
        self.assertEqual(res["missing_packages"], ["BROWNIAN"])
        self.assertIn("BROWNIAN package", res["error"])
        self.assertIn("Install or build LAMMPS with BROWNIAN", res["error"])
        self.assertNotIn("Unrecognized", res["error"])

    def test_invalid_params_rejected_before_anything(self):
        res = SimulationRunner().run_active_liquid({"a_force": "1; shell rm", "damp": 1.0})
        self.assertFalse(res["success"])
        self.assertIn("a_force", res["fields"])

    def test_bad_run_id(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection()):
            self.assertFalse(SimulationRunner().run_active_liquid(GOOD, run_id="../x")["success"])


class TestSandbox(_TmpRuns):
    def test_files_copied_and_written(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection()), \
                mock.patch.object(SimulationRunner, "_launch", return_value={"success": True}) as launch:
            res = SimulationRunner().run_active_liquid(GOOD, run_id="liq_files")
        self.assertTrue(res["success"])
        d = self.runs / "liq_files"
        self.assertEqual(sorted(p.name for p in d.iterdir()),
                         ["in.activeliquid.app", "mips.ss.1000.2026.z0", "params.json", "xl2", "xlog.dt"])
        for name in ("xl2", "xlog.dt"):
            self.assertEqual((d / name).read_bytes(), (ASSETS / name).read_bytes())
        self.assertEqual((d / "in.activeliquid.app").read_text(encoding="utf-8"), build_app_script(ORIGINAL))
        params = json.loads((d / "params.json").read_text(encoding="utf-8"))
        self.assertEqual(params["values"]["a_force"], 1.0)
        self.assertEqual(len(params["script_sha256"]), 64)
        self.assertEqual(params["input_run_copy"], "mips.ss.1000.2026.z0")
        args = launch.call_args
        launch_info = args.kwargs["launch"]
        self.assertTrue(launch_info["no_synthetic"])
        self.assertEqual(launch_info["dump_name"], "dump.activeliquid.lammpstrj")
        self.assertEqual(launch_info["lmp_args"][:2], ["-in", "in.activeliquid.app"])
        self.assertIn("mips.ss.1000.2026.z0", launch_info["lmp_args"])
        # nothing written next to the originals
        self.assertEqual({p.name for p in ASSETS.iterdir()},
                         {"in.activeliquid", "in.activeliquid.long", "input.file", "mips.ss.1000.2026", "xlog.dt", "xl2", "MANIFEST.json"})

    def test_zero_z_copy_changes_only_atom_z(self):
        out = zero_z_data_copy(DATA)
        a, b = DATA.split("\n"), out.split("\n")
        self.assertEqual(len(a), len(b))
        changed = [(x, y) for x, y in zip(a, b) if x != y]
        self.assertEqual(len(changed), 1000)
        for x, y in changed:
            tx, ty = x.split(), y.split()
            self.assertEqual(tx[:4] + tx[5:], ty[:4] + ty[5:])
            self.assertEqual((tx[4], ty[4]), ("-0.1", "0.0"))
        self.assertIn("-0.1 0.1 zlo zhi", out)  # box unchanged


    def test_rotational_noise_sandbox(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection()), \
                mock.patch.object(SimulationRunner, "_launch", return_value={"success": True}) as launch:
            res = SimulationRunner().run_active_liquid({**GOOD, "rot_noise": True, "d_r": 0.3}, run_id="liq_rot")
        self.assertTrue(res["success"], res)
        d = self.runs / "liq_rot"
        self.assertEqual((d / "in.activeliquid.app").read_text(encoding="utf-8"),
                         add_rotational_noise(build_app_script(ORIGINAL)))
        params = json.loads((d / "params.json").read_text(encoding="utf-8"))
        self.assertIn("rotational noise", params["model"])
        self.assertEqual(params["values"]["d_r"], 0.3)
        args = launch.call_args.kwargs["launch"]["lmp_args"]
        self.assertEqual(args[args.index("rot_temp") + 1], repr(lp.rot_temp(0.3, 1.0)))

    def test_default_run_records_unchanged_model(self):
        with mock.patch.object(runner_mod, "detect_lammps", return_value=_detection()), \
                mock.patch.object(SimulationRunner, "_launch", return_value={"success": True}):
            SimulationRunner().run_active_liquid(GOOD, run_id="liq_plain")
        params = json.loads((self.runs / "liq_plain" / "params.json").read_text(encoding="utf-8"))
        self.assertEqual(params["model"], "reference model (dynamics unchanged)")


class TestActiveLiquidValidatorMode(unittest.TestCase):
    ALLOWED = {"mips.ss.1000.2026.z0", "xlog.dt", "xl2"}
    VARS = {"input": "mips.ss.1000.2026.z0", "dumpfile": lp.DUMP_FILE, "output": lp.OUTPUT_FILE}

    def check(self, text):
        return ScriptValidator().validate_active_liquid_script(text, self.ALLOWED, self.VARS)

    def test_derived_script_passes(self):
        res = self.check(build_app_script(ORIGINAL))
        self.assertTrue(res["valid"], res["errors"])
        self.assertEqual(res["warnings"], [])  # no liquid-protocol heuristics

    def test_rotational_noise_script_passes(self):
        res = ScriptValidator().validate_active_liquid_script(add_rotational_noise(build_app_script(ORIGINAL)),
                                                         self.ALLOWED, {**self.VARS, "rot_temp": "0.1"})
        self.assertTrue(res["valid"], res["errors"])

    def test_injected_shell_fails(self):
        res = self.check(build_app_script(ORIGINAL) + "\nshell rm -rf /\n")
        self.assertFalse(res["valid"])
        self.assertIn("'shell' is not allowed", res["errors"][0])

    def test_other_forbidden_commands(self):
        for line in ("python source x.py", "system ls", "quit now please", "dump d all atom 1 /tmp/x",
                     "write_data ../../x.data", "read_data other.data", "variable f file /etc/passwd",
                     "variable f file notcopied.txt", "include other.in", "log ../log.txt"):
            with self.subTest(line=line):
                self.assertFalse(self.check(build_app_script(ORIGINAL) + "\n" + line + "\n")["valid"])

    def test_bare_quit_allowed(self):
        self.assertTrue(self.check("units lj\nquit\n")["valid"])
        self.assertTrue(self.check("units lj\nquit 0\n")["valid"])

    def test_unresolved_input_variable_fails(self):
        res = ScriptValidator().validate_active_liquid_script("read_data ${input}\n", self.ALLOWED, {})
        self.assertFalse(res["valid"])


class TestCancel(_TmpRuns):
    def test_cancel_terminates_and_marks_cancelled(self):
        work = self.runs / "liq_cancel"
        work.mkdir()
        launch = {"mode": "active_liquid", "executable": sys.executable, "no_synthetic": True,
                  "dump_name": "dump.x", "lmp_args": ["-c", "import time\nprint('Step 0', flush=True)\ntime.sleep(60)"]}
        with mock.patch.object(runner_mod, "render_final_frame", return_value={"available": False}):
            SimulationRunner()._launch("liq_cancel", work, work / "in.x", "units lj\n", "lj", ["element"], {},
                                       "t", False, launch=launch)
            for _ in range(100):
                st = get_run_state("liq_cancel")
                if st["stdout_lines"]:
                    break
                time.sleep(0.05)
            t0 = time.time()
            res = cancel_run("liq_cancel", grace_seconds=2)
            self.assertTrue(res["success"], res)
            self.assertLess(time.time() - t0, 10)
            for _ in range(100):
                if not runner_mod._procs.get("liq_cancel") and get_run_state("liq_cancel").get("runtime_seconds"):
                    break
                time.sleep(0.05)
        st = get_run_state("liq_cancel")
        self.assertEqual(st["status"], "cancelled")
        self.assertIn("cancelled", st["error"])
        self.assertFalse(cancel_run("liq_cancel")["success"])  # already finished
        self.assertFalse(cancel_run("no_such_run")["success"])


@unittest.skipUnless(runner_mod.detect_lammps().get("detected") and SimulationRunner().active_liquid_preflight()["ok"],
                     "no LAMMPS binary with DIPOLE and BROWNIAN")
class TestRealActiveLiquidRun(_TmpRuns):
    def test_short_run_on_real_binary(self):
        res = SimulationRunner().run_active_liquid(GOOD, run_id="liq_real", sync=True)
        self.assertEqual(res["status"], "completed", res.get("error"))
        self.assertFalse(res["is_synthetic"])
        self.assertTrue(res["engine"].startswith(("Local Binary", "WSL2 Ubuntu")), res["engine"])
        d = self.runs / "liq_real"
        self.assertTrue((d / "final.activeliquid.data").exists())
        self.assertTrue((d / "dump.activeliquid.lammpstrj").exists())
        st = get_run_state("liq_real")
        self.assertGreaterEqual(len(st["frames"]), 9)
        self.assertTrue(any("Step" in l for l in st["stdout_lines"]))

    def test_headings_frozen_by_default_and_diffuse_with_rotational_noise(self):
        from app.lammps.active_liquid_analysis import summarize_run
        changes = {}
        for rid, extra in (("liq_frozen", {}), ("liq_rotating", {"rot_noise": True, "d_r": 1.0})):
            res = SimulationRunner().run_active_liquid({**GOOD, **extra}, run_id=rid, sync=True, render=False)
            self.assertEqual(res["status"], "completed", res.get("error"))
            changes[rid] = summarize_run(self.runs / rid)["heading_first_to_last_deg"]
        self.assertEqual(changes["liq_frozen"]["max"], 0.0)
        # D_r = 1 over 4.5 tau: rms angle sqrt(2 D_r t) = 3 rad, so the mean change is tens of degrees
        self.assertGreater(changes["liq_rotating"]["mean"], 20.0)


class TestActiveLiquidAnalysis(unittest.TestCase):
    def test_summarize_run_matches_headings_by_atom_id(self):
        from app.lammps.active_liquid_analysis import summarize_run
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, d, True)
        (d / "params.json").write_text(json.dumps({"values": {"a_force": 1.0, "damp": 1.0, "input": "init.data"}}))
        (d / "log.lammps").write_text("Step c_msd[4]\n0 0.0\n10 1.2\n")
        # Atom rows swap order between frame 0 and frame 10 while headings stay unchanged.
        dump = ("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 10\n0 10\n-0.1 0.1\n"
                "ITEM: ATOMS id x y vx vy mux muy f_f5[1] f_f5[2]\n"
                "1 1 1 1 0 1 0 0 0\n2 2 2 -1 0 -1 0 0 0\n"
                "ITEM: TIMESTEP\n10\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 10\n0 10\n-0.1 0.1\n"
                "ITEM: ATOMS id x y vx vy mux muy f_f5[1] f_f5[2]\n"
                "2 2 2 -1 0 -1 0 0 0\n1 1 1 1 0 1 0 0 0\n")
        (d / lp.DUMP_FILE).write_text(dump, encoding="utf-8")
        res = summarize_run(d, with_headings=True)
        self.assertEqual(res["heading_first_to_last_deg"], {"max": 0.0, "mean": 0.0})


if __name__ == "__main__":
    unittest.main()
