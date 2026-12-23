"""Files of a finished run for download: listing, a zip of the run folder, and dump -> XYZ / extended XYZ.

Only regular files directly inside the run folder are served (no subfolders, symlinks or dotfiles).
The XYZ writers stream one frame at a time, so a large dump is never held in memory.
"""
import re
import tempfile
import zipfile
from pathlib import Path
from typing import IO, Dict, Iterator, List, Optional, Tuple

DESCRIPTIONS = {
    "log.lammps": "LAMMPS log (thermo output of every stage)",
    "params.json": "Parameters, command line and checksums of this run",
    "in.activeliquid.app": "Script that ran (derived from the reference in.activeliquid)",
    "in.run": "Script that ran",
    "final.activeliquid.data": "Final configuration (write_data)",
    "render.png": "OVITO image of the final frame",
    "xl2": "Helper list read by the script", "xlog.dt": "Helper list read by the script",
}
DUMP_SUFFIXES = (".lammpstrj", ".dump")
NAME_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,200}$")
EXPORT_FORMATS = ("zip", "xyz", "extxyz")


def is_dump(name: str) -> bool:
    return name.endswith(DUMP_SUFFIXES) or name.startswith("dump.")


def safe_file(work_dir: Path, name: str) -> Optional[Path]:
    """The file `name` directly inside work_dir, or None if it is not a plain, servable file."""
    if not isinstance(name, str) or not NAME_RE.match(name):
        return None
    p = work_dir / name
    if p.is_symlink() or not p.is_file() or p.resolve().parent != work_dir.resolve():
        return None
    return p


def list_files(work_dir: Path) -> List[Dict[str, object]]:
    if not work_dir.is_dir():
        return []
    out = []
    for p in sorted(work_dir.iterdir()):
        if safe_file(work_dir, p.name) is None:
            continue
        desc = DESCRIPTIONS.get(p.name) or ("Trajectory dump (LAMMPS text format)" if is_dump(p.name) else
                                            "Starting-state data file (run copy)" if ".data" in p.name
                                            or p.name.startswith("mips.") else "")
        out.append({"name": p.name, "size": p.stat().st_size, "description": desc, "dump": is_dump(p.name)})
    return out


