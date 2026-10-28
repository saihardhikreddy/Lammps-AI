"""Native app shell: the in-process UI server keeps its protections; outside links leave the app."""
import json
import unittest
import urllib.error
import urllib.request
from urllib.parse import urlparse

try:
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Adw", "1")
    gi.require_version("WebKit", "6.0")
    from app.desktop import shell
    HAVE_GTK = True
except (ImportError, ValueError):
    HAVE_GTK = False


@unittest.skipUnless(HAVE_GTK, "PyGObject with GTK 4, libadwaita and WebKitGTK 6 not available")
class TestDesktopShell(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = shell.LocalServer()
        cls.server.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def test_binds_loopback_on_a_free_port(self):
        u = urlparse(self.server.url)
        self.assertEqual(u.hostname, "127.0.0.1")
        self.assertNotIn(u.port, (None, 0, 8000))

    def test_serves_the_same_ui_with_a_session_token(self):
        html = urllib.request.urlopen(self.server.url, timeout=10).read().decode()
        self.assertIn("window.__SESSION_TOKEN__", html)
        self.assertIn('id="tab-runner"', html)

    def test_foreign_origin_and_missing_token_rejected(self):
        req = urllib.request.Request(self.server.url + "api/active-liquid/run", data=b"{}", method="POST",
                                     headers={"Content-Type": "application/json", "Origin": "http://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(cm.exception.code, 403)
        req = urllib.request.Request(self.server.url + "api/active-liquid/run", data=json.dumps({"params": {}}).encode(),
                                     method="POST", headers={"Content-Type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(cm.exception.code, 403)

    def test_link_policy(self):
        origin = urlparse(self.server.url)
        self.assertTrue(shell.is_app_uri(self.server.url + "api/status", origin))
        self.assertTrue(shell.is_app_uri("about:blank", origin))
        self.assertFalse(shell.is_app_uri("https://docs.lammps.org/", origin))
        self.assertFalse(shell.is_app_uri("http://127.0.0.1:1/", origin))  # another local port is not the app


if __name__ == "__main__":
    unittest.main()


class TestLauncherAndAppArmor(unittest.TestCase):
    """Ubuntu 23.10+: the launcher starts run_desktop.py itself so a path-attached AppArmor profile applies."""

    def setUp(self):
        from pathlib import Path
        root = Path(__file__).resolve().parent.parent
        self.install = (root / "scripts" / "install_desktop.sh").read_text(encoding="utf-8")
        self.launcher = root / "run_desktop.py"
        self.shell_src = (root / "app" / "desktop" / "shell.py").read_text(encoding="utf-8")

    def test_launcher_runs_the_script_directly_with_system_python(self):
        self.assertIn('Exec=$ENV_PREFIX "$REPO/run_desktop.py"', self.install)
        self.assertTrue(self.launcher.read_text(encoding="utf-8").startswith("#!/usr/bin/python3\n"))

    def test_profile_only_adds_userns_for_the_launcher_and_is_not_installed_by_the_script(self):
        self.assertIn('profile $APP_ID "$REPO/run_desktop.py" flags=(unconfined) {', self.install)
        self.assertIn("  userns,", self.install)
        for line in self.install.splitlines():
            if line.strip().startswith(("sudo ", "pkexec ")):
                self.fail(f"install script must print, not run, privileged commands: {line}")

    def test_window_explains_a_dead_web_process(self):
        self.assertIn('"web-process-terminated"', self.shell_src)
        self.assertIn("install_desktop.sh", self.shell_src)
