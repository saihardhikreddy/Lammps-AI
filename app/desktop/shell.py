"""GTK 4 + WebKitGTK shell around the assistant's UI."""
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import List, Optional
from urllib.parse import urlparse

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
gi.require_version("WebKit", "6.0")
from gi.repository import Adw, Gio, GLib, Gtk, WebKit  # noqa: E402

APP_ID = "io.github.saihardhikreddy.LammpsAssistant"
TITLE = "LAMMPS Research Assistant"
# The UI's tab ids, in sidebar order (used by --screenshot)
TABS = ["tab-overview", "tab-workspace", "tab-chatbot", "tab-studio", "tab-params", "tab-runner",
        "tab-visualizer", "tab-docs"]


SANDBOX_HELP = (
    "WebKit's page process stopped. On Ubuntu 23.10 and later this usually means its sandbox was "
    "not allowed to create a user namespace.\n\n"
    "Run <tt>scripts/install_desktop.sh</tt> in the project folder and then the one <tt>sudo</tt> "
    "command it prints (it installs a small AppArmor profile for this app only). Start the app again "
    "from the app grid afterwards.")


def is_app_uri(uri: str, origin) -> bool:
    """True for the app's own pages; anything else (docs, GitHub, ...) opens in the user's browser."""
    u = urlparse(uri)
    return (u.scheme, u.hostname, u.port) == (origin.scheme, origin.hostname, origin.port) \
        or u.scheme in ("about", "data", "blob")


class LocalServer:
    """The web UI's request handler on 127.0.0.1:<free port>, in a daemon thread of this process.

    The handler keeps its protections: Host/Origin checks against this exact port, the per-session
    token for every POST and the SSE stream, run_id whitelist and path containment.
    """

    def __init__(self):
        from app.ui.server import LAMMPSRequestHandler
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), LAMMPSRequestHandler)
        self.httpd.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}/"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True, name="ui-server")

    def start(self):
        self.thread.start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class ShellWindow(Adw.ApplicationWindow):
    def __init__(self, app, url: str, inspect: bool):
        super().__init__(application=app, title=TITLE)
        self.set_default_size(1440, 920)
        self.set_size_request(760, 540)
        self.origin = urlparse(url)

        self.view = WebKit.WebView()
        settings = self.view.get_settings()
        settings.set_enable_webgl(True)
        settings.set_javascript_can_access_clipboard(True)
        settings.set_enable_developer_extras(inspect)
        settings.set_enable_back_forward_navigation_gestures(False)
        self.view.connect("decide-policy", self._decide_policy)
        self.view.connect("create", self._create_window)
        self.view.connect("load-failed", self._load_failed)
        self.view.connect("web-process-terminated", self._web_process_terminated)
        self.view.get_network_session().connect("download-started", self._download_started)
        if not inspect:
            self.view.connect("context-menu", lambda *_: True)  # no "Reload / Back" menu: it is an app
        self.view.set_vexpand(True)

        header = Adw.HeaderBar(css_classes=["flat"])
        header.set_title_widget(Adw.WindowTitle(title=TITLE))
        box = Adw.ToolbarView()
        box.add_top_bar(header)
        box.set_content(self.view)
        self.set_content(box)
        self.view.load_uri(url)

    def _is_local(self, uri: str) -> bool:
        return is_app_uri(uri, self.origin)

    def _open_external(self, uri: str):
        if urlparse(uri).scheme in ("http", "https", "mailto"):
            Gtk.UriLauncher.new(uri).launch(self, None, None)

    def _decide_policy(self, _view, decision, kind):
        if kind in (WebKit.PolicyDecisionType.NAVIGATION_ACTION, WebKit.PolicyDecisionType.NEW_WINDOW_ACTION):
            uri = decision.get_navigation_action().get_request().get_uri()
            if not self._is_local(uri):
                decision.ignore()
                self._open_external(uri)  # links such as docs.lammps.org open in the user's browser
                return True
        return False

    def _create_window(self, _view, action):
        self._open_external(action.get_request().get_uri())
        return None

    def _download_started(self, _session, download):
        """Downloads from the UI (e.g. a sweep's CSV) are saved through the native Save dialog."""
        download.connect("decide-destination", self._choose_destination)

    def _choose_destination(self, download, suggested):
        dialog = Gtk.FileDialog(title="Save file", initial_name=suggested or "download")

        def done(d, res):
            try:
                f = d.save_finish(res)
            except GLib.Error:
                download.cancel()
                return
            download.set_allow_overwrite(True)
            download.set_destination(f.get_path())
        dialog.save(self, None, done)
        return True  # destination is set asynchronously

    def _web_process_terminated(self, _view, reason):
        """WebKit's page process could not start or died. On Ubuntu 23.10+ this is usually the
        bubblewrap sandbox being refused a user namespace; explain the fix instead of an empty window."""
        print(f"WebKit web process terminated: {reason.value_nick}", file=sys.stderr)
        page = Adw.StatusPage(
            icon_name="dialog-warning-symbolic",
            title="The interface could not start",
            description=SANDBOX_HELP)
        page.set_vexpand(True)
        self.get_content().set_content(page)

    def _load_failed(self, _view, _event, uri, error):
        self.view.load_html(
            "<body style='background:#0b0614;color:#e2e8f0;font-family:sans-serif;padding:40px'>"
            f"<h2>Could not load the interface</h2><p>{GLib.markup_escape_text(error.message)}</p></body>", None)
        return True


