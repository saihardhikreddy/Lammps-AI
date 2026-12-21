#!/bin/sh
# γLAMMPS launcher (installed as /usr/bin/liquidlammps).
#   liquidlammps            native window (GTK 4 + WebKitGTK) if available, else the browser
#   liquidlammps --browser  the default browser, with a small window to quit
#   liquidlammps --native   the native window even with the NVIDIA driver (see below)
#   liquidlammps --server   the web server only, on http://127.0.0.1:8000 (LAMMPS_ASSISTANT_PORT)
#   liquidlammps --check    LAMMPS detection report
# Runs, chat memory and settings go to ~/.local/share/liquidlammps (LIQUIDLAMMPS_HOME overrides).
#
# With the NVIDIA driver loaded, WebKitGTK's GPU code crashes inside libnvidia-eglcore within seconds
# (seen with driver 595 and WebKitGTK 6.0 2.48), so the app opens in the browser there instead.
# LIQUIDLAMMPS_NATIVE=1 or --native keeps the native window.
APP=${LIQUIDLAMMPS_APP:-/usr/share/liquidlammps}
PY=/usr/bin/python3
export PATH="$HOME/.local/bin:$PATH"

# The UI server in this process, the default browser, and a small window to quit
browser() {
  cd "$APP" && exec "$PY" -c 'import sys
from app.desktop.webview_app import start_server, browser_fallback
httpd, url = start_server()
try:
    browser_fallback(url, sys.argv[1])
finally:
    httpd.shutdown()' "$1"
}

case "$1" in
  --server) shift; exec "$PY" "$APP/run.py" "$@" ;;
  --check)  shift; exec "$PY" "$APP/scripts/check_lammps.py" "$@" ;;
  --grader-check) shift; exec "$PY" "$APP/scripts/grader_check.py" "$@" ;;
  --browser) browser "opened with --browser" ;;
  --native) shift; LIQUIDLAMMPS_NATIVE=1 ;;
esac
if [ -e /proc/driver/nvidia/version ] && [ "${LIQUIDLAMMPS_NATIVE:-0}" != 1 ]; then
  browser "NVIDIA driver: the native window is off; liquidlammps --native turns it on"
fi
if "$PY" -c 'import gi; gi.require_version("Gtk","4.0"); gi.require_version("Adw","1"); gi.require_version("WebKit","6.0")' 2>/dev/null; then
  exec "$PY" "$APP/run_desktop.py" "$@"
fi
browser "GTK 4 / WebKitGTK is not installed"
