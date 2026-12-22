"""OVITO post-run for 2D WCA discs: Qt platform choice and the g(r) cutoff search window."""
import importlib.util
import math
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app.lammps import ovito_render_worker as worker
from app.lammps.ovito_renderer import find_first_rdf_minimum


class TestQtPlatform(unittest.TestCase):
    def _spec(self, with_plugin):
        root = Path(tempfile.mkdtemp())
        (root / "plugins" / "platforms").mkdir(parents=True)
        if with_plugin:
            (root / "plugins" / "platforms" / "libqovitoheadless.so").write_bytes(b"")
        return mock.Mock(submodule_search_locations=[str(root)])

    def test_uses_ovitos_headless_plugin_when_shipped(self):
        with mock.patch.object(worker.importlib.util, "find_spec", return_value=self._spec(True)):
            self.assertEqual(worker.qt_platform(), "ovitoheadless")

    def test_falls_back_to_offscreen(self):
        with mock.patch.object(worker.importlib.util, "find_spec", return_value=self._spec(False)):
            self.assertEqual(worker.qt_platform(), "offscreen")
        with mock.patch.object(worker.importlib.util, "find_spec", return_value=None):
            self.assertEqual(worker.qt_platform(), "offscreen")


class TestWcaDiscCutoff(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec("numpy"), "numpy is an optional extra (OVITO rendering)")
    def test_lj_window_finds_minimum_between_contact_and_sqrt3_shells(self):
        # g(r) shaped like the active-liquid system (area fraction ~0.34, clustered): contact peak at
        # 2^(1/6) = 1.12 sigma, next hexagonal shell at sqrt(3) * 1.12 = 1.94 sigma
        r = [0.02 * i for i in range(1, 126)]
        g = [0.0 if x < 1.0 else 1.0 + 7.0 * math.exp(-((x - 1.12) / 0.05) ** 2)
             + 0.6 * math.exp(-((x - 1.94) / 0.08) ** 2) - 0.5 * math.exp(-((x - 1.6) / 0.15) ** 2) for x in r]
        cut = find_first_rdf_minimum(r, g, "lj")
        self.assertIsNotNone(cut)
        self.assertTrue(1.12 < cut < 1.94, cut)

    def test_no_peak_gives_none(self):
        r = [0.02 * i for i in range(1, 126)]
        self.assertIsNone(find_first_rdf_minimum(r, [1.0] * len(r), "lj"))


if __name__ == "__main__":
    unittest.main()
