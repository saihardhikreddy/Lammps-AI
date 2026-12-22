"""LAMMPS status endpoint, live-run summary, batched console, viewer export wiring, potentials lookup."""
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.lammps import runner as runner_mod
from app.lammps.runner import SimulationRunner, _run_progress, live_runs
from app.ui import server as server_mod

STATIC = Path(__file__).resolve().parent.parent / "app" / "ui" / "static"


class TestRunProgress(unittest.TestCase):
    def test_active_liquid_stages_and_step(self):
        self.assertEqual(_run_progress("active_liquid", []), {"stage": "Starting", "step": None})
        self.assertEqual(_run_progress("active_liquid", ["Setting up cg style minimization ..."])["stage"], "Minimize")
        lines = ["Setting up cg style minimization ...", "Setting up Verlet run ...",
                 "Step Temp TotEng", "   11500   0.17  0.19  0.01", "WARNING: something 3 4"]
        self.assertEqual(_run_progress("active_liquid", lines), {"stage": "Equilibration", "step": 11500})
        self.assertEqual(_run_progress("active_liquid", lines + ["Setting up Verlet run ..."])["stage"], "Production")

    def test_generated_script_is_running_once_thermo_appears(self):
        self.assertEqual(_run_progress("generated", ["  100 1.0 -5.2"]), {"stage": "Running", "step": 100})

    def test_live_runs_lists_only_unfinished_runs(self):
        states = {"a": {"status": "running", "mode": "active_liquid", "start_time": 0, "total_steps": 1000,
                        "stdout_lines": ["Setting up Verlet run ...", "  500 1 2 3"], "frames": [1, 2]},
                  "b": {"status": "completed", "mode": "generated", "stdout_lines": [], "frames": []}}
        with mock.patch.dict(runner_mod._run_states, states, clear=True):
            runs = live_runs()
        self.assertEqual([r["run_id"] for r in runs], ["a"])
        self.assertEqual((runs[0]["stage"], runs[0]["step"], runs[0]["percent"], runs[0]["frames"]),
                         ("Equilibration", 500, 50.0, 2))


class TestStatusEndpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server_mod.LAMMPSRequestHandler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, token=True):
        h = {"X-Session-Token": server_mod.SESSION_TOKEN} if token else {}
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + "/api/lammps/status", headers=h)) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, None

    def test_requires_token(self):
        self.assertEqual(self.get(token=False)[0], 403)

    def test_reports_lammps_and_runs(self):
        status, data = self.get()
        self.assertEqual(status, 200)
        lmp = data["lammps"]
        for key in ("detected", "executable", "version_short", "package_count", "required_packages", "active_liquid_ready"):
            self.assertIn(key, lmp)
        self.assertEqual(set(lmp["required_packages"]), {"DIPOLE", "BROWNIAN"})
        self.assertIsInstance(data["runs"], list)

    def test_not_found_is_reported(self):
        det = {"detected": False, "executable": None, "packages": [], "version": "Not Detected"}
        with mock.patch.object(server_mod, "detect_lammps", return_value=det):
            lmp = server_mod.lammps_status()["lammps"]
        self.assertFalse(lmp["detected"])
        self.assertFalse(lmp["active_liquid_ready"])
        self.assertEqual(lmp["required_packages"], {"DIPOLE": False, "BROWNIAN": False})


class TestConsoleIsBatched(unittest.TestCase):
    """Appending each console line with innerText += froze the window on long runs (quadratic)."""

    def test_no_per_line_innerText_append(self):
        app = (STATIC / "app.js").read_text(encoding="utf-8")
        code = "\n".join(l for l in app.splitlines() if not l.lstrip().startswith("//"))
        self.assertFalse("innerText +=" in code, "a per-line innerText append is back in app.js")
        self.assertIn("function terminalWrite(text)", app)
        self.assertIn("requestAnimationFrame(terminalFlush)", app)
        self.assertIn("TERMINAL_MAX_LINES", app)

    def test_progress_bar_updates_once_per_frame(self):
        js = (STATIC / "active-liquid-runner.js").read_text(encoding="utf-8")
        on_log = js.split("function onLog(line)", 1)[1].split("\n    }\n", 1)[0]
        self.assertNotIn('$("liq-progress-text").textContent', on_log)


class TestUiWiring(unittest.TestCase):
    def test_status_pill_and_export_buttons(self):
        index = (STATIC / "index.html").read_text(encoding="utf-8")
        for needle in ('id="lmp-status-pill"', '<script src="lammps-status.js"></script>',
                       '<script src="gif-encoder.js"></script>', '<script src="viewer-export.js"></script>',
                       'onclick="trajSavePNG()"', 'onclick="trajSaveGIF()"'):
            self.assertIn(needle, index)
        self.assertIn("/api/lammps/status", (STATIC / "lammps-status.js").read_text(encoding="utf-8"))

    def test_gif_palette_layout(self):
        enc = (STATIC / "gif-encoder.js").read_text(encoding="utf-8")
        self.assertIn('o.ascii("GIF89a")', enc)
        self.assertIn('o.ascii("NETSCAPE2.0")', enc)
        self.assertIn("byte(0x3b)", enc)   # trailer


class TestPotentialsLookup(unittest.TestCase):
    def test_pip_installed_lammps_in_a_user_venv_is_found_without_env_var(self):
        with tempfile.TemporaryDirectory() as home:
            pots = Path(home, ".venvs", "md", "lib", "python3.12", "site-packages", "lammps", "share", "lammps", "potentials")
            pots.mkdir(parents=True)
            env = {k: v for k, v in os.environ.items() if k not in ("LAMMPS_POTENTIALS", "CONDA_PREFIX")}
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch.object(Path, "home", return_value=Path(home)), \
                    mock.patch("importlib.util.find_spec", return_value=None), \
                    mock.patch.object(Path, "exists", lambda p: str(p).startswith(home) and os.path.exists(p)):
                found = SimulationRunner()._find_potentials_dir(os.path.join(home, "bin", "lmp"))
            self.assertEqual(found, pots)

    def test_env_var_still_wins(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"LAMMPS_POTENTIALS": d}):
            self.assertEqual(SimulationRunner()._find_potentials_dir("/nonexistent/bin/lmp"), Path(d))


if __name__ == "__main__":
    unittest.main()
