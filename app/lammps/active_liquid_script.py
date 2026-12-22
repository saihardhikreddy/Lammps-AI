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



def header(nequil: int = ORIGINAL_NEQUIL, nprod: int = ORIGINAL_NPROD, dump_every: int = ORIGINAL_DUMP_EVERY,
           thermo_every: int = ORIGINAL_THERMO_EVERY) -> List[str]:
    """The marked header; its index defaults are the script's own values, so no -var means no change."""
    return [
        "# ---- added by Local LAMMPS Research Assistant (output control only) ----",
        f"variable nequil       index {nequil}",
        f"variable nprod        index {nprod}",
        f"variable dump_every   index {dump_every}",
        f"variable thermo_every index {thermo_every}",
        "# -------------------------------------------------------------------------",
    ]


HEADER = header()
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


def build_app_script(original_text: str, nequil: int = ORIGINAL_NEQUIL, nprod: int = ORIGINAL_NPROD,
                     dump_every: int = ORIGINAL_DUMP_EVERY, thermo_every: int = ORIGINAL_THERMO_EVERY) -> str:
    """Return the text of in.activeliquid.app derived from the original script text.

    nequil, nprod, dump_every and thermo_every are the values written in that original script (the
    defaults are those of in.activeliquid); the other reference script has its own.
    """
    lines = original_text.split("\n")

    eq_idx = _replace_once(lines, f"'run {nequil}'", rf"^(\s*run\s+){nequil}(\s*)$",
                           lambda m: m.group(1) + "${nequil}" + m.group(2))
    _replace_once(lines, f"'run {nprod}'", rf"^(\s*run\s+){nprod}(\s*)$",
                  lambda m: m.group(1) + "${nprod}" + m.group(2))
    _replace_once(lines, f"dump_modify 'every {dump_every}'",
                  rf"^(\s*dump_modify\s.*\bevery\s+){dump_every}(?=\s|$)",
                  lambda m: m.group(1) + "${dump_every}")
    _replace_once(lines, f"'thermo {thermo_every}'", rf"^(\s*thermo\s+){thermo_every}(\s*)$",
                  lambda m: m.group(1) + "${thermo_every}" + m.group(2))

    styles = [l for l in lines if re.match(r"^\s*thermo_style\s+custom\s", _split(l)[0])]
    if len(styles) != 1:
        raise ScriptDerivationError(f"expected exactly one 'thermo_style custom' line in the reference script, "
                                    f"found {len(styles)}")
    thermo_style = _split(styles[0])[0].strip()

    # Insert immediately before the equilibration run (line indices above are unchanged by now)
    lines[eq_idx:eq_idx] = [LIVE_THERMO_MARK, "thermo          ${thermo_every}", thermo_style, LIVE_THERMO_END]

    return "\n".join(header(nequil, nprod, dump_every, thermo_every) + lines)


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


# ── Compatibility: reset_timestep after the minimization (reference script B only) ──────────────
# Script B runs `reset_timestep 0` after `minimize`, when `fix f5 ave/atom` already exists; LAMMPS
# (2022 and later) stops with "Cannot reset timestep with time-dependent fix ave/atom defined".
# Script A has the same line commented out (#reset_timestep 0); this applies that same edit to B.
RESET_MARK = ("# ---- commented out by Local LAMMPS Research Assistant, as in reference script A "
              "(LAMMPS refuses reset_timestep while fix ave/atom is defined) ----")


def comment_reset_after_minimize(app_text: str) -> str:
    """Comment out the one `reset_timestep 0` line that follows `minimize`."""
    lines = app_text.split("\n")
    mins = [i for i, l in enumerate(lines) if re.match(r"^\s*minimize\s", _split(l)[0])]
    if len(mins) != 1:
        raise ScriptDerivationError(f"expected exactly one 'minimize' line, found {len(mins)}")
    after = [i for i, l in enumerate(lines) if i > mins[0] and re.match(r"^\s*reset_timestep\s+0\s*$", _split(l)[0])]
    if len(after) != 1:
        raise ScriptDerivationError(f"expected exactly one 'reset_timestep 0' after minimize, found {len(after)}")
    i = after[0]
    lines[i] = "#" + lines[i]
    lines[i:i] = [RESET_MARK]
    return "\n".join(lines)


# ── Optional timestep (OFF by default; changes the dynamics) ─────────────────────────────────────
TIMESTEP_MARK = ("# ---- OPTIONAL timestep, added by Local LAMMPS Research Assistant "
                 "(changes the dynamics; off by default) ----")


def set_timestep(app_text: str) -> str:
    """Return app_text with the script's single `timestep X` line read from ${timestep} instead."""
    lines = app_text.split("\n")
    i = _replace_once(lines, "'timestep'", r"^(\s*timestep\s+)[0-9.eE+-]+(\s*)$",
                      lambda m: m.group(1) + "${timestep}" + m.group(2))
    lines[i:i] = [TIMESTEP_MARK]
    return "\n".join(lines)
