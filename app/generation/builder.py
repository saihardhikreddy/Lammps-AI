"""Form and plain-words front end for the liquid script generator (Runner, Generated-script mode).

parse_text() turns a description into form fields with IntentExtractor (rules, no language model)
and reports what it understood, what it left at a default and what it could not use. build()
validates the fields and runs the same ScriptGenerator the chatbot uses, so a script made here is
identical to the one the chatbot would write for the same values.
"""
import math
import re
from typing import Any, Dict, List, Optional

from app.generation.generator import LENGTH_UNITS, SUPPORTED_ENSEMBLES
from app.generation.intent import IntentExtractor

SYSTEMS = {   # field value -> IntentExtractor.MATERIAL_DATABASE key
    "lj": "lj", "argon": "argon", "water": "water",
    "aluminum": "aluminum", "copper": "copper", "nickel": "nickel", "iron": "iron",
}
SYSTEM_LABELS = {"lj": "Lennard-Jones fluid (reduced units)", "argon": "Liquid argon", "water": "SPC/E water",
                 "aluminum": "Molten aluminium", "copper": "Molten copper", "nickel": "Molten nickel",
                 "iron": "Molten iron"}
ANALYSES = {"equilibration": "Equilibrium liquid", "diffusion_transport": "Self-diffusion (MSD)",
            "viscosity_transport": "Shear viscosity (Green-Kubo)", "rdf_structure": "Structure g(r)"}
_ALIAS = {"aluminium": "aluminum", "al": "aluminum", "cu": "copper", "ni": "nickel", "fe": "iron", "ar": "argon",
          "h2o": "water", "lennard-jones": "lj"}

FIELDS: List[Dict[str, Any]] = [
    {"name": "system", "type": "enum", "choices": list(SYSTEMS), "labels": SYSTEM_LABELS, "default": "lj",
     "label": "System", "units": "", "help": "Liquid to simulate."},
    {"name": "analysis", "type": "enum", "choices": list(ANALYSES), "labels": ANALYSES, "default": "equilibration",
     "label": "Measure", "units": "", "help": "Transport runs use NVE production unless you choose an ensemble."},
    {"name": "temperature", "type": "float", "min": 0.01, "max": 5000.0, "default": None,
     "label": "Temperature", "units": "K (T* for the LJ fluid)",
     "help": "Empty: a liquid temperature for the system (LJ T* = 1.0, argon 85 K, water 300 K, metals T_m + 100 K)."},
    {"name": "ensemble", "type": "enum", "choices": ["", "NVT", "NPT", "NVE", "LANGEVIN"], "default": "",
     "label": "Production ensemble", "units": "", "help": "Empty: NVT, or NVE for diffusion and viscosity."},
    {"name": "atom_count", "type": "int", "min": 32, "max": 200_000, "default": None,
     "label": "Number of atoms", "units": "", "help": "Approximate; rounded to a whole lattice. Water: atoms = 3 × molecules."},
    {"name": "lx", "type": "float", "min": 1.0, "max": 1000.0, "default": None, "label": "Box Lx", "units": "",
     "help": "Give Lx, Ly and Lz to set the box (the number of atoms then follows from the liquid density)."},
    {"name": "ly", "type": "float", "min": 1.0, "max": 1000.0, "default": None, "label": "Box Ly", "units": "", "help": ""},
    {"name": "lz", "type": "float", "min": 1.0, "max": 1000.0, "default": None, "label": "Box Lz", "units": "", "help": ""},
    {"name": "box_unit", "type": "enum", "choices": ["", *LENGTH_UNITS], "default": "",
     "label": "Box unit", "units": "", "help": "Empty: σ for the LJ fluid and argon, Å for water and metals."},
    {"name": "timestep", "type": "float", "min": 1e-6, "max": 10.0, "default": None, "label": "Timestep", "units": "fs (τ for the LJ fluid)",
     "help": "Empty: 1 fs (water, metals) or 0.005 τ (LJ fluid, argon). Argon in fs is converted to τ."},
    {"name": "dump_interval", "type": "int", "min": 1, "max": 1_000_000, "default": None,
     "label": "Dump interval", "units": "steps", "help": "Empty: about 50 frames per run."},
    {"name": "thermo_interval", "type": "int", "min": 1, "max": 1_000_000, "default": None,
     "label": "Thermo interval", "units": "steps", "help": "Empty: 100."},
]
_BY = {f["name"]: f for f in FIELDS}
_NUM = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")


