"""IDO experience-store back-view photos 2026-10-17 (host side). Upload to /home/ecs-user/ and run as root.

  check    zero cost: verifies host, runtime, images and the embedded harness inside the live agent image
           with no network; proves the key is readable as the service user, then wipes it unsent.
  launch   one shot: starts the paid generation (18 images) as a transient systemd unit; refuses if it ever ran before.
  status   prints the unit state and the last progress lines.
Paid calls are capped inside the harness (18 images, no visual check). Results are for people to review; The Ark key is read
only from the runtime's protected credential, passed once on the container's stdin and never logged.
nothing is written to the catalog, the business database, live tasks or live configuration; no mobile build.
"""
import base64
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys
import tarfile
import time

ID = "34bcd68236c945dcaa6c181b1d505867"
RUNTIME = Path("/srv/ido-mobile-candidate-v1/mainline-ai-20261017-v1")
RUNTIME_MANIFEST = "645b42082864fbae73ded5fa16f42358b54bcfb1663c002df2cb13bc42c76c2e"
AGENT_IMAGE = "sha256:ba9864869e301d3b1cc14641df792b4792f806ede6f7f6846564b3712e632b71"
NAME = "ido-catalog-back-views-20261017"
PRIVATE = Path("/var/lib/" + NAME)
RESULT = Path("/home/ecs-user/catalog-back-views-20261017-results.tar.gz")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
HARNESS_SHA = "911a7c84363449757edf8ee21eb685037ffd79a1bdb85b58ce8bdee9d459b60f"
VIEWS_SHA = "aff64dde6ed4e552dc72a25898356f3f62d70f34f823a2e6a3925ce4108fcd2e"
HARNESS = gzip.decompress(base64.b64decode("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"))
VIEWS = gzip.decompress(base64.b64decode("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"))


def stop(code):
    print(json.dumps({"status": "back-views-refused", "code": code}), flush=True)
    raise SystemExit(1)


def require(ok, code):
    if ok is not True: stop(code)


def sha(data): return hashlib.sha256(data).hexdigest()


def docker(*args, timeout=60):
    return subprocess.run([*DOCKER, *args], capture_output=True, timeout=timeout, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})


def verify():
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    require(sha(HARNESS) == HARNESS_SHA and sha(VIEWS) == VIEWS_SHA, "PACKAGE_CHANGED")
    require(sha((RUNTIME / "ai-deployment-manifest.json").read_bytes()) == RUNTIME_MANIFEST, "RUNTIME_CHANGED")
    image = docker("image", "inspect", "--format", "{{.Id}}", AGENT_IMAGE)
    require(image.returncode == 0 and image.stdout.decode().strip() == AGENT_IMAGE, "AGENT_IMAGE_MISSING")
    running = docker("ps", "--filter", "name=^/" + NAME + "$", "--format", "{{.ID}}")
    require(running.returncode == 0 and not running.stdout.strip(), "COMPARISON_CONTAINER_EXISTS")


def stage(folder):
    """Readable-by-container copies of the inputs (container runs as uid 1000)."""
    for name, data in (("harness.py", HARNESS), ("views.json", VIEWS)):
        path = folder / name
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444), "wb") as out:
            out.write(data); out.flush(); os.fsync(out.fileno())
        os.chmod(path, 0o444)


def container(folder, out, network):
    return [*DOCKER, "run", "--rm", "-i", "--name", NAME + ("-check" if network == "none" else ""), "--network", network,
        "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=268435456", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
        "--user", "1000:1000", "--memory", "1g", "--pids-limit", "256",
        "-v", f"{folder}/harness.py:/harness/harness.py:ro", "-v", f"{folder}/views.json:/inputs/views.json:ro",
        *(["-v", f"{out}:/out:rw"] if out else []),
        "--entrypoint", "python", AGENT_IMAGE, "-I", "-B", "/harness/harness.py"]


