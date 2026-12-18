#!/usr/bin/env python3
"""Build the grader package: dist/lammps-ai-grader-<date>-<commit>.zip

Contents: every file git tracks or would track (so .env, data/memory.db, run folders and other
ignored files can never end up in it), minus old run folders, plus GRADERS.md at the top (from
docs/GRADERS.md) and VERSION.txt (commit, date, and whether the working tree had uncommitted
changes). Executable bits are kept, so ./run.sh works after unzipping.

    python3 scripts/build_grader_package.py        (or: ./run.sh package)
"""
import datetime
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_PREFIXES = ("simulations/runs/", "simulations/configs/", ".claude/", "dist/")


def git(*args) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def main() -> int:
    try:
        files = sorted(set(git("ls-files", "-co", "--exclude-standard", "-z").split("\0")) - {""})
        commit = git("rev-parse", "--short", "HEAD").strip()
        dirty = bool(git("status", "--porcelain").strip())
    except (OSError, subprocess.CalledProcessError) as e:
        print(f"Needs a git checkout of the project: {e}", file=sys.stderr)
        return 1
    files = [f for f in files if not f.startswith(EXCLUDE_PREFIXES) and (ROOT / f).is_file()]
    today = datetime.date.today().isoformat()
    name = f"lammps-ai-grader-{today}-{commit}"
    out = ROOT / "dist" / f"{name}.zip"
    out.parent.mkdir(exist_ok=True)

    version = (f"LAMMPS Research Assistant, grader package\nBuilt: {today}\nCommit: {commit}"
               + (" (plus uncommitted changes in the working tree)" if dirty else "") + "\n")
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel in files:
            z.write(ROOT / rel, f"{name}/{rel}")   # keeps the file mode, so scripts stay executable
        z.write(ROOT / "docs" / "GRADERS.md", f"{name}/GRADERS.md")
        z.writestr(f"{name}/VERSION.txt", version)

    print(f"Wrote {out.relative_to(ROOT)}: {len(files) + 2} files, {out.stat().st_size / 1e6:.1f} MB")
    if dirty:
        print("Note: the working tree has uncommitted changes; they are included. Commit first for a clean build.")
    print(f"Graders: unzip, cd {name}, read GRADERS.md, then run ./run.sh grader-check")
    return 0


if __name__ == "__main__":
    sys.exit(main())
