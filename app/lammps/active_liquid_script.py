"""Derive the app's run copy (in.activeliquid.app) from the unmodified reference in.activeliquid.

build_app_script() applies exactly five output-control edits and nothing else:

1. prepend a marked header defining nequil, nprod, dump_every and thermo_every as `index`
   variables (so `lmp -var` overrides them, and without overrides the original values apply);
2. `run 500000` -> `run ${nequil}` and `run 100000` -> `run ${nprod}`;
3. `every 50` in the dump_modify line -> `every ${dump_every}`;
4. `thermo 100` -> `thermo ${thermo_every}`;
5. insert `thermo ${thermo_every}` and a copy of the original `thermo_style custom` line right
   before the equilibration run, so that stage prints thermo output live.

Edit 5 changes what is printed, not the dynamics. Every edit must match exactly once; anything
else raises ScriptDerivationError. Inline comments on edited lines are kept.
"""
import difflib
import re
from typing import Callable, List

APP_SCRIPT_NAME = "in.activeliquid.app"

ORIGINAL_NEQUIL = 500000
ORIGINAL_NPROD = 100000
ORIGINAL_DUMP_EVERY = 50
ORIGINAL_THERMO_EVERY = 100

HEADER = [
    "# ---- added by Local LAMMPS Research Assistant (output control only) ----",
    f"variable nequil       index {ORIGINAL_NEQUIL}",
    f"variable nprod        index {ORIGINAL_NPROD}",
    f"variable dump_every   index {ORIGINAL_DUMP_EVERY}",
    f"variable thermo_every index {ORIGINAL_THERMO_EVERY}",
    "# -------------------------------------------------------------------------",
]
LIVE_THERMO_MARK = "# ---- added by Local LAMMPS Research Assistant: thermo output during equilibration (output only) ----"
LIVE_THERMO_END = "# ---- end of added lines ----"


class ScriptDerivationError(ValueError):
    pass


def _split(line: str):
    """(code, comment) where comment includes its leading '#' and the whitespace before it."""
    i = line.find("#")
    if i < 0:
        return line, ""
    j = i
    while j > 0 and line[j - 1] in " \t":
        j -= 1
    return line[:j], line[j:]


def _replace_once(lines: List[str], what: str, pattern: str, repl: Callable[[re.Match], str]) -> int:
    """Apply repl to the code part of the single line whose code matches pattern. Returns its index."""
    rx = re.compile(pattern)
    hits = [i for i, l in enumerate(lines) if rx.search(_split(l)[0])]
    if len(hits) != 1:
        raise ScriptDerivationError(f"expected exactly one {what} line in the reference script, found {len(hits)}")
    i = hits[0]
    code, comment = _split(lines[i])
    lines[i] = rx.sub(repl, code, count=1) + comment
    return i


def build_app_script(original_text: str) -> str:
    """Return the text of in.activeliquid.app derived from the original script text."""
    lines = original_text.split("\n")

    eq_idx = _replace_once(lines, f"'run {ORIGINAL_NEQUIL}'", rf"^(\s*run\s+){ORIGINAL_NEQUIL}(\s*)$",
                           lambda m: m.group(1) + "${nequil}" + m.group(2))
    _replace_once(lines, f"'run {ORIGINAL_NPROD}'", rf"^(\s*run\s+){ORIGINAL_NPROD}(\s*)$",
                  lambda m: m.group(1) + "${nprod}" + m.group(2))
    _replace_once(lines, f"dump_modify 'every {ORIGINAL_DUMP_EVERY}'",
                  rf"^(\s*dump_modify\s.*\bevery\s+){ORIGINAL_DUMP_EVERY}(?=\s|$)",
                  lambda m: m.group(1) + "${dump_every}")
    _replace_once(lines, f"'thermo {ORIGINAL_THERMO_EVERY}'", rf"^(\s*thermo\s+){ORIGINAL_THERMO_EVERY}(\s*)$",
                  lambda m: m.group(1) + "${thermo_every}" + m.group(2))

    styles = [l for l in lines if re.match(r"^\s*thermo_style\s+custom\s", _split(l)[0])]
    if len(styles) != 1:
        raise ScriptDerivationError(f"expected exactly one 'thermo_style custom' line in the reference script, "
                                    f"found {len(styles)}")
    thermo_style = _split(styles[0])[0].strip()

    # Insert immediately before the equilibration run (line indices above are unchanged by now)
    lines[eq_idx:eq_idx] = [LIVE_THERMO_MARK, "thermo          ${thermo_every}", thermo_style, LIVE_THERMO_END]

    return "\n".join(HEADER + lines)


def app_edit_lines(original_text: str, app_text: str) -> List[int]:
    """1-based line numbers of in.activeliquid.app that differ from the original (for highlighting)."""
    sm = difflib.SequenceMatcher(a=original_text.split("\n"), b=app_text.split("\n"), autojunk=False)
    lines: List[int] = []
    for tag, _, _, j1, j2 in sm.get_opcodes():
        if tag in ("replace", "insert"):
            lines.extend(range(j1 + 1, j2 + 1))
    return lines


# ── Optional rotational noise (OFF by default; changes the dynamics) ─────────────────────────────
# In the reference script nothing turns the discs, so every heading stays fixed. This opt-in
# variant makes two marked edits to the derived script so headings diffuse:
#   a. `fix ... nve/sphere disc` -> `fix ... nve/sphere update dipole disc`
#      (the dipole, i.e. the propulsion direction, rotates with the disc);
#   b. `fix ... langevin 0.0 0.0 ${damp} SEED` -> `fix ... langevin ${rot_temp} ${rot_temp} ${damp} SEED omega yes`
#      (rotational drag and noise). LAMMPS has no rotation-only Langevin noise for spheres, so the same
#      temperature also adds a small translational noise; the translational drag (and so v0) is unchanged.
# The fix IDs, damping time and seed stay those of the reference script. With the option off none of this applies.
ROT_NOISE_MARK = ("# ---- OPTIONAL rotational noise, added by Local LAMMPS Research Assistant "
                  "(changes the dynamics; off by default) ----")


def add_rotational_noise(app_text: str) -> str:
    """Return app_text with the two rotational-noise edits; each must match exactly once."""
    lines = app_text.split("\n")
    i_nve = _replace_once(lines, "'fix ... nve/sphere disc'", r"^(\s*fix\s+\S+\s+all\s+nve/sphere)(\s+disc\s*)$",
                          lambda m: m.group(1) + " update dipole" + m.group(2))
    i_lang = _replace_once(lines, "'fix ... langevin 0.0 0.0 ${damp} SEED'",
                           r"^(\s*fix\s+\S+\s+all\s+langevin\s+)0\.0\s+0\.0(\s+\$\{damp\}\s+\d+)(\s*)$",
                           lambda m: m.group(1) + "${rot_temp} ${rot_temp}" + m.group(2) + " omega yes" + m.group(3))
    for i in sorted((i_nve, i_lang), reverse=True):
        lines[i:i] = [ROT_NOISE_MARK]
    return "\n".join(lines)