def check():
    verify()
    folder = Path("/run/" + NAME + "-check")
    if folder.exists(): shutil.rmtree(folder)
    folder.mkdir(mode=0o755)
    try:
        stage(folder)
        result = subprocess.run(container(folder, None, "none"), input=b'{"mode":"check"}\n', capture_output=True, timeout=180,
                                env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
        lines = [line for line in result.stdout.decode(errors="replace").splitlines() if line.startswith("{")]
        require(result.returncode == 0 and lines and json.loads(lines[-1]).get("status") == "back-views-check-passed", "HARNESS_CHECK_FAILED")
        key = read_key(); readable = len(key) > 0; key[:] = b"\0" * len(key)  # Proven readable; never sent anywhere.
        print(json.dumps({"status": "back-views-check-passed", "agentImage": AGENT_IMAGE, "runtimeManifest": RUNTIME_MANIFEST,
                          "harness": json.loads(lines[-1]), "paidCalls": 0, "credentialReadable": readable, "credentialSent": False}, ensure_ascii=False))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def launch():
    verify()
    require(not (PRIVATE / "out").exists() and not RESULT.exists(), "ALREADY_RAN_NO_RETRY")  # One paid run only.
    if PRIVATE.exists():  # A previous launch stopped before any paid call; keep its log beside the new one.
        active = subprocess.run(["/usr/bin/systemctl", "is-active", NAME + ".service"], capture_output=True, timeout=10)
        require(active.stdout.strip() != b"active", "COMPARISON_STILL_RUNNING")
        PRIVATE.rename(PRIVATE.with_name(PRIVATE.name + "-unpaid-" + str(int(time.time()))))
        subprocess.run(["/usr/bin/systemctl", "reset-failed", NAME + ".service"], capture_output=True, timeout=10)
    PRIVATE.mkdir(mode=0o711)
    me = globals().get("SOURCE")  # The hash-verified bytes the operator command executed.
    require(isinstance(me, bytes), "LAUNCHER_SOURCE_UNVERIFIED")
    with os.fdopen(os.open(PRIVATE / "run.py", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400), "wb") as out:
        out.write(me); out.flush(); os.fsync(out.fileno())
    (PRIVATE / "progress.log").touch(mode=0o600)
    result = subprocess.run(["/usr/bin/systemd-run", "--unit=" + NAME, "--property=Type=exec", "--property=Restart=no", "--property=UMask=0077",
        "--property=RuntimeMaxSec=3600", "--property=StandardInput=null", "--property=StandardOutput=append:" + str(PRIVATE / "progress.log"),
        "--property=StandardError=append:" + str(PRIVATE / "progress.log"), "/usr/bin/python3", "-I", "-B", "-u", str(PRIVATE / "run.py"), "execute"],
        capture_output=True, timeout=20)
    require(result.returncode == 0, "LAUNCH_UNCONFIRMED_DO_NOT_RERUN")
    print(json.dumps({"status": "back-views-launched", "unit": NAME, "log": str(PRIVATE / "progress.log"), "expectedMinutes": "10-20"}))


def read_key():
    """As the service user, exactly like the supervisor: systemd grants only ecs-user the credential ACL."""
    program = ("import importlib.util,sys;from pathlib import Path;"
        "p=Path(" + repr(str(RUNTIME)) + ")/'runtime/linux-ai-credentials.py';"
        "s=importlib.util.spec_from_file_location('ido_comparison_ai_credentials',p);"
        "m=importlib.util.module_from_spec(s);s.loader.exec_module(m);c=m.read_credentials(" + repr(ID) + ")\n"
        "try:sys.stdout.buffer.write(bytes(c.values['ARK_API_KEY']))\nfinally:c.close()")
    result = subprocess.run(["/usr/sbin/runuser", "-u", "ecs-user", "--", "/usr/bin/python3", "-I", "-B", "-c", program],
                            capture_output=True, timeout=30, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    key = bytearray(result.stdout)
    if result.returncode != 0 or not 16 <= len(key) <= 256 or any(chr(b) not in KEY_CHARS for b in key):
        key[:] = b"\0" * len(key)
        stop("CREDENTIAL_READ_FAILED")
    return key


def execute():
    verify()
    require(Path(sys.argv[0]).resolve() == PRIVATE / "run.py" and not (PRIVATE / "out").exists(), "EXECUTE_SCOPE")
    key, frame = read_key(), bytearray()
    inputs = PRIVATE / "inputs"; inputs.mkdir(mode=0o755); stage(inputs)
    out = PRIVATE / "out"; out.mkdir(mode=0o700); os.chown(out, 1000, 1000)
    print(json.dumps({"status": "back-views-started", "at": time.time()}), flush=True)
    process = subprocess.Popen(container(inputs, out, "bridge"), stdin=subprocess.PIPE, stdout=sys.stdout, stderr=subprocess.STDOUT,
                               env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    try:
        frame = bytearray(b'{"arkApiKey":"') + key + b'"}\n'
        process.stdin.write(bytes(frame)); process.stdin.close()
    finally:
        key[:] = b"\0" * len(key)
        frame[:] = b"\0" * len(frame)
    try:
        code = process.wait(timeout=3300)
    except subprocess.TimeoutExpired:
        docker("kill", NAME); code = process.wait(timeout=60)
    require((out / "results.json").exists(), "RESULTS_MISSING_EXIT_" + str(code))
    with tarfile.open(RESULT, "x:gz") as archive:
        for path in sorted(out.iterdir()):
            require(path.is_file() and not path.is_symlink(), "RESULT_FILE_UNEXPECTED")
            archive.add(path, arcname=NAME + "/" + path.name)
    os.chown(RESULT, 1000, 1000); os.chmod(RESULT, 0o640)
    summary = json.loads((out / "results.json").read_text(encoding="utf-8"))
    print(json.dumps({"status": "back-views-finished", "exit": code, "result": str(RESULT), "resultSha256": sha(RESULT.read_bytes()),
        "imagesCalled": summary["imagesCalled"], "unresolved": summary["unresolved"],
        "completed": sum(1 for row in summary["views"] if row["status"] == "completed")}), flush=True)


def status():
    shown = subprocess.run(["/usr/bin/systemctl", "show", NAME + ".service", "--no-pager", "--property=ActiveState,SubState,Result,ExecMainStatus"],
                           capture_output=True, timeout=10)
    print(shown.stdout.decode().strip())
    log = PRIVATE / "progress.log"
    if log.exists():
        lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
        print("\n".join(lines[-14:]))


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) == 2 else ""
    {"check": check, "launch": launch, "execute": execute, "status": status}.get(action, lambda: stop("ACTION_REQUIRED"))()
