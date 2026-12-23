"""Summary metrics of a finished active-liquid run folder (standard library only).

Used by the diagnostics script and by parameter sweeps. Reads the run's params.json, dump and
log; never modifies anything.
"""
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.lammps.active_liquid_params import DUMP_FILE, LOG_FILE
from app.lammps.trajectory_parser import parse_dump_frames


def angle_change(m0: Sequence[Tuple[float, float]], m1: Sequence[Tuple[float, float]]) -> List[float]:
    """Per-particle absolute angle (degrees) between two lists of (mux, muy)."""
    out = []
    for (ax, ay), (bx, by) in zip(m0, m1):
        d = math.atan2(by, bx) - math.atan2(ay, ax)
        d = (d + math.pi) % (2 * math.pi) - math.pi
        out.append(abs(math.degrees(d)))
    return out


def data_file_headings(path: Path) -> Dict[int, Tuple[float, float]]:
    """id -> (mux, muy) from the Atoms section (hybrid dipole sphere: id type x y z q mux muy muz ...)."""
    heads, section = {}, None
    for line in path.read_text(encoding="utf-8").splitlines():
        code = line.split("#", 1)[0].strip()
        if not code:
            continue
        if not (code[0].isdigit() or code[0] in "+-."):
            section = code.split()[0]
            continue
        if section == "Atoms":
            t = code.split()
            heads[int(t[0])] = (float(t[6]), float(t[7]))
    return heads


def last_thermo(log_text: str, needs: str = "c_msd[4]") -> Optional[Dict[str, float]]:
    """Last row of the last thermo table whose header contains `needs`."""
    header, last = None, None
    for line in log_text.splitlines():
        toks = line.split()
        if toks[:1] == ["Step"]:
            header = toks if needs in toks else None
        elif header and len(toks) == len(header) and toks[0].isdigit():
            try:
                last = dict(zip(header, map(float, toks)))
            except ValueError:
                pass
    return last


def summarize_run(run_dir: Path, with_headings: bool = True) -> Dict[str, Any]:
    """Speed, MSD, hexatic order and (optionally) heading change for one finished run."""
    params = json.loads((run_dir / "params.json").read_text(encoding="utf-8"))
    values = params["values"]
    frames, _ = parse_dump_frames(run_dir / DUMP_FILE, 0, columns=("id", "vx", "vy", "mux", "muy", "f_f5[1]", "f_f5[2]"))
    if not frames:
        raise ValueError(f"no complete frames in {run_dir / DUMP_FILE}")
    first, last = frames[0], frames[-1]
    speeds = [math.hypot(fr["fields"]["vx"][i], fr["fields"]["vy"][i]) for fr in frames for i in range(fr["natoms"])]
    v0 = values["a_force"] * values["damp"] / 1.0
    f = last["fields"]
    psi6 = [math.hypot(f["f_f5[1]"][i], f["f_f5[2]"][i]) for i in range(last["natoms"])] if "f_f5[1]" in f else []
    thermo = last_thermo((run_dir / LOG_FILE).read_text(encoding="utf-8", errors="replace"))
    res: Dict[str, Any] = {
        "run": run_dir.name,
        "params": values,
        "frames": len(frames),
        "first_frame_step": first["timestep"],
        "last_frame_step": last["timestep"],
        "v0_expected": v0,
        "mean_speed": sum(speeds) / len(speeds),
        "median_speed": sorted(speeds)[len(speeds) // 2],
        "speed_ratio": (sum(speeds) / len(speeds)) / v0 if v0 else None,
        "fraction_speed_above_0.9_v0": sum(s > 0.9 * v0 for s in speeds) / len(speeds),
        "mean_psi6_last_frame": sum(psi6) / len(psi6) if psi6 else None,
        "fraction_psi6_above_0.7": sum(p > 0.7 for p in psi6) / len(psi6) if psi6 else None,
        "final_thermo_step": thermo and thermo["Step"],
        "final_msd_total": thermo and thermo["c_msd[4]"],
    }
    if with_headings:
        def mu_by_id(fr):
            f_ = fr["fields"]
            return {int(f_["id"][i]): (f_["mux"][i], f_["muy"][i]) for i in range(fr["natoms"])}
        first_mu = mu_by_id(first)
        last_mu = mu_by_id(last)
        common_ids = [i for i in first_mu if i in last_mu]
        d_fl = angle_change([first_mu[i] for i in common_ids], [last_mu[i] for i in common_ids])
        if d_fl:
            res["heading_first_to_last_deg"] = {"max": max(d_fl), "mean": sum(d_fl) / len(d_fl)}
        copy = run_dir / params.get("input_run_copy", values["input"])
        if copy.exists():
            init = data_file_headings(copy)
            init_ids = [i for i in last_mu if i in init]
            d_il = angle_change([init[i] for i in init_ids], [last_mu[i] for i in init_ids])
            if d_il:
                res["heading_initial_data_to_last_deg"] = {"max": max(d_il), "mean": sum(d_il) / len(d_il)}
    return res
