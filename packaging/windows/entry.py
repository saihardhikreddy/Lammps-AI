"""Entry point of the Windows .exe (PyInstaller): the web UI in a native WebView2 window."""
import sys

from app.desktop.webview_app import main

if __name__ == "__main__":
    sys.exit(main())
