#!/usr/bin/env python3
"""Report-only diagnostics for a lecturer active-liquid run folder (standard library only).

Usage: python scripts/active_liquid_diagnostics.py simulations/runs/<run_id>

1. Heading dynamics: angle between (mux, muy) of every disc in the first and the last dump frame,
   and between the initial data file and the last frame.
2. Speed: mean |v| over all production frames against v0 = a_force * damp / m (m = 1).
3. MSD: c_msd[4] (total) on the last thermo line of the production run.
Nothing in the run or the script is changed. The analysis lives in app/lammps/active_liquid_analysis.py.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.lammps.active_liquid_analysis import summarize_run  # noqa: E402

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(json.dumps(summarize_run(Path(sys.argv[1])), indent=2))
