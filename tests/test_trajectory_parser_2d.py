"""Header-driven dump parsing: 2D active-liquid dumps, column selection, partial frames, 3D legacy dumps."""
import base64
import struct
import tempfile
import unittest
from pathlib import Path

from app.lammps.trajectory_parser import parse_dump_frames, frame_payload, VIEWER_COLUMNS_2D

ACTIVE_LIQUID_HEADER = ("ITEM: ATOMS id type x y xs ys xu yu vx vy mux muy c_lstress[1] c_lstress[2] c_lstress[4] "
                   "f_f5[1] f_f5[2] c_peratom")


def active_liquid_frame(step, rows):
    lines = ["ITEM: TIMESTEP", str(step), "ITEM: NUMBER OF ATOMS", str(len(rows)),
             "ITEM: BOX BOUNDS pp pp pp", "0.0000000000000000e+00 4.8353700000000003e+01",
             "0.0000000000000000e+00 4.8353700000000003e+01", "-1.0000000000000001e-01 1.0000000000000001e-01",
             ACTIVE_LIQUID_HEADER]
    for i, (x, y) in enumerate(rows, 1):
        # id type x y xs ys xu yu vx vy mux muy sxx syy sxy psi6re psi6im pe
        lines.append(f"{i} 1 {x} {y} {x / 48.3537} {y / 48.3537} {x - 967.074} {y} 0.3 -0.4 0.6 0.8 "
                     f"-1.5 -2.5 0.25 0.5 -0.5 0.01")
    return "\n".join(lines) + "\n"


