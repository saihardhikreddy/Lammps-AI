"""Static checks on the Runner UI files: 2D viewer wiring and the labelling rules for the active-liquid model."""
import re
import unittest
from pathlib import Path

STATIC = Path(__file__).resolve().parent.parent / "app" / "ui" / "static"


class TestActiveLiquidUILabels(unittest.TestCase):
    def setUp(self):
        self.viewer2d = (STATIC / "trajectory-viewer-2d.js").read_text(encoding="utf-8")
        self.runner_js = (STATIC / "active-liquid-runner.js").read_text(encoding="utf-8")
        self.index = (STATIC / "index.html").read_text(encoding="utf-8")

    def test_2d_viewer_is_loaded_and_has_its_canvas(self):
        self.assertIn('<script src="trajectory-viewer-2d.js"></script>', self.index)
        self.assertIn('<script src="active-liquid-runner.js"></script>', self.index)
        self.assertIn('id="trajectory-canvas-2d"', self.index)

    def test_virial_is_not_called_pressure(self):
        for line in self.viewer2d.splitlines():
            if "c_lstress" in line and "label" in line:
                self.assertIn("virial", line)
                self.assertIn("energy units", line)
                self.assertNotRegex(line.lower(), r"label: \"[^\"]*pressure")

    def test_no_temperature_colour_mode(self):
        labels = re.findall(r'label: "([^"]+)"', self.viewer2d)
        self.assertTrue(labels)
        self.assertFalse([l for l in labels if "temperature" in l.lower()])

    def test_msd_total_label_and_wrapped_coordinates(self):
        self.assertIn('"c_msd[4]": "MSD (total)"', self.runner_js)
        self.assertIn("fields.x", self.viewer2d)
        self.assertNotIn("fields.xu", self.viewer2d)

    def test_model_not_labelled_abp_or_mips(self):
        for text in (self.viewer2d, self.runner_js, self.index):
            visible = re.sub(r"mips\.ss\.1000\.2026", "", text)  # the data file name is allowed
            self.assertNotRegex(visible, r"\bABP\b|\bMIPS\b|active Brownian")


if __name__ == "__main__":
    unittest.main()


class TestRunWithoutWebGL2(unittest.TestCase):
    """Without WebGL2 a run must still start: the viewers are not installed, so nothing throws."""

    def setUp(self):
        self.app = (STATIC / "app.js").read_text(encoding="utf-8")
        self.runner_js = (STATIC / "active-liquid-runner.js").read_text(encoding="utf-8")

    def test_3d_viewer_without_gl_is_not_installed(self):
        body = self.app.split("function initTrajViewerIfNeeded()", 1)[1].split("\n}\n", 1)[0]
        self.assertIn("if (!viewer.gl)", body)
        self.assertLess(body.index("if (!viewer.gl)"), body.index("window.activeTrajViewer = viewer"))

    def test_2d_viewer_construction_is_guarded(self):
        body = self.app.split("function setTrajViewerDimension(dim)", 1)[1].split("\n}\n", 1)[0]
        self.assertRegex(body, r"try \{\s*window\.traj2DViewer = new ActiveLiquidViewer2D")

    def test_unconfirmed_default_note_is_not_repeated_as_an_error(self):
        self.assertIn('msg.startsWith("default unconfirmed")', self.runner_js)

    def test_reset_to_defaults_button(self):
        index = (STATIC / "index.html").read_text(encoding="utf-8")
        self.assertIn('onclick="liqResetDefaults()"', index)
        self.assertIn("window.liqResetDefaults = function", self.runner_js)
        self.assertNotIn("lecturer", self.runner_js.lower())

    def test_rotational_noise_switch_is_optional_and_labelled(self):
        self.assertIn('if (e.type === "bool")', self.runner_js)
        self.assertIn("Turning it on changes the reference dynamics", self.runner_js)
        self.assertIn("info.script_rot_noise", self.runner_js)


class Test2DViewerLayout(unittest.TestCase):
    def setUp(self):
        self.app = (STATIC / "app.js").read_text(encoding="utf-8")
        self.viewer2d = (STATIC / "trajectory-viewer-2d.js").read_text(encoding="utf-8")

    def test_box_is_fitted_above_the_playback_bar(self):
        self.assertIn("_bottomInset(rect)", self.viewer2d)
        self.assertIn("rect.height - this._bottomInset(rect)", self.viewer2d)

    def test_2d_mode_relabels_the_player_and_hides_3d_controls(self):
        body = self.app.split("function setTrajViewerDimension(dim)", 1)[1].split("\n}\n", 1)[0]
        self.assertIn('show("btn-traj-run-sim", !is2d)', body)
        self.assertIn('show("traj-sim-preset-select", !is2d)', body)
        self.assertIn("Trajectory (2D, top view)", body)


class TestNoLecturerWording(unittest.TestCase):
    """The app, README and docs describe the active-liquid model without reference to a lecturer."""

    def test_no_lecturer_in_user_facing_files(self):
        root = STATIC.parent.parent.parent
        files = [*STATIC.glob("*.html"), *STATIC.glob("*.js"), root / "README.md", *(root / "docs").glob("*.md"),
                 *(root / "app").rglob("*.py")]
        hits = [str(f.relative_to(root)) for f in files if "lecturer" in f.read_text(encoding="utf-8").lower()]
        self.assertEqual(hits, [])


class TestDemoButton(unittest.TestCase):
    def test_demo_button_fills_from_server_values(self):
        index = (STATIC / "index.html").read_text(encoding="utf-8")
        js = (STATIC / "active-liquid-runner.js").read_text(encoding="utf-8")
        self.assertIn('onclick="liqDemoValues()"', index)
        self.assertIn("window.liqDemoValues = function", js)
        self.assertIn("info.demo", js)


class TestGeneralWording(unittest.TestCase):
    """The UI speaks of simulations in general, and does not advertise solid mechanics (refused as out of scope)."""

    def test_no_solid_state_features_advertised(self):
        index = (STATIC / "index.html").read_text(encoding="utf-8")
        for phrase in ("Tersoff", "Standard Metals", "12 (FCC)", "tensile"):
            self.assertNotIn(phrase, index)
        self.assertIn("Simulations that simply work.", index)
        self.assertIn('<span class="liq" data-text="system">system</span>', index)
        for phrase in ("Describe a liquid", "Liquid simulations that", ">Active liquid<", "Supported liquids"):
            self.assertNotIn(phrase, index)
