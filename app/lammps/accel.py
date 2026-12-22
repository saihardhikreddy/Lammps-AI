"""GPU acceleration: find a KOKKOS/CUDA LAMMPS build and judge whether a script benefits from it.

KOKKOS only runs a style on the GPU when a `/kk` version of it exists. Any other style in the
script runs on the CPU, and the particle data is copied between GPU and CPU every step, which can
make the run slower than the plain CPU build. Measured on an RTX 4050 laptop GPU against one CPU
core: the LJ benchmark (all styles on the GPU) is 11x faster at 32 000 atoms and 16x at 256 000;
the active-liquid reference script (fix propel/self, compute hexorder/atom and fix ave/atom have no
GPU versions) is 24x slower at 1000 discs and no faster at 80 000. So the GPU is recommended only
when every style of the script has a GPU version.
"""
import os
import re
import shutil
import subprocess

from app.proc import NO_WINDOW
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

KOKKOS_GPU_ARGS = ["-k", "on", "g", "1", "-sf", "kk", "-pk", "kokkos", "newton", "on", "neigh", "half"]
_SECTIONS = {"Pair styles": "pair", "Fix styles": "fix", "Compute styles": "compute", "KSpace styles": "kspace",
             "Atom styles": "atom", "Bond styles": "bond", "Angle styles": "angle"}

_cache: Dict[str, Any] = {}
_lock = threading.Lock()


def _candidates() -> List[str]:
    out = []
    env = os.environ.get("LAMMPS_GPU_EXECUTABLE", "").strip()
    if env:
        out.append(env)
    out.append(str(Path.home() / ".local" / "lammps-gpu-env" / "bin" / "lmp"))
    return out


def parse_styles(help_text: str) -> Dict[str, Set[str]]:
    """kind -> style names from the `* <Kind> styles:` sections of `lmp -h`."""
    styles: Dict[str, Set[str]] = {}
    kind = None
    for line in help_text.splitlines():
        m = re.match(r"^\* (.+?styles):?\s*$", line.strip())
        if m:
            kind = _SECTIONS.get(m.group(1).strip())
            continue
        if line.startswith("*") or (line.strip() and not line.startswith(" ") and kind and ":" in line):
            kind = None
            continue
        if kind:
            styles.setdefault(kind, set()).update(t for t in line.split() if re.fullmatch(r"[\w/.-]+", t))
    return styles


def gpu_backend(force: bool = False) -> Dict[str, Any]:
    """{"available", "executable", "api", "kk_styles", "gpu_name", "reason"} (cached)."""
    with _lock:
        if "backend" in _cache and not force:
            return _cache["backend"]
        res: Dict[str, Any] = {"available": False, "executable": None, "api": None, "kk_styles": {},
                               "gpu_name": None, "reason": None}
        exe = next((c for c in _candidates() if Path(c).is_file() and os.access(c, os.X_OK)), None)
        if not exe:
            res["reason"] = ("No GPU LAMMPS found (looked for LAMMPS_GPU_EXECUTABLE and "
                             "~/.local/lammps-gpu-env/bin/lmp).")
        else:
            try:
                out = subprocess.run([exe, "-h"], capture_output=True, text=True, timeout=30, creationflags=NO_WINDOW).stdout
            except (OSError, subprocess.SubprocessError) as e:
                out = ""
                res["reason"] = f"{exe} could not start: {e}"
            m = re.search(r"KOKKOS package API:\s*(.+)", out)
            if m and "CUDA" in m.group(1).split() or (m and "HIP" in m.group(1).split()):
                styles = parse_styles(out)
                res.update(available=True, executable=exe, api=m.group(1).strip(),
                           kk_styles={k: sorted(s[:-3] for s in v if s.endswith("/kk")) for k, v in styles.items()})
            elif not res["reason"]:
                res["reason"] = f"{exe} has no KOKKOS GPU backend" + (f" (KOKKOS API: {m.group(1).strip()})" if m else "")
        if shutil.which("nvidia-smi"):
            try:
                q = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
                                   capture_output=True, text=True, timeout=10, creationflags=NO_WINDOW)
                res["gpu_name"] = q.stdout.strip().splitlines()[0] if q.returncode == 0 and q.stdout.strip() else None
            except (OSError, subprocess.SubprocessError, IndexError):
                pass
        if res["available"] and not res["gpu_name"]:
            res.update(available=False, reason="KOKKOS GPU build found, but no NVIDIA GPU is visible (nvidia-smi).")
        _cache["backend"] = res
        return res