class TestActiveLiquid2D(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.dump = self.dir / "dump.activeliquid.lammpstrj"

    def test_columns_from_header_and_2d_detection(self):
        self.dump.write_text(active_liquid_frame(100, [(1.0, 2.0), (3.5, 4.5)]), encoding="utf-8")
        frames, off = parse_dump_frames(self.dump, 0, columns=VIEWER_COLUMNS_2D)
        self.assertEqual(len(frames), 1)
        fr = frames[0]
        self.assertEqual(fr["dimension"], 2)
        self.assertEqual(fr["timestep"], 100)
        self.assertEqual(fr["box"][0], [0.0, 48.3537])
        self.assertEqual(fr["columns_available"], ACTIVE_LIQUID_HEADER.split()[2:])
        self.assertEqual(fr["missing_columns"], [])
        self.assertEqual(list(fr["fields"]), list(VIEWER_COLUMNS_2D))
        self.assertEqual(fr["fields"]["x"].typecode, "f")  # Float32
        self.assertEqual(list(fr["fields"]["x"]), [1.0, 3.5])  # wrapped x, not xs or xu
        self.assertEqual(list(fr["fields"]["y"]), [2.0, 4.5])
        self.assertAlmostEqual(fr["fields"]["c_lstress[4]"][0], 0.25)
        self.assertAlmostEqual(fr["fields"]["f_f5[2]"][1], -0.5)
        self.assertNotIn("atoms", fr)
        self.assertEqual(off, self.dump.stat().st_size)

    def test_legacy_records_for_2d_use_wrapped_xy_and_zero_z(self):
        self.dump.write_text(active_liquid_frame(0, [(1.0, 2.0)]), encoding="utf-8")
        frames, _ = parse_dump_frames(self.dump, 0)
        atom = frames[0]["atoms"][0]
        self.assertEqual((atom["x"], atom["y"], atom["z"]), (1.0, 2.0, 0.0))  # z is not xs

    def test_incomplete_trailing_frame_withheld_then_picked_up(self):
        full = active_liquid_frame(100, [(1.0, 2.0), (3.0, 4.0)]) + active_liquid_frame(200, [(1.1, 2.1), (3.1, 4.1)])
        cut = full.rindex("\n2 1 ")  # second frame missing its last atom line
        with open(self.dump, "w", encoding="utf-8", newline="\n") as fh:  # byte offsets assume LF, as LAMMPS writes
            fh.write(full[:cut + 1])
        frames, off = parse_dump_frames(self.dump, 0, columns=("id", "x"))
        self.assertEqual([f["timestep"] for f in frames], [100])
        self.assertEqual(off, len(active_liquid_frame(100, [(1.0, 2.0), (3.0, 4.0)]).encode()))
        # a half-written line (no newline yet) must not be taken as complete
        with open(self.dump, "a", encoding="utf-8", newline="\n") as f:
            f.write(full[cut + 1:-5])
        frames, off2 = parse_dump_frames(self.dump, off, columns=("id", "x"))
        self.assertEqual(frames, [])
        self.assertEqual(off2, off)
        with open(self.dump, "a", encoding="utf-8", newline="\n") as f:
            f.write(full[-5:])
        frames, off3 = parse_dump_frames(self.dump, off, columns=("id", "x"))
        self.assertEqual([f["timestep"] for f in frames], [200])
        self.assertEqual(off3, len(full.encode()))

    def test_missing_optional_column_falls_back(self):
        text = active_liquid_frame(0, [(1.0, 2.0)]).replace(" c_peratom", "")
        text = text.replace(" -0.5 0.01\n", " -0.5\n")
        self.dump.write_text(text, encoding="utf-8")
        frames, _ = parse_dump_frames(self.dump, 0, columns=VIEWER_COLUMNS_2D)
        self.assertEqual(frames[0]["missing_columns"], ["c_peratom"])
        self.assertNotIn("c_peratom", frames[0]["fields"])
        self.assertEqual(list(frames[0]["fields"]["x"]), [1.0])

    def test_scaled_only_dump_converts_to_box_units(self):
        text = ("ITEM: TIMESTEP\n5\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 10\n-5 5\n-0.1 0.1\n"
                "ITEM: ATOMS id type xs ys\n1 1 0.25 0.5\n")
        self.dump.write_text(text, encoding="utf-8")
        frames, _ = parse_dump_frames(self.dump, 0, columns=("id", "x", "y"))
        self.assertEqual(list(frames[0]["fields"]["x"]), [2.5])
        self.assertEqual(list(frames[0]["fields"]["y"]), [0.0])
        frames, _ = parse_dump_frames(self.dump, 0)
        self.assertEqual((frames[0]["atoms"][0]["x"], frames[0]["atoms"][0]["y"]), (2.5, 0.0))

    def test_payload_is_float32_base64(self):
        self.dump.write_text(active_liquid_frame(0, [(1.0, 2.0), (3.5, 4.5)]), encoding="utf-8")
        frames, _ = parse_dump_frames(self.dump, 0, columns=("id", "x"))
        p = frame_payload(frames[0])
        self.assertEqual(p["fields_encoding"], "float32-le-base64")
        self.assertEqual(struct.unpack("<2f", base64.b64decode(p["fields"]["x"])), (1.0, 3.5))
        import json
        json.dumps(p)  # serializable


class TestLegacy3D(unittest.TestCase):
    def test_3d_lj_dump(self):
        d = Path(tempfile.mkdtemp())
        dump = d / "dump.lammpstrj"
        dump.write_text("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 10\n0 10\n0 10\n"
                        "ITEM: ATOMS id type x y z c_atomKE\n1 1 1.0 2.0 3.0 0.5\n2 2 4.0 5.0 6.0 0.7\n", encoding="utf-8")
        frames, _ = parse_dump_frames(dump, 0)
        fr = frames[0]
        self.assertEqual(fr["dimension"], 3)
        self.assertEqual(fr["atoms"][1]["z"], 6.0)
        self.assertEqual(fr["atoms"][1]["ke"], 0.7)
        self.assertTrue(fr["has_ke"])
        self.assertEqual(fr["columns"], ["id", "type", "x", "y", "z", "ke", "von_mises_stress"])

    def test_3d_scaled_unwrapped_dump_detected_as_3d(self):
        d = Path(tempfile.mkdtemp())
        dump = d / "dump.lammpstrj"
        dump.write_text("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 10\n0 10\n0 10\n"
                        "ITEM: ATOMS id type xsu ysu zsu\n1 1 0.25 0.5 0.75\n", encoding="utf-8")
        frames, _ = parse_dump_frames(dump, 0)
        self.assertEqual(frames[0]["dimension"], 3)
        atom = frames[0]["atoms"][0]
        self.assertEqual((atom["x"], atom["y"], atom["z"]), (2.5, 5.0, 7.5))


if __name__ == "__main__":
    unittest.main()
