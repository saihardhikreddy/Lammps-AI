"""The reference active-liquid files are kept byte-for-byte; MANIFEST.json records their hashes."""
import hashlib
import json
import unittest
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "app" / "assets" / "active_liquid"


class TestActiveLiquidAssetIntegrity(unittest.TestCase):
    def test_manifest_lists_the_four_originals(self):
        manifest = json.loads((ASSETS / "MANIFEST.json").read_text(encoding="utf-8"))
        self.assertEqual(sorted(manifest["files"]), sorted(["in.activeliquid", "in.activeliquid.long", "input.file", "mips.ss.1000.2026", "xlog.dt", "xl2"]))

    def test_originals_unchanged(self):
        manifest = json.loads((ASSETS / "MANIFEST.json").read_text(encoding="utf-8"))
        for name, meta in manifest["files"].items():
            with self.subTest(file=name):
                data = (ASSETS / name).read_bytes()
                self.assertEqual(len(data), meta["size"], f"{name} changed size")
                self.assertEqual(hashlib.sha256(data).hexdigest(), meta["sha256"], f"{name} was modified")

    def test_no_extra_files(self):
        # Run copies belong in the run sandbox, never next to the originals
        manifest = json.loads((ASSETS / "MANIFEST.json").read_text(encoding="utf-8"))
        present = {p.name for p in ASSETS.iterdir() if p.is_file()}
        self.assertEqual(present, set(manifest["files"]) | {"MANIFEST.json"})


if __name__ == "__main__":
    unittest.main()
