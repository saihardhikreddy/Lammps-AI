"""Starting states for the active-liquid model: generated LAMMPS data files and a plain-words parser.

The reference script reads its configuration with `read_data ${input}`, so a new starting state is
a new data file in the same format as mips.ss.1000.2026 (atom_style hybrid dipole sphere, 2D):

    id type x y z  q mux muy muz  diameter density  ix iy iz

with z = 0, q = 0, a unit dipole (mux, muy, 0) as the propulsion direction, diameter 1.0 and the
reference file's density (the script sets mass 1.0 and diameter 1.0 for every disc anyway).
Velocities are left out, so they start at zero (the script also sets them to zero).

Generated files go to CONFIGS_DIR, never to the reference assets. The same parameters always give
the same file name and contents (the seed is part of both).
"""
import json
import math
import random
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.config import CONFIGS_DIR

DIAMETER = 1.0
REF_DENSITY = 1.9098593171027443   # density column of mips.ss.1000.2026 (= 6/pi)
REF_N = 1000
REF_BOX = 48.3537                  # mips.ss.1000.2026 is a 48.3537 x 48.3537 box
REF_PHI = REF_N * math.pi * DIAMETER ** 2 / 4 / REF_BOX ** 2   # 0.3359
Z_HALF = 0.1                       # zlo/zhi of the reference file

N_MIN, N_MAX = 2, 50_000
L_MIN, L_MAX = 5.0, 5_000.0        # a side shorter than ~2 x (cutoff + skin) breaks the neighbour list
PHI_MAX_RANDOM = 0.50              # random sequential addition jams at ~0.547 in 2D
PHI_MAX_LATTICE = 0.85             # triangular lattice: close packing is 0.9069
RANDOM_ATTEMPTS_PER_DISC = 400
PHI_TOLERANCE = 0.01               # relative mismatch allowed when N, box and phi are all given

# gen_: made by the generator below · user_: a data file the user supplied (see save_upload)
NAME_RE = re.compile(r"^(gen|user)_[A-Za-z0-9_.-]{1,120}\.data$")
UPLOAD_MAX_BYTES = 20_000_000
UPLOAD_N_MAX = 100_000            # uploads may be larger than generated states (the 80 000-disc reference file)


class ConfigError(ValueError):
    def __init__(self, errors: Dict[str, str]):
        super().__init__("; ".join(f"{k}: {v}" for k, v in errors.items()))
        self.errors = errors


SCHEMA: List[Dict[str, Any]] = [
    {"name": "n_atoms", "type": "int", "min": N_MIN, "max": N_MAX, "default": REF_N,
     "label": "Number of discs", "units": "", "help": "Particles in the box (the reference file has 1000)."},
    {"name": "phi", "type": "float", "min": 0.0, "min_exclusive": True, "max": PHI_MAX_LATTICE, "default": None,
     "label": "Packing fraction φ", "units": "", "help": "Area covered by discs: N·π(d/2)²/(Lx·Ly). "
     "Sets the box when no box size is given. The reference file has 0.336."},
    {"name": "lx", "type": "float", "min": L_MIN, "max": L_MAX, "default": None,
     "label": "Box length Lx", "units": "σ", "help": "Periodic box along x. Leave empty to set the box from φ."},
    {"name": "ly", "type": "float", "min": L_MIN, "max": L_MAX, "default": None,
     "label": "Box length Ly", "units": "σ", "help": "Periodic box along y. Empty: square box, or from φ and Lx."},
    {"name": "placement", "type": "enum", "choices": ["random", "lattice"], "default": "random",
     "label": "Positions", "units": "", "help": f"random: no overlaps (φ ≤ {PHI_MAX_RANDOM}). "
     f"lattice: triangular lattice (φ ≤ {PHI_MAX_LATTICE})."},
    {"name": "heading", "type": "enum", "choices": ["random", "aligned"], "default": "random",
     "label": "Headings", "units": "", "help": "Direction of each disc's dipole, i.e. of its self-propulsion."},
    {"name": "heading_angle", "type": "float", "min": -360.0, "max": 360.0, "default": 0.0, "requires_value": ["heading", "aligned"],
     "label": "Heading angle", "units": "degrees", "help": "Used when headings are aligned: 0 = +x, 90 = +y."},
    {"name": "seed", "type": "int", "min": 1, "max": 2 ** 31 - 1, "default": None,
     "label": "Random seed", "units": "", "help": "Same seed and values give the same file. Empty: a new seed is drawn and recorded."},
]
_BY_NAME = {e["name"]: e for e in SCHEMA}
_NUM_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")


