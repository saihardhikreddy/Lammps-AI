"""Child-process entry point for OVITO rendering.

Run as `python -m app.lammps.ovito_render_worker '<json args>'` by ovito_renderer.render_final_frame.
OVITO/Qt can abort the whole process (missing display, GPU driver faults); running it here means
such an abort only kills this worker, never the HTTP server. The result is printed as one line
prefixed with RESULT_MARKER.
"""
import importlib.util
import json
import os
import sys
from pathlib import Path

RESULT_MARKER = "__OVITO_RESULT__"


def qt_platform() -> str:
    """Headless Qt platform for the worker.

    OVITO 3.10+ ships its own `ovitoheadless` platform plugin and needs it for rendering: under
    Qt's generic `offscreen` (or `minimal`) platform OVITO cannot create its Vulkan instance, so
    even the CPU Tachyon renderer fails. Use `ovitoheadless` when the installed OVITO provides it,
    `offscreen` otherwise. Both need no display. Found without importing ovito (and with it Qt).
    """
    try:
        spec = importlib.util.find_spec("ovito")
    except (ImportError, ValueError):
        spec = None
    if spec and spec.submodule_search_locations:
        for loc in spec.submodule_search_locations:
            if list((Path(loc) / "plugins" / "platforms").glob("*qovitoheadless*")):
                return "ovitoheadless"
    return "offscreen"


def main(argv) -> int:
    # Must be set before ovito (and with it Qt) is imported
    os.environ["QT_QPA_PLATFORM"] = qt_platform()
    os.environ["OVITO_ISOLATED_WORKER"] = "1"
    from app.lammps.ovito_renderer import _render_direct

    try:
        args = json.loads(argv[1])
        res = _render_direct(Path(args["dump_path"]), Path(args["output_png"]),
                             coordination_cutoff=args.get("coordination_cutoff"), units=args.get("units"))
    except Exception as e:  # report, never raise: the parent only reads the marker line
        res = {"available": False, "reason": f"OVITO worker error ({type(e).__name__}): {e}"}
    print(RESULT_MARKER + json.dumps(res), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
