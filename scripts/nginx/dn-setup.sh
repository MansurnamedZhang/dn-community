#!/usr/bin/env bash
# Preview by default. Only --apply changes the active nginx configuration.
set -eu
exec python3 -I - "$@" <<'DN_GATEWAY_PY'
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import tempfile
import textwrap
import time

ROOT = Path("/etc/nginx")
BACKUPS = Path("/var/backups")
PREFIX = "/dn-community/api/"
AVATARS = "proxy_set_header X-DN-Avatars $http_x_dn_avatars;"
CLIENT = "proxy_set_header X-DN-Client $http_x_dn_client;"
TEMPLATE = r"""# DN community. Only the API namespace belongs to this gateway.
location ^~ /dn-community/api/ {
    if ($uri !~ "^/dn-community/api/(?:state|changes|live|login|action|logout|images/[a-f0-9]{48})$") { return 404; }
    if ($request_method !~ ^(GET|HEAD|POST)$) { return 405; }
    if ($host != @@GATEWAY@@) { return 403; }
    if ($scheme != https) { return 403; }

    # Signed image URLs must not enter the access log. No site cookies are forwarded.
    access_log off;
    client_max_body_size 8m;
    proxy_cache off;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_intercept_errors off;
    # The installer uses the system IPv4 resolvers. Resolve at request time only.
    resolver @@RESOLVERS@@ ipv6=off valid=120s;
    resolver_timeout 4s;
    set $dn_host @@UPSTREAM@@;
    proxy_next_upstream error timeout;
    proxy_next_upstream_tries 4;
    proxy_next_upstream_timeout 8s;
    proxy_redirect off;
    proxy_http_version 1.1;
    proxy_connect_timeout 4s;
    proxy_send_timeout 30s;
    proxy_read_timeout 75s;

    # The Worker itself checks the exact WeChat app and authenticates each session.
    set $dn_origin $http_origin;
    set $dn_frame "$http_origin|$http_referer";
    if ($dn_frame ~ "^https://@@GATEWAY_RE@@[|]https://servicewechat[.]com/wx[a-f0-9]{16}/(?:devtools|[0-9]+)/page-frame[.]html$") {
        set $dn_origin "https://@@UPSTREAM@@";
    }
    set $dn_upgrade "";
    set $dn_conn "";
    if ($http_upgrade ~* ^websocket$) {
        set $dn_upgrade websocket;
        set $dn_conn upgrade;
    }
    set $dn_ref "";
    if ($http_referer ~ "^https://servicewechat[.]com/wx[a-f0-9]{16}/(?:devtools|[0-9]+)/page-frame[.]html$") {
        set $dn_ref $http_referer;
    }
    set $dn_method "$request_method|$dn_ref";
    if ($dn_method = "POST|") { return 403; }
    set $dn_auth "$http_x_dn_client|$dn_ref|$http_authorization";
    set $dn_bearer "";
    if ($dn_auth ~ "^weixin[|]https://servicewechat[.]com/[^|]+[|]Bearer [a-f0-9]{64}$") {
        set $dn_bearer $http_authorization;
    }
    proxy_pass_request_headers off;
    proxy_set_header Host @@UPSTREAM@@;
    proxy_set_header Content-Type $http_content_type;
    proxy_set_header Authorization $dn_bearer;
    proxy_set_header X-DN-Client $http_x_dn_client;
    proxy_set_header X-DN-Avatars $http_x_dn_avatars;
    proxy_set_header X-DN-Since $http_x_dn_since;
    proxy_set_header Origin $dn_origin;
    proxy_set_header Referer $dn_ref;
    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;
    proxy_set_header Upgrade $dn_upgrade;
    proxy_set_header Connection $dn_conn;
    proxy_set_header Sec-WebSocket-Key $http_sec_websocket_key;
    proxy_set_header Sec-WebSocket-Version $http_sec_websocket_version;
    proxy_hide_header Set-Cookie;
    proxy_ssl_server_name on;
    proxy_ssl_name @@UPSTREAM@@;
    proxy_ssl_verify on;
    proxy_ssl_verify_depth 4;
    proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
    rewrite ^/dn-community(/api/.*)$ $1 break;
    proxy_pass https://$dn_host;
}"""


def require(ok, message):
    if not ok:
        raise SystemExit("STOP: " + message)


