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
