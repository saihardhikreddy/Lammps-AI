#!/usr/bin/python3
"""Start the native Linux app (GTK 4 + WebKitGTK). Run with the system Python: ./run_desktop.py

The launcher starts this file directly (not `python3 run_desktop.py`) so that the optional AppArmor
profile written by scripts/install_desktop.sh, which is attached to this path, applies.

Options: --inspect (enable the WebKit inspector), --screenshot DIR (save every tab as PNG and quit).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Adw", "1")
    gi.require_version("WebKit", "6.0")
except (ImportError, ValueError) as e:
    sys.exit(f"GTK 4, libadwaita or WebKitGTK 6 for Python not found ({e}).\n"
             "On Ubuntu/Debian: sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0\n"
             "Run this file with the system Python (/usr/bin/python3).")

from app.desktop.shell import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
