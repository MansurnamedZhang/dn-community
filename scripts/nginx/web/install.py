"""Preview the H5 reverse proxy offline or explicitly apply it on Ubuntu."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time

BASE = Path(__file__).resolve().parent
SITE = Path('/etc/nginx/sites-enabled/zz-dn-web.conf')
LE = Path('/etc/letsencrypt')
HOOK = LE / 'renewal-hooks/deploy/95-dn-web'
WEB = Path('/var/www/dn-web-acme')
BACKUPS = Path('/var/backups')
CA = Path('/etc/ssl/certs/ca-certificates.crt')
RESOLV = Path('/etc/resolv.conf')
HOSTS = Path('/etc/hosts')
LOOPBACK = '127.0.0.1'
LABEL = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?')


def hostname(value):
    labels = value.split('.')
    if not (2 <= len(labels) and len(value) <= 253 and labels[-1].isalpha()
            and len(labels[-1]) >= 2 and all(LABEL.fullmatch(part) for part in labels)):
        raise ValueError('请提供小写 ASCII 域名，不含协议、端口或路径')
    return value


def configure_alias(alias):
    global HOST, LIVE, MARK, RELOAD
    HOST = hostname(alias)
    LIVE = LE / 'live' / HOST
    MARK = ('# Managed by dn-web for ' + HOST + ': ').encode()
    RELOAD = f"""#!/bin/sh
