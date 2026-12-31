"""Run with python -B tests/nginx_web_install.py. Uses temporary fixtures and simulated commands only."""
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1] / 'scripts/nginx/web'
spec = importlib.util.spec_from_file_location('installer', BASE / 'install.py')
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


HOSTS = ['--alias', 'web.example.invalid', '--origin', 'main.example.invalid',
         '--admin', 'gateway.example.invalid', '--cdn', 'images.example.invalid']
APPLY = HOSTS + ['--apply', '--ip', '192.0.2.10', '--acme-host', 'acme.example.invalid',
                 '--expected-version', 'a' * 16]


class TestPreview(unittest.TestCase):
    def setUp(self):
        guard = patch.object(app, 'apply', side_effect=AssertionError('unexpected system change'))
        self.addCleanup(guard.stop)
        self.apply = guard.start()

    def test_default_help_and_offline_preview(self):
        output = io.StringIO()
        with redirect_stdout(output):
            app.main([])
        self.assertIn('--apply', output.getvalue())
        output = io.StringIO()
        with redirect_stdout(output):
            app.main(HOSTS + ['--resolver', '192.0.2.53', '--resolver', '192.0.2.54'])
        site = output.getvalue()
        explicit = io.StringIO()
        with redirect_stdout(explicit):
            app.main(HOSTS + ['--resolver', '192.0.2.53', '--resolver', '192.0.2.54', '--render'])
        self.assertEqual(site, explicit.getvalue())
        self.assertNotIn('__', site)
        self.assertNotIn('gateway.example.invalid', site)
        for directive in (
                'server_name web.example.invalid;', 'resolver 192.0.2.53 192.0.2.54 ',
                '"https://web.example.invalid" "https://main.example.invalid";',
                'set $dn_web_host main.example.invalid;', 'proxy_ssl_verify on;',
                'proxy_pass_request_headers off;', 'proxy_hide_header Set-Cookie;',
                'if ($dn_web_origin = rejected) { return 403; }',
                'ssl_certificate /etc/letsencrypt/live/web.example.invalid/fullchain.pem;'):
            self.assertIn(directive, site)
        api = site.split('location ^~ /api/ {')[1].split('location ^~ /dn-v1/ {')[0]
        for name, value in (
                ('X-DN-Avatars', '$http_x_dn_avatars'), ('X-DN-Since', '$http_x_dn_since'),
                ('Authorization', '$http_authorization'), ('Origin', '$dn_web_origin'),
                ('Connection', '$dn_web_connection'), ('Upgrade', '$dn_web_upgrade'),
                ('Sec-WebSocket-Key', '$http_sec_websocket_key'),
                ('Sec-WebSocket-Version', '$http_sec_websocket_version')):
            self.assertIn('proxy_set_header ' + name + ' ' + value + ';', api)
        cdn = site.split('location ^~ /dn-v1/ {')[1].split('location ^~ /assets/ {')[0]
        for directive in ('set $dn_image_host images.example.invalid;', '^(GET|HEAD)$',
                          '[?]sign=[a-f0-9]{32}&t=[0-9]{10}$', 'private, no-store',
                          'proxy_ssl_name $dn_image_host;', 'proxy_pass https://$dn_image_host;'):
            self.assertIn(directive, cdn)
        self.assertNotIn('Authorization', cdn)
        self.assertNotIn('proxy_set_header Cookie', site)
        self.assertEqual(site.count('proxy_cache dn_web_static;'), 1)
        self.assertIn('proxy_cache dn_web_static;', site.split('location ^~ /assets/ {')[1])

    def test_no_implicit_write_or_abbreviations(self):
        for args in (['--rollback'], ['--app'], HOSTS + ['--app'], HOSTS + ['--apply'],
                     APPLY + ['--resolver', '192.0.2.53'], APPLY + ['--rollback'], APPLY + ['--render'],
                     HOSTS + ['--resolver', '192.0.2.123;']):
            with self.subTest(args=args), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                app.main(args)
        self.apply.assert_not_called()

    def test_host_validation_before_apply(self):
        for flag in ('--alias', '--admin', '--origin', '--cdn', '--acme-host'):
            for host in ('localhost', '192.0.2.1', 'a.invalid;', 'a.invalid\n', 'a.invalid#',
                         '*.invalid', 'a..invalid', 'user@a.invalid', 'bad-.invalid', 'a.invalid:443',
                         'https://a.invalid', 'a.invalid/x', 'a.invalid$host', 'a.invalid ',
                         'a.invalid.', 'a' * 64 + '.invalid', 'a.' * 124 + 'invalid', '例子.invalid'):
                argv = APPLY.copy()
                argv[argv.index(flag) + 1] = host
                with self.subTest(flag=flag, host=host), self.assertRaises(ValueError):
                    app.main(argv)
        for flag, value in (('--alias', HOSTS[3]), ('--ip', '192.0.2.1;'), ('--expected-version', 'bad')):
            argv = APPLY.copy()
            argv[argv.index(flag) + 1] = value
            with self.assertRaises((ValueError, RuntimeError)):
                app.main(argv)