def domain(value):
    name = value.lower()
    labels = name.split(".")
    if (len(name) > 253 or len(labels) < 2 or labels[-1].isdigit()
            or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", s) for s in labels)):
        raise argparse.ArgumentTypeError("use a DNS hostname without scheme, port or path")
    return name


def render(gateway, upstream):
    require(gateway != upstream, "gateway and upstream must differ")
    dns = Path("/etc/resolv.conf").read_text()
    servers = re.findall(r"(?m)^[ \t]*nameserver[ \t]+([0-9.]+)(?:\s|$)", dns)
    addresses = list(dict.fromkeys(str(ipaddress.IPv4Address(ip)) for ip in servers))
    require(addresses, "no system IPv4 resolver")
    return (TEMPLATE.replace("@@GATEWAY@@", gateway)
            .replace("@@GATEWAY_RE@@", gateway.replace(".", "[.]"))
            .replace("@@UPSTREAM@@", upstream)
            .replace("@@RESOLVERS@@", " ".join(addresses[:3])))


# Ignore comments and quoted regexes while matching braces in simple site files.
TOKENS = re.compile(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|\\.|[{}]''')


def block_end(text, start):
    depth = 1
    for token in TOKENS.finditer(text, start):
        if token[0] == "{":
            depth += 1
        elif token[0] == "}":
            depth -= 1
            if not depth:
                return token.end()
    raise SystemExit("STOP: cannot locate the end of a configuration block")


def select_site(dump, gateway):
    matches = []
    files = re.findall(r"(?m)^# configuration file (/[^:\n]+):$", dump)
    for path in {Path(f).resolve() for f in files}:
        if ROOT.resolve() not in path.parents or not path.is_file():
            continue
        data = path.read_bytes()
        if gateway.encode() not in data:
            continue
        text = data.decode()
        for match in re.finditer(r"(?m)^[ \t]*server[ \t]*\{[ \t]*(?:#[^\n]*)?$", text):
            pos = match.end()
            body = text[pos:block_end(text, pos)]
            # A second server_name may follow a semicolon on the same line.
            clean = TOKENS.sub(lambda m: m[0] if m[0] in "{}" else " " if m[0][0] == "#" else "_", body)
            names = re.findall(r"\bserver_name\s+([^;{}]+);", clean)
            if not any(gateway in name.split() for name in names):
                continue
            listens = re.findall(r"\blisten\s+(?:[^\s;]*:)?443\s+([^;{}]+);", clean)
            if not any("ssl" in args.split() for args in listens):
                continue
            require(len(names) == 1 and names[0].split() == [gateway], "shared server_name")
            require(not re.search(r"(?im)^\s*location\s+~\*?\s+.*(?:api|community)", body),
                    "inspect existing regex routes before installing")
            matches.append((path, text, pos, body))
    require(len(matches) == 1, "expected one dedicated HTTPS server on port 443")
    return matches[0]


def rules(block):
    # Keep any existing operator-specific IPv4 resolvers verbatim.
    result = []
    for raw in block.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if re.fullmatch(r"resolver (?:[0-9.]+ ){1,3}ipv6=off valid=120s;", line):
            line = "resolver"
        result.append(line)
    return result


def plan(text, pos, body, dump, block):
    routes = list(re.finditer(r"(?m)^[ \t]*location \^~ /dn-community/api/ \{", body))
    require(len(routes) <= 1, "ambiguous gateway locations")
    other = dump
    if routes:
        route = routes[0]
        current = body[route.start():block_end(body, route.end())]
        require(dump.count(current) == 1, "cannot isolate the gateway in the active config")
        other = dump.replace(current, "", 1)
    # A more specific route can shadow just one endpoint, even after an upgrade.
    other = re.sub(r"(?m)^[ \t]*#[^\n]*", "", other)
    require(not re.search(r"/dn-community(?:/|\b)", other), "existing community route, review manually")
    if not routes:
        return "install", text[:pos] + "\n" + textwrap.indent(block, "    ") + "\n" + text[pos:]
    expected = rules(block)
    if rules(current) == expected:
        return "unchanged", text
    expected.remove(AVATARS)
    require(rules(current) == expected, "custom or mismatched gateway, review manually")
    # Upgrade the legacy allowlist by one line. Preserve all other site bytes.
    client = re.search(r"(?m)^([ \t]*)" + re.escape(CLIENT) + r"[ \t]*(\r?\n)", current)
    require(client, "missing client header")
    at = pos + route.start() + client.end()
    return "upgrade", text[:at] + client[1] + AVATARS + client[2] + text[at:]


def run(*args):
    result = subprocess.run(args, capture_output=True, timeout=35)
    require(result.returncode == 0, "failed: " + args[0])
    return result.stdout


def fetch(host, path, local=True):
    resolve = ["--resolve", host + ":443:127.0.0.1"] if local else []
    reply = run("curl", "-q", "-sS", "--noproxy", "*", *resolve, "--connect-timeout", "7",
                "--max-time", "16", "--max-filesize", "2097152", "-w", "\n%{http_code}",
                "https://" + host + path)
    body, status = reply.rsplit(b"\n", 1)
    return int(status), body


def protected(reply):
    status, body = reply
    try:
        obj = json.loads(body)
    except ValueError:
        return False
    return status == 401 and isinstance(obj, dict) and set(obj) == {"error"}


def replace(path, content):
    info = path.stat()
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".dn-", delete=False) as temp:
        try:
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
            os.fchown(temp.fileno(), info.st_uid, info.st_gid)
            os.fchmod(temp.fileno(), info.st_mode & 0o777)
            os.replace(temp.name, path)
        finally:
            if os.path.exists(temp.name):
                os.unlink(temp.name)


def permissions(path):
    # Mode bits alone cannot reproduce extended or inherited access policies.
    require(not path.is_symlink()
            and "system.posix_acl_access" not in os.listxattr(path)
            and "system.posix_acl_default" not in os.listxattr(path.parent),
            "site uses a symlink or POSIX ACLs, review manually")
    info = path.stat()
    require(not info.st_mode & 0o7000, "unexpected special file mode")
    return info.st_uid, info.st_gid, info.st_mode


def backup(path, old, new, attrs):
    folder = Path(tempfile.mkdtemp(prefix="dn-gateway-", dir=BACKUPS))
    original = folder / "before.conf"
    shutil.copy2(path, original)
    os.chown(original, attrs[0], attrs[1])
    require(original.read_bytes() == old, "site changed during backup")
    restore = folder / "rollback.sh"
    restore.write_text(f"""#!/bin/sh
set -eu
cd {shlex.quote(str(folder))}
dest={shlex.quote(str(path))}
if ! cmp -s before.conf "$dest"; then
    test "$(sha256sum "$dest" | cut -d " " -f1)" = {hashlib.sha256(new).hexdigest()} ||
        {{ echo "Site has changed. Review before.conf manually."; exit 1; }}
    python3 -I - "$dest" <<'DN_CHECK'
import os, sys
path = sys.argv[1]
info = os.lstat(path)
if ((info.st_uid, info.st_gid, info.st_mode) != {attrs}
        or "system.posix_acl_access" in os.listxattr(path)
        or "system.posix_acl_default" in os.listxattr(os.path.dirname(path))):
    sys.exit("Site permissions changed. Review before.conf manually.")
DN_CHECK
    tmp=$(mktemp "$(dirname "$dest")/.dn-rollback-XXXXXXXX")
    cp -p before.conf "$tmp"
    mv -f "$tmp" "$dest"
fi
nginx -t
systemctl reload nginx
""")
    print("Rollback: sudo sh", restore, flush=True)


def reload_nginx():
    run("nginx", "-t")
    run("systemctl", "reload", "nginx")


def update(path, old, new, gateway, home):
    attrs = permissions(path)
    backup(path, old, new, attrs)
    require(path.read_bytes() == old and permissions(path) == attrs, "site changed, aborting")
    try:
        replace(path, new)
        reload_nginx()
        for _ in range(6):
            time.sleep(1)
            if protected(fetch(gateway, PREFIX + "state")):
                require(fetch(gateway, "/") == home, "original home page changed")
                return
        raise SystemExit("STOP: unexpected response from gateway")
    except BaseException:
        current = path.read_bytes()
        if current != old:
            require(current == new and permissions(path) == attrs,
                    "site changed externally, check backup manually")
            replace(path, old)
            reload_nginx()
            print("DN_GATEWAY_ROLLBACK")
        raise


def install(gateway, upstream, block):
    require(os.geteuid() == 0, "use sudo for --apply")
    require(all(shutil.which(cmd) for cmd in ("curl", "nginx", "systemctl")), "missing required tool")
    require(Path("/etc/ssl/certs/ca-certificates.crt").is_file(), "missing system CA bundle")
    os.umask(0o077)
    run("systemctl", "is-active", "--quiet", "nginx")
    dump = run("nginx", "-T").decode()
    path, text, pos, body = select_site(dump, gateway)
    mode, result = plan(text, pos, body, dump, block)
    home = fetch(gateway, "/")
    require(home[0] == 200, "gateway home must return 200")
    require(protected(fetch(upstream, "/api/state", local=False)), "upstream check failed")
    if mode == "install":
        for part in ("state", "changes", "login", "logout", "action", "live", "images/example"):
            prior = fetch(gateway, PREFIX + part)
            require(prior[0] == 404 or prior == home, "existing content at " + PREFIX + part)
    if mode == "unchanged":
        require(protected(fetch(gateway, PREFIX + "state")), "gateway check failed")
    else:
        update(path, text.encode(), result.encode(), gateway, home)
    print("DN_GATEWAY_OK", mode)


def interrupted(*unused):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description="Render or install the DN community gateway")
    parser.add_argument("--gateway", required=True, type=domain)
    parser.add_argument("--upstream", required=True, type=domain)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--render", action="store_true", help="print the location only (default)")
    mode.add_argument("--apply", action="store_true", help="back up, install and test the gateway")
    args = parser.parse_args()
    block = render(args.gateway, args.upstream)
    if args.apply:
        signal.signal(signal.SIGHUP, interrupted)
        signal.signal(signal.SIGTERM, interrupted)
        install(args.gateway, args.upstream, block)
    else:
        print(block)


if __name__ == "__main__":
    main()
DN_GATEWAY_PY
