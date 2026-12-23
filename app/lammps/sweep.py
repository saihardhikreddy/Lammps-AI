"""Parameter sweeps of the active-liquid script: a grid of a_force x damp values run in
parallel, one serial LAMMPS process per run, each summarised when it finishes.

Every combination goes through the same validation and runner path as a single run
(active_liquid_params.validate, SimulationRunner.run_active_liquid): same sandbox, same derived script, real
LAMMPS only. Sweep runs do not keep frames in memory and skip the OVITO render.
"""
import math
import os
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from app.config import RUNS_DIR
from app.lammps import active_liquid_params
from app.lammps.active_liquid_analysis import summarize_run
from app.lammps.runner import SimulationRunner, TERMINAL_STATUSES, cancel_run, get_run_state

MAX_SWEEP_RUNS = 64
MAX_VALUES_PER_AXIS = 16
POLL_SECONDS = 0.5
CPU_COUNT = os.cpu_count() or 1
DEFAULT_PARALLEL = max(1, CPU_COUNT // 2)
SWEPT = ("a_force", "damp")

_NUM = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"


class SweepError(ValueError):
    def __init__(self, errors: Dict[str, str]):
        super().__init__("; ".join(f"{k}: {v}" for k, v in errors.items()))
        self.errors = errors


def parse_values(spec: Any) -> List[float]:
    """A list of numbers, "0.5, 1, 2", or an inclusive range "start:stop:step"."""
    if isinstance(spec, (list, tuple)):
        vals = []
        for v in spec:
            if isinstance(v, bool) or not isinstance(v, (int, float, str)):
                raise ValueError("values must be numbers")
            vals.append(float(v) if not isinstance(v, str) else _one(v))
    elif isinstance(spec, str):
        s = spec.strip()
        m = re.fullmatch(rf"({_NUM})\s*:\s*({_NUM})\s*:\s*({_NUM})", s)
        if m:
            start, stop, step = (float(g) for g in m.groups())
            if not (math.isfinite(start) and math.isfinite(stop) and math.isfinite(step)) or step <= 0 or stop < start:
                raise ValueError("range must be start:stop:step with step > 0 and stop >= start")
            n = int(math.floor((stop - start) / step + 1e-9)) + 1
            if n > MAX_VALUES_PER_AXIS:
                raise ValueError(f"range gives {n} values; at most {MAX_VALUES_PER_AXIS}")
            vals = [round(start + k * step, 12) for k in range(n)]
        else:
            vals = [_one(p) for p in s.split(",") if p.strip()]
    elif isinstance(spec, (int, float)) and not isinstance(spec, bool):
        vals = [float(spec)]
    else:
        raise ValueError("give a list, comma-separated values or start:stop:step")
    if not vals:
        raise ValueError("no values")
    if any(not math.isfinite(v) for v in vals):
        raise ValueError("values must be finite")
    out = sorted(set(vals))
    if len(out) > MAX_VALUES_PER_AXIS:
        raise ValueError(f"at most {MAX_VALUES_PER_AXIS} values")
    return out


def _one(text: str) -> float:
    t = text.strip()
    if not re.fullmatch(_NUM, t):
        raise ValueError(f"'{t[:20]}' is not a number")
    return float(t)


def plan(base: Dict[str, Any], a_force: Any, damp: Any) -> List[Dict[str, Any]]:
    """Validated parameter sets for every grid point. Raises SweepError with per-field messages."""
    errors: Dict[str, str] = {}
    axes: Dict[str, List[float]] = {}
    for name, spec in (("a_force", a_force), ("damp", damp)):
        try:
            axes[name] = parse_values(spec)
        except ValueError as e:
            errors[name] = str(e)
    if not isinstance(base, dict):
        errors["params"] = "must be an object"
    elif any(k in base for k in SWEPT):
        errors["params"] = "a_force and damp are set by the sweep, not in the base parameters"
    if errors:
        raise SweepError(errors)
    n = len(axes["a_force"]) * len(axes["damp"])
    if n > MAX_SWEEP_RUNS:
        raise SweepError({"grid": f"{n} runs; at most {MAX_SWEEP_RUNS} per sweep"})
    combos = []
    for af in axes["a_force"]:
        for dm in axes["damp"]:
            params = {**base, "a_force": af, "damp": dm}
            res = active_liquid_params.validate(params)
            if not res["ok"]:
                raise SweepError({f"a_force={af:g}, damp={dm:g}": "; ".join(f"{k}: {v}" for k, v in res["errors"].items())})
            combos.append({"a_force": af, "damp": dm, "params": params, "values": res["values"],
                           "estimates": res["estimates"]})
    return combos


class Sweep:
    def __init__(self, combos: List[Dict[str, Any]], parallel: int):
        self.id = f"sweep_{int(time.time())}_{uuid.uuid4().hex[:6]}"
        self.created = time.time()
        self.parallel = parallel
        self.cancelled = False
        self.finished_at: Optional[float] = None
        self.runs = [{"index": k, "a_force": c["a_force"], "damp": c["damp"], "params": c["params"],
                      "v0": c["estimates"].get("v0"), "run_id": f"{self.id}_{k:02d}", "status": "pending",
                      "error": None, "runtime_seconds": None, "started": None, "metrics": None}
                     for k, c in enumerate(combos)]
        self.base = {k: v for k, v in combos[0]["values"].items() if k not in SWEPT}
        self.steps_per_run = combos[0]["estimates"].get("total_steps")

    def snapshot(self) -> Dict[str, Any]:
        counts: Dict[str, int] = {}
        for r in self.runs:
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        done = sum(counts.get(s, 0) for s in ("completed", "error", "timeout", "cancelled"))
        return {
            "sweep_id": self.id, "parallel": self.parallel, "base": self.base, "steps_per_run": self.steps_per_run,
            "created": self.created, "finished": self.finished_at is not None, "cancelled": self.cancelled,
            "elapsed_seconds": round((self.finished_at or time.time()) - self.created, 1),
            "counts": counts, "total": len(self.runs), "done": done,
            "a_force_values": sorted({r["a_force"] for r in self.runs}),
            "damp_values": sorted({r["damp"] for r in self.runs}),
            "runs": [{k: v for k, v in r.items() if k != "params"} for r in self.runs],
        }


class SweepManager:
    def __init__(self, runner: SimulationRunner):
        self.runner = runner
        self.sweeps: Dict[str, Sweep] = {}
        self.lock = threading.Lock()

    def start(self, base: Dict[str, Any], a_force: Any, damp: Any, parallel: Any = None) -> Sweep:
        if parallel is None:
            parallel = DEFAULT_PARALLEL
        if isinstance(parallel, bool) or not isinstance(parallel, int) or not 1 <= parallel <= CPU_COUNT:
            raise SweepError({"parallel": f"must be a whole number from 1 to {CPU_COUNT}"})
        combos = plan(base if base is not None else {}, a_force, damp)
        pre = self.runner.active_liquid_preflight()
        if not pre["ok"]:
            raise SweepError({"lammps": pre["error"]})
        sweep = Sweep(combos, parallel)
        with self.lock:
            self.sweeps[sweep.id] = sweep
            # keep only the latest few sweeps in memory (results stay in the run folders)
            for old in sorted(self.sweeps.values(), key=lambda s: s.created)[:-8]:
                if old.finished_at:
                    self.sweeps.pop(old.id, None)
        threading.Thread(target=self._schedule, args=(sweep,), daemon=True, name=sweep.id).start()
        return sweep

    def get(self, sweep_id: str) -> Optional[Sweep]:
        with self.lock:
            return self.sweeps.get(sweep_id)

    def cancel(self, sweep_id: str) -> bool:
        sweep = self.get(sweep_id)
        if not sweep or sweep.finished_at:
            return False
        sweep.cancelled = True
        for r in sweep.runs:
            if r["status"] == "pending":
                r["status"] = "cancelled"
            elif r["status"] == "running":
                cancel_run(r["run_id"])
        return True

    # ── scheduler ──────────────────────────────────────────────────────────────────────────
    def _schedule(self, sweep: Sweep):
        while True:
            running = [r for r in sweep.runs if r["status"] == "running"]
            for r in running:
                self._check(r)
            running = [r for r in sweep.runs if r["status"] == "running"]
            pending = [r for r in sweep.runs if r["status"] == "pending"]
            while pending and len(running) < sweep.parallel and not sweep.cancelled:
                r = pending.pop(0)
                self._launch(r)
                if r["status"] == "running":
                    running.append(r)
            if not running and not pending:
                break
            time.sleep(POLL_SECONDS)
        sweep.finished_at = time.time()

    def _launch(self, r: Dict[str, Any]):
        r["started"] = time.time()
        res = self.runner.run_active_liquid(r["params"], run_id=r["run_id"], conversation_id="sweep",
                                       sync=False, stream_frames=False, render=False)
        if res.get("success"):
            r["status"] = "running"
        else:
            r["status"] = "error"
            r["error"] = res.get("error") or "failed to start"

    def _check(self, r: Dict[str, Any]):
        st = get_run_state(r["run_id"])
        if st is None:
            # evicted from the in-memory registry: fall back to what is on disk
            done = (RUNS_DIR / r["run_id"] / active_liquid_params.OUTPUT_FILE).exists()
            status, err, runtime = ("completed", None, None) if done else ("error", "run state lost", None)
        elif st.get("status") in TERMINAL_STATUSES and st.get("runtime_seconds") is not None:
            status, err, runtime = st["status"], st.get("error"), st.get("runtime_seconds")
        else:
            return
        r["status"], r["error"], r["runtime_seconds"] = status, err, runtime
        if r["runtime_seconds"] is None and r["started"]:
            r["runtime_seconds"] = round(time.time() - r["started"], 1)
        if status == "completed":
            try:
                m = summarize_run(RUNS_DIR / r["run_id"], with_headings=False)
                r["metrics"] = {k: m.get(k) for k in ("mean_speed", "speed_ratio", "fraction_speed_above_0.9_v0",
                                                      "final_msd_total", "mean_psi6_last_frame", "frames")}
            except (OSError, ValueError, KeyError) as e:
                r["error"] = f"analysis failed: {e}"


def results_csv(snapshot: Dict[str, Any]) -> str:
    cols = ["a_force", "damp", "v0", "status", "runtime_seconds", "mean_speed", "speed_ratio",
            "fraction_speed_above_0.9_v0", "final_msd_total", "mean_psi6_last_frame", "run_id"]
    lines = [",".join(cols)]
    for r in snapshot["runs"]:
        m = r.get("metrics") or {}
        row = {**r, **m}
        lines.append(",".join("" if row.get(c) is None else str(row.get(c)) for c in cols))
    return "\n".join(lines) + "\n"
