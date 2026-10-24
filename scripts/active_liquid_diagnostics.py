#!/usr/bin/env python3
"""Report-only diagnostics for a lecturer active-liquid run folder (standard library only).

Usage: python scripts/active_liquid_diagnostics.py simulations/runs/<run_id>

1. Heading dynamics: angle between (mux, muy) of every disc in the first and the last dump frame,
   and between the initial data file and the last frame.
2. Speed: mean |v| over all production frames against v0 = a_force * damp / m (m = 1).
3. MSD: c_msd[4] (total) on the last thermo line of the production run.
Nothing in the run or the script is changed.
"""
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.lammps.trajectory_parser import parse_dump_frames  # noqa: E402


def angle_change(m0, m1):
    """Per-disc absolute angle (degrees) between two lists of (mux, muy)."""
    out = []
    for (ax, ay), (bx, by) in zip(m0, m1):
        d = math.atan2(by, bx) - math.atan2(ay, ax)
        d = (d + math.pi) % (2 * math.pi) - math.pi
        out.append(abs(math.degrees(d)))
    return out


def data_file_headings(path: Path):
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


def last_thermo(log_text: str):
    header, last = None, None
    for line in log_text.splitlines():
        toks = line.split()
        if toks[:1] == ["Step"]:
            header = toks if "c_msd[4]" in toks else None
        elif header and len(toks) == len(header) and toks[0].isdigit():
            last = dict(zip(header, map(float, toks)))
    return last


def main(run_dir: Path) -> dict:
    params = json.loads((run_dir / "params.json").read_text(encoding="utf-8"))
    values = params["values"]
    frames, _ = parse_dump_frames(run_dir / "dump.activeliquid.lammpstrj", 0,
                                  columns=("id", "vx", "vy", "mux", "muy"))
    first, last = frames[0], frames[-1]

    def mu(fr):
        return [(fr["fields"]["mux"][i], fr["fields"]["muy"][i]) for i in range(fr["natoms"])]

    ids = [int(v) for v in first["fields"]["id"]]
    assert ids == [int(v) for v in last["fields"]["id"]], "dump is not sorted by id"
    d_first_last = angle_change(mu(first), mu(last))
    init = data_file_headings(run_dir / params["input_run_copy"])
    d_init_last = angle_change([init[i] for i in ids], mu(last))

    speeds = [math.hypot(fr["fields"]["vx"][i], fr["fields"]["vy"][i])
              for fr in frames for i in range(fr["natoms"])]
    v0 = values["a_force"] * values["damp"] / 1.0
    thermo = last_thermo((run_dir / "log.lammps").read_text(encoding="utf-8", errors="replace"))

    res = {
        "run": run_dir.name,
        "params": values,
        "frames": len(frames),
        "first_frame_step": first["timestep"],
        "last_frame_step": last["timestep"],
        "heading_first_to_last_deg": {"max": max(d_first_last), "mean": sum(d_first_last) / len(d_first_last)},
        "heading_initial_data_to_last_deg": {"max": max(d_init_last), "mean": sum(d_init_last) / len(d_init_last)},
        "mean_speed": sum(speeds) / len(speeds),
        "median_speed": sorted(speeds)[len(speeds) // 2],
        "fraction_speed_above_0.9_v0": sum(s > 0.9 * v0 for s in speeds) / len(speeds),
        "v0_expected": v0,
        "final_thermo_step": thermo and thermo["Step"],
        "final_msd_total": thermo and thermo["c_msd[4]"],
    }
    return res


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(json.dumps(main(Path(sys.argv[1])), indent=2))
