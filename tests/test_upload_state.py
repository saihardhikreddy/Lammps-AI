"""A starting state of the user's own: the data-file check, the saved file, and the upload endpoint."""
import json
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.lammps import active_liquid_config as cfg
from app.lammps import active_liquid_params as params
from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN

REF = Path(__file__).resolve().parent.parent / "app" / "assets" / "active_liquid" / "mips.ss.1000.2026"


def data_file(rows, n=None, header_extra="", sections=""):
    n = len(rows) if n is None else n
    body = "\n".join(rows)
    return (f"my state\n\n{n} atoms\n1 atom types\n{header_extra}\n0 10 xlo xhi\n0 10 ylo yhi\n-0.1 0.1 zlo zhi\n\n"
            f"Atoms # hybrid\n\n{body}\n{sections}")


GOOD = ["1 1 1 1 0 0 1 0 0 1 1.9 0 0 0", "2 1 5 5 0 0 0 1 0 1 1.9 0 0 0"]


class TestCheck(unittest.TestCase):
    def test_the_reference_file_passes(self):
        r = cfg.check_upload(REF.read_text())
        self.assertTrue(r["ok"], r["errors"])
        self.assertEqual(r["info"]["n_atoms"], 1000)
        self.assertEqual(r["warnings"], [])

    def test_a_small_valid_file(self):
        r = cfg.check_upload(data_file(GOOD))
        self.assertTrue(r["ok"], r["errors"])
        self.assertAlmostEqual(r["info"]["lx"], 10.0)

    def test_rows_without_image_flags_and_a_velocities_section(self):
        rows = [r.rsplit(" ", 3)[0] for r in GOOD]
        vel = "\nVelocities\n\n1 0 0 0 0 0 0\n2 0 0 0 0 0 0\n"
        self.assertTrue(cfg.check_upload(data_file(rows, sections=vel))["ok"])

    def assertRejected(self, text, words):
        r = cfg.check_upload(text)
        self.assertFalse(r["ok"])
        self.assertIn(words, " ".join(r["errors"]))

    def test_problems_are_named(self):
        self.assertRejected("", "empty")
        self.assertRejected(data_file(GOOD, n=3), "header says 3 atoms")
        self.assertRejected(data_file(GOOD).replace("1 atom types", "2 atom types"), "one type")
        self.assertRejected(data_file(["1 2 1 1 0 0 1 0 0 1 1.9 0 0 0", GOOD[1]]), "type 2")
        self.assertRejected(data_file(["1 1 11 1 0 0 1 0 0 1 1.9 0 0 0", GOOD[1]]), "outside the box")
        self.assertRejected(data_file(["1 1 1 1 0 0 0 0 0 1 1.9 0 0 0", GOOD[1]]), "dipole")
        self.assertRejected(data_file(["1 1 1 1 0 0 1 0 0 1 1.9 0 0 0", "1 1 5 5 0 0 0 1 0 1 1.9 0 0 0"]), "used twice")
        self.assertRejected(data_file(["1 1 1 1 0 0 1 0 0 1"] + GOOD[1:]), "expected 11 or 14")
        self.assertRejected(data_file(GOOD, sections="\nBonds\n\n1 1 1 2\n"), "Bonds")
        self.assertRejected(data_file(GOOD, header_extra="1 bonds"), "not used by this model")
        self.assertRejected(data_file(GOOD).replace("-0.1 0.1 zlo zhi", ""), "zlo zhi")
        self.assertRejected(data_file(GOOD).replace("0 10 xlo xhi", "0 2 xlo xhi"), "box sides")

    def test_overlaps_and_non_unit_dipoles_are_warnings(self):
        r = cfg.check_upload(data_file(["1 1 1 1 0 0 2 0 0 1 1.9 0 0 0", "2 1 1.3 1 0 0 0 1 0 1 1.9 0 0 0"]))
        self.assertTrue(r["ok"], r["errors"])
        text = " ".join(r["warnings"])
        self.assertIn("closer than 0.8", text)
        self.assertIn("not unit length", text)

    def test_overlaps_across_the_periodic_edge(self):
        r = cfg.check_upload(data_file(["1 1 0.1 5 0 0 1 0 0 1 1.9 0 0 0", "2 1 9.95 5 0 0 1 0 0 1 1.9 0 0 0"]))
        self.assertIn("1 pair(s)", " ".join(r["warnings"]))


class TestSave(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_saved_as_a_data_file_choice(self):
        rec = cfg.save_upload("../../evil name.data", data_file(GOOD), self.dir)
        self.assertEqual(rec["name"], "user_evil_name.data")
        self.assertTrue((self.dir / rec["name"]).is_file())
        self.assertIn(rec["name"], cfg.generated_files(self.dir))
        with mock.patch("app.config.CONFIGS_DIR", self.dir):
            self.assertIn(rec["name"], params.data_files())
            self.assertEqual(params.data_path(rec["name"]), self.dir / rec["name"])

    def test_same_file_reuses_the_name_a_different_one_gets_a_suffix(self):
        a = cfg.save_upload("s.data", data_file(GOOD), self.dir)["name"]
        self.assertEqual(cfg.save_upload("s.data", data_file(GOOD), self.dir)["name"], a)
        other = data_file(["1 1 2 2 0 0 1 0 0 1 1.9 0 0 0", GOOD[1]])
        self.assertEqual(cfg.save_upload("s.data", other, self.dir)["name"], "user_s_2.data")

    def test_invalid_files_are_not_saved(self):
        with self.assertRaises(cfg.ConfigError):
            cfg.save_upload("bad.data", "nonsense", self.dir)
        self.assertEqual(list(self.dir.iterdir()), [])


class TestEndpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def post(self, data, token=True):
        h = {"Content-Type": "application/json"}
        if token:
            h["X-Session-Token"] = SESSION_TOKEN
        req = urllib.request.Request(self.base + "/api/active-liquid/config/upload", data=json.dumps(data).encode(),
                                     headers=h, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_upload_then_validate_with_it(self):
        d = Path(tempfile.mkdtemp())
        try:
            with mock.patch("app.config.CONFIGS_DIR", d):
                self.assertEqual(self.post({"filename": "a.data", "text": data_file(GOOD)}, token=False)[0], 403)
                status, data = self.post({"filename": "mine.data", "text": data_file(GOOD)})
                self.assertEqual(status, 200, data)
                self.assertEqual(data["name"], "user_mine.data")
                self.assertIn("user_mine.data", data["choices"])
                self.assertEqual(data["info"]["n_atoms"], 2)
                v = params.validate({"input": "user_mine.data"})
                self.assertNotIn("input", v["errors"])
                status, data = self.post({"filename": "bad.data", "text": data_file(GOOD, n=5)})
                self.assertEqual(status, 400)
                self.assertIn("header says 5 atoms", " ".join(data["fields"].values()))
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