def _num(entry: Dict[str, Any], raw: Any) -> Tuple[Optional[float], Optional[str]]:
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
        return None, "must be a number"
    if isinstance(raw, str):
        if not _NUM_RE.match(raw.strip()):
            return None, "must be a number"
        raw = float(raw.strip())
    x = float(raw)
    if not math.isfinite(x):
        return None, "must be a finite number"
    if entry["type"] == "int":
        if not x.is_integer():
            return None, "must be a whole number"
        x = int(x)
    lo, hi = entry["min"], entry["max"]
    if (x <= lo if entry.get("min_exclusive") else x < lo) or x > hi:
        return None, f"must be {'>' if entry.get('min_exclusive') else '≥'} {lo:g} and ≤ {hi:g}"
    return x, None


def resolve(params: Any) -> Dict[str, Any]:
    """Validate generator parameters and fix the box.

    Returns {"ok", "values", "errors", "notes"}; values then has n_atoms, lx, ly, phi (all set),
    placement, heading, heading_angle and seed (None means: draw one when generating).
    """
    errors: Dict[str, str] = {}
    notes: List[str] = []
    v: Dict[str, Any] = {}
    if not isinstance(params, dict):
        return {"ok": False, "values": {}, "errors": {"params": "must be an object"}, "notes": []}
    for key in params:
        if key not in _BY_NAME:
            errors[str(key)[:64]] = "unknown parameter"
    for e in SCHEMA:
        raw = params.get(e["name"])
        if raw in (None, ""):
            v[e["name"]] = e["default"]
            continue
        if e["type"] == "enum":
            if raw not in e["choices"]:
                errors[e["name"]] = "choose " + " or ".join(e["choices"])
            else:
                v[e["name"]] = raw
            continue
        x, err = _num(e, raw)
        if err:
            errors[e["name"]] = err
        else:
            v[e["name"]] = x
    if errors:
        return {"ok": False, "values": v, "errors": errors, "notes": notes}

    n = v["n_atoms"]
    disc_area = n * math.pi * DIAMETER ** 2 / 4
    lx, ly, phi = v["lx"], v["ly"], v["phi"]
    if lx is None and ly is not None:
        lx, ly = ly, None
    if lx is not None and ly is not None:
        box_phi = disc_area / (lx * ly)
        if phi is not None and abs(box_phi - phi) > PHI_TOLERANCE * phi:
            errors["phi"] = (f"N = {n} in a {lx:g} × {ly:g} box gives φ = {box_phi:.4g}, not {phi:g}. "
                             "Give two of number, box and φ, or make them agree.")
        phi = box_phi
    elif lx is not None and phi is not None:
        ly = disc_area / (phi * lx)
        notes.append(f"Ly = {ly:.4g} σ from N, φ and Lx.")
    elif lx is not None:
        ly = lx
        phi = disc_area / (lx * ly)
        notes.append("Square box (only one side given).")
    else:
        if phi is None:
            phi = REF_PHI
            notes.append(f"No box or φ given: used the reference file's φ = {REF_PHI:.4f}.")
        lx = ly = math.sqrt(disc_area / phi)
        notes.append(f"Square box of side {lx:.4g} σ from N and φ.")

    if "phi" not in errors:
        for name, side in (("lx", lx), ("ly", ly)):
            if not (L_MIN <= side <= L_MAX):
                errors[name] = f"the box side comes out at {side:.4g} σ; it must be between {L_MIN:g} and {L_MAX:g} σ"
        cap = PHI_MAX_RANDOM if v["placement"] == "random" else PHI_MAX_LATTICE
        if phi > cap:
            errors["phi"] = (f"φ = {phi:.4g} is above {cap} for {v['placement']} positions. "
                             + ("Use lattice positions or a bigger box." if v["placement"] == "random"
                                else "Use a bigger box or fewer discs."))
    v.update(lx=lx, ly=ly, phi=phi)
    if v["heading"] != "aligned":
        v["heading_angle"] = None
    return {"ok": not errors, "values": v, "errors": errors, "notes": notes}


