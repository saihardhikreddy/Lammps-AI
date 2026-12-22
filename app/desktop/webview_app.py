"""γLAMMPS for Windows: the web UI in a native window (Microsoft Edge WebView2, via pywebview).

The UI's request handler runs on 127.0.0.1:<free port> in a daemon thread of this process, with its
usual protections (Host/Origin checks for this port, the per-session token). Without WebView2 or
pywebview the UI opens in the default browser and a small window keeps the app running until Quit.

This is the entry point of the Windows .exe (packaging/windows/liquidlammps.spec); it also runs from
a checkout: python -m app.desktop.webview_app
"""
import os
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path

TITLE = "γLAMMPS"
# Chromium-family browsers that open a page as its own app window (--app): no tabs or address bar,
# the browser's GPU rendering. LIQUIDLAMMPS_BROWSER (a command or path) is tried first.
APP_BROWSERS = ("helium", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
                "brave-browser", "microsoft-edge", "microsoft-edge-stable", "vivaldi")


def start_server():
    from app.ui.server import LAMMPSRequestHandler
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True, name="ui-server").start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/"


def find_app_browser():
    """The first Chromium-family browser on PATH, or None."""
    names = [os.environ["LIQUIDLAMMPS_BROWSER"]] if os.environ.get("LIQUIDLAMMPS_BROWSER") else []
    for name in names + list(APP_BROWSERS):
        path = shutil.which(name)
        if path:
            return path
    return None


def app_window(url: str, reason: str) -> bool:
    """The UI in a Chromium-family browser's app window; returns when that window is closed.

    The window uses its own browser profile (~/.cache/liquidlammps), so it is a separate browser
    process that ends with the window. If that profile is already open (γLAMMPS started twice), the
    browser hands the window to the running copy and returns at once; the small Quit window then
    keeps this server running. Returns False when no such browser is installed.
    """
    exe = find_app_browser()
    if not exe:
        return False
    # a cache, not user data: a checkout keeps its data in its own folder, where this does not belong
    profile = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "liquidlammps" / "app-window"
    profile.mkdir(parents=True, exist_ok=True)
    cmd = [exe, f"--app={url}", f"--user-data-dir={profile}", "--class=liquidlammps", "--name=liquidlammps",
           "--no-first-run", "--no-default-browser-check", "--window-size=1440,920"]
    started = time.monotonic()
    try:
        subprocess.run(cmd, stdin=subprocess.DEVNULL)
    except OSError:
        return False
    if time.monotonic() - started < 5:   # handed to a browser already running this profile
        browser_fallback(url, reason, open_browser=False)
    return True


def browser_fallback(url: str, reason: str, open_browser: bool = True) -> None:
    """Default browser plus a small Tk window: the server lives as long as this process."""
    if open_browser:
        webbrowser.open(url)
    try:
        import tkinter as tk
    except ImportError:   # no Tk: keep serving until the console is closed
        msg = f"{TITLE} is running at {url} ({reason}). Press Ctrl+C to quit."
        try:
            print(msg)
        except (UnicodeEncodeError, AttributeError, OSError):  # cp1252 console, or no console at all
            print(msg.replace(TITLE, "gamma-LAMMPS"), flush=True) if sys.stdout else None
        threading.Event().wait()
        return
    root = tk.Tk()
    root.title(TITLE)
    root.resizable(False, False)
    tk.Label(root, text=f"{TITLE} is running in your browser.", font=("Segoe UI", 11, "bold")).pack(padx=24, pady=(18, 4))
    tk.Label(root, text=url, fg="#3291ff", font=("Consolas", 10)).pack(padx=24)
    tk.Label(root, text=f"({reason})", fg="#7c7d85", font=("Segoe UI", 9)).pack(padx=24, pady=(4, 10))
    row = tk.Frame(root)
    row.pack(pady=(0, 16))
    tk.Button(row, text="Open in browser", width=16, command=lambda: webbrowser.open(url)).pack(side="left", padx=6)
    tk.Button(row, text="Quit", width=10, command=root.destroy).pack(side="left", padx=6)
    root.mainloop()


def main() -> int:
    httpd, url = start_server()
    try:
        import webview   # pywebview: Edge WebView2 on Windows
    except ImportError:
        browser_fallback(url, "pywebview is not installed")
        return 0
    try:
        webview.create_window(TITLE, url, width=1440, height=920, min_size=(900, 600))
        webview.start(gui="edgechromium" if sys.platform == "win32" else None)
    except Exception as e:   # e.g. the WebView2 runtime is missing
        browser_fallback(url, f"no native web view: {type(e).__name__}")
    finally:
        httpd.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
