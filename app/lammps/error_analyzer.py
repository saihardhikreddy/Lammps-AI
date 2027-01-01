"""Diagnostic Error Analysis Engine for LAMMPS Simulation Failures."""
import re
from typing import Dict, Any
from app.knowledge.retriever import LocalKnowledgeRetriever

ERROR_DATABASE = [
    {
        "pattern": r"lost atoms.*original.*current",
        "command": "timestep",
        "cause": "Atoms moved too far in a single timestep and flew outside the simulation domain or neighbor list boundaries.",
        "scientific_reason": "High initial interatomic forces, overlapping atomic positions, or too large a timestep causes extreme velocities (atomic explosion).",
        "suggested_fix": "1. Perform energy minimization with 'minimize 1.0e-4 1.0e-6 1000 10000' before MD.\n2. Reduce the timestep size (e.g., from 0.002 ps to 0.0005 ps in metal units).\n3. Rebuild neighbor lists more frequently: 'neigh_modify delay 0 every 1 check yes'.",
        "patch_example": """# 1. Relax initial atomic overlaps
minimize        1.0e-4 1.0e-6 1000 10000

# 2. Use stable timestep
timestep        0.001

# 3. Dynamic neighbor list rebuilding
neighbor        2.0 bin
neigh_modify    delay 0 every 1 check yes"""
    },
    {
        "pattern": r"out of range atoms.*cannot compute pppm",
        "command": "kspace_style",
        "cause": "Charged atoms moved outside the processor grid during long-range PPPM electrostatic calculation.",
        "scientific_reason": "Non-periodic boundary conditions in a charged system, unrelaxed charged overlap, or charge unbalance.",
        "suggested_fix": "1. Ensure periodic boundary conditions: 'boundary p p p'.\n2. Verify total charge neutrality of the system.\n3. Run energy minimization before dynamic integration.",
        "patch_example": """boundary        p p p
kspace_style    pppm 1.0e-4
minimize        1.0e-4 1.0e-6 1000 10000"""
    },
    {
        "pattern": r"illegal.*pair_style",
        "command": "pair_style",
        "cause": "Invalid arguments or unrecognized style for pair_style command.",
        "scientific_reason": "The pair style syntax requires cutoff parameters or specific flags corresponding to the style.",
        "suggested_fix": "Check pair_style manual syntax. For cutoff styles: 'pair_style lj/cut 2.5'. For EAM: 'pair_style eam/alloy'.",
        "patch_example": """pair_style      lj/cut 2.5
pair_coeff      1 1 1.0 1.0 2.5"""
    },
    {
        "pattern": r"illegal.*fix",
        "command": "fix",
        "cause": "Incorrect number of arguments or parameter ordering in fix definition.",
        "scientific_reason": "Fix command requires: 'fix ID group-ID style args'.",
        "suggested_fix": "For NVT: 'fix 1 all nvt temp Tstart Tstop Tdamp'. Ensure Tdamp is positive (e.g. 0.1 ps).",
        "patch_example": """# fix ID group-ID nvt temp Tstart Tstop Tdamp
fix             1 all nvt temp 300.0 300.0 0.1"""
    },
    {
        "pattern": r"cannot open.*file",
        "command": "pair_coeff",
        "cause": "LAMMPS could not locate a potential file or data file on the disk path.",
        "scientific_reason": "The potential file specified in pair_coeff or data file in read_data is missing from the working directory.",
        "suggested_fix": "Copy the required potential file (e.g., Al_zhou.eam.alloy, Cu_zhou.eam.alloy) into the simulation directory.",
        "patch_example": """pair_style      eam/alloy
pair_coeff      * * Al99.eam.alloy Al"""
    },
    {
        # e.g. "Unrecognized pair style 'reaxff' is part of the REAXFF package which is not
        # enabled in this LAMMPS binary." The style is right; the binary lacks it.
        "pattern": r"is part of the \S+ package which is not enabled",
        "command": "package",
        "cause": "The style exists in LAMMPS, but this LAMMPS binary was built without the package that provides it.",
        "scientific_reason": "LAMMPS compiles most force fields, fixes and computes as optional packages; a style from a package that was left out of the build is unknown to that binary.",
        "suggested_fix": "1. Run 'lmp -help' and check the 'Installed packages' list.\n2. Rebuild LAMMPS with the named package enabled (CMake: -D PKG_<NAME>=on), or install a build that includes it (e.g. conda-forge's lammps).\n3. Or switch to a style from a package you have.",
        "patch_example": """# CMake build with the missing package switched on (replace NAME)
cmake -D PKG_NAME=on ../cmake
cmake --build . -j 4"""
    },
    {
        # e.g. "Bond atoms 12 13 missing on proc 0 at step 200"
        "pattern": r"(bond|angle|dihedral|improper) atoms .*missing",
        "command": "comm_modify",
        "cause": "A bonded interaction spans further than the ghost-atom cutoff, so one of its atoms is not on the processor that computes it.",
        "scientific_reason": "Usually a bond that has stretched far past its equilibrium length (an unstable, overlapping start or too large a timestep), or a molecule larger than the communication cutoff.",
        "suggested_fix": "1. Minimize first and check the starting geometry for overlaps.\n2. Reduce the timestep.\n3. If the molecules are genuinely large, raise the ghost cutoff: 'comm_modify cutoff 12.0'.",
        "patch_example": """minimize        1.0e-4 1.0e-6 1000 10000
timestep        0.5
comm_modify     cutoff 12.0"""
    },
    {
        "pattern": r"did not assign all atoms correctly",
        "command": "read_data",
        "cause": "Some atoms in the data file lie outside the simulation box it declares.",
        "scientific_reason": "The box bounds in the data file header are smaller than the coordinates, often after editing the box or converting units, or for non-periodic directions where atoms sit exactly on the boundary.",
        "suggested_fix": "1. Check the xlo/xhi, ylo/yhi, zlo/zhi lines against the atom coordinates.\n2. For shrink-wrapped directions use 'boundary s s s' or 'm'.\n3. Images (the last three columns) must be integers if present.",
        "patch_example": """boundary        p p p
read_data       system.data"""
    },
    {
        # e.g. "All pair coeffs are not set (src/pair.cpp:243)": raised at the first run or
        # minimize, so it used to fall through to the generic "consult the documentation".
        "pattern": r"all pair coeffs are not set",
        "command": "pair_coeff",
        "cause": "At least one pair of atom types has no pair_coeff, so LAMMPS cannot compute the forces between them.",
        "scientific_reason": "Every type pair i,j needs interaction parameters. Mixing rules only fill in i,j from i,i and j,j when both of those are set; a type added to the data file (or 'create_box N' with more types than you gave coefficients for) has none.",
        "suggested_fix": "1. Count the atom types in the data file header or create_box.\n2. Give each type its own 'pair_coeff i i ...' line, or use wildcards: 'pair_coeff * * 1.0 1.0'.\n3. For manybody potentials (EAM, Tersoff) use one 'pair_coeff * * file Element...' line naming an element for every type.",
        "patch_example": """# Lennard-Jones: one line per type, mixing fills in the cross terms
pair_style      lj/cut 2.5
pair_coeff      1 1 1.0 1.0
pair_coeff      2 2 0.5 1.2
# or all type pairs at once
pair_coeff      * * 1.0 1.0"""
    },
    {
        # e.g. "Neighbor list overflow, boost neigh_modify one (src/npair_half_bin_atomonly.cpp:98)"
        "pattern": r"neighbor list overflow",
        "command": "neigh_modify",
        "cause": "An atom has more neighbours than the per-atom limit of the neighbour list.",
        "scientific_reason": "The limit (2000 by default) is exceeded when the system is much denser than expected, atoms pile up after a bad start, or the cutoff plus skin is very large.",
        "suggested_fix": "1. Check the density and starting geometry first: an overlap or a collapsed box causes this too.\n2. If the density is right, raise the limits: 'neigh_modify one 10000 page 100000' (page must be at least 10 x one).",
        "patch_example": """neighbor        2.0 bin
neigh_modify    delay 0 every 1 check yes one 10000 page 100000"""
    },
    {
        # e.g. "Unrecognized fix style 'nvtt' (src/modify.cpp:907)": a typo, or a style that no
        # LAMMPS version has. The "is part of the ... package" form is matched above. It used to
        # fall through to "consult the documentation for 'command'".
        "pattern": r"unrecognized \w+ style",
        "command": "style",
        "cause": "LAMMPS does not know the style name given to a command: it is mistyped, or it does not exist in any package.",
        "scientific_reason": "Styles are looked up by exact name. LAMMPS names them in lower case with '/' for variants (lj/cut/coul/long, nvt, msd), so 'NVT', 'lj_cut' or 'nvtt' are all unknown.",
        "suggested_fix": "1. Check the quoted style name in the error for typos, case and '/' versus '_'.\n2. Run 'lmp -help' to list every style this binary has, grouped by command.\n3. Look the style up in the LAMMPS manual page of that command.",
        "patch_example": """# wrong
fix             1 all nvtt temp 300 300 0.1
pair_style      lj_cut 2.5
# right
fix             1 all nvt temp 300 300 0.1
pair_style      lj/cut 2.5"""
    },
    {
        "pattern": r"non-numeric.*atom.*coords|\bnan\b",
        "command": "minimize",
        "cause": "Atom coordinates became NaN (Not a Number) or Infinite.",
        "scientific_reason": "Atoms were placed exactly at distance r=0, resulting in infinite Lennard-Jones repulsion V(r) -> infinity.",
        "suggested_fix": "Check initial lattice spacing or run 'minimize' to remove atomic overlaps.",
        "patch_example": """lattice         fcc 4.05
create_atoms    1 box
minimize        1.0e-4 1.0e-6 1000 10000"""
    }
]

