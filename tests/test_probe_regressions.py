"""Regressions for bugs found by black-box probing of the packaged Windows app (18 Dec 2026)."""
import json
from pathlib import Path
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

from app.chatbot.gemini_adapter import CloudGeminiClient
from app.generation import builder
from app.generation.intent import IntentExtractor, parse_box
from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN, router


class TestIntentRouting(unittest.TestCase):
    """'make an LJ liquid with 500 atoms' was answered with an unrelated 'Lost atoms' note."""

    def setUp(self):
        self.x = IntentExtractor()

    def test_requests_without_a_trigger_verb_generate_a_script(self):
        for text, material, n in [("make an LJ liquid with 500 atoms", "lj", 500),
                                  ("LJ fluid 500 atoms", "lj", 500),
                                  ("water 2k atoms", "water", 2000),
                                  ("set up liquid argon at 90 K", "argon", None)]:
            spec = self.x.extract_intent(text)
            self.assertEqual(spec["intent"], "GENERATE_SCRIPT", text)
            self.assertEqual(spec["material_name"], material, text)
            self.assertEqual(spec["atom_count"], n, text)

    def test_questions_stay_questions(self):
        for text in ["what is the density of water with 500 atoms?", "how do I set up an LJ fluid",
                     "explain the LJ fluid with 500 atoms"]:
            self.assertNotEqual(self.x.extract_intent(text)["intent"], "GENERATE_SCRIPT", text)

    def test_negative_atom_count_is_not_read_as_positive(self):
        self.assertIsNone(self.x.extract_intent("-100 atoms of argon")["atom_count"])


class TestBoxNumbers(unittest.TestCase):
    def test_exponent_is_part_of_the_number(self):
        # was ([1, 1, 1], None): '1e9' read as 1 and the unit lost
        self.assertEqual(parse_box("box 1e9 angstrom"), ([1e9] * 3, "A"))
        self.assertEqual(parse_box("box 2.5e1 nm"), ([25.0] * 3, "nm"))
        self.assertEqual(parse_box("box 30 x 30 x 40 a"), ([30.0, 30.0, 40.0], "A"))

    def test_negative_box_is_not_accepted(self):
        self.assertEqual(parse_box("box -5 nm"), (None, None))

    def test_zero_length_reports_the_range_not_missing_lengths(self):
        res = builder.validate({"system": "lj", "lx": 10, "ly": 20, "lz": 0, "box_unit": "nm"})
        self.assertFalse(res["ok"])
        self.assertIn("lz", res["errors"])
        self.assertNotIn("lx", res["errors"])   # was "give all three box lengths, or none"
        res = builder.validate({"system": "lj", "lx": 10, "box_unit": "nm"})
        self.assertEqual(res["errors"].get("lx"), "give all three box lengths, or none")


class TestGeminiAvailability(unittest.TestCase):
    def test_key_without_package_is_not_ready(self):
        c = CloudGeminiClient(api_key="A" * 39)
        with mock.patch.object(CloudGeminiClient, "sdk_installed", staticmethod(lambda: False)):
            self.assertTrue(c.is_configured())
            self.assertFalse(c.is_available())
            reply, err = c.generate_with_diagnostics("hello")
            self.assertIsNone(reply)
            self.assertIn("google-genai", err)


