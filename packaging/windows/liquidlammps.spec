# PyInstaller spec for the Windows build: python -m PyInstaller packaging/windows/liquidlammps.spec
# One folder (dist/LiquidLAMMPS/), windowed, with the UI and the reference assets as data.
# LAMMPS itself is not bundled (GPL, separate program): the app finds lmp.exe on PATH or via LAMMPS_EXECUTABLE.
from pathlib import Path
from PyInstaller.utils.hooks import collect_submodules, collect_data_files

# Gemini (optional cloud chat) is bundled when google-genai is installed in the build environment,
# so a user who sets GEMINI_API_KEY gets it in the .exe too. Without it the app runs offline.
try:
    import google.genai  # noqa: F401
    GENAI = collect_submodules("google.genai")
    GENAI_DATA = collect_data_files("google.genai")
except ImportError:
    GENAI, GENAI_DATA = [], []

ROOT = Path(SPECPATH).resolve().parent.parent

a = Analysis(
    [str(ROOT / "packaging" / "windows" / "entry.py")],
    pathex=[str(ROOT)],
    datas=[
        (str(ROOT / "app" / "ui" / "static"), "app/ui/static"),
        (str(ROOT / "app" / "assets"), "app/assets"),
        (str(ROOT / "LICENSE"), "."),
        (str(ROOT / "README.md"), "."),
    ] + GENAI_DATA,
    hiddenimports=collect_submodules("app") + collect_submodules("webview") + GENAI,
    excludes=["gi", "app.desktop.shell", "app.desktop.__main__", "ovito", "PyQt5", "PyQt6", "PySide6"],
    noarchive=False,
)
# Version resource: Explorer → Properties → Details shows the product, version and publisher.
import os, re
from PyInstaller.utils.win32.versioninfo import (VSVersionInfo, FixedFileInfo, StringFileInfo, StringTable,
                                                StringStruct, VarFileInfo, VarStruct)
_v = re.sub(r"[^0-9.]", "", os.environ.get("V", "0.0.0")) or "0.0.0"
_t = tuple((list(int(x) for x in _v.split(".") if x) + [0, 0, 0, 0])[:4])
VERSION = VSVersionInfo(
    ffi=FixedFileInfo(filevers=_t, prodvers=_t),
    kids=[StringFileInfo([StringTable("040904B0", [
              StringStruct("CompanyName", "Sai Hardhik Reddy"),
              StringStruct("FileDescription", "γLAMMPS - liquid simulations with LAMMPS"),
              StringStruct("FileVersion", _v),
              StringStruct("InternalName", "LiquidLAMMPS"),
              StringStruct("LegalCopyright", "Copyright (C) 2026 Sai Hardhik Reddy. GPL-3.0-or-later, see LICENSE"),
              StringStruct("OriginalFilename", "LiquidLAMMPS.exe"),
              StringStruct("ProductName", "γLAMMPS"),
              StringStruct("ProductVersion", _v)])]),
          VarFileInfo([VarStruct("Translation", [1033, 1200])])])

pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="LiquidLAMMPS",
    console=False,
    icon=str(ROOT / "packaging" / "windows" / "liquidlammps.ico"),
    version=VERSION,
)
coll = COLLECT(exe, a.binaries, a.datas, name="LiquidLAMMPS")