def validate(fields: Any) -> Dict[str, Any]:
    """{"ok", "values", "errors"}: values holds every field (None when empty)."""
    errors: Dict[str, str] = {}
    values: Dict[str, Any] = {}
    if not isinstance(fields, dict):
        return {"ok": False, "values": {}, "errors": {"fields": "must be an object"}}
    for k in fields:
        if k not in _BY:
            errors[str(k)[:64]] = "unknown field"
    for f in FIELDS:
        raw = fields.get(f["name"])
        if raw in (None, ""):
            values[f["name"]] = f["default"] or None
            continue
        if f["type"] == "enum":
            if raw not in f["choices"]:
                errors[f["name"]] = "not one of the choices"
            else:
                values[f["name"]] = raw
            continue
        if isinstance(raw, bool) or not isinstance(raw, (int, float, str)) or (isinstance(raw, str) and not _NUM.match(raw.strip())):
            errors[f["name"]] = "must be a number"
            continue
        x = float(raw)
        if not math.isfinite(x):
            errors[f["name"]] = "must be a finite number"
        elif f["type"] == "int" and not x.is_integer():
            errors[f["name"]] = "must be a whole number"
        elif not (f["min"] <= x <= f["max"]):
            errors[f["name"]] = f"must be between {f['min']:g} and {f['max']:g}"
        else:
            values[f["name"]] = int(x) if f["type"] == "int" else x
    box = [values.get(a) for a in ("lx", "ly", "lz")]
    given = [a for a in ("lx", "ly", "lz") if fields.get(a) not in (None, "")]
    if given and len(given) < 3 and not any(a in errors for a in ("lx", "ly", "lz")):
        errors["lx"] = "give all three box lengths, or none"
    return {"ok": not errors, "values": values, "errors": errors}


def to_spec(values: Dict[str, Any]) -> Dict[str, Any]:
    """Generator spec from validated values (the same keys IntentExtractor.extract_intent returns)."""
    key = SYSTEMS[values["system"]]
    info = IntentExtractor.MATERIAL_DATABASE[key]
    t = values.get("temperature")
    if t is None:
        cat = info.get("category")
        t = (info["t_melt"] + 100.0 if cat == "molten_metal" else 85.0 if key == "argon"
             else 300.0 if key == "water" else 1.0)
    dt_unit = None if values.get("timestep") is None else ("tau" if key == "lj" else "fs")
    box = [values["lx"], values["ly"], values["lz"]] if values.get("lx") is not None else None
    return {
        "intent": "GENERATE_SCRIPT", "material_name": key, "material_info": info,
        "simulation_type": values.get("analysis") or "equilibration",
        "ensemble": values.get("ensemble") or "NVT", "ensemble_specified": bool(values.get("ensemble")),
        "temperature": t, "user_temperature_specified": values.get("temperature") is not None,
        "atom_count": values.get("atom_count"), "box": box, "box_unit": values.get("box_unit") or None,
        "timestep": values.get("timestep"), "timestep_unit": dt_unit,
        "dump_interval": values.get("dump_interval"), "thermo_interval": values.get("thermo_interval"),
    }


