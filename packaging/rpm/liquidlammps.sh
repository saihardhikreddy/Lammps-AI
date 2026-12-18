#!/bin/sh
# LiquidLAMMPS launcher (installed as /usr/bin/liquidlammps).
#   liquidlammps            native window (GTK 4 + WebKitGTK) if available, else the browser
#   liquidlammps --server   the web server only, on http://127.0.0.1:8000 (LAMMPS_ASSISTANT_PORT)
#   liquidlammps --check    LAMMPS detection report
# Runs, chat memory and settings go to ~/.local/share/liquidlammps (LIQUIDLAMMPS_HOME overrides).
APP=/usr/share/liquidlammps
PY=/usr/bin/python3
export PATH="$HOME/.local/bin:$PATH"
case "$1" in
  --server) shift; exec "$PY" "$APP/run.py" "$@" ;;
  --check)  shift; exec "$PY" "$APP/scripts/check_lammps.py" "$@" ;;
  --grader-check) shift; exec "$PY" "$APP/scripts/grader_check.py" "$@" ;;
esac
if "$PY" -c 'import gi; gi.require_version("Gtk","4.0"); gi.require_version("Adw","1"); gi.require_version("WebKit","6.0")' 2>/dev/null; then
  exec "$PY" "$APP/run_desktop.py" "$@"
fi
cd "$APP" && exec "$PY" -m app.desktop.webview_app "$@"
