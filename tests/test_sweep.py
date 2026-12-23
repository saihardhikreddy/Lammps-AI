"""Parameter sweeps: value parsing, planning/validation, endpoints, and a real parallel sweep."""
import json
import shutil
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.lammps import runner as runner_mod
from app.lammps import sweep as sw
from app.lammps.runner import SimulationRunner

BASE = {"nequil": 1000, "nprod": 1000, "dump_every": 100, "thermo_every": 100}


class TestParseValues(unittest.TestCase):
    def test_forms(self):
        self.assertEqual(sw.parse_values([1, "2", 0.5]), [0.5, 1.0, 2.0])
        self.assertEqual(sw.parse_values("1, 0.5 ,2,2"), [0.5, 1.0, 2.0])
        self.assertEqual(sw.parse_values("0.5:2:0.5"), [0.5, 1.0, 1.5, 2.0])
        self.assertEqual(sw.parse_values(3), [3.0])

    def test_rejections(self):
        for bad in ("", "1; shell rm", "nan", "inf", "1:0:1", "0:1:0", "0:100:1", [True], [None], {"a": 1},
                    ",".join(str(i) for i in range(1, 20))):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    sw.parse_values(bad)


class TestPlan(unittest.TestCase):
    def test_grid(self):
        combos = sw.plan(BASE, "0.5,1", [1, 2])
        self.assertEqual([(c["a_force"], c["damp"]) for c in combos], [(0.5, 1), (0.5, 2), (1, 1), (1, 2)])
        self.assertEqual(combos[3]["estimates"]["v0"], 2.0)

    def test_errors(self):
        with self.assertRaises(sw.SweepError) as cm:
            sw.plan({**BASE, "a_force": 1}, "1", "1")
        self.assertIn("params", cm.exception.errors)
        with self.assertRaises(sw.SweepError) as cm:
            sw.plan(BASE, "1:16:1", "1:8:1")  # 128 runs
        self.assertIn("grid", cm.exception.errors)
        with self.assertRaises(sw.SweepError) as cm:
            sw.plan(BASE, "1, 30", "1")  # 30 * 1 * 0.005 = 0.15 sigma/step: v0 guard
        self.assertIn("a_force=30, damp=1", cm.exception.errors)
        with self.assertRaises(sw.SweepError) as cm:
            sw.plan({**BASE, "bogus": 1}, "1", "1")
        with self.assertRaises(sw.SweepError):
            sw.plan(BASE, "x", "1")

    def test_zero_runtime_terminal_run_is_not_stuck_running(self):
        mgr = sw.SweepManager(SimulationRunner())
        run = {"run_id": "sweep_zero_rt", "status": "running", "error": None,
               "runtime_seconds": None, "started": time.time(), "metrics": None}
        fake_state = {"status": "error", "error": "boom", "runtime_seconds": 0.0}
        with mock.patch.object(sw, "get_run_state", return_value=fake_state):
            mgr._check(run)
        self.assertEqual(run["status"], "error")
        self.assertEqual(run["error"], "boom")
        self.assertEqual(run["runtime_seconds"], 0.0)


class TestEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN
        cls.token = SESSION_TOKEN
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _req(self, path, data=None, token=True):
        h = {"Content-Type": "application/json"}
        if token:
            h["X-Session-Token"] = self.token
        req = urllib.request.Request(self.base + path, data=json.dumps(data).encode() if data is not None else None,
                                     headers=h, method="POST" if data is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_token_required_and_validation(self):
        self.assertEqual(self._req("/api/active-liquid/sweep", {"a_force": "1", "damp": "1"}, token=False)[0], 403)
        self.assertEqual(self._req("/api/active-liquid/sweep?id=x", token=False)[0], 403)
        status, data = self._req("/api/active-liquid/sweep", {"params": BASE, "a_force": "1;rm", "damp": "1"})
        self.assertEqual(status, 400)
        self.assertIn("a_force", data["fields"])
        status, data = self._req("/api/active-liquid/sweep", {"params": BASE, "a_force": "1", "damp": "1", "parallel": 0})
        self.assertEqual((status, list(data["fields"])), (400, ["parallel"]))
        self.assertEqual(self._req("/api/active-liquid/sweep?id=../x")[0], 404)
        self.assertEqual(self._req("/api/active-liquid/sweep/cancel", {"sweep_id": "nope"})[0], 409)


@unittest.skipUnless(SimulationRunner().active_liquid_preflight()["ok"], "no LAMMPS binary with DIPOLE and BROWNIAN")
class TestRealSweep(unittest.TestCase):
    def setUp(self):
        self.runs = Path(tempfile.mkdtemp())
        for mod in (runner_mod, sw):
            p = mock.patch.object(mod, "RUNS_DIR", self.runs)
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.runs, True)

    def test_parallel_grid_with_metrics(self):
        mgr = sw.SweepManager(SimulationRunner())
        sweep = mgr.start(BASE, "0.5, 1", "1, 2", parallel=4)
        t0 = time.time()
        while not sweep.finished_at and time.time() - t0 < 120:
            time.sleep(0.2)
        snap = sweep.snapshot()
        self.assertTrue(snap["finished"])
        self.assertEqual(snap["counts"], {"completed": 4}, [r["error"] for r in snap["runs"]])
        for r in snap["runs"]:
            m = r["metrics"]
            self.assertEqual(m["frames"], 10)
            self.assertGreater(m["mean_speed"], 0)
            self.assertAlmostEqual(m["speed_ratio"], m["mean_speed"] / r["v0"])
            self.assertIsNotNone(m["final_msd_total"])
            # sweep runs keep no frames in memory and skip rendering
            st = runner_mod.get_run_state(r["run_id"])
            if st:
                self.assertEqual(st["frames"], [])
                self.assertIn("skipped", st["render_result"]["reason"])
        starts = sorted(r["started"] for r in sweep.runs)
        self.assertLess(starts[-1] - starts[0], 2.0)  # all four started together (parallel = 4)
        csv = sw.results_csv(snap)
        self.assertEqual(len(csv.strip().splitlines()), 5)

    def test_cancel(self):
        mgr = sw.SweepManager(SimulationRunner())
        sweep = mgr.start({**BASE, "nequil": 2_000_000}, "0.5, 1, 1.5", "1", parallel=1)
        time.sleep(1.0)
        self.assertTrue(mgr.cancel(sweep.id))
        t0 = time.time()
        while not sweep.finished_at and time.time() - t0 < 30:
            time.sleep(0.2)
        self.assertEqual(sweep.snapshot()["counts"], {"cancelled": 3})


if __name__ == "__main__":
    unittest.main()