# ── positions ────────────────────────────────────────────────────────────────

def _random_positions(n: int, lx: float, ly: float, rng: random.Random) -> List[Tuple[float, float]]:
    """Random sequential addition with no two centres closer than one diameter (periodic, cell list)."""
    dmin2 = DIAMETER ** 2
    ncx, ncy = max(1, int(lx // DIAMETER)), max(1, int(ly // DIAMETER))
    cx, cy = lx / ncx, ly / ncy
    cells: Dict[Tuple[int, int], List[int]] = {}
    pts: List[Tuple[float, float]] = []
    attempts = 0
    limit = RANDOM_ATTEMPTS_PER_DISC * n
    while len(pts) < n:
        attempts += 1
        if attempts > limit:
            raise ConfigError({"phi": f"placed only {len(pts)} of {n} discs without overlap after {limit} tries. "
                                      "Lower φ or use lattice positions."})
        x, y = rng.random() * lx, rng.random() * ly
        i, j = int(x / cx) % ncx, int(y / cy) % ncy
        ok = True
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for k in cells.get(((i + di) % ncx, (j + dj) % ncy), ()):
                    dx = x - pts[k][0]
                    dy = y - pts[k][1]
                    dx -= lx * round(dx / lx)
                    dy -= ly * round(dy / ly)
                    if dx * dx + dy * dy < dmin2:
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                break
        if ok:
            cells.setdefault((i, j), []).append(len(pts))
            pts.append((x, y))
    return pts


def _lattice_positions(n: int, lx: float, ly: float, rng: random.Random) -> List[Tuple[float, float]]:
    """Triangular lattice of nx x ny sites (ny even, so it is periodic) filling the box; when it has
    more sites than discs, the seed picks which sites stay empty."""
    best = None
    for ny in range(2, 2 * int(math.sqrt(n)) + 6, 2):
        nx = math.ceil(n / ny)
        ax, ay = lx / nx, ly / ny
        dmin = min(ax, math.hypot(ax / 2, ay), 2 * ay)   # same row, next row, two rows apart
        if best is None or dmin > best[0] or (dmin == best[0] and nx * ny < best[1] * best[2]):
            best = (dmin, nx, ny)
    dmin, nx, ny = best
    if dmin < DIAMETER:
        raise ConfigError({"phi": f"a triangular lattice of {n} discs in this box has neighbours {dmin:.3g} σ apart "
                                  f"(less than one diameter). Use a bigger box."})
    ax, ay = lx / nx, ly / ny
    sites = [((i + 0.5 * (j % 2) + 0.25) * ax % lx, (j + 0.5) * ay) for j in range(ny) for i in range(nx)]
    if len(sites) > n:
        sites = [sites[k] for k in sorted(rng.sample(range(len(sites)), n))]
    return sites


# ── data file ────────────────────────────────────────────────────────────────

def file_name(v: Dict[str, Any]) -> str:
    head = "" if v["heading"] == "random" else f"{v['heading_angle']:g}deg"
    return (f"gen_N{v['n_atoms']}_{v['lx']:.5g}x{v['ly']:.5g}_{v['placement']}_{v['heading']}{head}"
            f"_s{v['seed']}.data").replace("-", "m")


def data_text(v: Dict[str, Any]) -> str:
    """LAMMPS data file text for resolved values with a seed."""
    rng = random.Random(v["seed"])
    n, lx, ly = v["n_atoms"], v["lx"], v["ly"]
    pos = (_random_positions if v["placement"] == "random" else _lattice_positions)(n, lx, ly, rng)
    lines = [
        f"LAMMPS data file: active-liquid starting state from Local LAMMPS Research Assistant "
        f"(N={n}, Lx={lx:.6g}, Ly={ly:.6g}, phi={v['phi']:.6g}, positions={v['placement']}, "
        f"headings={v['heading']}{'' if v['heading'] == 'random' else ' ' + format(v['heading_angle'], 'g') + ' deg'}, "
        f"seed={v['seed']})",
        "",
        f"{n} atoms",
        "1 atom types",
        "",
        f"0 {lx!r} xlo xhi",
        f"0 {ly!r} ylo yhi",
        f"{-Z_HALF} {Z_HALF} zlo zhi",
        "",
        "Atoms # hybrid",
        "",
    ]
    fixed = math.radians(v["heading_angle"]) if v["heading"] == "aligned" else None
    for k, (x, y) in enumerate(pos, start=1):
        th = fixed if fixed is not None else rng.uniform(-math.pi, math.pi)
        lines.append(f"{k} 1 {x!r} {y!r} 0.0 0 {math.cos(th)!r} {math.sin(th)!r} 0 {DIAMETER:g} {REF_DENSITY!r} 0 0 0")
    return "\n".join(lines) + "\n"


def generate(params: Any, configs_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Write a data file for params into configs_dir (default CONFIGS_DIR). Returns its record."""
    r = resolve(params)
    if not r["ok"]:
        raise ConfigError(r["errors"])
    v = dict(r["values"])
    if v["seed"] is None:
        v["seed"] = random.SystemRandom().randint(1, 2 ** 31 - 1)
        r["notes"].append(f"No seed given: drew seed {v['seed']}.")
    text = data_text(v)
    out_dir = Path(configs_dir or CONFIGS_DIR)
    out_dir.mkdir(parents=True, exist_ok=True)
    name = file_name(v)
    (out_dir / name).write_text(text, encoding="utf-8")
    meta = {"name": name, "values": v, "notes": r["notes"], "generator": "app.lammps.active_liquid_config"}
    (out_dir / (name + ".json")).write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return {**meta, "info": header_info(out_dir / name)}


def generated_files(configs_dir: Optional[Path] = None) -> List[str]:
    d = Path(configs_dir or CONFIGS_DIR)
    if not d.is_dir():
        return []
    return sorted(p.name for p in d.iterdir() if p.is_file() and NAME_RE.match(p.name))


# ── a data file the user supplies ────────────────────────────────────────────

# Pair Coeffs is accepted (LAMMPS write_data adds it) but has no effect: the script sets pair_coeff * * itself
_SECTIONS = {"Atoms": (11, 14), "Velocities": (7,), "Masses": (2,), "Pair Coeffs": (3, 4)}


def check_upload(text: Any) -> Dict[str, Any]:
    """Check a user's data file against what the active-liquid script reads.

    The script does `read_data ${input}` with atom_style hybrid dipole sphere in 2D and one atom
    type, so the file needs: an `N atoms` line, `1 atom types`, x/y/z bounds, and an Atoms section
    with N lines of `id type x y z q mux muy muz diameter density [ix iy iz]`, every atom inside the
    box and with an in-plane dipole (its propulsion direction). Velocities and Masses sections may
    follow. Returns {"ok", "errors": [...], "warnings": [...], "info": {n_atoms, lx, ly, phi}}.
    """
    errors: List[str] = []
    warnings: List[str] = []
    if not isinstance(text, str) or not text.strip():
        return {"ok": False, "errors": ["The file is empty."], "warnings": [], "info": {}}
    if len(text.encode("utf-8", errors="replace")) > UPLOAD_MAX_BYTES:
        return {"ok": False, "errors": [f"The file is larger than {UPLOAD_MAX_BYTES // 1_000_000} MB."],
                "warnings": [], "info": {}}
    lines = text.splitlines()
    n = types = None
    box: Dict[str, Tuple[float, float]] = {}
    i = 1                                    # line 1 is the title, as LAMMPS reads it
    while i < len(lines):
        s = lines[i].split("#", 1)[0].strip()
        if s and s.split()[0][0].isalpha():
            break                            # first section keyword
        parts = s.split()
        try:
            if len(parts) == 2 and parts[1] == "atoms":
                n = int(parts[0])
            elif len(parts) == 3 and parts[1:] == ["atom", "types"]:
                types = int(parts[0])
            elif len(parts) == 4 and parts[2] in ("xlo", "ylo", "zlo") and parts[3] == parts[2][0] + "hi":
                box[parts[2][0]] = (float(parts[0]), float(parts[1]))
            elif parts and (parts[-1] in ("bonds", "angles", "dihedrals", "impropers")
                  or (len(parts) == 3 and parts[-1] == "types") or parts[-3:] == ["xy", "xz", "yz"]):
                errors.append(f"Line {i + 1}: '{s}' is not used by this model (one atom type, no bonds, an orthogonal box).")
        except ValueError:
            errors.append(f"Line {i + 1}: '{s}' should start with a number.")
        i += 1
    if n is None:
        errors.append("The header has no 'N atoms' line.")
    elif not N_MIN <= n <= UPLOAD_N_MAX:
        errors.append(f"N = {n} atoms: the model runs {N_MIN} to {UPLOAD_N_MAX:,} discs.")
    if types is not None and types != 1:
        errors.append(f"{types} atom types: the script defines one type (mass 1, diameter 1), so use type 1 only.")
    for d in "xyz":
        if d not in box:
            errors.append(f"The header has no '{d}lo {d}hi' line.")
        elif box[d][1] <= box[d][0]:
            errors.append(f"{d}hi must be larger than {d}lo.")
    if errors:
        return {"ok": False, "errors": errors, "warnings": warnings, "info": {}}
    lx, ly = box["x"][1] - box["x"][0], box["y"][1] - box["y"][0]
    for name, side in (("Lx", lx), ("Ly", ly)):
        if not L_MIN <= side <= L_MAX:
            errors.append(f"{name} = {side:g}: the box sides must be {L_MIN:g} to {L_MAX:g} disc diameters.")

    # sections
    seen: Dict[str, List[List[str]]] = {}
    while i < len(lines):
        head = lines[i].split("#", 1)[0].strip()
        i += 1
        if not head:
            continue
        if head not in _SECTIONS:
            errors.append(f"Section '{head}' is not used by this model (allowed: Atoms, Velocities, Masses, Pair Coeffs).")
            break
        if head in seen:
            errors.append(f"Section '{head}' appears twice.")
            break
        rows: List[List[str]] = []
        while i < len(lines) and not lines[i].strip():
            i += 1
        while i < len(lines):
            s = lines[i].split("#", 1)[0].strip()
            if not s:
                break
            if s[0].isalpha():
                break
            rows.append(s.split())
            i += 1
        seen[head] = rows
        bad = [k for k, r in enumerate(rows) if len(r) not in _SECTIONS[head]]
        if bad:
            want = " or ".join(str(c) for c in _SECTIONS[head])
            errors.append(f"{head}: row {bad[0] + 1} has {len(rows[bad[0]])} values, expected {want}"
                          + (" (id type x y z q mux muy muz diameter density [ix iy iz])." if head == "Atoms" else "."))
    atoms = seen.get("Atoms")
    if atoms is None:
        errors.append("There is no Atoms section.")
    elif not errors:
        if len(atoms) != n:
            errors.append(f"The header says {n} atoms but the Atoms section has {len(atoms)} lines.")
        ids = set()
        pos: List[Tuple[float, float]] = []
        unit_off = 0
        for k, r in enumerate(atoms, start=1):
            try:
                aid, typ = int(r[0]), int(r[1])
                x, y, z, mux, muy, muz = (float(r[j]) for j in (2, 3, 4, 6, 7, 8))
                diam = float(r[9])
            except ValueError:
                errors.append(f"Atoms row {k}: id and type must be integers and the rest numbers.")
                break
            if aid in ids:
                errors.append(f"Atoms row {k}: atom id {aid} is used twice.")
                break
            ids.add(aid)
            if typ != 1:
                errors.append(f"Atoms row {k}: type {typ}; this model has one atom type, 1.")
                break
            if not (box["x"][0] <= x <= box["x"][1] and box["y"][0] <= y <= box["y"][1] and box["z"][0] <= z <= box["z"][1]):
                errors.append(f"Atoms row {k} (id {aid}): ({x:g}, {y:g}, {z:g}) is outside the box.")
                break
            mu = math.hypot(mux, muy)
            if mu == 0 or abs(muz) > 1e-9:
                errors.append(f"Atoms row {k} (id {aid}): the dipole (mux, muy, muz) must lie in the plane and be non-zero; it is the direction the disc swims.")
                break
            if abs(mu - 1) > 1e-3:
                unit_off += 1
            if diam <= 0:
                errors.append(f"Atoms row {k} (id {aid}): the diameter must be positive.")
                break
            pos.append((x, y))
        if unit_off:
            warnings.append(f"{unit_off} dipole(s) are not unit length; only their direction is used by the propulsion fix.")
        if not errors:
            close = _closest_pairs(pos, lx, ly)
            if close:
                warnings.append(f"{close} pair(s) of discs are closer than 0.8 diameters: the first steps will push them apart hard, and LAMMPS may lose atoms.")
        vel = seen.get("Velocities")
        if vel is not None and not errors and len(vel) != n:
            errors.append(f"The Velocities section has {len(vel)} lines for {n} atoms.")
    info = {"n_atoms": n, "lx": lx, "ly": ly, "phi": n * math.pi * DIAMETER ** 2 / 4 / (lx * ly)}
    return {"ok": not errors, "errors": errors, "warnings": warnings, "info": info}


def _closest_pairs(pos: List[Tuple[float, float]], lx: float, ly: float, cut: float = 0.8 * DIAMETER) -> int:
    """Pairs closer than `cut` under periodic x/y, by a cell list (linear in N)."""
    nx, ny = max(1, int(lx // cut)), max(1, int(ly // cut))
    cells: Dict[Tuple[int, int], List[int]] = {}
    for k, (x, y) in enumerate(pos):
        cells.setdefault((int(x / lx * nx) % nx, int(y / ly * ny) % ny), []).append(k)
    count = 0
    for (cx, cy), members in cells.items():
        near = {((cx + dx) % nx, (cy + dy) % ny) for dx in (-1, 0, 1) for dy in (-1, 0, 1)}  # a set: tiny boxes wrap onto themselves
        for cell in near:
            for a in members:
                for b in cells.get(cell, ()):
                    if b <= a:
                        continue
                    ddx = abs(pos[a][0] - pos[b][0]); ddy = abs(pos[a][1] - pos[b][1])
                    ddx = min(ddx, lx - ddx); ddy = min(ddy, ly - ddy)
                    if ddx * ddx + ddy * ddy < cut * cut:
                        count += 1
    return count


def upload_name(filename: Any) -> str:
    stem = Path(str(filename or "starting_state")).name
    stem = re.sub(r"\.data$", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"[^A-Za-z0-9_.-]+", "_", stem).strip("._-")[:60] or "starting_state"
    return f"user_{stem}.data"


def save_upload(filename: Any, text: Any, configs_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Check a user's data file and store it beside the generated ones. Raises ConfigError if invalid.

    The name is user_<their file name>.data; a different file under a taken name gets _2, _3, ...;
    the same file again reuses its name.
    """
    res = check_upload(text)
    if not res["ok"]:
        raise ConfigError({f"file{k + 1}" if k else "file": e for k, e in enumerate(res["errors"])})
    out_dir = Path(configs_dir or CONFIGS_DIR)
    out_dir.mkdir(parents=True, exist_ok=True)
    body = text.replace("\r\n", "\n")
    if not body.endswith("\n"):
        body += "\n"
    base = upload_name(filename)
    name, k = base, 1
    while (out_dir / name).exists() and (out_dir / name).read_text(encoding="utf-8", errors="replace") != body:
        k += 1
        name = base[:-5] + f"_{k}.data"
    with open(out_dir / name, "w", encoding="utf-8", newline="\n") as fh:   # Path.write_text has no newline= before 3.10
        fh.write(body)
    meta = {"name": name, "source": "uploaded by the user", "original_name": str(filename or ""),
            "notes": res["warnings"]}
    (out_dir / (name + ".json")).write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return {**meta, "info": res["info"], "warnings": res["warnings"]}


def header_info(path: Path) -> Dict[str, Any]:
    """N, box and packing fraction from a data file header (reads only up to the Atoms section)."""
    n = None
    box: Dict[str, Tuple[float, float]] = {}
    with open(path, encoding="utf-8", errors="replace") as f:
        f.readline()  # title line
        for line in f:
            s = line.split("#", 1)[0].strip()
            if not s:
                continue
            parts = s.split()
            if len(parts) == 2 and parts[1] == "atoms":
                n = int(parts[0])
            elif len(parts) == 4 and parts[2].endswith("lo") and parts[3].endswith("hi"):
                box[parts[2][0]] = (float(parts[0]), float(parts[1]))
            elif parts[0][0].isalpha():
                break   # first section keyword (Atoms, Masses, ...)
    lx = box["x"][1] - box["x"][0] if "x" in box else None
    ly = box["y"][1] - box["y"][0] if "y" in box else None
    phi = (n * math.pi * DIAMETER ** 2 / 4 / (lx * ly)) if n and lx and ly else None
    return {"n_atoms": n, "lx": lx, "ly": ly, "phi": phi}


# ── plain-words description ──────────────────────────────────────────────────

_NUM = r"(\d+(?:\.\d*)?|\.\d+)(?:\s*[eE]\s*([+-]?\d+))?"
_PARTICLE = r"(?:particles?|discs?|disks?|atoms?|swimmers?|agents?|beads?|spheres?|grains?|bacteria|cells?|robots?)"
_DIRECTIONS = {"right": 0, "+x": 0, "east": 0, "up": 90, "+y": 90, "north": 90, "upward": 90, "upwards": 90,
               "left": 180, "-x": 180, "west": 180, "down": 270, "-y": 270, "south": 270, "downward": 270,
               "downwards": 270}
_WORD_NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
                 "nine": 9, "ten": 10, "twenty": 20, "fifty": 50, "hundred": 100, "thousand": 1000}


def _f(m: re.Match, g: int = 1) -> float:
    x = float(m.group(g))
    if m.group(g + 1):
        x *= 10 ** int(m.group(g + 1))
    return x


def parse_description(text: Any) -> Dict[str, Any]:
    """Turn a plain-words starting state into generator parameters, without any language model.

    Only explicit statements are used: numbers for N, φ, box size and seed, and the words below
    for positions and headings. Returns {"params", "understood": [...], "defaulted": [...],
    "unclear": [...], "resolved": resolve(params)}. Nothing is guessed from words like "dense".
    """
    if not isinstance(text, str) or not text.strip():
        return {"params": {}, "understood": [], "defaulted": [], "unclear": ["The description is empty."],
                "resolved": resolve({})}
    t = " " + text.lower().replace("×", " x ").replace("φ", " phi ").replace("σ", " ") + " "
    t = re.sub(r"(?<=\d),(?=\d{3}\b)", "", t)              # 10,000 -> 10000
    for w, k in (("a thousand", 1000), ("a hundred", 100)):
        t = t.replace(w, str(k))
    t = re.sub(r"\b(\d+(?:\.\d+)?)\s*k\b", lambda m: str(int(float(m.group(1)) * 1000)), t)  # 2k -> 2000
    params: Dict[str, Any] = {}
    understood: List[str] = []
    unclear: List[str] = []

    m = (re.search(rf"\b(?:n|number of {_PARTICLE})\s*(?:=|:|is|of)?\s*{_NUM}", t)
         or re.search(rf"\b{_NUM}\s+(?:[a-z-]+\s+){{0,2}}{_PARTICLE}\b", t))
    if m:
        params["n_atoms"] = _f(m)
        understood.append(f"number of discs = {params['n_atoms']:g}")
    else:
        m = re.search(rf"\b({'|'.join(_WORD_NUMBERS)})\s+(?:[a-z-]+\s+){{0,2}}{_PARTICLE}\b", t)
        if m:
            params["n_atoms"] = _WORD_NUMBERS[m.group(1)]
            understood.append(f"number of discs = {params['n_atoms']}")

    m = (re.search(rf"\b(?:packing|area|volume|filling)\s+fraction\s*(?:of|=|:|is)?\s*{_NUM}\s*(%)?", t)
         or re.search(rf"\bphi\s*(?:=|:|of|is)?\s*{_NUM}\s*(%)?", t)
         or re.search(rf"\b{_NUM}\s*(%)?\s*(?:packing|area|filling)\s+fraction", t)
         or re.search(rf"\b{_NUM}\s*(%)\s*(?:packed|packing|filled|coverage|covered|of the area)", t))
    if m:
        phi = _f(m)
        if m.group(3) or phi > 1:
            phi /= 100
        params["phi"] = phi
        understood.append(f"packing fraction φ = {phi:g}")
    elif re.search(r"\bdensity\b", t):
        unclear.append("'density' was not used: give a packing fraction (e.g. 'packing fraction 0.4') or a box size.")

    m = (re.search(rf"\b{_NUM}\s*(?:by|x|\*)\s*{_NUM}\b", t))
    if m:
        params["lx"], params["ly"] = _f(m, 1), _f(m, 3)
        understood.append(f"box {params['lx']:g} × {params['ly']:g} σ")
    else:
        mx = re.search(rf"\blx\s*(?:=|:|of|is)?\s*{_NUM}", t)
        my = re.search(rf"\bly\s*(?:=|:|of|is)?\s*{_NUM}", t)
        if mx:
            params["lx"] = _f(mx)
            understood.append(f"Lx = {params['lx']:g} σ")
        if my:
            params["ly"] = _f(my)
            understood.append(f"Ly = {params['ly']:g} σ")
        if not (mx or my):
            m = (re.search(rf"\b(?:box|side|length|l)\s*(?:size|length|side|width)?\s*(?:of|=|:|is)?\s*{_NUM}", t)
                 or re.search(rf"\b{_NUM}\s*(?:sigma\s*)?(?:wide|square|side)", t))
            if m:
                params["lx"] = params["ly"] = _f(m)
                understood.append(f"square box of side {params['lx']:g} σ")

    if re.search(r"\b(lattice|hexagonal|triangular|crystal\w*|ordered positions|grid)\b", t):
        params["placement"] = "lattice"
        understood.append("positions on a triangular lattice")
    elif re.search(r"\b(random(ly)? (placed|positions?|positioned|scattered|distributed)|disordered|scattered|gas)\b", t):
        params["placement"] = "random"
        understood.append("random positions (no overlaps)")

    angle = None
    m = re.search(rf"\b{_NUM}\s*(?:deg\w*|°)", t)
    if m:
        angle = _f(m)
    dir_m = re.search(r"(?:pointing|facing|heading|moving|swimming|towards?|along|oriented|in the)\s+(?:the\s+)?"
                      r"(right|left|up|upwards?|down|downwards?|north|south|east|west|[+-][xy])\b", t)
    aligned_words = re.search(r"\b(aligned|same direction|parallel|polar(ised|ized)?|all (pointing|facing|heading|moving|oriented)|"
                              r"flock(ing)?|ordered headings|one direction)\b", t)
    random_words = re.search(r"\b(random(ly)? (orient\w*|heading\w*|direction\w*|pointing)|isotropic|"
                             r"orient\w* (at )?random\w*|random(ly)? oriented|any direction)\b", t)
    if random_words and not aligned_words:
        params["heading"] = "random"
        understood.append("random headings")
    elif aligned_words or dir_m or angle is not None:
        params["heading"] = "aligned"
        if angle is None and dir_m:
            angle = _DIRECTIONS[dir_m.group(1)]
        params["heading_angle"] = angle if angle is not None else 0.0
        understood.append(f"all headings at {params['heading_angle']:g}° (0° = +x, 90° = +y)"
                          + ("" if angle is not None else "; no direction given, used +x"))
    m = re.search(r"\bseed\s*(?:=|:|of|is)?\s*(\d+)", t)
    if m:
        params["seed"] = int(m.group(1))
        understood.append(f"seed {params['seed']}")

    if not understood:
        unclear.append("Nothing in the description could be used. Try e.g. "
                       "'400 discs at packing fraction 0.4, all pointing right'.")
    defaulted = []
    if "n_atoms" not in params:
        defaulted.append(f"number of discs: {REF_N} (as in the reference file)")
    if "placement" not in params:
        defaulted.append("positions: random (no overlaps)")
    if "heading" not in params:
        defaulted.append("headings: random")
    if "seed" not in params:
        defaulted.append("seed: drawn when the file is generated, and recorded")
    res = resolve(params)
    return {"params": params, "understood": understood, "defaulted": defaulted, "unclear": unclear, "resolved": res}