class ErrorAnalyzer:
    """Diagnoses simulation errors, retrieves official manual entries, and suggests fixes."""

    def __init__(self, retriever: LocalKnowledgeRetriever):
        self.retriever = retriever

    def analyze(self, error_text: str) -> Dict[str, Any]:
        matched_entry = None
        for entry in ERROR_DATABASE:
            if re.search(entry["pattern"], error_text, re.IGNORECASE):
                matched_entry = entry
                break

        if matched_entry:
            cmd = matched_entry["command"]
            style = re.search(r"unrecognized (\w+) style '([^']*)'", error_text, re.IGNORECASE)
            if cmd == "style" and style:
                # pair, bond, angle, dihedral, improper, kspace and atom are set with <kind>_style;
                # fix and compute take the style as an argument.
                kind = style.group(1).lower()
                cmd = kind if kind in ("fix", "compute", "dump", "region", "minimize") else f"{kind}_style"
            cause = matched_entry["cause"]
            reason = matched_entry["scientific_reason"]
            fix = matched_entry["suggested_fix"]
            patch = matched_entry["patch_example"]
        else:
            # Fallback heuristic parser
            # "Illegal compute msd command" and "Illegal fix_modify command" name the command
            # first; "Unknown command: foo" names it last.
            cmd_match = (re.search(r"illegal\s+([a-zA-Z0-9_/]+)(?:\s+[a-zA-Z0-9_/]+)?\s+command", error_text, re.IGNORECASE)
                         or re.search(r"unknown command:\s*([a-zA-Z0-9_/]+)", error_text, re.IGNORECASE))
            cmd = cmd_match.group(1) if cmd_match else "command"
            cause = f"LAMMPS reported an error related to `{cmd}`."
            reason = "Syntax mismatch, unsupported style argument, or missing required parameter."
            fix = f"Consult the documentation for '{cmd}' to verify argument ordering and valid options."
            patch = f"# Refer to documentation for '{cmd}'"

        # Retrieve grounded documentation chunks
        doc_results = self.retriever.search(f"{cmd} {error_text}", top_k=2)
        citations = [r[0].source_path for r in doc_results]

        return {
            "error_text": error_text,
            "identified_command": cmd,
            "probable_cause": cause,
            "scientific_reason": reason,
            "suggested_fix": fix,
            "patch_example": patch,
            "documentation_citations": citations
        }