set -e
[ "$RENEWED_LINEAGE" = "{LIVE.as_posix()}" ] || exit 0
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
""".encode()


def configure(args):
    global ADMIN, ORIGIN, CDN, IP, SERVER, EXPECTED
    configure_alias(args.alias)
    ADMIN, ORIGIN, CDN = map(hostname, (args.admin, args.origin, args.cdn))
    require(len({HOST, ADMIN, ORIGIN, CDN}) == 4, '请使用四个不同的域名')
    IP = str(ipaddress.IPv4Address(args.ip)) if args.ip else None
    SERVER = hostname(args.acme_host) + '/directory' if args.acme_host else None
    EXPECTED = args.expected_version
    if EXPECTED is not None:
        require(re.fullmatch('[a-f0-9]{16}', EXPECTED), '构建版本格式错误')


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, timeout=35):
    # Do not echo nginx -T output or response bodies.
    try:
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(args[0] + ' 超时') from None
    require(result.returncode == 0, '命令失败 ' + ' '.join(args[:2]) +
            ('，请在本机查看 /var/log/letsencrypt/letsencrypt.log' if args[0] == 'certbot' else ''))
    if args[0] == 'nginx':
        require(b'conflicting server name' not in result.stderr.lower(), 'Nginx 存在重复域名')
    return result.stdout


def dns():
    require(not any(HOST in line.partition('#')[0].lower().split()[1:]
                    for line in HOSTS.read_text().splitlines()), '请检查 /etc/hosts 域名覆盖')
    query = ('import socket,sys; print(*{x[4][0] for x in '
             'socket.getaddrinfo(sys.argv[1], 443, 0, socket.SOCK_STREAM)})')
    for attempt in range(6):
        try:
            ips = set(run(sys.executable, '-I', '-c', query, HOST, timeout=7).decode().split())
        except RuntimeError:
            ips = set()
        if ips == {IP}:
            return
        if attempt < 5:
            print('等待 DNS 解析到', IP, flush=True)
            time.sleep(5)
    raise RuntimeError('请检查 A/AAAA 记录，当前解析 ' + (', '.join(sorted(ips)) or '无结果'))


def render(name, resolv):
    addresses = re.findall(r'(?m)^[ \t]*nameserver[ \t]+([0-9.]+)(?:\s|$)', resolv)
    require(addresses, '找不到系统 IPv4 DNS')
    servers = ' '.join(dict.fromkeys(str(ipaddress.IPv4Address(a)) for a in addresses))
    template = (BASE / (name + '.template')).read_text(encoding='utf-8')
    for key, value in {'ALIAS': HOST, 'ORIGIN': ORIGIN, 'CDN': CDN, 'DNS_RESOLVERS': servers}.items():
        template = template.replace('__' + key + '__', value)
    require(not re.search(r'__[A-Z_]+__', template), '模板含未知占位符')
    body = template.encode()
    return MARK + hashlib.sha256(body).hexdigest().encode() + b'\n' + body


def check_nginx(expected):
    run('nginx', '-t')
    dump = run('nginx', '-T').decode('utf8', 'replace')
    files = re.split(r'(?m)^# configuration file ([^\n]+):$', dump)
    seen = False
    for path, config in zip(files[1::2], files[2::2]):
        if path == str(SITE):
            require(expected is not None and config.lstrip('\n').rstrip() == expected.decode().rstrip(),
                    '加载的 DN 配置与预期不同')
            seen = True
            continue
        for names in re.findall(r'\bserver_name\s+([^;]+);', re.sub(r'#[^\n]*', '', config)):
            for raw in names.split():
                name = raw.strip('"\'').lower().rstrip('.')
                occupied = (name in (HOST, '.' + HOST) or
                            (name.startswith(('*.', '.')) and HOST.endswith(name.lstrip('*'))) or
                            (name.endswith('.*') and HOST.startswith(name[:-1])))
                require(not occupied, '已有站点使用此域名或通配符 ' + path)
    require(seen == (expected is not None), '请检查 Nginx 是否启用 sites-enabled/*')


def fetch(host, path, port=443):
    scheme = 'https' if port == 443 else 'http'
    resolve = [] if host == ORIGIN else ['--resolve', '%s:%d:%s' % (host, port, LOOPBACK)]
    reply = run('curl', '-q', '-sS', '--noproxy', '*', *resolve,
                '--connect-timeout', '6', '--max-time', '16', '--max-filesize', '2097152',
                '-w', '\n%{http_code}', scheme + '://' + host + path)
    body, status = reply.rsplit(b'\n', 1)
    return int(status), body


def protected(host, path='/api/state'):
    status, body = fetch(host, path)
    data = json.loads(body) if status == 401 else None
    require(isinstance(data, dict) and set(data) == {'error'}, host + path + ' 未返回未登录 JSON 401')


def old_site():
    status, home = fetch(ADMIN, '/')
    require(status == 200 and home, '原管理站首页异常')
    protected(ADMIN, '/dn-community/api/state')
    return home


def website(host):
    status, body = fetch(host, '/version.json')
    require(status == 200, host + ' 版本请求异常')
    data = json.loads(body)
    version = data.get('version') if isinstance(data, dict) else None
    require(isinstance(version, str) and re.fullmatch('[a-f0-9]{16}', version), host + ' 版本格式错误')
    status, home = fetch(host, '/')
    require(status == 200 and ('name="dn-build" content="%s"' % version).encode() in home,
            host + ' 首页与版本文件不一致')
    protected(host)
    return version


def retry(check):
    for n in range(4):
        try:
            return check()
        except (RuntimeError, ValueError):
            if n == 3:
                raise
            time.sleep(2)


def trusted_dir(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            '目录不是 root 独占写入的普通目录 ' + str(path))


def ensure_dir(path):
    if not path.exists():
        ensure_dir(path.parent)
        path.mkdir(mode=0o755)
    trusted_dir(path)


def acme_test():
    relative = '.well-known/acme-challenge/' + secrets.token_hex(20)
    token = WEB / relative
    ensure_dir(token.parent)
    data = b'DN-' + token.name.encode()

    def check():
        require(fetch(HOST, '/' + relative, 80) == (200, data), '本机 ACME 验证路径异常')

    with token.open('xb') as out:
        try:
            out.write(data)
            out.flush()
            token.chmod(0o644)
            retry(check)
        finally:
            out.close()
            token.unlink()


def cert_exists():
    renewal = LE / 'renewal' / (HOST + '.conf')
    if not any(os.path.lexists(p) for p in (LIVE, renewal, LE / 'archive' / HOST)):
        return False
    require(not LIVE.is_symlink() and not renewal.is_symlink() and renewal.is_file()
            and (LIVE / 'fullchain.pem').is_file() and (LIVE / 'privkey.pem').is_file(),
            '存在不完整的同名证书，请人工核查')
    config = renewal.read_text()
    # Certbot's per-domain webroot_map overrides webroot_path.
    roots = re.findall(r'(?im)^[ \t]*["\']?' + re.escape(HOST) + r'["\']?[ \t]*=(.*)$', config)
    if not roots:
        roots = re.findall(r'(?m)^[ \t]*webroot_path[ \t]*=(.*)$', config)
    require(re.search(r'(?m)^authenticator\s*=\s*webroot\s*$', config) and len(roots) == 1
            and roots[0].strip().rstrip(',').strip() == str(WEB), '同名证书属于其他续期配置')
    names = run('openssl', 'x509', '-in', str(LIVE / 'fullchain.pem'), '-noout',
                '-ext', 'subjectAltName').decode().splitlines()
    require(len(names) == 2 and names[1].strip() == 'DNS:' + HOST, '证书包含其他域名，未修改')
    return True


def serving_certificate():
    leaf = run('openssl', 'x509', '-in', str(LIVE / 'fullchain.pem'), '-outform', 'DER')
    require(leaf, '无法读取本地叶证书')
    context = ssl.create_default_context(cafile=str(CA))
    try:
        with socket.create_connection((LOOPBACK, 443), timeout=5) as conn:
            with context.wrap_socket(conn, server_hostname=HOST) as tls:
                return tls.getpeercert(binary_form=True) == leaf
    except OSError:
        return False


def renewal_due():
    dates = run('openssl', 'x509', '-in', str(LIVE / 'fullchain.pem'), '-noout', '-dates').decode()
    fields = dict(line.split('=', 1) for line in dates.splitlines())
    require('notBefore' in fields and 'notAfter' in fields, '证书有效期不可用')
    start, end = (ssl.cert_time_to_seconds(fields[key]) for key in ('notBefore', 'notAfter'))
    require(end > start, '证书有效期异常')
    return end - time.time() <= min(14 * 86400, (end - start) / 3)


def account(renew=False):
    accounts = [p.name for p in (LE / 'accounts' / SERVER).glob('*')
                if re.fullmatch('[a-f0-9]{32}', p.name) and (p / 'regr.json').is_file()]
    if renew:
        config = (LE / 'renewal' / (HOST + '.conf')).read_text()
        ids = re.findall(r'(?m)^account\s*=\s*([a-f0-9]{32})\s*$', config)
        require(len(ids) == 1 and ids[0] in accounts and
                re.search(r'(?m)^server\s*=\s*https://' + re.escape(SERVER) + r'\s*$', config),
                '找不到原证书对应的现有账户，未重签')
        return ids[0]
    require(len(accounts) == 1, '未发现指定 ACME 服务下唯一的现有账户，未注册新账户')
    return accounts[0]


def issue(acct, renew):
    run('certbot', 'certonly', '--non-interactive', '--webroot', '-w', str(WEB),
        '--server', 'https://' + SERVER, '--account', acct, '--no-directory-hooks',
        '--cert-name', HOST, '-d', HOST,
        '--force-renewal' if renew else '--keep-until-expiring', timeout=240)
    require(cert_exists() and not renewal_due(), '未找到有效的新证书')


def current(path):
    if not os.path.lexists(path):
        return None
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == 0 and
            stat.S_IMODE(info.st_mode) == (0o755 if path == HOOK else 0o644),
            '文件类型、所有者或权限异常 ' + str(path))
    data = path.read_bytes()
    header, _, body = data.partition(b'\n')
    owned = data == RELOAD if path == HOOK else header == MARK + hashlib.sha256(body).hexdigest().encode()
    require(owned, '已有非本安装器配置或人工修改，未覆盖 ' + str(path))
    return data


def replace(path, before, after):
    require(current(path) == before, '文件有并发改动 ' + str(path))
    if before == after:
        return
    if after is None:
        path.unlink()
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.dn-', delete=False) as out:
        temp = Path(out.name)
        try:
            out.write(after)
            out.flush()
            os.fsync(out.fileno())
            temp.chmod(0o755 if path == HOOK else 0o644)
            out.close()
            if before is None:
                os.link(temp, path)  # Never overwrite a concurrently created file.
            else:
                require(current(path) == before, '文件有并发改动 ' + str(path))
                os.replace(temp, path)
        finally:
            if temp.exists():
                temp.unlink()


def reload_site(content):
    check_nginx(content)
    run('systemctl', 'reload', 'nginx')


def backup(before, candidates):
    trusted_dir(BACKUPS)
    folder = Path(tempfile.mkdtemp(prefix='dn-web-', dir=BACKUPS))
    for path, data in before.items():
        if data is not None:
            (folder / path.name).write_bytes(data)
    (folder / 'manifest.json').write_text(json.dumps({
        'alias': HOST, 'hashes': [hashlib.sha256(x).hexdigest() for x in candidates],
    }))
    shutil.copyfile(Path(__file__), folder / 'rollback.py')
    print('回滚命令 sudo python3 -I ' + str(folder / 'rollback.py') + ' --rollback --apply', flush=True)
    return folder


def rollback(folder, restore_alias=False):
    trusted_dir(folder)
    manifest = json.loads((folder / 'manifest.json').read_text())
    if restore_alias:
        configure_alias(manifest['alias'])
    require(manifest.get('alias') == HOST, '备份域名不匹配')
    hashes = manifest['hashes']
    errors = []
    for path in (SITE, HOOK):
        try:
            saved = folder / path.name
            prev = saved.read_bytes() if saved.exists() else None
            now = current(path)
            require(now == prev or (now is not None and hashlib.sha256(now).hexdigest() in hashes),
                    '配置已更改 ' + str(path))
            replace(path, now, prev)
            if path == SITE:
                reload_site(prev)
        except (OSError, RuntimeError) as exc:
            errors.append(str(exc))
    require(not errors, '回滚未完成，请核查 ' + str(folder) + '，' + '，'.join(errors))
    print('DN_WEB_ROLLBACK 已恢复站点和续期钩子，保留证书、账户和验证目录', flush=True)
    if not (folder / SITE.name).exists():
        print('若不再使用请停用对应域名解析', flush=True)


def install():
    for template in ('nginx-http.conf.template', 'nginx-site.conf.template'):
        info = (BASE / template).lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                '模板必须是仅 root 可写的普通文件 ' + template)
    for name in ('nginx', 'systemctl', 'curl', 'certbot', 'openssl'):
        require(shutil.which(name), '缺少依赖 ' + name)
    require(CA.is_file(), '缺少系统 CA')
    trusted_dir(SITE.parent)
    trusted_dir(LE)
    run('systemctl', 'is-active', '--quiet', 'nginx')
    before = {path: current(path) for path in (SITE, HOOK)}
    check_nginx(before[SITE])
    dns()
    home = old_site()
    version = website(ORIGIN)
    if before[SITE] is None or EXPECTED is not None:
        require(EXPECTED == version, '首次安装需指定主站当前构建版本，或所指定版本不匹配')
    resolv = RESOLV.read_text()
    http, final = (render('nginx-' + name + '.conf', resolv) for name in ('http', 'site'))
    existing = cert_exists()
    renew = existing and renewal_due()
    if not existing or renew:
        acct = account(renew)
    ensure_dir(HOOK.parent)
    ensure_dir(WEB)
    site = before[SITE]
    folder = None
    if not existing or site != final or before[HOOK] != RELOAD:
        folder = backup(before, (http, final, RELOAD))
    try:
        # Keep an active HTTPS site serving while renewing its certificate.
        if not existing or (renew and site is None):
            replace(SITE, site, http)
            reload_site(http)
            site = http
        if not existing or renew:
            acme_test()
            print('正在申请仅用于 ' + HOST + ' 的证书', flush=True)
            issue(acct, renew)
        replace(HOOK, before[HOOK], RELOAD)
        replace(SITE, site, final)
        if site != final or not serving_certificate():
            reload_site(final)
        acme_test()
        require(retry(lambda: website(HOST)) == version == website(ORIGIN), '新旧网站版本不一致')
        require(old_site() == home, '原管理站首页内容改变')
        retry(lambda: require(serving_certificate(), '本机 HTTPS 证书未更新或验证失败'))
        print('DN_WEB_OK https://' + HOST + '/ 版本 ' + version + '，原管理站首页不变，未登录检查均为 401',
              flush=True)
    except BaseException:
        if folder:
            for sig in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
                signal.signal(sig, signal.SIG_IGN)
            rollback(folder)
        raise


def apply(restore):
    import fcntl
    require(os.geteuid() == 0, '请使用 sudo 执行')
    os.environ['PATH'] = '/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin'
    os.umask(0o022)
    trusted_dir(BASE)
    require(stat.S_IMODE(BASE.stat().st_mode) == 0o700, '请使用 root 私有安装目录')

    def interrupt(*unused):
        raise KeyboardInterrupt
    for sig in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, interrupt)
    with open('/run/dn-web.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if restore:
            require(BASE.parent == BACKUPS and BASE.name.startswith('dn-web-'), '请从指定备份目录回滚')
            rollback(BASE, restore_alias=True)
        else:
            install()


def main(argv=None):
    parser = argparse.ArgumentParser(description='默认仅向标准输出渲染 HTTPS 站点配置', allow_abbrev=False)
    parser.add_argument('--alias', help='独立网页域名')
    parser.add_argument('--origin', help='主站域名')
    parser.add_argument('--admin', help='已有管理站及小程序网关域名')
    parser.add_argument('--cdn', help='签名图片源域名')
    parser.add_argument('--resolver', action='append', type=ipaddress.IPv4Address,
                        help='预览使用的 IPv4 DNS，可重复。默认读取系统配置')
    parser.add_argument('--ip', help='独立网页唯一的 IPv4 地址')
    parser.add_argument('--acme-host', help='现有 Certbot 账户的 ACME 服务域名，目录为 /directory')
    parser.add_argument('--expected-version', help='预期的主站构建标识，首次安装必填')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--render', action='store_true', help='仅预览配置（默认）')
    mode.add_argument('--apply', action='store_true', help='允许以 root 身份安装或回滚')
    parser.add_argument('--rollback', action='store_true', help='仅适用于备份中的脚本，需同时指定 --apply')
    args = parser.parse_args(argv)
    if args.rollback:
        if not args.apply or any(v is not None for k, v in vars(args).items()
                                 if k not in ('rollback', 'apply', 'render')):
            parser.error('回滚仅接受 --rollback --apply')
        return apply(True)
    if not any(vars(args).values()):
        return parser.print_help()
    if not all((args.alias, args.admin, args.origin, args.cdn)):
        parser.error('需要 --alias、--admin、--origin 和 --cdn')
    configure(args)
    if args.apply:
        if not IP or not SERVER or args.resolver:
            parser.error('安装需要 --ip 和 --acme-host，且仅使用系统 DNS')
        return apply(False)
    resolv = ('\n'.join('nameserver ' + str(ip) for ip in args.resolver)
              if args.resolver else RESOLV.read_text())
    sys.stdout.write(render('nginx-site.conf', resolv).decode())


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyboardInterrupt) as exc:
        sys.exit('STOP ' + (str(exc) or '操作中断'))
