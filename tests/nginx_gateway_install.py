"""Linux installer tests. All site files and backups are temporary, no sudo."""
import os
import re
from pathlib import Path
import subprocess
import tempfile
import types
import unittest
from unittest.mock import Mock, call, patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/nginx/dn-setup.sh"
GATEWAY = "gateway.example.invalid"
UPSTREAM = "community.example.invalid"
CLI = ["bash", str(SCRIPT), "--gateway", GATEWAY, "--upstream", UPSTREAM]
SITE = f"""server {{
    listen 80;
    server_name {GATEWAY};
}}
server {{ # HTTPS
    listen [::]:443 ssl;
    server_name {GATEWAY};
    location /api/ {{ return 200 "original"; }}
}}
"""
HEADER = "proxy_set_header X-DN-Avatars $http_x_dn_avatars;"
HOME = (200, b"original")
DENIED = (401, b'{"error":"login required"}')


def load_script():
    # Exercise the same Python entrypoint shipped inside the standalone script.
    source = SCRIPT.read_text().split("<<'DN_GATEWAY_PY'\n", 1)[1].rsplit("\nDN_GATEWAY_PY", 1)[0]
    module = types.ModuleType("gateway")
    exec(compile(source, str(SCRIPT), "exec"), vars(module))
    return module


class Gateway(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "site.conf"
        self.s = load_script()
        self.s.ROOT = self.s.BACKUPS = self.root
        self.s.run = Mock()
        self.s.fetch = Mock()
        self.block = self.s.render(GATEWAY, UPSTREAM)

    def plan(self, text, extra=""):
        self.path.write_text(text)
        dump = f"# configuration file {self.path}:\n{text}\n{extra}"
        path, source, pos, body = self.s.select_site(dump, GATEWAY)
        self.assertEqual(path, self.path)
        return self.s.plan(source, pos, body, dump, self.block)

    def test_preview(self):
        for flags in ([], ["--render"]):
            self.assertEqual(subprocess.check_output(CLI + flags, text=True), self.block + "\n")
        self.assertEqual(self.block.count(HEADER), 1)
        self.assertNotIn("@@", self.block)
        for arg in (GATEWAY, "https://bad.invalid", "a.b:443", "a.b/path", "a.b;return", "a..b"):
            with self.subTest(host=arg):
                result = subprocess.run(CLI[:-1] + [arg], capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(result.stdout)

    def test_install_repeat_and_upgrade_only_one_line(self):
        mode, new = self.plan(SITE)
        self.assertEqual(mode, "install")
        self.assertTrue(new.startswith(SITE.split("# HTTPS")[0] + "# HTTPS"))
        self.assertTrue(new.endswith(SITE.split("# HTTPS")[1]))
        self.assertEqual(self.plan(new), ("unchanged", new))
        # Preserve the existing resolver, comments and indentation on upgrade.
        current = re.sub(r"resolver [0-9. ]+ ipv6", "resolver 127.0.0.1 ipv6", new)
        legacy = "".join(line for line in current.splitlines(True) if line.strip() != HEADER)
        self.assertNotIn(HEADER, legacy)
        self.assertEqual(self.plan(legacy), ("upgrade", current))
        self.assertEqual(self.plan(current), ("unchanged", current))

    def test_refuse_conflicts(self):
        _, new = self.plan(SITE)
        for text in (SITE + SITE, SITE.replace("443 ssl", "443"),
                     SITE.replace(GATEWAY, GATEWAY + " shared.example.invalid"),
                     SITE.replace(GATEWAY + ";", GATEWAY + ";server_name shared.example.invalid;"),
                     SITE.replace("location /api/", "location /dn-community/"),
                     new.replace(UPSTREAM, "another.example.invalid"),
                     new.replace(HEADER, "proxy_set_header X-DN-Avatars v2;")):
            with self.subTest(site=text[:20]), self.assertRaises(SystemExit):
                self.plan(text)
        for site in (SITE, new, new.replace(HEADER, "")):
            with self.assertRaises(SystemExit):
                self.plan(site, "location = /dn-community/api/changes { return 404; }")

    def test_refuse_posix_acls_before_backup(self):
        for attrs in (["system.posix_acl_access"], ["system.posix_acl_default"]):
            with patch("os.listxattr", return_value=attrs), self.assertRaisesRegex(SystemExit, "ACL"):
                self.update()
            self.assertEqual(self.path.read_text(), SITE)
            self.assertFalse(list(self.root.glob("dn-gateway-*")))

    def update(self):
        self.path.write_text(SITE)
        self.path.chmod(0o640)
        if os.geteuid() == 0:
            os.chown(self.path, 65534, 65534)
        self.owner = (self.path.stat().st_uid, self.path.stat().st_gid)
        with patch("time.sleep"):
            self.s.update(self.path, SITE.encode(), b"updated", GATEWAY, HOME)

    def test_rollback_on_validation_reload_or_health_failure(self):
        for effects, response in (([SystemExit(), None, None], DENIED),
                                  ([None, SystemExit(), None, None], DENIED),
                                  (None, (502, b""))):
            self.s.run = Mock(side_effect=effects)
            self.s.fetch.return_value = response
            with self.assertRaises(SystemExit):
                self.update()
            self.assertEqual(self.path.read_bytes(), SITE.encode())
            self.assertEqual(self.path.stat().st_mode & 0o777, 0o640)
            self.assertEqual(self.s.run.call_args_list[-2:], [
                call("nginx", "-t"), call("systemctl", "reload", "nginx")])

    def test_saved_rollback_refuses_later_edits(self):
        self.s.fetch.side_effect = [DENIED, HOME]
        self.update()
        restore, = self.root.glob("dn-gateway-*/rollback.sh")
        for cmd in ("nginx", "systemctl"):
            stub = self.root / cmd
            stub.write_text("#!/bin/sh\nexit 0\n")
            stub.chmod(0o700)
        env = {"PATH": str(self.root) + os.pathsep + os.defpath}
        self.path.write_text("later edit")
        self.assertNotEqual(subprocess.run(["sh", restore], env=env).returncode, 0)
        self.assertEqual(self.path.read_text(), "later edit")
        self.path.write_bytes(b"updated")
        self.path.chmod(0o600)
        self.assertNotEqual(subprocess.run(["sh", restore], env=env).returncode, 0)
        self.assertEqual(self.path.read_bytes(), b"updated")
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.path.chmod(0o640)
        subprocess.run(["sh", restore], env=env, check=True)
        self.assertEqual(self.path.read_bytes(), SITE.encode())
        self.assertEqual((self.path.stat().st_uid, self.path.stat().st_gid), self.owner)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o640)


if __name__ == "__main__":
    unittest.main()