class TestServerRejectsWrongTypes(unittest.TestCase):
    """These returned HTTP 500 with a Python exception in the message."""

    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls._patches = [mock.patch.object(router.gemini_client, "is_available", lambda: False),
                        mock.patch.object(router.local_llm, "is_available", lambda: False)]
        for p in cls._patches:
            p.start()

    @classmethod
    def tearDownClass(cls):
        for p in cls._patches:
            p.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def post(self, path, data):
        req = urllib.request.Request(self.base + path, data=json.dumps(data).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-Session-Token": SESSION_TOKEN,
                                              "Origin": self.base})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_bad_types_are_400(self):
        for path, body in [("/api/key/set", {"api_key": 12345678901}),
                           ("/api/key/set", {"api_key": "A" * 20, "model": ["x"]}),
                           ("/api/history", {"conversation_id": {"a": 1}}),
                           ("/api/chat", {"message": {"x": 1}}),
                           ("/api/chat", {"message": "hi", "conversation_id": 5})]:
            status, body_out = self.post(path, body)
            self.assertEqual(status, 400, (path, body, body_out))
            self.assertNotIn("Internal server error", body_out.get("error", ""))

    def test_head_answers_like_get_without_a_body(self):
        for path, code in [("/", 200), ("/app.js", 200), ("/nope.js", 404)]:
            req = urllib.request.Request(self.base + path, method="HEAD")
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    status, body, length = r.status, r.read(), r.headers.get("Content-Length")
            except urllib.error.HTTPError as e:
                status, body, length = e.code, e.read(), e.headers.get("Content-Length")
            self.assertEqual(status, code, path)
            self.assertEqual(body, b"", path)
            if code == 200:
                self.assertGreater(int(length), 0, path)

    def test_status_says_why_gemini_is_off(self):
        with urllib.request.urlopen(self.base + "/api/status", timeout=30) as r:
            st = json.loads(r.read())
        for k in ("gemini_ready", "gemini_key_set", "gemini_sdk_installed"):
            self.assertIn(k, st)

    def test_chat_routes_a_bare_request_to_the_template(self):
        status, res = self.post("/api/chat", {"message": "make an LJ liquid with 500 atoms"})
        self.assertEqual(status, 200)
        self.assertEqual(res["intent"], "GENERATE_SCRIPT")
        self.assertRegex(res["script"] or "", r"(?m)^units\s+lj\b")
        self.assertIn("500 atoms", res["script"])
        self.assertNotIn("Lost atoms", res["answer"])

    def test_validate_endpoint_uses_the_app_validator(self):
        status, res = self.post("/api/validate", {"script": "units lj\nshell rm -rf /\n"})
        self.assertEqual(status, 200)
        self.assertFalse(res["valid"])
        self.assertTrue(any("shell" in e.lower() for e in res["errors"]))
        status, _ = self.post("/api/validate", {"script": ["not", "text"]})
        self.assertEqual(status, 400)

    def test_head_keeps_the_connection_usable(self):
        import http.client
        host, port = self.base.split("//")[1].split(":")
        conn = http.client.HTTPConnection(host, int(port), timeout=10)
        try:
            conn.request("HEAD", "/")
            r = conn.getresponse(); r.read()
            self.assertEqual(r.status, 200)
            conn.request("GET", "/app.js")
            r = conn.getresponse()
            self.assertEqual(r.status, 200)
            self.assertGreater(len(r.read()), 1000)
        finally:
            conn.close()

    def test_home_page_ships_the_glass_kit_unmodified(self):
        static = Path(__file__).resolve().parents[1] / "app" / "ui" / "static"
        index = (static / "index.html").read_text(encoding="utf-8")
        for ref in ("vendor/liquid-glass-ui/kit.css", "js/site.js", "live.js", "tailwind.css"):
            self.assertIn(ref, index)
        self.assertNotIn("cdn.tailwindcss.com", index)
        for f in ("vendor/liquid-glass-ui/kit.js", "vendor/liquid-glass-ui/LICENSE", "lib/liquid-glass.js", "lib/LICENSE"):
            self.assertTrue((static / f).is_file(), f)

    def test_app_controls_are_the_glass_kit_components_unmodified(self):
        """The app's sliders, selects, switches, tabs, buttons and cards are Liquid Glass UI's own components."""
        import hashlib
        static = Path(__file__).resolve().parents[1] / "app" / "ui" / "static"
        index = (static / "index.html").read_text(encoding="utf-8")
        self.assertIn("vendor/liquid-glass-ui-full/liquid-glass-ui.css", index)
        self.assertIn('<script type="module" src="glass-controls.js"></script>', index)
        expected = {
            "liquid-glass-ui.js": "0da69808f79db1e301461b3b29574ab0e0cc51044377e3fd6dd50d46c4e02a2e",
            "liquid-glass-ui.css": "481b913174ae4678a5cca79d2e910542111e653ab2b63445625d140c293a8010",
            "LICENSE": "d2efc5797d974d50e4a7e6270bd6564be163ce3406d58398c5ddbc886e08d669",
        }
        for name, digest in expected.items():
            data = (static / "vendor" / "liquid-glass-ui-full" / name).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), digest, name)
        js = (static / "glass-controls.js").read_text(encoding="utf-8")
        for comp in ("RangeSlider", "GlassSelect", "Switch", "GlassTabs", "GlassButton", "GlassActionButton",
                     "GlassButtonGroup", "GlassCard"):
            self.assertIn(comp, js)
        # no shader or glass code of our own
        for word in ("getContext(", "WebGL", "backdrop-filter"):
            self.assertNotIn(word, js)

    def test_wsl_runs_get_the_potentials_folder(self):
        from unittest import mock
        from app.lammps.runner import SimulationRunner
        SimulationRunner._wsl_pot_cache.clear()
        with mock.patch("app.lammps.runner.subprocess.run", side_effect=OSError("no wsl")):
            self.assertIsNone(SimulationRunner._wsl_potentials_dir("/x/lmp"))
        SimulationRunner._wsl_pot_cache.clear()
        done = mock.Mock(stdout="/usr/share/lammps/potentials\n")
        with mock.patch("app.lammps.runner.subprocess.run", return_value=done) as run:
            self.assertEqual(SimulationRunner._wsl_potentials_dir("/y/lmp"), "/usr/share/lammps/potentials")
            self.assertEqual(run.call_args.args[0][-1], "/y/lmp")
        SimulationRunner._wsl_pot_cache.clear()


if __name__ == "__main__":
    unittest.main()
