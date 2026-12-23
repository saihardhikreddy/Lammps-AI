"""Incremental, header-driven parser for LAMMPS dump (lammpstrj) files, 2D and 3D."""
from array import array
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional, Sequence


class AtomRecord(list):
    """List [id, type, x, y, z, ke, von_mises_stress] with dict-like key access for backwards compatibility.

    Serializes to standard JSON array [id, type, x, y, z, ke, von_mises_stress] via json.dumps.
    """
    _KEY_MAP = {
        "id": 0,
        "type": 1,
        "x": 2,
        "y": 3,
        "z": 4,
        "ke": 5,
        "c_atomke": 5,
        "von_mises_stress": 6,
        "v_vonmises": 6,
    }

    def __getitem__(self, key):
        if isinstance(key, str):
            idx = self._KEY_MAP.get(key.lower())
            if idx is not None:
                return super().__getitem__(idx)
            raise KeyError(key)
        return super().__getitem__(key)

    def get(self, key, default=None):
        try:
            return self[key]
        except (KeyError, IndexError):
            return default

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self[0],
            "type": self[1],
            "x": self[2],
            "y": self[3],
            "z": self[4],
            "ke": self[5] if len(self) > 5 else None,
            "von_mises_stress": self[6] if len(self) > 6 else None,
        }



# Columns the 2D viewer needs from the active-liquid dump
VIEWER_COLUMNS_2D = ("id", "x", "y", "vx", "vy", "mux", "muy", "c_lstress[1]", "c_lstress[2]", "c_lstress[4]",
                     "f_f5[1]", "f_f5[2]", "c_peratom")
FLAT_Z_EXTENT = 1.0  # a box thinner than this in z (e.g. -0.1..0.1) is a 2D system


class _Incomplete(Exception):
    """The frame is still being written; withhold it."""


def _position_columns(col_idx: Dict[str, int], box: List[List[float]], dims: int):
    """For each axis: (column index, scale (lo, hi) or None). Wrapped > scaled > unwrapped > scaled unwrapped."""
    out = []
    for axis, name in enumerate(("x", "y", "z")[:dims]):
        if name in col_idx:
            out.append((col_idx[name], None))
        elif name + "s" in col_idx and axis < len(box):
            out.append((col_idx[name + "s"], (box[axis][0], box[axis][1])))
        elif name + "u" in col_idx:
            out.append((col_idx[name + "u"], None))
        elif name + "su" in col_idx and axis < len(box):     # scaled and unwrapped
            out.append((col_idx[name + "su"], (box[axis][0], box[axis][1])))
        else:
            out.append((None, None))
    return out


def _first(col_idx: Dict[str, int], names: Sequence[str]) -> Optional[int]:
    for n in names:
        if n in col_idx:
            return col_idx[n]
    return None


def _read_frame(f, columns: Optional[Sequence[str]]) -> Dict[str, Any]:
    """Read one frame after its 'ITEM: TIMESTEP' line. Raises _Incomplete at EOF or on a partial frame."""
    def need():
        line = f.readline()
        if not line or not line.endswith("\n"):
            raise _Incomplete()
        return line

    try:
        timestep = int(need().strip())
    except ValueError:
        raise _Incomplete()
    if not need().startswith("ITEM: NUMBER OF ATOMS"):
        raise _Incomplete()
    try:
        natoms = int(need().strip())
    except ValueError:
        raise _Incomplete()
    box_header = need()
    if not box_header.startswith("ITEM: BOX BOUNDS"):
        raise _Incomplete()
    # LAMMPS writes three bound lines (2D included); accept two for hand-written 2D files
    box: List[List[float]] = []
    line = need()
    while not line.startswith("ITEM:"):
        parts = line.split()
        try:
            box.append([float(parts[0]), float(parts[1])])
        except (ValueError, IndexError):
            raise _Incomplete()
        line = need()
    if not line.startswith("ITEM: ATOMS") or len(box) not in (2, 3):
        raise _Incomplete()
    col_names = line.split()[2:] or ["id", "type", "x", "y", "z"]
    col_idx = {name.lower(): i for i, name in enumerate(col_names)}

    has_z = any(c in col_idx for c in ("z", "zs", "zu", "zsu"))
    z_extent = (box[2][1] - box[2][0]) if len(box) == 3 else 0.0
    dimension = 3 if (has_z and z_extent >= FLAT_Z_EXTENT) else 2

    rows: List[List[str]] = []
    ncols = len(col_names)
    for _ in range(natoms):
        parts = need().split()
        if len(parts) < ncols:
            raise _Incomplete()
        rows.append(parts)

    frame: Dict[str, Any] = {
        "timestep": timestep,
        "natoms": natoms,
        "box": box if len(box) == 3 else box + [[-0.5, 0.5]],
        "dimension": dimension,
        "columns_available": col_names,
    }
    try:
        if columns is None:
            frame.update(_legacy_atoms(rows, col_idx, box, has_z))
        else:
            fields: Dict[str, array] = {}
            missing = []
            for name in columns:
                i = col_idx.get(name.lower())
                if i is None:
                    missing.append(name)
                    continue
                fields[name] = array("f", (float(r[i]) for r in rows))
            # wrapped x/y requested but only scaled coordinates present: convert from the box
            for axis, name in ((0, "x"), (1, "y")):
                if name in missing and name + "s" in col_idx:
                    lo, hi = box[axis]
                    j = col_idx[name + "s"]
                    fields[name] = array("f", (lo + float(r[j]) * (hi - lo) for r in rows))
                    missing.remove(name)
            frame["fields"] = fields
            frame["missing_columns"] = missing
    except ValueError:
        raise _Incomplete()
    return frame


