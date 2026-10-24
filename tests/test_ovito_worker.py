"""OVITO rendering runs in a separate worker process with an offscreen Qt platform."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app.lammps import ovito_renderer
from app.lammps.ovito_render_worker import RESULT_MARKER, qt_platform


class TestOvitoWorkerIsolation(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.dump = self.tmp / "dump.lammpstrj"
        self.dump.write_text("ITEM: TIMESTEP\n0\n", encoding="utf-8")
        self.png = self.tmp / "render.png"

    def test_worker_module_headless_env_and_cwd(self):
        fake = subprocess.CompletedProcess([], 0, stdout=RESULT_MARKER + json.dumps({"available": True}), stderr="")
        with mock.patch.object(ovito_renderer.subprocess, "run", return_value=fake) as run:
            res = ovito_renderer.render_final_frame(self.dump, self.png, units="lj")
        self.assertEqual(res, {"available": True})
        cmd = run.call_args.args[0]
        self.assertEqual(cmd[1:3], ["-m", "app.lammps.ovito_render_worker"])
        self.assertEqual(json.loads(cmd[3])["units"], "lj")
        kwargs = run.call_args.kwargs
        # headless Qt platform, never a display server (xcb/wayland)
        self.assertEqual(kwargs["env"]["QT_QPA_PLATFORM"], qt_platform())
        self.assertIn(kwargs["env"]["QT_QPA_PLATFORM"], ("ovitoheadless", "offscreen"))
        self.assertTrue((Path(kwargs["cwd"]) / "app" / "lammps" / "ovito_render_worker.py").exists())

    def test_worker_abort_is_reported_not_raised(self):
        # e.g. Qt calling abort(): SIGABRT, no result line
        fake = subprocess.CompletedProcess([], -6, stdout="", stderr="qt.qpa.plugin: could not load")
        with mock.patch.object(ovito_renderer.subprocess, "run", return_value=fake):
            res = ovito_renderer.render_final_frame(self.dump, self.png)
        self.assertFalse(res["available"])
        self.assertIn("-6", res["reason"])

    def test_real_worker_returns_structured_result(self):
        # Without OVITO installed, or with this unparsable dump, the worker still answers in JSON
        res = ovito_renderer.render_final_frame(self.dump, self.png)
        self.assertIn("available", res)
        self.assertFalse(res["available"])


if __name__ == "__main__":
    unittest.main()