def zip_run(work_dir: Path) -> Path:
    """Zip every listed file into a temporary file (caller deletes it). Stored under <run_id>/."""
    tmp = tempfile.NamedTemporaryFile(prefix="run_", suffix=".zip", delete=False)
    tmp.close()
    try:
        with zipfile.ZipFile(tmp.name, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for f in list_files(work_dir):
                z.write(work_dir / f["name"], arcname=f"{work_dir.name}/{f['name']}")
    except Exception:
        Path(tmp.name).unlink(missing_ok=True)
        raise
    return Path(tmp.name)


# ── dump -> XYZ ──────────────────────────────────────────────────────────────

def iter_dump(path: Path) -> Iterator[Tuple[int, List[List[float]], List[str], List[str], List[List[str]]]]:
    """(timestep, box [[lo, hi] x3], pbc flags, column names, rows) per complete frame."""
    with open(path, encoding="utf-8", errors="replace") as f:
        while True:
            line = f.readline()
            if not line:
                return
            if not line.startswith("ITEM: TIMESTEP"):
                continue
            try:
                step = int(f.readline())
                assert f.readline().startswith("ITEM: NUMBER OF ATOMS")
                n = int(f.readline())
                bh = f.readline()
                assert bh.startswith("ITEM: BOX BOUNDS")
                flags = bh.split()[3:]
                box = []
                line = f.readline()
                while line and not line.startswith("ITEM:"):
                    parts = line.split()
                    if len(parts) < 2:
                        return
                    box.append([float(parts[0]), float(parts[1])])
                    line = f.readline()
                assert line.startswith("ITEM: ATOMS") and len(box) in (2, 3)
            except (ValueError, AssertionError, IndexError):
                return   # truncated or not a dump: stop at the last complete frame
            cols = line.split()[2:]
            rows = []
            for _ in range(n):
                parts = f.readline().split()
                if len(parts) < len(cols):
                    return
                rows.append(parts)
            if len(box) == 2:
                box.append([-0.5, 0.5])
            pbc = [("T" if fl.startswith("pp") else "F") for fl in flags[-3:]] if len(flags) >= 3 else \
                  ["T", "T", "F"][: len(box)]
            yield step, box, pbc, cols, rows


def _prop_name(col: str) -> str:
    return re.sub(r"[^A-Za-z0-9_]", "_", col).strip("_") or "col"


def write_xyz(dump: Path, out: IO[str], extended: bool = False) -> int:
    """Write the dump as (extended) XYZ to out. Returns the number of frames written.

    Positions: wrapped x y z, else scaled (converted with the box), else unwrapped; z = 0 in 2D.
    Species: the `element` column if present, else X (any type). Extended XYZ adds the box as
    Lattice/Origin, pbc, id, lmp_type, velo and dipole when present, and every other column by name.
    """
    frames = 0
    for step, box, pbc, cols, rows in iter_dump(dump):
        idx = {c.lower(): i for i, c in enumerate(cols)}
        pos = []
        used = set()
        for axis, a in enumerate("xyz"):
            for name, scaled in ((a, False), (a + "s", True), (a + "u", False), (a + "su", True)):
                if name in idx:
                    pos.append((idx[name], box[axis] if scaled else None))
                    used.add(name)
                    break
            else:
                pos.append((None, None))
        el = idx.get("element")
        groups = []   # (property spec, [column index or None (0.0)])
        if extended:
            # LAMMPS type as lmp_type: OVITO would read a `type` column as its Particle Type
            for name, prop in (("id", "id"), ("type", "lmp_type")):
                if name in idx:
                    groups.append((f"{prop}:I:1", [idx[name]]))
                    used.add(name)
            for prop, names in (("velo", ("vx", "vy", "vz")), ("dipole", ("mux", "muy", "muz"))):
                if names[0] in idx and names[1] in idx:
                    groups.append((f"{prop}:R:3", [idx.get(n) for n in names]))
                    used.update(n for n in names if n in idx)
            used.add("element")
            for c in cols:
                if c.lower() not in used:
                    groups.append((f"{_prop_name(c)}:R:1", [idx[c.lower()]]))
        lx, ly, lz = (b[1] - b[0] for b in box)
        if extended:
            props = "species:S:1:pos:R:3" + "".join(":" + g[0] for g in groups)
            out.write(f"{len(rows)}\n")
            out.write(f'Lattice="{lx!r} 0.0 0.0 0.0 {ly!r} 0.0 0.0 0.0 {lz!r}" '
                      f'Origin="{box[0][0]!r} {box[1][0]!r} {box[2][0]!r}" Properties={props} '
                      f'Timestep={step} pbc="{" ".join(pbc)}"\n')
        else:
            out.write(f"{len(rows)}\nTimestep={step} box={lx!r}x{ly!r}x{lz!r}\n")
        for r in rows:
            xyz = []
            for i, scale in pos:
                if i is None:
                    xyz.append("0.0")
                elif scale:
                    xyz.append(repr(scale[0] + float(r[i]) * (scale[1] - scale[0])))
                else:
                    xyz.append(r[i])
            parts = [r[el] if el is not None else "X", *xyz]
            for _, ii in groups:
                parts.extend("0.0" if i is None else r[i] for i in ii)
            out.write(" ".join(parts) + "\n")
        frames += 1
    return frames


def export_name(work_dir: Path, fmt: str, dump_name: Optional[str] = None) -> str:
    if fmt == "zip":
        return f"{work_dir.name}.zip"
    stem = re.sub(r"\.(lammpstrj|dump)$", "", dump_name or "trajectory")
    return f"{work_dir.name}_{stem}.{fmt}"


def find_dump(work_dir: Path) -> Optional[str]:
    dumps = [f["name"] for f in list_files(work_dir) if f["dump"]]
    return dumps[0] if dumps else None
