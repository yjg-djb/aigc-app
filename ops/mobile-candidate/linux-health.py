"""Fixed loopback TLS probes; no credentials, redirects, ambient CA or proxy use."""
import hashlib
import http.client
import importlib.util
from pathlib import Path
import re
import socket
import ssl
import time

SPEC = importlib.util.spec_from_file_location("ido_health_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
HOST = "staging.fcztcx.com"
ORIGIN = "https://" + HOST
BODY_LIMIT = 65536
HEADER_LIMIT = 16384
WIRE_LIMIT = 131072
API_CONTRACT = "2026-09-05-b80"


class HealthError(Exception):
    """A structural or trust failure is fatal, not a startup retry."""


class Pending(Exception):
    """Only bounded startup connection failures / 502 / 503 are retryable."""


def require(value, code="HEALTH_RESPONSE_INVALID"):
    if not value:
        raise HealthError(code)


class BoundedReader:
    def __init__(self, stream, connection, deadline):
        self.stream, self.connection, self.deadline = stream, connection, deadline
        self.count = 0
        self.headers = True

    def before(self):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError()
        self.connection.settimeout(left)

    def after(self, value):
        self.count += len(value)
        require(self.count <= (HEADER_LIMIT if self.headers else WIRE_LIMIT), "HEALTH_WIRE_LIMIT")
        return value

    def readline(self, limit=-1):
        maximum = min(limit if limit >= 0 else 8193, 8193)
        value = bytearray()
        while len(value) < maximum:
            self.before()
            block = self.stream.read(1)
            if not block:
                break
            value.extend(block)
            if block == b"\n":
                break
        require(len(value) <= 8192, "HEALTH_HEADER_LINE_LIMIT")
        return self.after(bytes(value))

    def read(self, limit=-1):
        require(0 <= limit <= BODY_LIMIT + 1, "HEALTH_READ_LIMIT")
        value = bytearray()
        while len(value) < limit:
            self.before()
            block = self.stream.read(limit - len(value))
            if not block:
                break
            value.extend(block)
        return self.after(bytes(value))

    def close(self):
        self.stream.close()

    def flush(self):
        self.stream.flush()


class ResponseSocket:
    def __init__(self, connection, deadline):
        # Unbuffered reads return after one receive. A buffered read/readline can
        # keep receiving a slow trickle without returning to our total deadline.
        self.reader = BoundedReader(connection.makefile("rb", buffering=0), connection, deadline)

    def makefile(self, mode):
        require(mode == "rb")
        return self.reader


class EdgeHealth:
    def __init__(self, execution_id, tls_material):
        RUNTIME.identifier(execution_id)
        self.id = execution_id
        self.context = tls_material.client_context()
        self.leaf = RUNTIME.digest(tls_material.report["leafSha256"])
        self.issuer = ORIGIN + "/mobile-candidate/auth/realms/ido-candidate-" + execution_id
        self.paths = {"edge": "/", "identity": self.issuer[len(ORIGIN):] + "/.well-known/openid-configuration",
            "health": "/mobile-candidate/app-api/api/health", "readiness": "/mobile-candidate/app-api/api/health/ready"}
        template = RUNTIME.render_template(execution_id, tls_material.report["authoritySha256"])
        self.release = template["compose"]["services"]["api"]["environment"]["APP_RELEASE_SHA"]
        self.schema = template["compose"]["services"]["api"]["environment"]["APP_SCHEMA_VERSION"]

    def request(self, probe, timeout=3):
        require(probe in self.paths and 0 < timeout <= 5, "HEALTH_PROBE_INVALID")
        deadline = time.monotonic() + timeout
        raw, connection, response = None, None, None
        try:
            raw = socket.create_connection(("127.0.0.1", 18443), timeout=timeout)
            raw.settimeout(max(.001, deadline - time.monotonic()))
            connection = self.context.wrap_socket(raw, server_hostname=HOST)
            require(hashlib.sha256(connection.getpeercert(binary_form=True)).hexdigest() == self.leaf, "HEALTH_LEAF_CHANGED")
            connection.settimeout(max(.001, deadline - time.monotonic()))
            connection.sendall(("GET " + self.paths[probe] + " HTTP/1.1\r\nHost: " + HOST +
                "\r\nAccept: application/json\r\nConnection: close\r\n\r\n").encode("ascii"))
            wrapped = ResponseSocket(connection, deadline)
            response = http.client.HTTPResponse(wrapped, method="GET")
            response.begin()
            wrapped.reader.headers = False
            require(not response.headers.defects, "HEALTH_HEADERS_INVALID")
            headers = {name.lower(): value for name, value in response.headers.items()}
            for name in ("content-length", "transfer-encoding", "x-request-id", "content-type"):
                require(len(response.headers.get_all(name, [])) <= 1, "HEALTH_DUPLICATE_HEADER")
            require(not ("content-length" in headers and "transfer-encoding" in headers), "HEALTH_AMBIGUOUS_BODY")
            require(headers.get("transfer-encoding", "chunked").lower() == "chunked", "HEALTH_TRANSFER_INVALID")
            if "content-length" in headers:
                require(re.fullmatch(r"0|[1-9][0-9]{0,5}", headers["content-length"]) is not None
                        and int(headers["content-length"]) <= BODY_LIMIT, "HEALTH_BODY_LIMIT")
            body = bytearray()
            while True:
                block = response.read(min(4096, BODY_LIMIT + 1 - len(body)))
                if not block:
                    break
                body.extend(block)
                require(len(body) <= BODY_LIMIT, "HEALTH_BODY_LIMIT")
            return response.status, headers, bytes(body)
        except HealthError:
            raise
        except ssl.SSLCertVerificationError:
            raise HealthError("HEALTH_TLS_VERIFICATION_FAILED") from None
        except ssl.SSLError:
            raise HealthError("HEALTH_TLS_PROTOCOL_FAILED") from None
        except (ConnectionError, TimeoutError):
            raise Pending("HEALTH_CONNECTION_PENDING") from None
        except (OSError, ValueError, http.client.HTTPException):
            raise HealthError("HEALTH_TRANSPORT_FAILED") from None
        finally:
            try:
                if response is not None:
                    response.close()
            finally:
                if connection is not None:
                    connection.close()
                elif raw is not None:
                    raw.close()

    def json_probe(self, name):
        status, headers, body = self.request(name)
        if status in (502, 503):
            raise Pending("HEALTH_BACKEND_PENDING")
        require(status == 200, "HEALTH_STATUS_INVALID")
        require(headers.get("content-type", "").split(";", 1)[0].strip().lower() == "application/json", "HEALTH_CONTENT_TYPE_INVALID")
        if name in ("health", "readiness"):
            require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{7,63}", headers.get("x-request-id", "")) is not None,
                    "HEALTH_REQUEST_EVIDENCE_MISSING")
        try:
            value = RUNTIME.decode(body, BODY_LIMIT)
            require(isinstance(value, dict))
            return value
        except RUNTIME.RuntimePlanError:
            raise HealthError("HEALTH_JSON_INVALID") from None

    def check_edge(self):
        status, _headers, _body = self.request("edge")
        require(status == 404, "HEALTH_EDGE_ROUTE_INVALID")

    def check_identity(self):
        value = self.json_probe("identity")
        expected = {"issuer": self.issuer, "authorization_endpoint": self.issuer + "/protocol/openid-connect/auth",
            "token_endpoint": self.issuer + "/protocol/openid-connect/token", "jwks_uri": self.issuer + "/protocol/openid-connect/certs"}
        require(all(value.get(name) == text for name, text in expected.items()), "HEALTH_IDENTITY_AUTHORITY_MISMATCH")
        methods = value.get("code_challenge_methods_supported")
        require(isinstance(methods, list) and all(isinstance(item, str) for item in methods) and "S256" in methods, "HEALTH_PKCE_UNAVAILABLE")

    def check_api(self):
        health, ready = self.json_probe("health"), self.json_probe("readiness")
        require(health.get("ok") is True and health.get("runtimeMode") == "staging" and health.get("apiContractVersion") == API_CONTRACT,
                "HEALTH_API_CONTRACT_MISMATCH")
        configured = health.get("configured")
        require(isinstance(configured, dict) and configured.get("postgres") is True and configured.get("identity") is True,
                "HEALTH_DEPENDENCY_UNCONFIGURED")
        require(all(health.get(name) is False for name in ("paymentConfigured", "refundConfigured", "aiRealUserTrafficAllowed")),
                "HEALTH_REAL_TRAFFIC_OPEN")
        require(ready.get("ok") is True and ready.get("status") == "ready" and ready.get("schemaCompatible") is True,
                "HEALTH_API_NOT_READY")
        require(all(value.get("releaseSha") == self.release and value.get("expectedSchemaVersion") == self.schema for value in (health, ready))
                and ready.get("databaseSchemaVersion") == self.schema, "HEALTH_RELEASE_SCHEMA_MISMATCH")
        return {"releaseSha": self.release, "schema": self.schema, "apiContract": API_CONTRACT,
                "paymentConfigured": False, "refundConfigured": False, "aiRealUserTrafficAllowed": False}
