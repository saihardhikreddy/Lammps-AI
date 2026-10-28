"""Typed parameter schema, validation and command line for the lecturer active-liquid mode.

Values reach LAMMPS only as `-var NAME VALUE` arguments built here from validated numbers
(never a shell string). dumpfile and output are fixed, app-generated names.
"""
import json
import math
import re
from typing import Any, Dict, List, Optional

from app.config import APP_DIR
from app.lammps.lecturer_script import APP_SCRIPT_NAME

ASSETS_DIR = APP_DIR / "assets" / "lecturer"
ORIGINAL_SCRIPT = "in.activeliquid"
HELPER_FILES = ("xlog.dt", "xl2")  # opened by `variable ... file`; must exist in the run folder
DEFAULT_INPUT = "mips.ss.1000.2026"

DUMP_FILE = "dump.activeliquid.lammpstrj"
OUTPUT_FILE = "final.activeliquid.data"
LOG_FILE = "log.lammps"

TIMESTEP = 0.005     # from the lecturer script
MASS = 1.0           # `set group all mass 1.0`
N_ATOMS = 1000       # mips.ss.1000.2026
DUMP_COLUMNS = 18    # id type x y xs ys xu yu vx vy mux muy c_lstress[1,2,4] f_f5[1,2] c_peratom
BYTES_PER_VALUE = 12
MAX_STEP_DISPLACEMENT = 0.1   # sigma per step
FRAME_WARNING = 2000

NUMBER_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")
INT_RE = re.compile(r"^[+-]?\d+$")


def data_files() -> List[str]:
    """Data files among the lecturer assets (the choices for `input`)."""
    skip = {ORIGINAL_SCRIPT, "MANIFEST.json", *HELPER_FILES}
    return sorted(p.name for p in ASSETS_DIR.iterdir() if p.is_file() and p.name not in skip)


SCHEMA: List[Dict[str, Any]] = [
    {"name": "a_force", "type": "float", "min": 0.0, "min_exclusive": True, "max": 50.0,
     # Project default chosen by the user (tested value), not confirmed by the lecturer.
     # TODO(lecturer): confirm default
     "default": 1.0, "default_confirmed": False, "default_source": "project",
     "label": "Self-propulsion force", "units": "LJ force (ε/σ)",
     "help": "Magnitude of the force along each disc's dipole (fix propel/self dipole)."},
    {"name": "damp", "type": "float", "min": 0.0, "min_exclusive": True, "max": 100.0,
     # Project default chosen by the user (tested value), not confirmed by the lecturer.
     # TODO(lecturer): confirm default
     "default": 1.0, "default_confirmed": False, "default_source": "project",
     "label": "Langevin damping time", "units": "LJ time (τ)",
     "help": "Damping time of fix langevin. The target temperature is 0, so this is drag only (no noise)."},
    {"name": "nequil", "type": "int", "min": 1000, "max": 5_000_000, "default": 500_000, "default_confirmed": True,
     "label": "Equilibration steps", "units": "steps", "help": "First run, after the minimization. Not dumped."},
    {"name": "nprod", "type": "int", "min": 1000, "max": 2_000_000, "default": 100_000, "default_confirmed": True,
     "label": "Production steps", "units": "steps", "help": "Second run; this one is dumped."},
    {"name": "dump_every", "type": "int", "min": 10, "max": 100_000, "default": 1000, "default_confirmed": True,
     "label": "Dump interval", "units": "steps",
     "help": "Steps between dump frames. ~100 frames at nprod = 100 000. The lecturer's original value is 50."},
    {"name": "thermo_every", "type": "int", "min": 10, "max": 100_000, "default": 100, "default_confirmed": True,
     "label": "Thermo interval", "units": "steps", "help": "Steps between thermo lines in both runs."},
    {"name": "input", "type": "enum", "default": DEFAULT_INPUT, "default_confirmed": True,
     "label": "Data file", "units": "", "help": "Initial configuration (read_data). Lecturer assets only."},
]
_BY_NAME = {e["name"]: e for e in SCHEMA}


def schema() -> List[Dict[str, Any]]:
    """Schema for the API, with the current enum choices filled in."""
    out = []
    for e in SCHEMA:
        e = dict(e)
        if e["type"] == "enum":
            e["choices"] = data_files()
        out.append(e)
    return out


