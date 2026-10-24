#!/usr/bin/env bash
# Add "LAMMPS Research Assistant" to the desktop's app launcher (current user only).
# Undo with: scripts/install_desktop.sh --uninstall
set -euo pipefail
APP_ID=io.github.saihardhikreddy.LammpsAssistant
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -f "$APPS/$APP_ID.desktop" "$ICONS/$APP_ID.svg"
  echo "Removed the launcher entry."
  exit 0
fi

/usr/bin/python3 -c 'import gi; gi.require_version("Gtk","4.0"); gi.require_version("Adw","1"); gi.require_version("WebKit","6.0")' 2>/dev/null || {
  echo "Missing GTK 4 / libadwaita / WebKitGTK 6 for the system Python." >&2
  echo "Ubuntu/Debian: sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0" >&2
  exit 1
}

ENV_PREFIX="env PATH=$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
[[ -n "${LAMMPS_POTENTIALS:-}" ]] && ENV_PREFIX="$ENV_PREFIX LAMMPS_POTENTIALS=$LAMMPS_POTENTIALS"

mkdir -p "$APPS" "$ICONS"
install -m 644 "$REPO/packaging/$APP_ID.svg" "$ICONS/$APP_ID.svg"
cat > "$APPS/$APP_ID.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=LAMMPS Research Assistant
GenericName=Molecular dynamics assistant
Comment=Local LAMMPS script assistant, runner and trajectory viewer
Exec=$ENV_PREFIX /usr/bin/python3 "$REPO/run_desktop.py"
Path=$REPO
Icon=$APP_ID
Terminal=false
Categories=Science;Physics;Chemistry;
Keywords=LAMMPS;molecular dynamics;simulation;MD;
StartupNotify=true
StartupWMClass=$APP_ID
DESKTOP
update-desktop-database "$APPS" >/dev/null 2>&1 || true
gtk-update-icon-cache -q "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" >/dev/null 2>&1 || true
echo "Installed: $APPS/$APP_ID.desktop"
echo "Look for \"LAMMPS Research Assistant\" in the app grid."
