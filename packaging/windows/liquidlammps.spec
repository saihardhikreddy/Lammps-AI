# PyInstaller spec for the Windows build: python -m PyInstaller packaging/windows/liquidlammps.spec
# One folder (dist/LiquidLAMMPS/), windowed, with the UI and the reference assets as data.
# LAMMPS itself is not bundled (GPL, separate program): the app finds lmp.exe on PATH or via LAMMPS_EXECUTABLE.
from pathlib import Path
from PyInstaller.utils.hooks import collect_submodules

ROOT = Path(SPECPATH).resolve().parent.parent

a = Analysis(
    [str(ROOT / "packaging" / "windows" / "entry.py")],
    pathex=[str(ROOT)],
    datas=[
        (str(ROOT / "app" / "ui" / "static"), "app/ui/static"),
        (str(ROOT / "app" / "assets"), "app/assets"),
        (str(ROOT / "LICENSE"), "."),
        (str(ROOT / "README.md"), "."),
    ],
    hiddenimports=collect_submodules("app") + collect_submodules("webview"),
    excludes=["gi", "app.desktop.shell", "app.desktop.__main__", "ovito", "PyQt5", "PyQt6", "PySide6"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="LiquidLAMMPS",
    console=False,
    icon=str(ROOT / "packaging" / "windows" / "liquidlammps.ico"),
)
coll = COLLECT(exe, a.binaries, a.datas, name="LiquidLAMMPS")
