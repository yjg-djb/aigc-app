"""Boot a minimal nested systemd in a unique delegated cgroup, with synthetic tmpfs /etc/run/var.

Run on an existing Linux/systemd installation as root with --run NEW_REPORT_DIR.
No host key read/create, host unit files, network listeners, Docker or package installation.
Only the random transient outer unit reaches the host manager; all tested units
and credential paths exist in the nested mount/PID/net/UTS/cgroup namespaces.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
SELF = Path(__file__).resolve()
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
NAMESPACES = ("pid", "mnt", "net", "uts", "cgroup")
MARKER = "/run/ido-a-activation-owner.json"


def require_isolation(condition):
    if not condition:
        raise RuntimeError("ACTIVATION_INTERNAL_ISOLATION_REQUIRED")


def namespace_ids(process):
    return {kind: os.readlink("/proc/" + process + "/ns/" + kind) for kind in NAMESPACES}


def mount_identity(path):
    # Exact mountpoint only; no prefix-based acceptance of the host root mount.
    matches = []
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        fields = line.split()
        if fields[4] == path:
            separator = fields.index("-")
            matches.append((fields[0], fields[2], fields[3], fields[separator + 1]))
    require_isolation(bool(matches))
    return list(matches[-1])


def pid1_start():
    # comm may contain spaces; starttime is field 22 after the parenthesized comm.
    return Path("/proc/1/stat").read_text().rsplit(")", 1)[1].split()[19]


def read_marker():
    handles = []
    try:
        root = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
        handles.append(root)
        run = os.open("run", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=root)
        handles.append(run)
        for fd in handles:
            item = os.fstat(fd)
            require_isolation(item.st_uid == 0 and item.st_gid == 0 and not item.st_mode & 0o022)
        fd = os.open(Path(MARKER).name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=run)
        handles.append(fd)
        before = os.fstat(fd)
        require_isolation(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_gid == 0
                          and stat.S_IMODE(before.st_mode) == 0o400 and before.st_nlink == 1
                          and 1 <= before.st_size <= 8192)
        data = os.read(fd, 8193)
        after = os.fstat(fd)
        named = os.stat(Path(MARKER).name, dir_fd=run, follow_symlinks=False)
        identity = lambda value: (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
                                  value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)
        require_isolation(identity(before) == identity(after) == identity(named) and len(data) == before.st_size)
        return json.loads(data)
    except (OSError, ValueError, KeyError):
        raise RuntimeError("ACTIVATION_INTERNAL_ISOLATION_REQUIRED") from None
    finally:
        for fd in reversed(handles):
            os.close(fd)


def controller_guard(output, label):
    """No commands/service inspection: prove this is the still-live owned PID1 environment."""
    require_isolation(sys.platform == "linux" and os.geteuid() == 0)
    require_isolation(isinstance(label, str) and re.fullmatch(r"ido-a-activation-[a-f0-9]{32}", label))
    require_isolation(output.is_absolute() and output.resolve().is_relative_to(ROOT / ".tmp"))
    marker = read_marker()
    require_isolation(marker.get("label") == label and marker.get("output") == str(output))
    current, initial = namespace_ids("self"), namespace_ids("1")
    require_isolation(current == initial == marker.get("namespaces"))
    host = marker.get("hostNamespaces", {})
    require_isolation(set(host) == set(NAMESPACES) and all(current[kind] != host[kind] for kind in NAMESPACES))
    require_isolation(pid1_start() == marker.get("pid1Start")
                      and os.readlink("/proc/1/exe") == "/usr/lib/systemd/systemd")
    require_isolation(Path("/proc/1/cgroup").read_text().strip() == "0::/init.scope"
                      and Path("/proc/self/cgroup").read_text().strip() == "0::/system.slice/ido-controller.service")
    mounts = {path: mount_identity(path) for path in ("/etc", "/run", "/var", "/tmp", "/sys/fs/cgroup")}
    require_isolation(mounts == marker.get("mounts")
                      and all(mounts[path][3] == "tmpfs" for path in ("/etc", "/run", "/var", "/tmp")))
    item = os.stat("/sys/fs/cgroup", follow_symlinks=False)
    require_isolation(mounts["/sys/fs/cgroup"][3] == "cgroup2"
                      and [item.st_dev, item.st_ino] == marker.get("delegatedCgroup"))
    require_isolation(hashlib.sha256((output / "fixture.json").read_bytes()).hexdigest() == marker.get("fixtureSha256"))


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def command(args, timeout=20, check=True):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, env=ENV)
    if check and result.returncode:
        raise RuntimeError("ACTIVATION_COMMAND_FAILED:" + Path(args[0]).name)
    return result


def inside(output, label):
    require_isolation(sys.platform == "linux" and os.geteuid() == 0 and os.getpid() == 1)
    require_isolation(re.fullmatch(r"ido-a-activation-[a-f0-9]{32}", label))
    host_namespaces = namespace_ids("1")
    # /proc still belongs to the host until fixtures are sealed; EA can compare
    # namespace identities against the host PID1. Then mount the private proc.
    for kind in NAMESPACES:
        require_isolation(os.readlink("/proc/self/ns/" + kind) != host_namespaces[kind])
    command(["/usr/bin/mount", "--make-rprivate", "/"])
    for path in ("/etc", "/run", "/var", "/tmp"):
        command(["/usr/bin/mount", "-t", "tmpfs", "-o", "mode=755,nosuid,nodev,size=32m", "tmpfs", path])
    cgroup = "/sys/fs/cgroup/system.slice/" + label + ".service"
    assert Path(cgroup).is_dir()
    delegated = os.stat(cgroup, follow_symlinks=False)
    command(["/usr/bin/mount", "--bind", cgroup, "/sys/fs/cgroup"])
    # A newly mounted cgroup namespace root is exactly the delegated outer unit.
    assert len(Path("/sys/fs/cgroup/cgroup.procs").read_text().splitlines()) == 2  # unshare parent and PID1
    Path("/etc/machine-id").write_text(secrets.token_hex(16) + "\n")
    Path("/etc/passwd").write_text("root:x:0:0:root:/:/bin/false\necs-user:x:65534:65534:fixture:/:/bin/false\n")
    Path("/etc/group").write_text("root:x:0:\necs-user:x:65534:\n")
    Path("/etc/nginx").mkdir()
    Path("/var/lib/systemd").mkdir(parents=True)
    command(["/usr/bin/hostname", "ido-staging-app-01"])
    command(["/usr/bin/systemd-creds", "setup"])
    fixture = load(ROOT / "tests/ops/tls_fixtures.py").generate()
    identifier, pin = "a" * 32, fixture["authorityPin"]
    receive = load(ROOT / "ops/mobile-candidate/linux-receive.py")
    private = {"format": "ido-linux-seal-input-v1", "executionId": identifier,
               "runtime": {"format": "ido-linux-runtime-credentials-v1", "executionId": identifier,
                           "secrets": {name: secrets.token_hex(32) for name in
                                       receive.S.sibling("linux-credentials").NAMES}}, "tls": fixture["cases"]["good"]}
    receive.S.prepare_namespace()
    bundle = receive.S.seal_bundle(json.dumps(private).encode(), identifier, pin)
    raw = json.dumps(bundle).encode()
    receipt = hashlib.sha256(raw).hexdigest()
    receive.install(raw, identifier, pin, receipt)
    # Snapshot only metadata, never key bytes.
    key_before = receive.S.file_identity(Path("/var/lib/systemd/credential.secret").stat())
    (output / "fixture.json").write_text(json.dumps({"executionId": identifier, "authorityPin": pin,
                                                   "bundleSha256": receipt, "hostKeyMetadata": key_before}))
    activation = load(ROOT / "ops/mobile-candidate/linux-activation.py")
    unit = activation.render(identifier, pin)
    units = Path("/run/systemd/system")
    units.mkdir(parents=True)
    # Fixture changes only: no default boot dependencies and public output to
    # this namespace's /run. The real LoadCredentialEncrypted directives remain.
    text = unit["unit"].replace("[Unit]\n", "[Unit]\nDefaultDependencies=no\n")
    text = text.replace("/srv/ido/mobile-candidate-v1/runtime/linux-activation.py",
                        str(ROOT / "ops/mobile-candidate/linux-activation.py"))
    text = text.replace("StandardOutput=journal", "StandardOutput=file:/run/probe.json")
    (units / unit["name"]).write_text(text)
    (units / "ido-test.target").write_text("[Unit]\nDefaultDependencies=no\nWants=ido-controller.service\n")
    controller = "[Unit]\nDefaultDependencies=no\n[Service]\nType=oneshot\nStandardOutput=null\nStandardError=null\n"
    controller += "ExecStart=/usr/bin/python3 -I -B " + str(SELF) + " --controller " + str(output) + " " + label + "\n"
    (units / "ido-controller.service").write_text(controller)
    command(["/usr/bin/mount", "-t", "proc", "proc", "/proc"])
    owner = {"label": label, "output": str(output), "namespaces": namespace_ids("self"),
             "hostNamespaces": host_namespaces, "pid1Start": pid1_start(),
             "delegatedCgroup": [delegated.st_dev, delegated.st_ino],
             "mounts": {path: mount_identity(path) for path in ("/etc", "/run", "/var", "/tmp", "/sys/fs/cgroup")},
             "fixtureSha256": hashlib.sha256((output / "fixture.json").read_bytes()).hexdigest()}
    fd = os.open(MARKER, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
    with os.fdopen(fd, "w") as stream:
        json.dump(owner, stream)
        stream.flush()
        os.fsync(stream.fileno())
    environment = {**ENV, "container": "ido-a-test", "SYSTEMD_UNIT_PATH": str(units),
                   "SYSTEMD_GENERATOR_PATH": "/dev/null", "SYSTEMD_ENVIRONMENT_GENERATOR_PATH": "/dev/null"}
    os.execve("/usr/lib/systemd/systemd", ["systemd", "--system", "--unit=ido-test.target",
                                        "--log-target=console", "--show-status=no"], environment)


def controller(output, label):
    # This must stay outside the try/finally below: a refused direct invocation
    # must never reach systemctl, including the nested-manager exit request.
    controller_guard(output, label)
    def owned_command(*args, **kwargs):
        controller_guard(output, label)
        return command(*args, **kwargs)
    fixture = json.loads((output / "fixture.json").read_text())
    activation = load(ROOT / "ops/mobile-candidate/linux-activation.py")
    receive = load(ROOT / "ops/mobile-candidate/linux-receive.py")
    name = activation.unit_name(fixture["executionId"])
    report = {"scope": "isolated-nested-systemd-synthetic-no-docker", "remoteExecuted": False,
              "target255Verified": False, "deploymentReady": False, "checks": []}
    def event(value):
        report["checks"].append(value)
    def properties():
        raw = owned_command(["/usr/bin/systemctl", "show", name, "-p", "MainPID", "-p", "ActiveState", "-p", "Result",
                       "-p", "ExecMainStatus"]).stdout
        return dict(line.split("=", 1) for line in raw.decode().splitlines())
    try:
        report["version"] = owned_command(["/usr/bin/systemctl", "--version"]).stdout.decode().splitlines()[0]
        owned_command(["/usr/bin/systemctl", "start", name], timeout=35)
        props = properties()
        assert props["ActiveState"] == "active"
        probe = json.loads(Path("/run/probe.json").read_text())
        assert probe["status"] == "encrypted-credentials-validated-nonroot" and probe["uid"] == 65534
        assert probe["authorityPin"] == fixture["authorityPin"]
        report["probe"] = probe
        event("actual-LoadCredentialEncrypted-pair-and-nonroot-validators")
        # Enter only the tested process mount view; an unrelated uid must fail
        # to read both credentials. No plaintext is printed on either path.
        code = "import os,sys\nfor n in ('runtime','tls'):\n try:\n  fd=os.open('/run/credentials/" + name + "/'+n,os.O_RDONLY)\n except PermissionError: pass\n else:\n  os.close(fd);sys.exit(1)\n"
        owned_command(["/usr/bin/nsenter", "--mount=/proc/" + props["MainPID"] + "/ns/mnt", "--setuid=65533",
                 "--setgid=65533", "/usr/bin/python3", "-I", "-B", "-c", code])
        event("unrelated-uid-denied-both-credentials")
        owned_command(["/usr/bin/systemctl", "stop", name])
        assert properties()["ActiveState"] == "inactive"
        assert not Path("/run/credentials/" + name).exists()
        event("stop-removes-plaintext-credential-view")
        owned_command(["/usr/bin/systemctl", "start", name], timeout=35)
        assert properties()["ActiveState"] == "active"
        owned_command(["/usr/bin/systemctl", "stop", name])
        event("encrypted-service-restart-revalidates")
        # Adversarial source swaps occur only in this disposable /etc tmpfs.
        runtime = Path("/etc/ido-mobile-candidate-v1/runtime.cred")
        tls = runtime.with_name("tls.cred")
        original = runtime.read_bytes()
        runtime.write_bytes(tls.read_bytes())
        failed = owned_command(["/usr/bin/systemctl", "start", name], timeout=35, check=False)
        assert failed.returncode != 0 and properties()["ActiveState"] == "failed"
        assert properties()["ExecMainStatus"] == "243"  # systemd EXIT_CREDENTIALS, before ExecStart
        event("wrong-encrypted-name-prevents-execution")
        runtime.write_bytes(original)
        tls.rename(tls.with_name("tls.held"))
        failed = owned_command(["/usr/bin/systemctl", "start", name], timeout=35, check=False)
        assert failed.returncode != 0 and properties()["ActiveState"] == "failed"
        assert properties()["ExecMainStatus"] == "243"
        event("missing-encrypted-half-prevents-execution")
        assert tuple(fixture["hostKeyMetadata"]) == receive.S.file_identity(Path("/var/lib/systemd/credential.secret").stat())
        assert os.statvfs("/var/lib/systemd").f_flag & os.ST_RDONLY
        event("synthetic-host-key-readonly-and-unchanged")
        report["encryptedUnitActivationVerified"] = True
        report["error"] = None
    except Exception as error:
        report["encryptedUnitActivationVerified"] = False
        report["error"] = type(error).__name__ + ":" + str(error)[:160]
        report["probeOutput"] = Path("/run/probe.json").read_text()[:2048] if Path("/run/probe.json").exists() else None
    finally:
        (output / "nested-report.json").write_text(json.dumps(report, indent=2) + "\n")
        # Terminate only this private PID namespace's PID1; the outer owner then
        # reaps unshare and its dedicated delegated cgroup.
        owned_command(["/usr/bin/systemctl", "--force", "exit", "0"], check=False)


def outer(output):
    assert output.is_absolute() and not output.exists() and output.resolve().is_relative_to(ROOT / ".tmp")
    assert re.fullmatch(r"[A-Za-z0-9_./-]+", str(output)) and re.fullmatch(r"[A-Za-z0-9_./-]+", str(SELF))
    output.mkdir(parents=True, mode=0o700)
    label = "ido-a-activation-" + secrets.token_hex(16)
    host_key = Path("/var/lib/systemd/credential.secret")
    def metadata():
        try:
            item = host_key.lstat()
            return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_size, item.st_mtime_ns, item.st_ctime_ns)
        except FileNotFoundError:
            return None
    before = metadata()
    state = command(["/usr/bin/systemctl", "show", label + ".service", "-p", "LoadState", "--value"], check=False)
    assert state.stdout.strip() == b"not-found"
    args = ["/usr/bin/systemd-run", "--quiet", "--wait", "--pipe", "--collect", "--unit=" + label,
            "--property=Delegate=yes", "--property=RuntimeMaxSec=150", "--property=TimeoutStopSec=10",
            "--property=KillMode=control-group", "/usr/bin/unshare", "--mount", "--net", "--uts", "--pid",
            "--cgroup", "--fork", "--kill-child", "/usr/bin/python3", "-I", "-B", str(SELF),
            "--inside", str(output), label]
    result = None
    try:
        result = command(args, timeout=170, check=False)
        (output / "manager.stdout").write_bytes(result.stdout)
        (output / "manager.stderr").write_bytes(result.stderr)
    except subprocess.TimeoutExpired:
        (output / "timeout.json").write_text('{"error":"OUTER_TIMEOUT"}\n')
    finally:
        command(["/usr/bin/systemctl", "stop", label + ".service"], check=False)
    assert metadata() == before
    state = command(["/usr/bin/systemctl", "show", label + ".service", "-p", "LoadState", "--value"], check=False)
    cleanup = state.stdout.strip() == b"not-found"
    report_path = output / "nested-report.json"
    report = json.loads(report_path.read_text()) if report_path.exists() else {"error": "NESTED_MANAGER_DID_NOT_REPORT"}
    report.update({"outerUnit": label + ".service", "hostKeyUnchanged": True, "cleanupVerified": cleanup,
                   "target255Verified": False, "remoteExecuted": False, "deploymentReady": False})
    report["outerExitCode"] = result.returncode if result is not None else None
    report["sourceSha256"] = {path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
                              for path in [SELF, ROOT / "tests/ops/tls_fixtures.py",
                                           *sorted((ROOT / "ops/mobile-candidate").glob("linux-*.py"))]}
    (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
    return 0 if cleanup and result is not None and result.returncode == 0 and report.get("encryptedUnitActivationVerified") and not report.get("error") else 1


if __name__ == "__main__":
    assert sys.platform == "linux" and os.geteuid() == 0
    if len(sys.argv) == 3 and sys.argv[1] == "--run":
        sys.exit(outer(Path(sys.argv[2])))
    if len(sys.argv) == 4 and sys.argv[1] == "--inside":
        inside(Path(sys.argv[2]), sys.argv[3])
    elif len(sys.argv) == 4 and sys.argv[1] == "--controller":
        controller(Path(sys.argv[2]), sys.argv[3])
    else:
        raise SystemExit("explicit --run NEW_ABSOLUTE_REPORT_DIRECTORY required")
