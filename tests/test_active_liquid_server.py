"""Active-liquid endpoints: schema, validate, run, cancel, and live streaming."""
import json
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

from app.lammps import runner as runner_mod
from app.ui import server as server_mod
from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN

HAVE_ACTIVE_LIQUID_LAMMPS = server_mod.runner.active_liquid_preflight()["ok"]


class TestActiveLiquidEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _req(self, path, data=None, token=True, headers=None):
        h = {"Content-Type": "application/json", **(headers or {})}
        if token:
            h["X-Session-Token"] = SESSION_TOKEN
        body = json.dumps(data).encode() if data is not None else None
        req = urllib.request.Request(self.base + path, data=body, headers=h, method="POST" if data is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_schema(self):
        self.assertEqual(self._req("/api/active-liquid/schema", token=False)[0], 403)
        status, data = self._req("/api/active-liquid/schema")
        self.assertEqual(status, 200)
        by = {e["name"]: e for e in data["schema"]}
        self.assertFalse(by["a_force"]["default_confirmed"])
        self.assertEqual(by["damp"]["default"], 1.0)
        self.assertEqual(by["input"]["choices"][0], "mips.ss.1000.2026")   # then any generated states
        self.assertEqual(by["input"]["choice_info"]["mips.ss.1000.2026"]["n_atoms"], 1000)
        self.assertEqual(data["script_name"], "in.activeliquid.app")
        self.assertEqual(data["demo"]["nequil"], 500000)
        lines = data["script"].split("\n")
        edited = [lines[i - 1] for i in data["edited_lines"]]
        self.assertIn("run   ${nequil}", edited)
        self.assertIn("variable nequil       index 500000", edited)
        self.assertNotIn("units\t\tlj", edited)
        self.assertIn("ok", data["preflight"])

    def test_validate_is_server_side(self):
        status, data = self._req("/api/active-liquid/validate", {"params": {"a_force": "1; shell rm", "damp": 1}})
        self.assertEqual(status, 200)
        self.assertFalse(data["ok"])
        self.assertIn("a_force", data["errors"])

    def test_run_requires_token_and_origin(self):
        self.assertEqual(self._req("/api/active-liquid/run", {"params": {}}, token=False)[0], 403)
        status, _ = self._req("/api/active-liquid/run", {"params": {"a_force": 1, "damp": 1}},
                              headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)

    def test_run_rejects_bad_values(self):
        for params in ({"a_force": float("1e3"), "damp": 1}, {"a_force": 1, "damp": 1, "nope": 2},
                       {"a_force": True, "damp": 1}, {"a_force": "nan", "damp": 1}, {"a_force": 1, "damp": 1, "input": "../../etc/passwd"}):
            with self.subTest(params=params):
                status, data = self._req("/api/active-liquid/run", {"params": params})
                self.assertEqual(status, 400)
                self.assertTrue(data["fields"])

    def test_no_binary_error_not_synthetic(self):
        det = {"detected": False, "executable": None, "packages": [], "version": "", "status_text": ""}
        with mock.patch.object(runner_mod, "detect_lammps", return_value=det):
            status, data = self._req("/api/active-liquid/run", {"params": {"a_force": 1, "damp": 1}})
        self.assertEqual(status, 400)
        self.assertEqual(data["error"], "The active-liquid script requires a real LAMMPS binary.")

    def test_cancel_validation(self):
        self.assertEqual(self._req("/api/run/cancel", {"run_id": "../x"})[0], 400)
        self.assertEqual(self._req("/api/run/cancel", {"run_id": "missing_run"})[0], 409)
        self.assertEqual(self._req("/api/run/cancel", {"run_id": "x"}, token=False)[0], 403)

    @unittest.skipUnless(HAVE_ACTIVE_LIQUID_LAMMPS, "no LAMMPS binary with DIPOLE and BROWNIAN")
    def test_console_streams_during_equilibration(self):
        status, data = self._req("/api/active-liquid/run", {"params": {
            "a_force": 1.0, "damp": 1.0, "nequil": 20000, "nprod": 5000, "dump_every": 100, "thermo_every": 1000}})
        self.assertEqual(status, 200, data)
        url = f"{self.base}/api/run/stream?run_id={data['run_id']}&token={SESSION_TOKEN}"
        verlet, eq_rows, frames, done, event, handshake = 0, [], 0, None, None, None
        first_eq_row_at = None
        with urllib.request.urlopen(url, timeout=300) as r:
            for raw in r:
                line = raw.decode().rstrip("\n")
                if line.startswith("event: "):
                    event = line[7:]
                    continue
                if not line.startswith("data: "):
                    continue
                payload = json.loads(line[6:])
                if event == "handshake":
                    handshake = payload
                elif event == "log":
                    text = payload["line"]
                    if "Setting up Verlet run" in text:
                        verlet += 1
                    elif verlet == 1 and text.split()[:1] and text.split()[0].isdigit():
                        eq_rows.append(text)
                        first_eq_row_at = first_eq_row_at or time.time()
                elif event == "frame":
                    frames += 1
                elif event == "done":
                    done = payload
                    break
        self.assertEqual(handshake["mode"], "active_liquid")
        self.assertFalse(handshake["is_synthetic"])
        self.assertEqual(done["status"], "completed", done.get("error"))
        self.assertTrue(done["engine"].startswith(("Local Binary", "WSL2 Ubuntu")), done["engine"])
        self.assertEqual(verlet, 2)
        self.assertGreaterEqual(len(eq_rows), 20)  # thermo rows during equilibration (every 1000 of 20000)
        self.assertGreaterEqual(frames, 49)


if __name__ == "__main__":
    unittest.main()