def _legacy_atoms(rows, col_idx, box, has_z) -> Dict[str, Any]:
    """[id, type, x, y, z, ke, von_mises_stress] records (3D viewer and older callers). z = 0 in 2D."""
    id_i = col_idx.get("id")
    type_i = col_idx.get("type")
    pos = _position_columns(col_idx, box, 3 if has_z else 2)
    ke_i = _first(col_idx, ("c_atomke", "atomke", "ke", "c_ke", "ke/atom"))
    st_i = _first(col_idx, ("v_vonmises", "vonmises", "stress", "v_stress", "c_atomstress"))
    atoms = []
    for n, r in enumerate(rows):
        xyz = []
        for i, scale in pos:
            if i is None:
                xyz.append(0.0)
            elif scale:
                xyz.append(scale[0] + float(r[i]) * (scale[1] - scale[0]))
            else:
                xyz.append(float(r[i]))
        while len(xyz) < 3:
            xyz.append(0.0)
        atoms.append(AtomRecord([
            int(r[id_i]) if id_i is not None else n + 1,
            int(r[type_i]) if type_i is not None else 1,
            xyz[0], xyz[1], xyz[2],
            float(r[ke_i]) if ke_i is not None else None,
            float(r[st_i]) if st_i is not None else None,
        ]))
    return {
        "columns": ["id", "type", "x", "y", "z", "ke", "von_mises_stress"],
        "has_ke": ke_i is not None,
        "has_stress": st_i is not None,
        "atoms": atoms,
    }


def parse_dump_frames(file_path: Path, byte_offset: int = 0,
                      columns: Optional[Sequence[str]] = None) -> Tuple[List[Dict[str, Any]], int]:
    """Incrementally parse complete frames from a LAMMPS dump file, starting at byte_offset.

    Column names come from each frame's `ITEM: ATOMS ...` header; 2D dumps without z are supported.
    A trailing frame that is still being written (fewer atom lines than `ITEM: NUMBER OF ATOMS`,
    or a line without its newline) is withheld; the returned offset points at its start, so the
    next call picks it up once complete.

    columns=None returns legacy `atoms` records. With a column list, each frame instead carries
    `fields` (name -> array('f'), Float32) for the requested columns that exist, plus
    `missing_columns` for those that do not.
    """
    if not file_path.exists():
        return [], byte_offset

    frames: List[Dict[str, Any]] = []
    offset = byte_offset
    try:
        with open(file_path, "rb") as fb:
            fb.seek(byte_offset)
            data = fb.read()
    except OSError:
        return [], byte_offset

    import io
    f = io.StringIO(data.decode("utf-8", errors="replace"))
    consumed_chars = 0
    while True:
        line = f.readline()
        if not line or not line.endswith("\n"):
            break
        if not line.startswith("ITEM: TIMESTEP"):
            consumed_chars = f.tell()
            continue
        try:
            frame = _read_frame(f, columns)
        except _Incomplete:
            break
        frames.append(frame)
        consumed_chars = f.tell()

    # convert consumed characters back to bytes for the next incremental call
    offset = byte_offset + len(f.getvalue()[:consumed_chars].encode("utf-8"))
    return frames, offset


def frame_payload(frame: Dict[str, Any]) -> Dict[str, Any]:
    """JSON-ready frame for the SSE stream: Float32 `fields` become little-endian base64 strings."""
    if "fields" not in frame:
        return frame
    import base64
    import sys
    enc = {}
    for name, arr in frame["fields"].items():
        a = array("f", arr)
        if sys.byteorder != "little":
            a.byteswap()
        enc[name] = base64.b64encode(a.tobytes()).decode("ascii")
    return {**{k: v for k, v in frame.items() if k != "fields"}, "fields": enc, "fields_encoding": "float32-le-base64"}
