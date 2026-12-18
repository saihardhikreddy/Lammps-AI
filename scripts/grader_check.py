#!/usr/bin/env python3
"""Self-check for graders: is this install ready, and does the active-liquid pipeline work end to end?

Checks, in order: Python version; a LAMMPS binary with DIPOLE and BROWNIAN; a generated starting
state (200 discs, all pointing +y); a short real LAMMPS run from it; that the discs move at the
expected speed v0 = a_force x damp along +y; an extended-XYZ export of the trajectory; and, for the
generated-script mode, a Lennard-Jones script built from words with a non-cubic box, run in LAMMPS.
Takes about 15 seconds. Prints PASS / FAIL per check and exits 1 if any check fails.
Nothing is left behind: the starting state and the run folder are deleted afterwards.

    python3 scripts/grader_check.py          (or: ./run.sh grader-check)
"""
import io
import shutil
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f": {detail}" if detail else ""))
    return ok


def main() -> int:
    print("LAMMPS Research Assistant: grader self-check\n")
    if not check("Python 3.9 or newer", sys.version_info >= (3, 9), sys.version.split()[0]):
        return 1

    from app.config import RUNS_DIR
    from app.lammps import active_liquid_config as cfg, run_files
    from app.lammps.detector import detect_lammps
    from app.lammps.runner import SimulationRunner, ACTIVE_LIQUID_REQUIRED_PACKAGES
    from app.lammps.trajectory_parser import parse_dump_frames

    det = detect_lammps()
    exe = det.get("executable")
    check("LAMMPS binary found", bool(exe), f"{exe} ({det.get('version')})" if exe else
          "install LAMMPS (see GRADERS.md) or set LAMMPS_EXECUTABLE=/path/to/lmp")
    pkgs = {p.upper() for p in det.get("packages") or []}
    missing = [p for p in ACTIVE_LIQUID_REQUIRED_PACKAGES if p not in pkgs]
    if not check("LAMMPS has DIPOLE and BROWNIAN", bool(exe) and not missing,
                 "" if not missing else "missing " + ", ".join(missing)):
        print("\nThe app still starts (./run.sh), but active-liquid runs need these packages.")
        return 1

    tmp = Path(tempfile.mkdtemp())
    run_dir = None
    try:
        with mock.patch("app.config.CONFIGS_DIR", tmp):
            rec = cfg.generate({"n_atoms": 200, "phi": 0.3, "heading": "aligned", "heading_angle": 90, "seed": 1}, tmp)
            check("Generate a starting state", rec["info"]["n_atoms"] == 200,
                  f"{rec['name']} ({rec['info']['lx']:.2f} x {rec['info']['ly']:.2f} sigma)")
            t0 = time.time()
            res = SimulationRunner().run_active_liquid(
                {"input": rec["name"], "nequil": 2000, "nprod": 2000, "dump_every": 500, "thermo_every": 500},
                sync=True, render=False)
        run_dir = RUNS_DIR / res["run_id"] if res.get("run_id") else None
        if not check("Short LAMMPS run (4000 steps)", res.get("status") == "completed",
                     f"{time.time() - t0:.1f} s" if res.get("status") == "completed" else str(res.get("error"))):
            return 1
        frames, _ = parse_dump_frames(run_dir / "dump.activeliquid.lammpstrj", columns=["vx", "vy"])
        check("Trajectory frames written", len(frames) == 4, f"{len(frames)} frames (expected 4)")
        f = frames[-1]["fields"]
        vx, vy = sum(f["vx"]) / len(f["vx"]), sum(f["vy"]) / len(f["vy"])
        check("Discs move at v0 = 1 along their heading (+y)", abs(vy - 1) < 0.02 and abs(vx) < 0.02,
              f"mean vx = {vx:.3f}, vy = {vy:.3f}")
        out = io.StringIO()
        n = run_files.write_xyz(run_dir / "dump.activeliquid.lammpstrj", out, extended=True)
        check("Export to extended XYZ", n == 4 and "Lattice=" in out.getvalue(), f"{n} frames")

        # Generated-script mode: words -> fields -> validated template -> LAMMPS
        from app.chatbot.router import ChatbotRouter
        from app.generation import builder
        words = "Lennard-Jones fluid at T* = 1.2 in a 10 x 10 x 15 sigma box"
        parsed = builder.parse_text(words)
        built = builder.build(parsed["fields"], ChatbotRouter().generator)
        cells = (built.get("system_info") or {}).get("cells")
        check("Build a script from words", cells == [6, 6, 9], f"'{words}' -> {cells} lattice cells, "
              f"{(built.get('system_info') or {}).get('n_atoms')} atoms")
        gen_id = f"grader_check_{int(time.time())}"
        gen_dir = RUNS_DIR / gen_id
        gen_dir.mkdir(parents=True, exist_ok=True)
        (gen_dir / "in.run").write_text(built["script"], encoding="utf-8")
        t0 = time.time()
        gres = SimulationRunner().run_script(gen_dir / "in.run", gen_id, built.get("visual_metadata"), sync=True)
        gframes, _ = parse_dump_frames(gen_dir / "dump.lammpstrj")
        check("Run the generated script in LAMMPS", gres.get("status") == "completed" and len(gframes) > 1
              and gframes[-1]["natoms"] == 1296,
              f"{time.time() - t0:.1f} s, {len(gframes)} frames of {gframes[-1]['natoms'] if gframes else 0} atoms"
              if gres.get("status") == "completed" else str(gres.get("error")))
    finally:
        if "gen_dir" in locals():
            shutil.rmtree(gen_dir, ignore_errors=True)
        shutil.rmtree(tmp, ignore_errors=True)
        if run_dir:
            shutil.rmtree(run_dir, ignore_errors=True)

    ok = all(results)
    print(f"\n{'All checks passed.' if ok else 'Some checks failed.'} "
          + ("Start the app with ./run.sh and open http://127.0.0.1:8000" if ok else ""))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