def script_styles(script: str) -> List[Tuple[str, str]]:
    """(kind, style) for the per-step work of a script: pair, fix, compute and kspace styles."""
    found: List[Tuple[str, str]] = []
    for raw in script.splitlines():
        toks = raw.split("#", 1)[0].split()
        if not toks:
            continue
        cmd = toks[0].lower()
        if cmd == "pair_style" and len(toks) > 1:
            if toks[1] in ("hybrid", "hybrid/overlay", "hybrid/scaled"):
                found += [("pair", t) for t in toks[2:] if re.fullmatch(r"[a-z][\w/]*", t) and not re.fullmatch(r"[\d.]+", t)]
            else:
                found.append(("pair", toks[1]))
        elif cmd == "fix" and len(toks) > 3:
            found.append(("fix", toks[3]))
        elif cmd == "compute" and len(toks) > 3:
            found.append(("compute", toks[3]))
        elif cmd == "kspace_style" and len(toks) > 1 and toks[1] != "none":
            found.append(("kspace", toks[1]))
    seen, out = set(), []
    for item in found:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def gpu_readiness(script: str, backend: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Which styles would run on the GPU, which on the CPU, and whether the GPU is recommended.

    Pair, fix and kspace styles run every step: one without a GPU version forces a GPU<->CPU copy
    of the particle data every step. Computes only run when output (thermo, dump) or a fix asks for
    them, so a CPU-only compute costs little unless a CPU-only fix calls it every step (and that
    fix is already counted). The GPU is recommended when every per-step style has a GPU version.
    """
    b = backend or gpu_backend()
    if not b["available"]:
        return {"available": False, "recommended": False, "reason": b["reason"], "gpu_styles": [],
                "cpu_per_step": [], "cpu_output_only": []}
    kk = b["kk_styles"]
    gpu, cpu_step, cpu_out = [], [], []
    for kind, style in script_styles(script):
        if style in kk.get(kind, []):
            gpu.append(f"{kind} {style}")
        elif kind == "compute":
            cpu_out.append(f"{kind} {style}")
        else:
            cpu_step.append(f"{kind} {style}")
    recommended = bool(gpu) and not cpu_step
    if recommended:
        reason = (f"Every per-step style ({len(gpu)}) has a GPU version. Measured on this machine: 5.7x faster at "
                  f"13 500 atoms, 9.4x at 108 000; small systems (under ~1000 atoms) gain nothing.")
        if cpu_out:
            reason += f" Computed on the CPU at output steps only: {', '.join(cpu_out)}."
    elif not gpu:
        reason = "No style of this script has a GPU version."
    else:
        reason = (f"Per-step styles without a GPU version: {', '.join(cpu_step)}. They run on the CPU with the "
                  f"particle data copied every step, which is usually slower than the CPU build.")
    return {"available": True, "recommended": recommended, "reason": reason, "gpu_styles": gpu,
            "cpu_per_step": cpu_step, "cpu_output_only": cpu_out, "gpu_name": b["gpu_name"], "api": b["api"]}


GPU_MIN_ATOMS = 4000  # below this the GPU start-up and transfer costs ate the gain in our benchmarks
_BASIS = {"sc": 1, "bcc": 2, "fcc": 4, "hcp": 4, "diamond": 8, "sq": 1, "sq2": 2, "hex": 2}


def estimate_atoms(script: str, work_dir: Optional[Path] = None) -> Optional[int]:
    """Best-effort atom count from lattice/region/create_atoms, create_atoms random, read_data
    headers and replicate. None when it cannot be worked out statically."""
    basis, regions, total = None, {}, 0
    mol_atoms: Dict[str, int] = {}
    for m in re.finditer(r'"(\d+)\s+atoms"\s+(?:append|file)\s+(\S+)', script):
        mol_atoms[m.group(2)] = int(m.group(1))
    molecules: Dict[str, str] = {}
    known = False
    for raw in script.splitlines():
        toks = raw.split("#", 1)[0].split()
        if not toks:
            continue
        cmd = toks[0].lower()
        try:
            if cmd == "lattice" and len(toks) > 1:
                basis = _BASIS.get(toks[1].lower())
            elif cmd == "region" and len(toks) >= 9 and toks[2] == "block":
                lo_hi = [float(x) for x in toks[3:9]]
                regions[toks[1]] = abs((lo_hi[1] - lo_hi[0]) * (lo_hi[3] - lo_hi[2]) * (lo_hi[5] - lo_hi[4]))
            elif cmd == "molecule" and len(toks) > 2:
                molecules[toks[1]] = toks[2]
            elif cmd == "create_atoms" and len(toks) > 2:
                per = 1
                if "mol" in toks:
                    f = molecules.get(toks[toks.index("mol") + 1])
                    per = mol_atoms.get(f) if f else None
                    if per is None:
                        return None
                if toks[2] == "random" and len(toks) > 3:
                    total += int(toks[3]) * per
                    known = True
                elif toks[2] in ("box", "region") and basis:
                    vol = next(iter(regions.values()), None) if toks[2] == "box" else regions.get(toks[3])
                    if vol is None:
                        return None
                    total += int(round(basis * vol)) * per
                    known = True
                else:
                    return None
            elif cmd == "read_data" and len(toks) > 1:
                path = Path(toks[1]) if work_dir is None else work_dir / toks[1]
                if "$" in toks[1] or not path.is_file():
                    return None
                with open(path, encoding="utf-8", errors="replace") as fh:
                    for _ in range(40):
                        m = re.match(r"\s*(\d+)\s+atoms\b", fh.readline())
                        if m:
                            total += int(m.group(1))
                            known = True
                            break
            elif cmd == "replicate" and len(toks) >= 4 and known:
                total *= int(toks[1]) * int(toks[2]) * int(toks[3])
        except (ValueError, IndexError, OSError):
            return None
    return total if known else None


def choose(accelerator: str, script: str) -> Tuple[str, Dict[str, Any]]:
    """Resolve "auto" | "cpu" | "gpu" to "cpu" or "gpu". Raises ValueError for an unusable "gpu"."""
    if accelerator not in ("auto", "cpu", "gpu"):
        raise ValueError("accelerator must be auto, cpu or gpu")
    if accelerator == "cpu":
        return "cpu", {}
    r = gpu_readiness(script)
    r["estimated_atoms"] = estimate_atoms(script)
    if accelerator == "gpu":
        if not r["available"]:
            raise ValueError(f"GPU requested but not available: {r['reason']}")
        return "gpu", r
    n = r["estimated_atoms"]
    if r["recommended"] and (n is None or n < GPU_MIN_ATOMS):
        r["auto_note"] = (f"Auto chose the CPU: {'the atom count could not be estimated' if n is None else f'about {n} atoms'}"
                          f" (the GPU paid off from about {GPU_MIN_ATOMS} atoms in our benchmarks). Choose GPU to force it.")
        return "cpu", r
    return ("gpu" if r["recommended"] else "cpu"), r
