"""Subprocess flags shared by everything that starts LAMMPS or other tools.

NO_WINDOW: on Windows, a console program (lmp.exe, wsl.exe, nvidia-smi) started from the windowed
app would flash a console window; CREATE_NO_WINDOW prevents that. 0 elsewhere.
"""
import os
import subprocess

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
