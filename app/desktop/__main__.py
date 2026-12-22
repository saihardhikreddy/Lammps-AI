"""python3 -m app.desktop  (system Python: it provides PyGObject, GTK 4 and WebKitGTK)."""
import sys

from app.desktop.shell import main

sys.exit(main())
