"""Seal candidate input with an existing host key in a private read-only mount.

This produces encrypted transfer material; it never installs or starts a service.
"""
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import stat
import subprocess
import sys
import time

INPUT_LIMIT = 49152
OUTPUT_LIMIT = 65536
TARGET = "ido-staging-app-01"
HOST_DIRECTORY = "/var/lib/systemd"
ENVIRONMENT = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}


class SealError(Exception):
    """Only fixed, owned error codes may leave this module."""


def require(condition, code):
    if not condition:
        raise SealError(code)


def binding(identifier, pin):
    require(isinstance(identifier, str) and re.fullmatch(r"[a-f0-9]{32}", identifier), "SEAL_ID_INVALID")
    require(isinstance(pin, str) and re.fullmatch(r"[a-f0-9]{64}", pin), "SEAL_PIN_INVALID")


def target_matches():
    return sys.platform == "linux" and os.geteuid() == 0 and socket.gethostname().split(".")[0] == TARGET


def harden_process():
    """Process-local controls; do not modify the host's core handler or swap policy."""
    require(sys.platform == "linux", "SEAL_ROOT_LINUX_REQUIRED")
    try:
        import ctypes
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        libc = ctypes.CDLL(None, use_errno=True)
        require(libc.prctl(4, 0, 0, 0, 0) == 0 and libc.prctl(3, 0, 0, 0, 0) == 0,
                "SEAL_PROCESS_PROTECTION_FAILED")
        # This filter survives exec; PR_SET_DUMPABLE does not. It is not a
        # guarantee against privileged host inspection or register-note capture.
        with open("/proc/self/coredump_filter", "w", encoding="ascii") as stream:
            stream.write("0\n")
        with open("/proc/self/coredump_filter", "r", encoding="ascii") as stream:
            require(int(stream.read(32).strip(), 16) == 0, "SEAL_PROCESS_PROTECTION_FAILED")
    except SealError:
        raise
    except Exception:
        raise SealError("SEAL_PROCESS_PROTECTION_FAILED") from None


def require_private_namespaces():
    require(sys.platform == "linux" and os.geteuid() == 0, "SEAL_ROOT_LINUX_REQUIRED")
    try:
        for name in ("mnt", "net"):
            current, initial = os.stat("/proc/self/ns/" + name), os.stat("/proc/1/ns/" + name)
            require((current.st_dev, current.st_ino) != (initial.st_dev, initial.st_ino), "SEAL_PRIVATE_NAMESPACE_REQUIRED")
    except OSError:
        raise SealError("SEAL_NAMESPACE_CHECK_FAILED") from None


