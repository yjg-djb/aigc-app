"""Exercise the reviewed nginx fragments against owned, synthetic loopback services.

This is an opt-in integration verifier, not a deployment command or a replacement
for target Linux/nginx acceptance. It requires an existing nginx executable and
the existing cryptography package. The output directory must not exist.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import threading
import time

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


ROOT = Path(__file__).resolve().parents[2]
HOST = "staging.fcztcx.com"
QUERY_SECRET = "SYNTHETIC_QUERY_ONLY_7c8ec212"
AUTH_SECRET = "SYNTHETIC_AUTH_ONLY_ae4d6742"
COOKIE_SECRET = "SYNTHETIC_COOKIE_ONLY_6324f821"
BODY_SECRET = "SYNTHETIC_BODY_ONLY_94ab2681"
SECRETS = (QUERY_SECRET, AUTH_SECRET, COOKIE_SECRET, BODY_SECRET)
HIDDEN = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def quoted_path(path: Path) -> str:
    value = path.resolve().as_posix()
    if any(char in value for char in ('"', "\n", "\r", "$", "\x00")):
        raise ValueError("Unsupported nginx configuration path")
    return '"' + value + '"'


def create_ca(common_name: str):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5))
            .not_valid_after(now + timedelta(hours=12))
            .add_extension(x509.BasicConstraints(ca=True, path_length=1), True)
            .add_extension(x509.KeyUsage(False, False, False, False, False,
                                         True, True, False, False), True)
            .sign(key, hashes.SHA256()))
    return key, cert


def server_certificate(directory: Path, label: str, hostname: str, ca_key, ca_cert,
                       private_files: list[Path]):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder()
            .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, hostname)]))
            .issuer_name(ca_cert.subject).public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5))
            .not_valid_after(now + timedelta(hours=12))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(hostname)]), False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
            .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), False)
            .sign(ca_key, hashes.SHA256()))
    cert_path, key_path = directory / (label + ".pem"), directory / (label + ".key")
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    private_files.append(key_path)
    descriptor = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(key.private_bytes(serialization.Encoding.PEM,
                                      serialization.PrivateFormat.PKCS8,
                                      serialization.NoEncryption()))
    return cert_path, key_path


def backend_handler(label: str, records: list[dict], lock: threading.Lock):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_args):
            # Synthetic credential values stay in memory, never in handler logs.
            pass

        def do_GET(self):
            self.handle_request()

        def do_POST(self):
            self.handle_request()

        def handle_request(self):
            self.connection.settimeout(5)
            body = bytearray()
            if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
                while True:
                    line = self.rfile.readline(128)
                    size = int(line.split(b";", 1)[0].strip(), 16)
                    if size == 0:
                        if self.rfile.readline(8192) != b"\r\n":
                            raise ValueError("Unexpected synthetic request trailer")
                        break
                    if size < 0 or len(body) + size > 1048576:
                        raise ValueError("Synthetic request body too large")
                    body.extend(self.rfile.read(size))
                    if self.rfile.read(2) != b"\r\n":
                        raise ValueError("Malformed chunk")
            else:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 <= length <= 1048576:
                    raise ValueError("Synthetic request body too large")
                body.extend(self.rfile.read(length))
            with lock:
                records.append({"backend": label, "method": self.command,
                                "path": self.path, "host": self.headers.get("Host"),
                                "sni": getattr(self.connection, "ido_sni", None),
                                "authorization": self.headers.get("Authorization"),
                                "cookie": self.headers.get("Cookie"), "body": bytes(body)})
            status = 500 if "/upstream-500" in self.path else 200
            payload = b"SYNTHETIC_UPSTREAM_500" if status == 500 else b"CANDIDATE_SYNTHETIC_OK"
            self.send_response(status)
            if "/x-accel" in self.path:
                self.send_header("X-Accel-Redirect", "/auth/x-accel-escape")
                self.send_header("X-Accel-Buffering", "yes")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(payload)
            self.close_connection = True

    return Handler


def request(port: int, path: str, method="GET", body=None, headers=None, chunked=False):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=6)
    try:
        connection.request(method, path, body=body,
                           headers={"Host": HOST, **(headers or {})}, encode_chunked=chunked)
        response = connection.getresponse()
        data = response.read(1048577)
        if len(data) > 1048576:
            raise ValueError("Unexpected response size")
        return response.status, data, dict(response.getheaders())
    finally:
        connection.close()


def listening(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
            return True
    except OSError:
        return False


def run(nginx: Path, output: Path) -> int:
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    report = {"format": "ido-nginx-synthetic-integration-v1", "startedAt": datetime.now(timezone.utc).isoformat(),
              "platform": sys.platform, "nginx": str(nginx), "nginxSha256": hashlib.sha256(nginx.read_bytes()).hexdigest(),
              "scope": "actual-local-nginx-fragments-synthetic-loopback-upstream-tls",
              "targetLinuxVerified": False, "publicTlsVerified": False,
              "realEdgeRuntimeVerified": False, "deploymentExecuted": False,
              "errorLogRequestContextRedacted": False,
              "limitations": ["Frontend HTTP is loopback only; public HTTPS is not tested.",
                              "Backends and credentials are synthetic; this does not exercise the actual edge runtime.",
                              "Windows URI normalization is not proof of target Linux behavior.",
                              "Frontend port reservations are released before nginx -t; a local port allocation race fails verification rather than changing ports silently.",
                              "The reserved literal root guard does not classify every encoded prefix that normalizes outside the candidate location.",
                              "nginx error logs can contain request context, including synthetic query values."],
              "assertions": []}
    private_files, services, reserves, ports = [], [], [], []
    process, process_log = None, None
    records, lock = [], threading.Lock()

    def check(name, condition, **details):
        report["assertions"].append({"name": name, "passed": bool(condition), **details})
        print(json.dumps(report["assertions"][-1], ensure_ascii=True), flush=True)

    try:
        certs, logs = output / "certs", output / "logs"
        certs.mkdir(mode=0o700)
        logs.mkdir(mode=0o700)
        ca_key, ca_cert = create_ca("IDO synthetic trusted CA")
        other_key, other_ca = create_ca("IDO synthetic untrusted CA")
        ca_path = certs / "authority.pem"
        ca_path.write_bytes(ca_cert.public_bytes(serialization.Encoding.PEM))
        backend_ports = {}
        for label, hostname, issuer_key, issuer in (
                ("valid", HOST, ca_key, ca_cert),
                ("wrong-name", "wrong.synthetic.invalid", ca_key, ca_cert),
                ("wrong-ca", HOST, other_key, other_ca)):
            cert_path, key_path = server_certificate(certs, label, hostname, issuer_key, issuer, private_files)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.minimum_version = ssl.TLSVersion.TLSv1_2
            context.load_cert_chain(cert_path, key_path)
            context.set_servername_callback(lambda connection, name, _context: setattr(connection, "ido_sni", name))
            server = ThreadingHTTPServer(("127.0.0.1", 0), backend_handler(label, records, lock))
            server.daemon_threads = True
            try:
                server.socket = context.wrap_socket(server.socket, server_side=True)
            except Exception:
                server.server_close()
                raise
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
            services.append((server, thread))
            thread.start()
            backend_ports[label] = server.server_address[1]
            ports.append(server.server_address[1])

        fragments = {}
        for kind in ("http", "server", "locations"):
            path = ROOT / "ops/mobile-candidate" / ("nginx-candidate." + kind + ".conf.example")
            raw = path.read_bytes()
            if len(raw) > 65536:
                raise ValueError("Fragment exceeds verification input limit")
            fragments[kind] = raw.decode("utf-8")
            report.setdefault("fragmentSha256", {})[path.name] = hashlib.sha256(raw).hexdigest()
        server_blocks, frontend_ports = [], {}
        for label, backend_port in backend_ports.items():
            reservation = socket.socket()
            reservation.bind(("127.0.0.1", 0))
            reserves.append(reservation)
            port = reservation.getsockname()[1]
            frontend_ports[label] = port
            ports.append(port)
            replacements = {
                "/var/log/nginx/ido-mobile-candidate.access.log": quoted_path(logs / "candidate.log"),
                "/etc/nginx/ido-mobile-candidate/authority.pem": quoted_path(ca_path),
                "https://127.0.0.1:18443": "https://127.0.0.1:" + str(backend_port),
            }
            fixture = fragments["server"] + "\n" + fragments["locations"]
            for old, new in replacements.items():
                if old not in fixture:
                    raise ValueError("Expected fragment replacement not found: " + old)
                fixture = fixture.replace(old, new)
            server_blocks.append("""server {
listen 127.0.0.1:%d;
server_name staging.fcztcx.com;
access_log %s combined if=$ido_candidate_legacy_access;
error_page 400 500 502 503 504 /legacy-error;
location = /legacy-error { return 418 'LEGACY_ERROR'; }
location = /force-parent-error { return 502; }
location /auth/ { return 200 'LEGACY_AUTH'; }
location = /app-api { return 308 /app-api/; }
location /app-api/ { return 200 'LEGACY_API'; }
location / { return 200 'LEGACY_WEB'; }
%s
}
""" % (port, quoted_path(logs / "legacy.log"), fixture))
        config = """daemon off;