class TestInstaller(unittest.TestCase):
    def mock(self, target, name, *args, **kwargs):
        patcher = patch.object(target, name, *args, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def setUp(self):
        with patch.object(app, 'apply') as apply:
            app.main(APPLY)
            apply.assert_called_once_with(False)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        le = root / 'letsencrypt'
        self.mock(app, 'BASE', root)
        paths = dict(SITE=root / 'enabled/site.conf', LE=le, LIVE=le / 'live' / app.HOST,
                     HOOK=le / 'renewal-hooks/deploy/95-test', WEB=root / 'webroot',
                     BACKUPS=root / 'backups', CA=root / 'ca', RESOLV=root / 'resolv',
                     HOSTS=root / 'hosts')
        for key, value in paths.items():
            self.mock(app, key, value)
        app.SITE.parent.mkdir()
        app.BACKUPS.mkdir()
        app.CA.touch()
        app.HOSTS.write_text('127.0.0.1 localhost\n')
        app.RESOLV.write_text('nameserver 127.0.0.53\nnameserver ::1\nnameserver 127.0.0.53\n')
        self.account = le / 'accounts' / app.SERVER / ('3' * 32)
        self.account.mkdir(parents=True)
        (self.account / 'regr.json').touch()
        for name in ('nginx-http.conf.template', 'nginx-site.conf.template'):
            (root / name).write_bytes((BASE / name).read_bytes())
        self.print = self.mock(__import__('builtins'), 'print')
        self.mock(app.shutil, 'which', return_value=True)
        self.mock(app.time, 'sleep')
        self.mock(app.time, 'time', return_value=app.ssl.cert_time_to_seconds('Dec 31 00:00:00 2026 GMT'))
        self.mock(app.signal, 'SIGHUP', 1, create=True)
        self.mock(app.signal, 'signal')
        self.mock(app, 'run', side_effect=self.run_fake)
        self.mock(app, 'fetch', side_effect=self.fetch_fake)
        self.mock(app.subprocess, 'run', side_effect=AssertionError('no subprocess allowed'))
        self.connection = self.mock(app.socket, 'create_connection')
        self.context = self.mock(app.ssl, 'create_default_context').return_value
        self.peer = self.context.wrap_socket.return_value.__enter__.return_value.getpeercert
        self.peer.side_effect = lambda binary_form: self.served_leaf if binary_form else {}
        self.disk_leaf = b'der'
        self.served_leaf = None

        # Simulate Ubuntu owner and mode on Windows. Preserve file types and hardlink counts.
        lstat = Path.lstat

        def fixture_stat(path):
            data = list(lstat(path))
            if os.name == 'nt':
                mode = 0o755 if path == app.HOOK or stat.S_ISDIR(data[0]) else 0o644
                data[0] = stat.S_IFMT(data[0]) | mode
            data[4] = 0
            return os.stat_result(data)

        self.mock(Path, 'lstat', fixture_stat)
        self.commands = []
        self.error = None
        self.ips = app.IP
        self.admin = b'admin'
        self.conf = 'server_name gateway.example.invalid;'
        self.gateway = 401
        self.version = app.EXPECTED
        self.new_version = self.version
        self.san = 'DNS:' + app.HOST
        self.reloads = 0
        self.expires = 'Mar 01 00:00:00 2027 GMT'

    def run_fake(self, *args, **kwargs):
        self.commands.append(args)
        if args[:2] == ('nginx', '-T'):
            dump = '# configuration file /etc/nginx/nginx.conf:\n' + self.conf + '\n'
            if app.SITE.exists():
                dump += '# configuration file ' + str(app.SITE) + ':\n' + app.SITE.read_text() + '\n'
            return dump.encode()
        if args[0] == app.sys.executable:
            return self.ips.encode()
        if args[:2] == ('systemctl', 'reload'):
            self.reloads += 1
            if self.reloads == 2 and self.error == 'concurrent':
                app.HOOK.write_text('# operator hook\n')
                raise RuntimeError('simulated concurrent edit')
            if self.reloads == 2 and self.error == 'reload':
                raise RuntimeError('simulated reload failure')
            if self.error == 'renew-reload':
                raise RuntimeError('simulated renewal reload failure')
            if self.error != 'stale':
                self.served_leaf = self.disk_leaf
        if args[0] == 'certbot':
            if self.error == 'interrupt':
                raise KeyboardInterrupt
            if self.error == 'cert':
                raise RuntimeError('simulated certbot failure')
            self.disk_leaf += b'+'
            app.LIVE.mkdir(parents=True, exist_ok=True)
            (app.LIVE / 'fullchain.pem').touch()
            (app.LIVE / 'privkey.pem').touch()
            (app.LE / 'renewal').mkdir(exist_ok=True)
            (app.LE / 'renewal' / (app.HOST + '.conf')).write_text(
                'account = ' + self.account.name + '\nserver = https://' + app.SERVER + '\n'
                'authenticator = webroot\nwebroot_path = ' + str(app.WEB) + ',\n')
            self.expires = 'Mar 01 00:00:00 2027 GMT'
        if args[0] == 'openssl':
            self.assertNotIn(str(app.LIVE / 'privkey.pem'), args)
            if args[-2:] == ('-outform', 'DER'):
                return self.disk_leaf
            if '-dates' in args:
                return ('notBefore=Dec 01 00:00:00 2026 GMT\nnotAfter=' + self.expires + '\n').encode()
            return ('X509v3 Subject Alternative Name:\n    ' + self.san + '\n').encode()
        return b''

    def fetch_fake(self, host, path, port=443):
        if port == 80:
            self.assertEqual(host, app.HOST)
            self.assertIn('root /var/www/dn-web-acme;', app.SITE.read_text())
            self.assertIn('server_name web.example.invalid;', app.SITE.read_text())
            self.assertTrue(path.startswith('/.well-known/acme-challenge/'))
            return 200, (app.WEB / path.lstrip('/')).read_bytes()
        if host == app.ADMIN:
            if path == '/':
                return 200, b'change' if self.error == 'home' and self.reloads else self.admin
            self.assertEqual(path, '/dn-community/api/state')
            return self.gateway, b'{"error":"login"}'
        version = self.new_version if host == app.HOST else self.version
        if path == '/version.json':
            return 200, json.dumps({'version': version}).encode()
        if path == '/':
            return 200, ('<meta name="dn-build" content="%s">' % version).encode()
        self.assertEqual(path, '/api/state')
        return (200 if self.error == 'login' and host == app.HOST else 401), b'{"error":"login"}'

    def assert_clean(self):
        self.assertFalse(app.SITE.exists())
        self.assertFalse(app.HOOK.exists())
        self.assertFalse(any(p.is_file() for p in app.WEB.rglob('*')))
        self.assertFalse(any('DN_WEB_OK' in str(c) for c in self.print.call_args_list))

    def test_fresh_then_idempotent_then_manual_rollback(self):
        app.install()
        app.install()
        self.assertEqual(self.reloads, 2)
        self.assertEqual(len(list(app.BACKUPS.iterdir())), 1)
        self.assertIn('resolver 127.0.0.53 ipv6=off', app.SITE.read_text())
        self.assertIn(str('/etc/letsencrypt/live/' + app.HOST), app.HOOK.read_text())
        self.assertIn('RENEWED_LINEAGE', app.HOOK.read_text())
        self.assertEqual(sum('DN_WEB_OK' in str(c) for c in self.print.call_args_list), 2)
        cert, = [c for c in self.commands if c[0] == 'certbot']
        self.assertEqual(cert[cert.index('-d') + 1], app.HOST)
        self.assertEqual(cert[cert.index('--account') + 1], self.account.name)
        self.assertNotIn('--agree-tos', cert)
        self.assertNotIn('--nginx', cert)
        self.assertIn('--no-directory-hooks', cert)
        self.assertEqual(cert[cert.index('--server') + 1], 'https://acme.example.invalid/directory')
        self.assertIn('web.example.invalid', app.SITE.read_text())
        self.assertNotIn('__', app.SITE.read_text())
        self.print.reset_mock()
        app.rollback(next(app.BACKUPS.iterdir()))
        self.assert_clean()
        self.assertTrue(app.LIVE.is_dir())
        self.assertTrue(any('若不再使用请停用对应域名解析' in str(c) for c in self.print.call_args_list))

    def test_first_install_requires_pinned_version_before_writing(self):
        for wrong in (None, 'b' * 16):
            with patch.object(app, 'EXPECTED', wrong), self.assertRaisesRegex(RuntimeError, '版本'):
                app.install()
            self.assert_clean()
            self.assertFalse(any(app.BACKUPS.iterdir()))
            self.assertFalse(any(c[0] == 'certbot' for c in self.commands))
        app.install()
        self.new_version = self.version = '2' * 16
        with patch.object(app, 'EXPECTED', None):
            app.install()  # Existing installations can renew after an upstream release.
        self.assertEqual(self.reloads, 2)

    def test_rollback_script_recovers_alias_from_backup(self):
        app.install()
        folder, = app.BACKUPS.iterdir()
        self.assertIn('--rollback --apply', str(self.print.call_args_list))
        self.assertEqual((folder / 'rollback.py').read_bytes(), (BASE / 'install.py').read_bytes())
        self.print.reset_mock()
        # Restore the original LE root for generating the shell hook, without accessing it.
        with patch.object(app, 'LE', Path('/etc/letsencrypt')), patch.object(app, 'HOST', None):
            app.rollback(folder, restore_alias=True)
            self.assertEqual(app.HOST, HOSTS[1])
        self.assert_clean()

    def test_expired_after_rollback_uses_original_account(self):
        app.install()
        app.rollback(next(app.BACKUPS.iterdir()))
        other = self.account.parent / ('4' * 32)
        other.mkdir()
        (other / 'regr.json').touch()
        self.expires = 'Dec 30 00:00:00 2026 GMT'
        self.commands.clear()
        self.reloads = 0
        app.install()
        cert, = [c for c in self.commands if c[0] == 'certbot']
        self.assertEqual(cert[cert.index('--account') + 1], self.account.name)
        self.assertIn('--force-renewal', cert)
        self.assertEqual(self.reloads, 2)
        self.assertTrue(app.SITE.exists())

    def test_renew_without_interrupting_existing_https(self):
        app.install()
        self.commands.clear()
        self.expires = 'Jan 05 00:00:00 2027 GMT'
        self.reloads = 0
        original = app.SITE.read_bytes()
        app.install()
        app.install()
        self.assertEqual(self.reloads, 1)
        self.assertEqual(app.SITE.read_bytes(), original)
        cert, = [c for c in self.commands if c[0] == 'certbot']
        self.assertIn('--force-renewal', cert)
        self.assertLess(self.commands.index(cert), self.commands.index(('systemctl', 'reload', 'nginx')))

    def test_renewal_refuses_different_account(self):
        app.install()
        self.expires = 'Dec 30 00:00:00 2026 GMT'
        self.account.rename(self.account.parent / ('1' * 32))
        self.commands.clear()
        with self.assertRaisesRegex(RuntimeError, '原证书'):
            app.install()
        self.assertFalse(any(c[0] == 'certbot' for c in self.commands))

    def test_webroot_map_overrides_default(self):
        app.install()
        renewal = app.LE / 'renewal' / (app.HOST + '.conf')
        original = renewal.read_text()
        renewal.write_text(original + '[[webroot_map]]\n  ' + app.HOST + ' = /wrong\n')
        with self.assertRaisesRegex(RuntimeError, '其他续期配置'):
            app.install()
        renewal.write_text(original.replace(str(app.WEB), '/wrong') +
                           '[[webroot_map]]\n' + app.HOST + ' = ' + str(app.WEB) + '\n')
        app.install()
        self.assertEqual(self.reloads, 2)

    def test_retry_after_renewal_reload_failure(self):
        app.install()
        self.error = 'renew-reload'
        self.expires = 'Jan 03 00:00:00 2027 GMT'
        with self.assertRaisesRegex(RuntimeError, 'renewal reload failure'):
            app.install()
        self.assertNotEqual(self.disk_leaf, self.served_leaf)
        self.error = None
        self.commands.clear()
        self.reloads = 0
        app.install()
        app.install()
        self.assertEqual(self.reloads, 1)
        self.assertFalse(any(c[0] == 'certbot' for c in self.commands))
        self.assertEqual(self.disk_leaf, self.served_leaf)
        self.connection.assert_called_with(('127.0.0.1', 443), timeout=5)
        self.assertEqual(self.context.wrap_socket.call_args.kwargs['server_hostname'], app.HOST)
        self.peer.assert_called_with(binary_form=True)

    def test_final_certificate_must_match_even_if_curl_succeeds(self):
        self.error = 'stale'
        with self.assertRaisesRegex(RuntimeError, '证书未更新'):
            app.install()
        self.assert_clean()

    def test_failed_handshake_triggers_one_reload(self):
        app.install()
        self.connection.side_effect = [app.ssl.SSLError('old cert'), self.connection.return_value]
        app.install()
        self.assertEqual(self.reloads, 3)

    def test_errors_and_interrupt(self):
        for error in ('cert', 'interrupt', 'reload', 'home', 'login'):
            with self.subTest(error=error):
                self.error = error
                self.reloads = 0
                with self.assertRaises(KeyboardInterrupt if error == 'interrupt' else RuntimeError):
                    app.install()
                self.assert_clean()
                self.assertGreaterEqual(self.reloads, 2)
                self.assertTrue(any('DN_WEB_ROLLBACK' in str(c) for c in self.print.call_args_list))
                self.print.reset_mock()

    def test_old_gateway_required(self):
        self.gateway = 200
        with self.assertRaisesRegex(RuntimeError, '401'):
            app.install()
        self.assert_clean()

    def test_versions_differ_during_upgrade(self):
        app.install()
        original = app.SITE.read_bytes()
        app.RESOLV.write_text('nameserver 127.0.0.1\n')
        self.new_version = '1' * 16
        with self.assertRaisesRegex(RuntimeError, '版本不一致'):
            app.install()
        self.assertEqual(app.SITE.read_bytes(), original)
        self.assertEqual(app.HOOK.read_bytes(), app.RELOAD)

    def test_dns_mismatch_including_extra_addresses(self):
        for ips in ('', '192.0.2.1', app.IP + ' ::1', app.IP + ' 192.0.2.2'):
            self.ips = ips
            with self.assertRaisesRegex(RuntimeError, 'A/AAAA'):
                app.install()
        self.assert_clean()
        self.assertEqual(self.reloads, 0)

    def test_existing_other_site(self):
        for name in ('"WEB.EXAMPLE.INVALID."', '*.example.invalid', 'web.example.invalid',
                     '.web.example.invalid', 'web.example.*'):
            self.conf = 'server { server_name gateway.example.invalid\n ' + name + '; }'
            with self.assertRaisesRegex(RuntimeError, '已有站点'):
                app.install()
        self.assert_clean()

    def test_never_replace_manual_changes(self):
        app.install()
        app.SITE.write_text(app.SITE.read_text() + '# operator edit')
        with self.assertRaisesRegex(RuntimeError, '未覆盖'):
            app.install()
        with self.assertRaisesRegex(RuntimeError, '未覆盖'):
            app.rollback(next(app.BACKUPS.iterdir()))
        self.assertIn('# operator edit', app.SITE.read_text())

    def test_concurrent_hook_change_does_not_block_site_rollback(self):
        self.error = 'concurrent'
        with self.assertRaisesRegex(RuntimeError, '回滚未完成'):
            app.install()
        self.assertFalse(app.SITE.exists())
        self.assertEqual(self.reloads, 3)
        self.assertEqual(app.HOOK.read_text(), '# operator hook\n')

    def test_reject_shared_lineage(self):
        self.san += ', DNS:gateway.example.invalid'
        with self.assertRaisesRegex(RuntimeError, '其他域名'):
            app.install()
        self.assert_clean()

    def test_no_account_no_request(self):
        (self.account / 'regr.json').unlink()
        with self.assertRaisesRegex(RuntimeError, '账户'):
            app.install()
        self.assert_clean()
        self.assertFalse(any(c[0] == 'certbot' for c in self.commands))


if __name__ == '__main__':
    unittest.main()
