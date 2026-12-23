"""Run-file downloads and exports: listing, single files, zip, XYZ and extended XYZ."""
import io
import json
import os
import shutil
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path

from app.config import RUNS_DIR
from app.lammps import run_files
from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN

DUMP_2D = """ITEM: TIMESTEP
100
ITEM: NUMBER OF ATOMS
2
ITEM: BOX BOUNDS pp pp pp
0 10
0 20
-0.1 0.1
ITEM: ATOMS id type x y vx vy mux muy c_lstress[1]
1 1 1.0 2.0 0.5 0.0 1 0 -0.25
2 1 3.0 4.0 0.0 0.5 0 1 0.75
ITEM: TIMESTEP
200
ITEM: NUMBER OF ATOMS
2
ITEM: BOX BOUNDS pp pp pp
0 10
0 20
-0.1 0.1
ITEM: ATOMS id type x y vx vy mux muy c_lstress[1]
1 1 1.5 2.0 0.5 0.0 1 0 -0.25
2 1 3.0 4.5 0.0 0.5 0 1 0.75
ITEM: TIMESTEP
300
ITEM: NUMBER OF ATOMS
2
"""

DUMP_3D_SCALED = """ITEM: TIMESTEP
0
ITEM: NUMBER OF ATOMS
1
ITEM: BOX BOUNDS pp pp ff
0 10
0 10
0 4
ITEM: ATOMS id type element xs ys zs
7 2 Cu 0.5 0.25 0.5
"""


class TestWriters(unittest.TestCase):
    def setUp(self):
        self.dir = RUNS_DIR / "test_run_files_tmp"
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / "dump.activeliquid.lammpstrj").write_text(DUMP_2D)
        (self.dir / "log.lammps").write_text("LAMMPS log\n")
        (self.dir / ".hidden").write_text("secret")
        (self.dir / "sub").mkdir(exist_ok=True)
        link = self.dir / "link.txt"
        if not link.exists():
            try:
                os.symlink("/etc/hostname", link)
            except OSError:   # Windows without Developer Mode cannot make symlinks; the rest still runs
                pass

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_list_skips_hidden_dirs_and_symlinks(self):
        names = [f["name"] for f in run_files.list_files(self.dir)]
        self.assertEqual(names, ["dump.activeliquid.lammpstrj", "log.lammps"])
        for bad in (".hidden", "link.txt", "sub", "../x", "", None):
            self.assertIsNone(run_files.safe_file(self.dir, bad))

    def test_xyz(self):
        out = io.StringIO()
        self.assertEqual(run_files.write_xyz(self.dir / "dump.activeliquid.lammpstrj", out), 2)  # partial 3rd frame skipped
        lines = out.getvalue().split("\n")
        self.assertEqual(lines[0], "2")
        self.assertEqual(lines[2].split(), ["X", "1.0", "2.0", "0.0"])

    def test_extxyz(self):
        out = io.StringIO()
        run_files.write_xyz(self.dir / "dump.activeliquid.lammpstrj", out, extended=True)
        lines = out.getvalue().split("\n")
        self.assertIn('Lattice="10.0 0.0 0.0 0.0 20.0 0.0 0.0 0.0 0.2"', lines[1])
        self.assertIn("Properties=species:S:1:pos:R:3:id:I:1:lmp_type:I:1:velo:R:3:dipole:R:3:c_lstress_1:R:1", lines[1])
        self.assertIn('pbc="T T T"', lines[1])
        self.assertEqual(lines[2].split(), ["X", "1.0", "2.0", "0.0", "1", "1", "0.5", "0.0", "0.0", "1", "0", "0.0", "-0.25"])

    def test_scaled_positions_element_and_pbc(self):
        p = self.dir / "dump.cu"
        p.write_text(DUMP_3D_SCALED)
        out = io.StringIO()
        run_files.write_xyz(p, out, extended=True)
        lines = out.getvalue().split("\n")
        self.assertIn('pbc="T T F"', lines[1])
        self.assertEqual(lines[2].split()[:4], ["Cu", "5.0", "2.5", "2.0"])

    def test_scaled_unwrapped_positions_exported(self):
        p = self.dir / "dump.su"
        p.write_text("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n"
                     "0 10\n0 20\n0 4\nITEM: ATOMS id type xsu ysu zsu\n1 1 1.5 -0.25 0.5\n")
        out = io.StringIO()
        self.assertEqual(run_files.write_xyz(p, out), 1)
        self.assertEqual(out.getvalue().splitlines()[2].split(), ["X", "15.0", "-5.0", "2.0"])

    def test_iter_dump_stops_cleanly_on_truncated_box_bounds(self):
        for suffix in ("", "0 10\n", "0 10\n\n"):
            p = self.dir / "dump.trunc"
            p.write_text(f"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n{suffix}")
            self.assertEqual(list(run_files.iter_dump(p)), [])


class TestEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.run_id = "test_run_files_http"
        cls.dir = RUNS_DIR / cls.run_id
        cls.dir.mkdir(parents=True, exist_ok=True)
        (cls.dir / "dump.activeliquid.lammpstrj").write_text(DUMP_2D)
        (cls.dir / "params.json").write_text("{}")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.dir, ignore_errors=True)

    def get(self, path, token="query"):
        url = self.base + path + (f"&token={SESSION_TOKEN}" if token == "query" else "")
        headers = {"X-Session-Token": SESSION_TOKEN} if token == "header" else {}
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=10) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_list(self):
        status, _, body = self.get(f"/api/run/files?run_id={self.run_id}", token="header")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertEqual([f["name"] for f in data["files"]], ["dump.activeliquid.lammpstrj", "params.json"])

    def test_static_files_are_not_cached_stale(self):
        for path in ("/", "/app.js", "/run-files.js"):
            status, headers, _ = self.get(path + "?x=1", token=None)
            self.assertEqual(status, 200, path)
            self.assertEqual(headers["Cache-Control"], "no-cache", path)

    def test_token_required(self):
        for path in ("/api/run/files", "/api/run/file", "/api/run/export"):
            self.assertEqual(self.get(f"{path}?run_id={self.run_id}&name=params.json&format=zip", token=None)[0], 403)

    def test_single_file_and_traversal(self):
        status, headers, body = self.get(f"/api/run/file?run_id={self.run_id}&name=params.json")
        self.assertEqual((status, body), (200, b"{}"))
        self.assertIn('attachment; filename="params.json"', headers["Content-Disposition"])
        self.assertEqual(self.get(f"/api/run/file?run_id={self.run_id}&name=../../../.env")[0], 404)
        self.assertEqual(self.get(f"/api/run/file?run_id=../../etc&name=passwd")[0], 400)

    def test_zip_and_xyz(self):
        status, _, body = self.get(f"/api/run/export?run_id={self.run_id}&format=zip")
        self.assertEqual(status, 200)
        self.assertEqual(sorted(zipfile.ZipFile(io.BytesIO(body)).namelist()),
                         [f"{self.run_id}/dump.activeliquid.lammpstrj", f"{self.run_id}/params.json"])
        status, headers, body = self.get(f"/api/run/export?run_id={self.run_id}&format=extxyz")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Disposition"].endswith('dump.activeliquid.extxyz"'))
        self.assertEqual(body.decode().count("Lattice="), 2)
        self.assertEqual(self.get(f"/api/run/export?run_id={self.run_id}&format=pdb")[0], 400)


class TestConfigEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def post(self, path, data, token=True):
        h = {"Content-Type": "application/json"}
        if token:
            h["X-Session-Token"] = SESSION_TOKEN
        req = urllib.request.Request(self.base + path, data=json.dumps(data).encode(), headers=h, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_parse_and_resolve(self):
        self.assertEqual(self.post("/api/active-liquid/config/parse", {"text": "x"}, token=False)[0], 403)
        status, data = self.post("/api/active-liquid/config/parse", {"text": "300 discs, phi 0.2, seed 3"})
        self.assertEqual(status, 200)
        self.assertEqual(data["params"], {"n_atoms": 300, "phi": 0.2, "seed": 3})
        status, data = self.post("/api/active-liquid/config/resolve", {"config": {"n_atoms": "300", "phi": "0.9"}})
        self.assertFalse(data["ok"])

    def test_generate(self):
        from unittest import mock
        import tempfile
        d = Path(tempfile.mkdtemp())
        try:
            with mock.patch("app.config.CONFIGS_DIR", d):
                status, data = self.post("/api/active-liquid/config/generate", {"config": {"n_atoms": 120, "phi": 0.3, "seed": 1}})
                self.assertEqual(status, 200)
                self.assertIn(data["name"], data["choices"])
                self.assertTrue((d / data["name"]).exists())
                status, data = self.post("/api/active-liquid/config/generate", {"config": {"n_atoms": 0}})
                self.assertEqual(status, 400)
                self.assertIn("n_atoms", data["fields"])
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