master_process off;
worker_processes 1;
pid %s;
error_log %s warn;
events { worker_connections 128; }
http {
client_body_temp_path %s;
proxy_temp_path %s;
fastcgi_temp_path %s;
uwsgi_temp_path %s;
scgi_temp_path %s;
%s
%s
}
""" % (quoted_path(output / "nginx.pid"), quoted_path(logs / "error.log"),
       *(quoted_path(output / name) for name in ("client-temp", "proxy-temp", "fastcgi-temp", "uwsgi-temp", "scgi-temp")),
       fragments["http"], "\n".join(server_blocks))
        config_path = output / "nginx.conf"
        config_path.write_text(config, encoding="utf-8", newline="\n")
        args = [str(nginx), "-p", output.as_posix() + "/", "-c", str(config_path)]
        version = subprocess.run([str(nginx), "-v"], stdin=subprocess.DEVNULL, capture_output=True,
                                 timeout=10, creationflags=HIDDEN, cwd=output)
        report["nginxVersion"] = (version.stdout + version.stderr).decode("utf-8", errors="replace").strip()
        # Windows nginx -t checks the listening sockets as well as the syntax.
        # There is an unavoidable allocation race; a collision must fail visibly.
        for reservation in reserves:
            reservation.close()
        reserves.clear()
        syntax = subprocess.run(args + ["-t"], stdin=subprocess.DEVNULL, capture_output=True,
                                timeout=10, creationflags=HIDDEN, cwd=output)
        (output / "nginx-test.log").write_bytes(syntax.stdout + syntax.stderr)
        check("actual-nginx-config-test", syntax.returncode == 0, returnCode=syntax.returncode)
        if syntax.returncode != 0:
            raise RuntimeError("Actual nginx -t failed; no nginx service started")
        process_log = (output / "nginx-process.log").open("wb")
        process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=process_log, stderr=subprocess.STDOUT,
                                   creationflags=HIDDEN, cwd=output)
        report["ownedNginxPid"] = process.pid
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError("Owned nginx exited before becoming ready")
            if all(listening(port) for port in frontend_ports.values()):
                break
            time.sleep(0.05)
        check("all-owned-loopback-frontends-ready", all(listening(port) for port in frontend_ports.values()))
        port = frontend_ports["valid"]

        def response_check(name, target, expected_status, expected_body=None, **kwargs):
            status, body, headers = request(port, target, **kwargs)
            check(name, status == expected_status and (expected_body is None or body == expected_body),
                  observedStatus=status, bodyMatched=expected_body is None or body == expected_body)
            return status, body, headers

        raw = "/mobile-candidate/app-api/api/probe?code=" + QUERY_SECRET + "&state=%2F..%2F%3B&plus=a+b&next=https://synthetic.invalid/a;b"
        response_check("original-uri-and-query-response", raw, 200, b"CANDIDATE_SYNTHETIC_OK")
        with lock:
            receipt = dict(records[-1])
        check("original-uri-and-query-preserved", receipt["path"] == raw)
        check("fixed-host-and-upstream-sni", receipt["host"] == HOST and receipt["sni"] == HOST)
        headers = {"Authorization": "Bearer " + AUTH_SECRET, "Cookie": "session=" + COOKIE_SECRET,
                   "Content-Type": "application/x-www-form-urlencoded"}
        body = ("payload=" + BODY_SECRET).encode("ascii")
        response_check("post-accepted", "/mobile-candidate/auth/resources/post", 200,
                       b"CANDIDATE_SYNTHETIC_OK", method="POST", body=body, headers=headers)
        with lock:
            receipt = dict(records[-1])
        check("post-body-auth-cookie-preserved", receipt["method"] == "POST" and receipt["body"] == body
              and receipt["authorization"] == headers["Authorization"] and receipt["cookie"] == headers["Cookie"])
        response_check("chunked-post-accepted", "/mobile-candidate/auth/resources/chunked", 200,
                       b"CANDIDATE_SYNTHETIC_OK", method="POST", body=iter([body[:8], body[8:]]),
                       headers=headers, chunked=True)
        with lock:
            check("chunked-post-body-preserved", records[-1]["body"] == body)
        response_check("x-accel-redirect-does-not-enter-legacy-auth", "/mobile-candidate/app-api/api/x-accel",
                       200, b"CANDIDATE_SYNTHETIC_OK")
        response_check("upstream-error-preserved-without-legacy-interception", "/mobile-candidate/app-api/api/upstream-500",
                       500, b"SYNTHETIC_UPSTREAM_500")
        # Without '=...', error_page retains the original status and replaces body.
        response_check("parent-error-page-fixture-is-active", "/force-parent-error", 502, b"LEGACY_ERROR")
        for label in ("wrong-name", "wrong-ca"):
            status, data, _headers = request(frontend_ports[label], "/mobile-candidate/app-api/api/tls-failure?code=" + QUERY_SECRET)
            check("tls-" + label + "-fails-closed-without-legacy-error-page", status == 503
                  and data == b'{"error":"CANDIDATE_UNAVAILABLE"}', observedStatus=status)
            with lock:
                check("tls-" + label + "-sends-no-http-request", not any(row["backend"] == label for row in records))
        for target, expected in (("/auth/preserved", b"LEGACY_AUTH"), ("/app-api/preserved", b"LEGACY_API"),
                                 ("/", b"LEGACY_WEB"), ("/mobile-candidate-extra/preserved", b"LEGACY_WEB")):
            response_check("legacy-route-preserved:" + target, target, 200, expected)
        response_check("legacy-app-api-redirect-preserved", "/app-api", 308)
        response_check("candidate-string-in-legacy-query-does-not-change-routing",
                       "/old?next=/mobile-candidate/../auth/", 200, b"LEGACY_WEB")
        response_check("dots-within-a-segment-are-preserved",
                       "/mobile-candidate/app-api/api/x..y", 200, b"CANDIDATE_SYNTHETIC_OK")
        response_check("bare-candidate-prefix-remains-404", "/mobile-candidate", 404)
        invalid_paths = (
            "/mobile-candidate/../auth/escaped",
            "/mobile-candidate/app-api/./api/probe",
            "/mobile-candidate/app-api/api/../probe",
            "/mobile-candidate//app-api/api/probe",
            "/mobile-candidate/app-api%2fapi/probe",
            "/mobile-candidate%2f..%2fauth/escaped",
            "/%6dobile-candidate/app-api/api/probe",
            "/mobile-candidate\\..\\auth\\escaped",
            "/mobile-candidate/app-api/api/probe;ignored",
            "/mobile-candidate/%252e%252e/auth",
        )
        with lock:
            count_before = len(records)
        for target in invalid_paths:
            response_check("noncanonical-path-rejected:" + target, target + "?code=" + QUERY_SECRET,
                           400, b'{"error":"CANDIDATE_PATH_REJECTED"}')
        with lock:
            check("rejected-paths-never-reach-upstream", len(records) == count_before)
        # Non-buffered access logs are written at request completion.
        candidate_log = (logs / "candidate.log").read_text(encoding="utf-8")
        legacy_log = (logs / "legacy.log").read_text(encoding="utf-8")
        lines = [json.loads(line) for line in candidate_log.splitlines() if line]
        keys = {"time", "id", "status", "bytes", "seconds", "upstream_status", "upstream_seconds"}
        check("candidate-access-log-has-only-safe-fields", bool(lines) and all(set(line) == keys for line in lines),
              entryCount=len(lines))
        check("candidate-access-log-omits-synthetic-secrets", not any(value in candidate_log for value in SECRETS))
        check("legacy-access-log-does-not-duplicate-candidate-secrets", not any(value in legacy_log for value in SECRETS))
        check("legacy-access-log-still-records-legacy-requests", "GET /auth/preserved HTTP/1.1" in legacy_log)
        error_log = (logs / "error.log").read_text(encoding="utf-8", errors="replace")
        report["errorLogContainsSyntheticQuery"] = QUERY_SECRET in error_log
        report["upstreamRequestCount"] = len(records)
    except Exception as exc:
        # No request data or local synthetic private key is serialized here.
        check("integration-completed-without-infrastructure-error", False, errorType=type(exc).__name__)
        report["infrastructureError"] = str(exc) if not any(value in str(exc) for value in SECRETS) else type(exc).__name__
    finally:
        for reservation in reserves:
            reservation.close()
        cleanup_failures = []
        if process is not None and process.poll() is None:
            try:
                process.terminate()
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    process.kill()
                    process.wait(timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    cleanup_failures.append("owned-nginx-process")
            except OSError:
                if process.poll() is None:
                    cleanup_failures.append("owned-nginx-process")
        if process_log is not None:
            process_log.close()
        for server, thread in services:
            if thread.is_alive():
                server.shutdown()
            server.server_close()
            if thread.is_alive():
                thread.join(timeout=3)
            if thread.is_alive():
                cleanup_failures.append("synthetic-backend-thread")
        for private_file in private_files:
            try:
                private_file.unlink(missing_ok=True)
            except OSError:
                cleanup_failures.append(private_file.name)
        check("owned-process-stopped", process is None or process.poll() is not None)
        check("synthetic-private-key-files-removed", all(not path.exists() for path in private_files))
        check("owned-resources-cleaned-without-error", not cleanup_failures, failedResources=cleanup_failures)
        check("owned-loopback-listeners-closed", all(not listening(port) for port in ports))
        report["finishedAt"] = datetime.now(timezone.utc).isoformat()
        report["passed"] = bool(report["assertions"]) and all(row["passed"] for row in report["assertions"])
        (output / "result.json").write_text(json.dumps(report, ensure_ascii=True, indent=2) + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--nginx", required=True, type=Path, help="Absolute path to an already obtained nginx executable")
    parser.add_argument("--output", required=True, type=Path, help="New absolute evidence directory; parent must exist")
    args = parser.parse_args()
    if not args.nginx.is_absolute() or not args.nginx.is_file():
        parser.error("--nginx must identify an existing absolute executable path")
    if not args.output.is_absolute() or args.output.exists() or not args.output.parent.is_dir():
        parser.error("--output must be a new absolute directory with an existing parent")
    return run(args.nginx.resolve(), args.output.parent.resolve() / args.output.name)


if __name__ == "__main__":
    sys.exit(main())
