"""Run on Linux with python3 tests/nginx_gateway_tls.py, nginx and openssl."""

import http.client
import json
import os
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

GATEWAY = "gateway.example.invalid"
UPSTREAM = "community.example.invalid"
PREFIX = "/dn-community/api/"


class Echo(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep signed URLs out of the logs.

    def do_GET(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        payload = json.dumps({
            "method": self.command, "path": self.path, "body": body.decode(),
            "sni": self.connection.sni,
            "headers": {key.lower(): value for key, value in self.headers.items()},
        }).encode()
        self.send_response(200)
        self.send_header("Set-Cookie", "upstream=1")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_POST = do_GET


def configure(root, port, backend):
    block = subprocess.check_output([
        "bash", "scripts/nginx/dn-setup.sh", "--render",
        "--gateway", GATEWAY, "--upstream", UPSTREAM,
    ], text=True)
    for expected, local in [
        (f"set $dn_host {UPSTREAM};", f"set $dn_host 127.0.0.1:{backend};"),
        ("proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;",
         "proxy_ssl_trusted_certificate cert.pem;"),
    ]:
        if block.count(expected) != 1:
            raise ValueError(f"Expected exactly one {expected}")
        block = block.replace(expected, local)
    (root / "nginx.conf").write_text(f"""
        daemon off;
        master_process off;
        pid nginx.pid;
        error_log stderr;
        events {{}}
        http {{
            access_log off;
            client_body_temp_path body;
            proxy_temp_path proxy;
            fastcgi_temp_path fastcgi;
            scgi_temp_path scgi;
            uwsgi_temp_path uwsgi;
            server {{
                listen 127.0.0.1:{port} ssl;
                server_name {GATEWAY};
                ssl_certificate cert.pem;
                ssl_certificate_key key.pem;
                location /api/ {{ return 200 "original"; }}
                {block}
            }}
        }}
    """)


def check(port, cert):
    client_tls = ssl.create_default_context(cafile=cert)

    def request(path, headers=None, body=None, status=200):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.connect()
            conn.sock = client_tls.wrap_socket(conn.sock, server_hostname=GATEWAY)
            conn.request("POST" if body is not None else "GET", path, body,
                         {"Host": GATEWAY, **(headers or {})})
            response = conn.getresponse()
            data = response.read()
            assert response.status == status, (path.split("?")[0], response.status)
            assert response.getheader("Set-Cookie") is None
            if status != 200 or data == b"original":
                return data
            echo = json.loads(data)
            assert echo["sni"] == echo["headers"]["host"] == UPSTREAM
            assert "cookie" not in echo["headers"]
            return echo
        finally:
            conn.close()

    headers = {
        "X-DN-Client": "weixin", "X-DN-Avatars": "v2", "X-DN-Since": "42",
        "Referer": f"https://servicewechat.com/wx{secrets.token_hex(8)}/1/page-frame.html",
        "Authorization": "Bearer " + secrets.token_hex(32),
    }
    echo = request(PREFIX + "changes", {**headers, "Cookie": "client=1", "X-Unlisted": "drop"})
    assert "x-unlisted" not in echo["headers"]
    assert echo["path"] == "/api/changes"
    for key, value in headers.items():
        assert echo["headers"].get(key.lower()) == value, key
    headers["X-DN-Avatars"] = "future-version"
    assert request(PREFIX + "state", headers)["headers"]["x-dn-avatars"] == "future-version"
    del headers["X-DN-Avatars"]
    assert "x-dn-avatars" not in request(PREFIX + "state", headers)["headers"]
    image = f"images/{secrets.token_hex(24)}?sign={secrets.token_hex(32)}&size=2%2B3"
    assert request(PREFIX + image)["path"] == "/api/" + image
    assert request("/api/state") == b"original"
    request(PREFIX + "unknown", status=404)
    echo = request(PREFIX + "action", headers, '{"avatar":2}')
    assert (echo["method"], echo["body"]) == ("POST", '{"avatar":2}')
    del headers["Referer"]
    assert "authorization" not in request(PREFIX + "state", headers)["headers"]
    request(PREFIX + "action", headers, "{}", status=403)


def main():
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Echo) as backend:
        root = Path(tmp)
        subprocess.run([
            "openssl", "req", "-newkey", "rsa:2048", "-x509", "-nodes", "-days", "1",
            "-subj", f"/CN={UPSTREAM}", "-addext", f"subjectAltName=DNS:{UPSTREAM},DNS:{GATEWAY}",
            "-keyout", "key.pem", "-out", "cert.pem",
        ], cwd=root, check=True, stderr=subprocess.DEVNULL)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(root / "cert.pem", root / "key.pem")
        tls.set_servername_callback(lambda sock, name, ctx: setattr(sock, "sni", name))
        backend.socket = tls.wrap_socket(backend.socket, server_side=True)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
            configure(root, port, backend.server_port)
        threading.Thread(target=backend.serve_forever, daemon=True).start()
        with subprocess.Popen([os.getenv("NGINX_BIN", "nginx"), "-p", tmp + "/",
                               "-c", "nginx.conf", "-e", "stderr"]) as nginx:
            try:
                for _ in range(100):
                    if nginx.poll() is not None:
                        raise RuntimeError("nginx exited during startup")
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=1):
                            break
                    except ConnectionRefusedError:
                        time.sleep(0.05)
                check(port, root / "cert.pem")
            finally:
                nginx.terminate()
                backend.shutdown()
    print("Gateway TLS checks passed")


if __name__ == "__main__":
    main()
