"""Validate private candidate TLS in memory. No socket, subprocess, or system trust edits."""
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import ssl
import sys
import time

SPEC = importlib.util.spec_from_file_location("ido_linux_credentials", Path(__file__).with_name("linux-credentials.py"))
CREDENTIALS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CREDENTIALS)
Error = CREDENTIALS.CredentialError
HOSTNAME = "staging.fcztcx.com"
ORIGIN = "https://" + HOSTNAME
MIN_LEAF_REMAINING = 7 * 86400
VALIDATION_MAX_AGE = 900
PEM_CERT = re.compile(r"-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----")
PEM_KEY = re.compile(r"-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PRIVATE KEY-----\s*")


def trust_pin(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
        raise Error("TLS_TRUST_PIN_INVALID")
    return value


def certificates(value, maximum):
    if not isinstance(value, str) or not 1 <= len(value) <= 20000:
        raise Error("TLS_CERTIFICATE_FORMAT_INVALID")
    parts = PEM_CERT.findall(value)
    if not 1 <= len(parts) <= maximum or PEM_CERT.sub("", value).strip():
        raise Error("TLS_CERTIFICATE_FORMAT_INVALID")
    try:
        der = [ssl.PEM_cert_to_DER_cert(part) for part in parts]
    except (ValueError, TypeError):
        raise Error("TLS_CERTIFICATE_FORMAT_INVALID") from None
    if len(set(der)) != len(der):
        raise Error("TLS_DUPLICATE_CERTIFICATE")
    return parts, der


def parse_tls(raw, expected_id, expected_trust_pin):
    CREDENTIALS.execution_id(expected_id)
    trust_pin(expected_trust_pin)
    if not isinstance(raw, (bytes, bytearray)) or not 1 <= len(raw) <= 32768:
        raise Error("TLS_INPUT_LIMIT")
    try:
        value = json.loads(raw, object_pairs_hook=CREDENTIALS.unique_object)
        if not isinstance(value, dict) or set(value) != {"format", "executionId", "keyPem", "certificatePem", "authorityPem"}:
            raise Error("TLS_SCHEMA_INVALID")
        if value["format"] != "ido-linux-tls-credentials-v1" or value["executionId"] != expected_id:
            raise Error("TLS_BINDING_MISMATCH")
        key = value["keyPem"]
        if not isinstance(key, str) or len(key) > 8192 or not PEM_KEY.fullmatch(key):
            raise Error("TLS_KEY_FORMAT_INVALID")
        certificates(value["certificatePem"], 4)
        _, authority_der = certificates(value["authorityPem"], 1)
        if hashlib.sha256(authority_der[0]).hexdigest() != expected_trust_pin:
            raise Error("TLS_TRUST_PIN_MISMATCH")
        return value
    except Error:
        raise
    except (ValueError, TypeError, RecursionError, UnicodeError):
        raise Error("TLS_JSON_INVALID") from None


def sealed_memory_file(name, data):
    import fcntl
    handle = os.memfd_create(name, os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    try:
        os.fchmod(handle, 0o400)
        offset = 0
        while offset < len(data):
            written = os.write(handle, data[offset:])
            if written <= 0:
                raise Error("TLS_MEMORY_FILE_FAILED")
            offset += written
        seals = fcntl.F_SEAL_WRITE | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_SEAL
        fcntl.fcntl(handle, fcntl.F_ADD_SEALS, seals)
        return handle
    except BaseException:
        os.close(handle)
        raise


def memory_handshake(server_context, authority):
    client_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    client_context.minimum_version = ssl.TLSVersion.TLSv1_2
    client_context.check_hostname = True
    client_context.hostname_checks_common_name = False
    client_context.verify_mode = ssl.CERT_REQUIRED
    client_context.verify_flags |= ssl.VERIFY_X509_STRICT
    # Explicit SSLContext avoids default CA loading and SSLKEYLOGFILE side effects.
    client_context.load_verify_locations(cadata=authority)
    inbound_server, outbound_server, inbound_client, outbound_client = [ssl.MemoryBIO() for _ in range(4)]
    server = server_context.wrap_bio(inbound_server, outbound_server, server_side=True)
    client = client_context.wrap_bio(inbound_client, outbound_client, server_hostname=HOSTNAME)
    complete = [False, False]
    total = 0
    for _ in range(32):
        for index, side in enumerate((client, server)):
            if not complete[index]:
                try:
                    side.do_handshake()
                    complete[index] = True
                except (ssl.SSLWantReadError, ssl.SSLWantWriteError):
                    pass
        for output, destination in ((outbound_client, inbound_server), (outbound_server, inbound_client)):
            block = output.read(65537)
            total += len(block)
            if len(block) > 65536 or total > 262144:
                raise Error("TLS_HANDSHAKE_LIMIT")
            if block:
                destination.write(block)
        if all(complete):
            return client.getpeercert(), client.getpeercert(binary_form=True), client.version()
    raise Error("TLS_HANDSHAKE_INCOMPLETE")


class ValidatedTLS:
    def __init__(self, value, report):
        self._id = value["executionId"]
        self._key = bytearray(value["keyPem"], "ascii")
        self._certificate = value["certificatePem"]
        self._authority = value["authorityPem"]
        self._report = dict(report)
        self._closed = False
        self._checked_monotonic = time.monotonic()

    def __repr__(self):
        return "<ValidatedTLS private-key-redacted>"

    @property
    def report(self):
        return dict(self._report)

    @property
    def execution_id(self):
        return self._id

    def _require_current(self):
        if self._closed:
            raise Error("TLS_ALREADY_CLOSED")
        if (time.monotonic() - self._checked_monotonic > VALIDATION_MAX_AGE
                or not self._report["notBeforeEpoch"] <= time.time() <= self._report["notAfterEpoch"] - MIN_LEAF_REMAINING):
            raise Error("TLS_VALIDATION_STALE")

    def client_context(self):
        """Fresh explicit trust for the fixed local edge; no ambient system roots."""
        self._require_current()
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.check_hostname = True
        context.hostname_checks_common_name = False
        context.verify_mode = ssl.CERT_REQUIRED
        context.verify_flags |= ssl.VERIFY_X509_STRICT
        context.load_verify_locations(cadata=self._authority)
        return context

    def edge_frame(self):
        self._require_current()
        return bytearray(json.dumps({"id": self._id, "origin": ORIGIN,
            "key": self._key.decode("ascii"), "certificate": self._certificate}, separators=(",", ":")), "ascii")

    def close(self):
        self._key[:] = b"\0" * len(self._key)
        self._closed = True


def validate_tls(raw, expected_id, expected_trust_pin):
    value = parse_tls(raw, expected_id, expected_trust_pin)
    if sys.platform != "linux" or not hasattr(os, "memfd_create"):
        raise Error("TLS_LINUX_MEMORY_FILE_REQUIRED")
    descriptors = []
    key = bytearray(value["keyPem"], "ascii")
    try:
        descriptors.append(sealed_memory_file("ido-candidate-tls-key", key))
        descriptors.append(sealed_memory_file("ido-candidate-tls-chain", value["certificatePem"].encode("ascii")))
        server_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server_context.minimum_version = ssl.TLSVersion.TLSv1_2
        server_context.load_cert_chain(f"/proc/self/fd/{descriptors[1]}", f"/proc/self/fd/{descriptors[0]}", password=lambda: "")
        peer, leaf_der, protocol = memory_handshake(server_context, value["authorityPem"])
        if ("DNS", HOSTNAME) not in peer.get("subjectAltName", ()):
            raise Error("TLS_EXACT_DNS_SAN_REQUIRED")
        not_before = ssl.cert_time_to_seconds(peer["notBefore"])
        not_after = ssl.cert_time_to_seconds(peer["notAfter"])
        now = time.time()
        if not not_before <= now <= not_after - MIN_LEAF_REMAINING:
            raise Error("TLS_LEAF_VALIDITY_WINDOW")
        report = {"status": "private-tls-material-validated-only", "serverName": HOSTNAME, "protocol": protocol,
                  "leafSha256": hashlib.sha256(leaf_der).hexdigest(), "authoritySha256": expected_trust_pin,
                  "notBeforeEpoch": not_before, "notAfterEpoch": not_after,
                  "validatedAtUtc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  "socketsOpened": False, "persistentPrivateKeyFileCreated": False, "systemTrustChanged": False,
                  "revocationChecked": False, "nginxTrustConfigured": False, "remoteVerified": False, "deploymentReady": False}
        return ValidatedTLS(value, report)
    except Error:
        raise
    except (OSError, ValueError, KeyError, UnicodeError):
        raise Error("TLS_CRYPTOGRAPHIC_VALIDATION_FAILED") from None
    finally:
        key[:] = b"\0" * len(key)
        for descriptor in reversed(descriptors):
            os.close(descriptor)


def read_tls(expected_id, expected_trust_pin):
    CREDENTIALS.execution_id(expected_id)
    trust_pin(expected_trust_pin)
    raw = CREDENTIALS.read_private_credential("tls")
    try:
        return validate_tls(raw, expected_id, expected_trust_pin)
    finally:
        raw[:] = b"\0" * len(raw)


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "credentialsRead": False, "deploymentReady": False}))
        return 0
    if len(args) != 3 or args[0] != "--check":
        raise Error("TLS_INVOCATION_INVALID")
    CREDENTIALS.execution_id(args[1])
    trust_pin(args[2])
    if not CREDENTIALS.target_matches():
        raise Error("TLS_TARGET_MISMATCH")
    material = read_tls(args[1], args[2])
    try:
        print(json.dumps(material.report))
        return 0
    finally:
        material.close()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Error as error:
        print(json.dumps({"status": "tls-check-failed", "code": str(error), "deploymentReady": False}))
        sys.exit(1)
    except Exception:
        print(json.dumps({"status": "tls-check-failed", "code": "TLS_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