def _number(entry: Dict[str, Any], raw: Any):
    """Parse one numeric value strictly. Returns (value, error)."""
    if isinstance(raw, bool) or raw is None or not isinstance(raw, (int, float, str)):
        return None, "must be a number"
    if isinstance(raw, str):
        text = raw.strip()
        if not NUMBER_RE.match(text):
            return None, "must be a number"
        if entry["type"] == "int" and not INT_RE.match(text):
            return None, "must be a whole number"
        x = float(text)
    else:
        x = float(raw)
    if not math.isfinite(x):
        return None, "must be a finite number"
    if entry["type"] == "int":
        if not x.is_integer():
            return None, "must be a whole number"
        x = int(x)
    lo, hi = entry["min"], entry["max"]
    if (x <= lo if entry.get("min_exclusive") else x < lo) or x > hi:
        lo_txt = f"> {lo:g}" if entry.get("min_exclusive") else f"≥ {lo:g}"
        return None, f"must be {lo_txt} and ≤ {hi:g}"
    return x, None


def estimates(values: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if values.get("a_force") is not None and values.get("damp") is not None:
        v0 = values["a_force"] * values["damp"] / MASS
        out["v0"] = v0
        out["displacement_per_step"] = v0 * TIMESTEP
    if values.get("nprod") and values.get("dump_every"):
        frames = values["nprod"] // values["dump_every"]
        out["frames"] = frames
        out["dump_bytes"] = frames * N_ATOMS * DUMP_COLUMNS * BYTES_PER_VALUE
    if values.get("nequil") and values.get("nprod"):
        out["total_steps"] = values["nequil"] + values["nprod"]
    return out


def validate(params: Any) -> Dict[str, Any]:
    """Validate submitted parameters.

    Returns {"ok", "values", "errors": {field: message}, "warnings": [...], "estimates": {...}}.
    Missing fields take their default (a_force and damp: the project default 1.0, which is not
    lecturer-confirmed); a field without a default must be given.
    """
    errors: Dict[str, str] = {}
    warnings: List[str] = []
    values: Dict[str, Any] = {}
    if not isinstance(params, dict):
        return {"ok": False, "values": {}, "errors": {"params": "must be an object"}, "warnings": [], "estimates": {}}

    for key in params:
        if key not in _BY_NAME:
            errors[str(key)[:64]] = "unknown parameter"

    for entry in SCHEMA:
        name = entry["name"]
        if name not in params or params[name] in ("", None):
            if entry["default"] is None:
                errors[name] = "default unconfirmed. Enter a value."
            else:
                values[name] = entry["default"]
            continue
        raw = params[name]
        if entry["type"] == "enum":
            if not isinstance(raw, str) or raw not in data_files():
                errors[name] = "choose one of the lecturer data files"
            else:
                values[name] = raw
            continue
        x, err = _number(entry, raw)
        if err:
            errors[name] = err
        else:
            values[name] = x

    est = estimates(values)
    if "displacement_per_step" in est and est["displacement_per_step"] > MAX_STEP_DISPLACEMENT:
        errors["v0"] = (f"steady self-propulsion speed v0 = a_force × damp / m = {est['v0']:g} σ/τ moves a disc "
                        f"{est['displacement_per_step']:g} σ per step (timestep {TIMESTEP}). More than "
                        f"{MAX_STEP_DISPLACEMENT} σ per step lets WCA discs (range 1.12 σ) jump into each other "
                        f"between force evaluations, so the run becomes unstable. Lower a_force or damp.")
    if est.get("frames", 0) > FRAME_WARNING:
        warnings.append(f"{est['frames']} dump frames (more than {FRAME_WARNING}): about "
                        f"{est['dump_bytes'] / 1e6:.0f} MB on disk and slow to stream. Raise dump_every.")
    return {"ok": not errors, "values": values, "errors": errors, "warnings": warnings, "estimates": est}


def _fmt(value: Any) -> str:
    # repr() is exact and locale-independent (0.1 -> '0.1', 1e-05 -> '1e-05')
    return repr(float(value)) if isinstance(value, float) else str(int(value))


def build_command(lmp: str, values: Dict[str, Any], input_name: Optional[str] = None) -> List[str]:
    """Argument list (shell=False) from validated values. input_name overrides the data file name
    (the run copy written into the sandbox)."""
    return [lmp, "-in", APP_SCRIPT_NAME,
            "-var", "input", input_name or values["input"],
            "-var", "a_force", _fmt(values["a_force"]),
            "-var", "damp", _fmt(values["damp"]),
            "-var", "nequil", _fmt(values["nequil"]),
            "-var", "nprod", _fmt(values["nprod"]),
            "-var", "dump_every", _fmt(values["dump_every"]),
            "-var", "thermo_every", _fmt(values["thermo_every"]),
            "-var", "dumpfile", DUMP_FILE,
            "-var", "output", OUTPUT_FILE,
            "-log", LOG_FILE]


def params_record(values: Dict[str, Any], script_sha256: str, extra: Optional[Dict[str, Any]] = None) -> str:
    """params.json content saved in the run folder."""
    return json.dumps({"mode": "lecturer_active_liquid", "values": values,
                       "script": APP_SCRIPT_NAME, "script_sha256": script_sha256, **(extra or {})}, indent=2)