class ShellApp(Adw.Application):
    def __init__(self, screenshot_dir: Optional[str] = None, inspect: bool = False):
        flags = Gio.ApplicationFlags.NON_UNIQUE if screenshot_dir else Gio.ApplicationFlags.DEFAULT_FLAGS
        super().__init__(application_id=APP_ID, flags=flags)
        self.screenshot_dir = screenshot_dir
        self.inspect = inspect
        self.server: Optional[LocalServer] = None
        self.window: Optional[ShellWindow] = None
        quit_action = Gio.SimpleAction.new("quit", None)
        quit_action.connect("activate", lambda *_: self.quit())
        self.add_action(quit_action)
        self.set_accels_for_action("app.quit", ["<primary>q"])

    def do_startup(self):
        Adw.Application.do_startup(self)
        Gtk.Window.set_default_icon_name(APP_ID)
        # the UI is designed dark; keep the window chrome dark to match
        Adw.StyleManager.get_default().set_color_scheme(Adw.ColorScheme.FORCE_DARK)

    def do_activate(self):
        if self.window is None:
            self.server = LocalServer()
            self.server.start()
            self.window = ShellWindow(self, self.server.url, self.inspect)
            if self.screenshot_dir:
                self.window.view.connect("load-changed", self._loaded)
        self.window.present()

    def do_shutdown(self):
        if self.server:
            self.server.stop()
        Adw.Application.do_shutdown(self)

    # developer aid: capture every tab as PNG, then quit
    def _loaded(self, view, event):
        if event == WebKit.LoadEvent.FINISHED:
            GLib.timeout_add(2500, self._shoot, 0)

    def _shoot(self, i: int):
        out = Path(self.screenshot_dir)
        out.mkdir(parents=True, exist_ok=True)
        if i >= len(TABS):
            self.quit()
            return False
        view = self.window.view
        view.evaluate_javascript(f"activateTab('{TABS[i]}'); window.scrollTo(0, 0);", -1, None, None, None, None, None)

        def capture():
            def done(v, res):
                try:
                    v.get_snapshot_finish(res).save_to_png(str(out / f"{i + 1:02d}_{TABS[i]}.png"))
                except GLib.Error as e:
                    print(f"snapshot {TABS[i]} failed: {e.message}", file=sys.stderr)
                GLib.timeout_add(200, self._shoot, i + 1)
            view.get_snapshot(WebKit.SnapshotRegion.VISIBLE, WebKit.SnapshotOptions.NONE, None, done)
            return False
        GLib.timeout_add(1800, capture)
        return False


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv if argv is None else argv)
    shot = None
    if "--screenshot" in argv:
        i = argv.index("--screenshot")
        shot = argv[i + 1] if i + 1 < len(argv) else "screenshots"
        del argv[i:i + 2]
    inspect = "--inspect" in argv
    if inspect:
        argv.remove("--inspect")
    return ShellApp(screenshot_dir=shot, inspect=inspect).run(argv)
