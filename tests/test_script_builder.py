"""Generated-script mode: box sizes in the generator and parser, and the builder form/words front end."""
import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from app.chatbot.router import ChatbotRouter
from app.generation import builder
from app.generation.intent import IntentExtractor, parse_box
from app.generation.templates import template_lj_fluid, template_molten_metal, template_water_liquid
from app.ui.server import LAMMPSRequestHandler, SESSION_TOKEN

ROUTER = ChatbotRouter()


def generate(text, **extra):
    spec = ROUTER.intent_extractor.extract_intent(text)
    spec.update(extra)
    return ROUTER.generator.generate(spec)


class TestTemplatesNonCubic(unittest.TestCase):
    def test_region_and_counts(self):
        self.assertIn("region          box block 0 3 0 4 0 5", template_lj_fluid(n_cells=(3, 4, 5)))
        self.assertIn("(240 atoms)", template_lj_fluid(n_cells=(3, 4, 5)))
        self.assertIn("(60 molecules, 180 atoms)", template_water_liquid(n_cells=(3, 4, 5)))
        self.assertIn("(96 atoms)", template_molten_metal(n_cells=(2, 3, 4)))
        self.assertIn("region          box block 0 6 0 6 0 6", template_lj_fluid())   # default unchanged


class TestGeneratorBox(unittest.TestCase):
    def test_lj_box_in_sigma(self):
        g = generate("simulate lj", box=[10, 10, 20])
        self.assertEqual(g["system_info"]["cells"], [6, 6, 12])
        self.assertEqual(g["system_info"]["n_atoms"], 4 * 6 * 6 * 12)
        self.assertIn("region          box block 0 6 0 6 0 12", g["script"])

    def test_metal_box_nm_and_count_ignored(self):
        g = generate("simulate copper", box=[3, 3, 6], box_unit="nm", atom_count=100)
        self.assertEqual(g["system_info"]["cells"], [8, 8, 17])
        self.assertTrue(any("requested ~100 was not used" in a for a in g["assumptions"]))

    def test_argon_box_in_angstrom_converted(self):
        g = generate("simulate argon", box=[40, 40, 40], box_unit="A")
        self.assertEqual(g["system_info"]["cells"], [7, 7, 7])
        self.assertTrue(any("sigma = 3.405" in a for a in g["assumptions"]))

    def test_unusable_units_are_reported(self):
        g = generate("simulate lj", box=[40, 40, 40], box_unit="A")
        self.assertEqual(g["system_info"]["cells"], [6, 6, 6])
        self.assertTrue(any("was not used" in a for a in g["assumptions"]))
        g = generate("simulate water", box=[10, 10, 10], box_unit="sigma")
        self.assertTrue(any("was not used" in a for a in g["assumptions"]))

    def test_small_box_warning_only_when_user_sized(self):
        self.assertFalse(any("Box WARNING" in a for a in generate("simulate water")["assumptions"]))
        g = generate("simulate water", box=[12, 12, 12])
        self.assertTrue(any("Box WARNING" in a for a in g["assumptions"]))

    def test_atom_count_still_cubic(self):
        g = generate("simulate lj with 500 atoms")
        self.assertEqual(g["system_info"]["cells"], [5, 5, 5])


class TestParsing(unittest.TestCase):
    def test_parse_box(self):
        self.assertEqual(parse_box("copper in a 30 x 30 x 40 å box"), ([30, 30, 40], "A"))
        self.assertEqual(parse_box("lj, box 12 sigma"), ([12, 12, 12], "sigma"))
        self.assertEqual(parse_box("box of side 3 nm"), ([3, 3, 3], "nm"))
        self.assertEqual(parse_box("lx = 30, ly = 30, lz = 60 a"), ([30, 30, 60], "A"))
        self.assertEqual(parse_box("argon at 85 k"), (None, None))

    def test_counts_and_temperatures(self):
        p = IntentExtractor().extract_structured_parameters("10,000 atoms of copper")
        self.assertEqual(p.atom_count, 10000)
        p = IntentExtractor().extract_structured_parameters("lj at T* = 0.9 with 2k atoms")
        self.assertEqual((p.atom_count, p.target_temperature, p.user_temperature_specified), (2000, 0.9, True))


class TestBuilder(unittest.TestCase):
    def test_parse_text(self):
        r = builder.parse_text("molten copper at 1500 K in a 30 x 30 x 60 A box, diffusion, timestep 0.002 ps")
        self.assertEqual(r["fields"], {"system": "copper", "analysis": "diffusion_transport", "temperature": 1500.0,
                                       "lx": 30.0, "ly": 30.0, "lz": 60.0, "box_unit": "A", "timestep": 2.0})
        self.assertFalse(r["unclear"])
        r = builder.parse_text("something dense")
        self.assertEqual(r["fields"], {})
        self.assertTrue(r["unclear"])

    def test_build_matches_chatbot(self):
        b = builder.build({"system": "water", "temperature": "320", "atom_count": "3000"}, ROUTER.generator)
        g = generate("simulate water at 320 K with 3000 atoms")
        self.assertEqual(b["script"], g["script"])

    def test_validation(self):
        bad = builder.validate({"system": "plutonium", "atom_count": "1.5", "lx": "10", "bogus": 1})
        self.assertFalse(bad["ok"])
        self.assertEqual(set(bad["errors"]), {"system", "atom_count", "lx", "bogus"})
        self.assertTrue(builder.validate({})["ok"])


class TestEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def req(self, path, data=None, token=True):
        h = {"Content-Type": "application/json"}
        if token:
            h["X-Session-Token"] = SESSION_TOKEN
        body = json.dumps(data).encode() if data is not None else None
        r = urllib.request.Request(self.base + path, data=body, headers=h, method="POST" if body else "GET")
        try:
            with urllib.request.urlopen(r, timeout=20) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_schema_parse_build(self):
        self.assertEqual(self.req("/api/generate/schema", token=False)[0], 403)
        self.assertEqual([f["name"] for f in self.req("/api/generate/schema")[1]["fields"]][:2], ["system", "analysis"])
        status, data = self.req("/api/generate/parse", {"text": "lj fluid, box 12 sigma"})
        self.assertEqual(data["fields"]["lx"], 12)
        status, data = self.req("/api/generate/build", {"fields": data["fields"]})
        self.assertEqual(status, 200)
        self.assertEqual(data["system_info"]["cells"], [7, 7, 7])
        self.assertTrue(data["validation"]["valid"])
        self.assertEqual(self.req("/api/generate/build", {"fields": {"atom_count": "x"}})[0], 400)


if __name__ == "__main__":
    unittest.main()
