"""LiquidLAMMPS for Windows: the web UI in a native window (Microsoft Edge WebView2, via pywebview).

The UI's request handler runs on 127.0.0.1:<free port> in a daemon thread of this process, with its
usual protections (Host/Origin checks for this port, the per-session token). Without WebView2 or
pywebview the UI opens in the default browser and a small window keeps the app running until Quit.

This is the entry point of the Windows .exe (packaging/windows/liquidlammps.spec); it also runs from
a checkout: python -m app.desktop.webview_app
"""
import sys
import threading
import webbrowser
from http.server import ThreadingHTTPServer

TITLE = "γLAMMPS"


def start_server():
    from app.ui.server import LAMMPSRequestHandler
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True, name="ui-server").start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/"


def browser_fallback(url: str, reason: str) -> None:
    """Default browser plus a small Tk window: the server lives as long as this process."""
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