def sibling(name):
    spec = importlib.util.spec_from_file_location("ido_seal_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ParsedInput:
    def __init__(self, runtime_raw, tls_raw, authority, report):
        self.runtime_raw, self.tls_raw = runtime_raw, tls_raw
        self.public_authority, self.tls_report = authority, dict(report)

    def __repr__(self):
        return "<ParsedInput private-material-redacted>"

    def close(self):
        for raw in (self.runtime_raw, self.tls_raw):
            raw[:] = b"\0" * len(raw)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def parse_input(raw, identifier, pin):
    binding(identifier, pin)
    require(isinstance(raw, (bytes, bytearray)) and 1 <= len(raw) <= INPUT_LIMIT, "SEAL_INPUT_LIMIT")
    harden_process()
    runtime_raw, tls_raw, runtime, tls = bytearray(), bytearray(), None, None
    try:
        credentials, validator = sibling("linux-credentials"), sibling("linux-tls")
        value = json.loads(raw, object_pairs_hook=credentials.unique_object)
        require(isinstance(value, dict) and set(value) == {"format", "executionId", "runtime", "tls"}, "SEAL_SCHEMA_INVALID")
        require(value["format"] == "ido-linux-seal-input-v1" and value["executionId"] == identifier, "SEAL_BINDING_MISMATCH")
        runtime_raw.extend(json.dumps(value["runtime"], separators=(",", ":"), ensure_ascii=True).encode("ascii"))
        tls_raw.extend(json.dumps(value["tls"], separators=(",", ":"), ensure_ascii=True).encode("ascii"))
        runtime = credentials.parse_credentials(runtime_raw, identifier)
        tls = validator.validate_tls(tls_raw, identifier, pin)
        result = ParsedInput(runtime_raw, tls_raw, value["tls"]["authorityPem"], tls.report)
        runtime_raw, tls_raw = bytearray(), bytearray()
        return result
    except SealError:
        raise
    except Exception:
        raise SealError("SEAL_PRIVATE_INPUT_INVALID") from None
    finally:
        for material in (tls, runtime):
            if material is not None:
                material.close()
        for data in (runtime_raw, tls_raw):
            data[:] = b"\0" * len(data)


def file_identity(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid,
            item.st_nlink, item.st_size, item.st_mtime_ns, item.st_ctime_ns)


class HostKeyGuard:
    """Hold and recheck fixed root-owned descriptors; never read the host key."""
    def __init__(self):
        self.descriptors, self.entries = [], []

    def __enter__(self):
        try:
            flags = os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_DIRECTORY
            current = os.open("/", flags)
            self.descriptors.append(current)
            self.entries.append((None, "/", current, file_identity(os.fstat(current))))
            for component in ("var", "lib", "systemd"):
                parent = current
                current = os.open(component, flags, dir_fd=parent)
                self.descriptors.append(current)
                self.entries.append((parent, component, current, file_identity(os.fstat(current))))
            for descriptor in self.descriptors:
                item = os.fstat(descriptor)
                require(stat.S_ISDIR(item.st_mode) and item.st_uid == 0 and stat.S_IMODE(item.st_mode) & 0o022 == 0,
                        "SEAL_HOST_DIRECTORY_UNSAFE")
            descriptor = os.open("credential.secret", os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=current)
            self.descriptors.append(descriptor)
            item = os.fstat(descriptor)
            require(stat.S_ISREG(item.st_mode) and item.st_uid == 0 and stat.S_IMODE(item.st_mode) == 0o400
                    and item.st_nlink == 1 and 17 <= item.st_size <= 16384, "SEAL_HOST_KEY_UNSAFE")
            self.entries.append((current, "credential.secret", descriptor, file_identity(item)))
            self.verify()
            return self
        except SealError:
            self.close()
            raise
        except OSError:
            self.close()
            raise SealError("SEAL_HOST_KEY_UNAVAILABLE") from None

    def verify(self):
        require(bool(self.entries), "SEAL_HOST_GUARD_CLOSED")
        try:
            for parent, name, descriptor, expected in self.entries:
                require(file_identity(os.fstat(descriptor)) == expected, "SEAL_HOST_KEY_CHANGED")
                current = os.stat(name, dir_fd=parent, follow_symlinks=False)
                require(file_identity(current) == expected, "SEAL_HOST_KEY_CHANGED")
        except OSError:
            raise SealError("SEAL_HOST_KEY_CHANGED") from None

    def close(self):
        for descriptor in reversed(self.descriptors):
            os.close(descriptor)
        self.descriptors, self.entries = [], []

    def __exit__(self, *_):
        try:
            self.verify()
        finally:
            self.close()


def _memory_input(data):
    import fcntl
    descriptor = os.memfd_create("ido-seal-input", os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    try:
        os.fchmod(descriptor, 0o400)
        offset = 0
        while offset < len(data):
            size = os.write(descriptor, memoryview(data)[offset:])
            require(size > 0, "SEAL_MEMORY_INPUT_FAILED")
            offset += size
        os.lseek(descriptor, 0, os.SEEK_SET)
        fcntl.fcntl(descriptor, fcntl.F_ADD_SEALS,
                    fcntl.F_SEAL_WRITE | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_SEAL)
        return descriptor
    except BaseException:
        os.close(descriptor)
        raise


def run_command(argv, input_bytes=b"", timeout=10, *, inherited_stdin=False):
    """Single-threaded Linux caller only; child output cannot grow past 64 KiB."""
    import ctypes
    import resource
    require(sys.platform == "linux", "SEAL_COMMAND_LINUX_REQUIRED")
    require(isinstance(argv, list) and argv and argv[0] in ("/usr/bin/mount", "/usr/bin/unshare", "/usr/bin/systemd-creds"),
            "SEAL_COMMAND_INVALID")
    harden_process()
    descriptors, process, output = [], None, bytearray()
    parent_pid = os.getpid()

    def limits():
        resource.setrlimit(resource.RLIMIT_FSIZE, (OUTPUT_LIMIT, OUTPUT_LIMIT))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        # Do not leave an independently grouped crypto child if the wrapper dies.
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != parent_pid:
            os._exit(126)

    try:
        source = sys.stdin.fileno() if inherited_stdin else _memory_input(input_bytes)
        if not inherited_stdin:
            descriptors.append(source)
        sink = os.memfd_create("ido-seal-output", os.MFD_CLOEXEC)
        descriptors.append(sink)
        os.fchmod(sink, 0o600)
        process = subprocess.Popen(argv, stdin=source, stdout=sink, stderr=subprocess.DEVNULL,
                                   env=dict(ENVIRONMENT), close_fds=True, start_new_session=True, preexec_fn=limits)
        try:
            result = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            raise SealError("SEAL_COMMAND_TIMEOUT") from None
        require(result == 0, "SEAL_COMMAND_FAILED")
        # A single write may short-write exactly at RLIMIT_FSIZE and still exit 0.
        # Treat a full output buffer as ambiguous/truncated, never as completion.
        require(os.fstat(sink).st_size < OUTPUT_LIMIT, "SEAL_OUTPUT_LIMIT")
        os.lseek(sink, 0, os.SEEK_SET)
        while len(output) <= OUTPUT_LIMIT:
            chunk = os.read(sink, min(4096, OUTPUT_LIMIT + 1 - len(output)))
            if not chunk:
                break
            output.extend(chunk)
        require(len(output) < OUTPUT_LIMIT, "SEAL_OUTPUT_LIMIT")
        answer, output = output, bytearray()
        return answer
    except SealError:
        raise
    except Exception:
        raise SealError("SEAL_COMMAND_FAILED") from None
    finally:
        if process is not None and process.poll() is None:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=2)
        output[:] = b"\0" * len(output)
        for descriptor in reversed(descriptors):
            os.close(descriptor)


def prepare_namespace():
    require_private_namespaces()
    for arguments in (["--make-rprivate", "/"], ["--bind", HOST_DIRECTORY, HOST_DIRECTORY],
                      ["-o", "remount,bind,ro", HOST_DIRECTORY]):
        output = run_command(["/usr/bin/mount", "--no-mtab", *arguments])
        output[:] = b"\0" * len(output)
    require_readonly_host_view()


def require_readonly_host_view():
    require_private_namespaces()
    try:
        require(bool(os.statvfs(HOST_DIRECTORY).f_flag & os.ST_RDONLY), "SEAL_READONLY_HOST_VIEW_REQUIRED")
    except OSError:
        raise SealError("SEAL_READONLY_HOST_VIEW_REQUIRED") from None


def read_bounded_stream(descriptor, timeout=15):
    require(not os.isatty(descriptor), "SEAL_STDIN_TTY_REFUSED")
    result = bytearray()
    deadline = time.monotonic() + timeout
    try:
        while len(result) <= INPUT_LIMIT:
            remaining = deadline - time.monotonic()
            require(remaining > 0 and select.select([descriptor], [], [], remaining)[0], "SEAL_INPUT_TIMEOUT")
            chunk = os.read(descriptor, min(4096, INPUT_LIMIT + 1 - len(result)))
            if not chunk:
                require(bool(result), "SEAL_INPUT_EMPTY")
                answer, result = result, bytearray()
                return answer
            result.extend(chunk)
        raise SealError("SEAL_INPUT_LIMIT")
    except SealError:
        raise
    except Exception:
        raise SealError("SEAL_INPUT_READ_FAILED") from None
    finally:
        result[:] = b"\0" * len(result)


def seal_bundle(raw, identifier, pin):
    binding(identifier, pin)
    require_readonly_host_view()
    with HostKeyGuard() as guard, parse_input(raw, identifier, pin) as material:
        encrypted = {}
        for name, plaintext in (("runtime", material.runtime_raw), ("tls", material.tls_raw)):
            cipher, recovered = bytearray(), bytearray()
            try:
                guard.verify()
                cipher = run_command(["/usr/bin/systemd-creds", "encrypt", "--with-key=host", "--name=" + name, "-", "-"], plaintext)
                require(cipher and len(cipher) <= OUTPUT_LIMIT, "SEAL_CIPHER_INVALID")
                recovered = run_command(["/usr/bin/systemd-creds", "decrypt", "--name=" + name, "--newline=no", "-", "-"], cipher)
                require(recovered == plaintext, "SEAL_ROUNDTRIP_MISMATCH")
                guard.verify()
                encrypted[name] = cipher.decode("ascii")
            except SealError:
                raise
            except Exception:
                raise SealError("SEAL_CIPHER_INVALID") from None
            finally:
                for data in (cipher, recovered):
                    data[:] = b"\0" * len(data)
        return {"format": "ido-linux-sealed-bundle-v1", "status": "sealed-transfer-only", "executionId": identifier,
                "authorityPin": pin, "encrypted": encrypted, "authorityPem": material.public_authority,
                "tlsReport": dict(material.tls_report), "hostKeyCreated": False, "credentialsInstalled": False,
                "pythonDumpableDisabled": True, "execMemoryDumpFilterZero": True,
                "privilegedHostDumpAndSwapProtectionVerified": False,
                "servicesStarted": False, "encryptedServiceActivationVerified": False, "deploymentReady": False}


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "inputRead": False, "hostKeyRead": False,
                          "credentialsInstalled": False, "servicesStarted": False, "deploymentReady": False}))
        return 0
    require(len(args) == 3 and args[0] in ("--seal", "--inside-seal"), "SEAL_INVOCATION_INVALID")
    binding(args[1], args[2])
    require(target_matches(), "SEAL_TARGET_MISMATCH")
    require(not sys.stdin.isatty(), "SEAL_STDIN_TTY_REFUSED")
    harden_process()
    if args[0] == "--seal":
        output = run_command(["/usr/bin/unshare", "--mount", "--net", "--fork", "--kill-child",
                              "/usr/bin/python3", "-I", "-B", str(Path(__file__).resolve()),
                              "--inside-seal", args[1], args[2]], timeout=60, inherited_stdin=True)
        try:
            result = json.loads(output)
            require(isinstance(result, dict) and result.get("format") == "ido-linux-sealed-bundle-v1"
                    and result.get("executionId") == args[1] and result.get("authorityPin") == args[2], "SEAL_CHILD_RESULT_INVALID")
            print(json.dumps(result, separators=(",", ":"), ensure_ascii=True))
            return 0
        except SealError:
            raise
        except Exception:
            raise SealError("SEAL_CHILD_RESULT_INVALID") from None
        finally:
            output[:] = b"\0" * len(output)
    prepare_namespace()
    with HostKeyGuard():
        raw = read_bounded_stream(sys.stdin.fileno())
        try:
            result = seal_bundle(raw, args[1], args[2])
        finally:
            raw[:] = b"\0" * len(raw)
    encoded = json.dumps(result, separators=(",", ":"), ensure_ascii=True)
    require(len(encoded.encode("ascii")) + 1 < OUTPUT_LIMIT, "SEAL_OUTPUT_LIMIT")
    print(encoded)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SealError as error:
        print(json.dumps({"status": "seal-failed", "code": str(error), "deploymentReady": False}))
        sys.exit(1)
    except Exception:
        print(json.dumps({"status": "seal-failed", "code": "SEAL_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