def build(fields: Any, generator) -> Dict[str, Any]:
    v = validate(fields)
    if not v["ok"]:
        return {"ok": False, "errors": v["errors"]}
    gen = generator.generate(to_spec(v["values"]))
    return {"ok": True, "values": v["values"], "script": gen["script"], "assumptions": gen["assumptions"],
            "system_info": gen.get("system_info"), "visual_metadata": gen.get("visual_metadata"),
            "required_files": gen.get("required_files", []), "goal": gen.get("goal")}


def parse_text(text: Any) -> Dict[str, Any]:
    """Form fields from a description, with what was understood, defaulted and not used."""
    if not isinstance(text, str) or not text.strip():
        return {"fields": {}, "understood": [], "defaulted": [], "unclear": ["The description is empty."]}
    p = IntentExtractor().extract_structured_parameters(text)
    lower = text.lower()
    fields: Dict[str, Any] = {}
    understood: List[str] = []
    unclear: List[str] = []
    mat = (p.material or "").lower()
    mat = _ALIAS.get(mat, mat)
    if mat in SYSTEMS:
        fields["system"] = mat
        understood.append(f"system: {SYSTEM_LABELS[mat]}")
    if p.simulation_type in ANALYSES and p.simulation_type != "equilibration":
        fields["analysis"] = p.simulation_type
        understood.append(f"measure: {ANALYSES[p.simulation_type]}")
    elif p.simulation_type in ("quench", "unsupported_tensile"):
        unclear.append("Quenching and mechanical loading are not supported; an equilibrium liquid is built instead.")
    if p.user_temperature_specified:
        fields["temperature"] = p.target_temperature
        understood.append(f"temperature {p.target_temperature:g}" + (" K" if re.search(r"\d\s*(k\b|kelvin)", lower) else ""))
    if p.ensemble_specified:
        fields["ensemble"] = p.ensemble
        understood.append(f"production ensemble {p.ensemble}")
    if p.atom_count:
        fields["atom_count"] = p.atom_count
        understood.append(f"about {p.atom_count} atoms")
    if p.box:
        fields["lx"], fields["ly"], fields["lz"] = p.box
        if p.box_unit:
            fields["box_unit"] = p.box_unit
        understood.append(f"box {' x '.join(f'{x:g}' for x in p.box)} {p.box_unit or '(unit: system default)'}")
    if p.timestep is not None:
        # the form's timestep is in fs (tau for the LJ fluid)
        is_lj = fields.get("system", "lj") == "lj"
        if p.timestep_unit == "ps" and not is_lj:
            fields["timestep"] = p.timestep * 1000.0
            understood.append(f"timestep {p.timestep:g} ps = {fields['timestep']:g} fs")
        elif (p.timestep_unit == "tau") == is_lj or p.timestep_unit is None:
            fields["timestep"] = p.timestep
            understood.append(f"timestep {p.timestep:g} {'τ' if is_lj else 'fs'}"
                              + ("" if p.timestep_unit else " (no unit given; read as " + ("τ" if is_lj else "fs") + ")"))
        else:
            unclear.append(f"timestep {p.timestep:g} {p.timestep_unit} does not fit this system's units; not used.")
    if p.dump_interval:
        fields["dump_interval"] = p.dump_interval
        understood.append(f"dump every {p.dump_interval} steps")
    if p.thermo_interval:
        fields["thermo_interval"] = p.thermo_interval
        understood.append(f"thermo every {p.thermo_interval} steps")
    if "density" in lower:
        unclear.append("The density is fixed by each liquid model; it was not changed.")
    defaulted = []
    if "system" not in fields:
        defaulted.append("system: Lennard-Jones fluid")
    if "temperature" not in fields:
        defaulted.append("temperature: a liquid temperature for the system")
    if "atom_count" not in fields and "lx" not in fields:
        defaulted.append("size: the template's default lattice")
    if not understood:
        unclear.append("Nothing in the description could be used. Try e.g. "
                       "'molten copper at 1500 K in a 30 x 30 x 60 A box, diffusion'.")
    return {"fields": fields, "understood": understood, "defaulted": defaulted, "unclear": unclear}
