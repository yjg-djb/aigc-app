"""IDO paid model comparison 2026-10-17 v2 (host side; pairs B and C only). Upload to /home/ecs-user/ and run as root.

  check    zero cost: verifies host, runtime, images and the embedded harness inside the live agent image
           with no network; proves the key is readable as the service user, then wipes it unsent.
  launch   one shot: starts the paid run as a transient systemd unit; refuses if it ever ran before.
  status   prints the unit state and the last progress lines.
Paid calls are capped inside the harness (per model pair: 24 images, 30 visual checks; 2 pairs). The Ark key is read
only from the runtime's protected credential, passed once on the container's stdin and never logged.
Never touches the business database, live tasks, live containers or live configuration; no mobile build.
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
PERSON = "operations/ai-digital-model-v1.png"
PERSON_SHA = "079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847"
NAME = "ido-model-comparison-20261017-v2"
PRIVATE = Path("/var/lib/" + NAME)
RESULT = Path("/home/ecs-user/model-comparison-20261017-v2-results.tar.gz")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
HARNESS_SHA = "@@HARNESS_SHA@@"
CASES_SHA = "@@CASES_SHA@@"
HARNESS = gzip.decompress(base64.b64decode("@@HARNESS@@"))
CASES = gzip.decompress(base64.b64decode("@@CASES@@"))


def stop(code):
    print(json.dumps({"status": "model-comparison-refused", "code": code}), flush=True)
    raise SystemExit(1)


def require(ok, code):
    if ok is not True: stop(code)


def sha(data): return hashlib.sha256(data).hexdigest()


def docker(*args, timeout=60):
    return subprocess.run([*DOCKER, *args], capture_output=True, timeout=timeout, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})


def verify():
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    require(sha(HARNESS) == HARNESS_SHA and sha(CASES) == CASES_SHA, "PACKAGE_CHANGED")
    require(sha((RUNTIME / "ai-deployment-manifest.json").read_bytes()) == RUNTIME_MANIFEST, "RUNTIME_CHANGED")
    require(sha((RUNTIME / PERSON).read_bytes()) == PERSON_SHA, "PERSON_IMAGE_CHANGED")
    image = docker("image", "inspect", "--format", "{{.Id}}", AGENT_IMAGE)
    require(image.returncode == 0 and image.stdout.decode().strip() == AGENT_IMAGE, "AGENT_IMAGE_MISSING")
    running = docker("ps", "--filter", "name=^/" + NAME + "$", "--format", "{{.ID}}")
    require(running.returncode == 0 and not running.stdout.strip(), "COMPARISON_CONTAINER_EXISTS")


def stage(folder):
    """Readable-by-container copies of the inputs (container runs as uid 1000); the photo is re-verified."""
    person = (RUNTIME / PERSON).read_bytes()
    require(sha(person) == PERSON_SHA, "PERSON_IMAGE_CHANGED")
    for name, data in (("harness.py", HARNESS), ("cases.json", CASES), ("person.png", person)):
        path = folder / name
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444), "wb") as out:
            out.write(data); out.flush(); os.fsync(out.fileno())
        os.chmod(path, 0o444)


def container(folder, out, network):
    return [*DOCKER, "run", "--rm", "-i", "--name", NAME + ("-check" if network == "none" else ""), "--network", network,
        "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=268435456", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
        "--user", "1000:1000", "--memory", "1g", "--pids-limit", "256",
        "-v", f"{folder}/harness.py:/harness/harness.py:ro", "-v", f"{folder}/cases.json:/inputs/cases.json:ro",
        "-v", f"{folder}/person.png:/inputs/person.png:ro", *(["-v", f"{out}:/out:rw"] if out else []),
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
        require(result.returncode == 0 and lines and json.loads(lines[-1]).get("status") == "model-comparison-check-passed", "HARNESS_CHECK_FAILED")
        key = read_key(); readable = len(key) > 0; key[:] = b"\0" * len(key)  # Proven readable; never sent anywhere.
        print(json.dumps({"status": "model-comparison-check-passed", "agentImage": AGENT_IMAGE, "runtimeManifest": RUNTIME_MANIFEST,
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
        "--property=RuntimeMaxSec=9000", "--property=StandardInput=null", "--property=StandardOutput=append:" + str(PRIVATE / "progress.log"),
        "--property=StandardError=append:" + str(PRIVATE / "progress.log"), "/usr/bin/python3", "-I", "-B", "-u", str(PRIVATE / "run.py"), "execute"],
        capture_output=True, timeout=20)
    require(result.returncode == 0, "LAUNCH_UNCONFIRMED_DO_NOT_RERUN")
    print(json.dumps({"status": "model-comparison-launched", "unit": NAME, "log": str(PRIVATE / "progress.log"), "expectedMinutes": "40-90"}))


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
    print(json.dumps({"status": "model-comparison-started", "at": time.time()}), flush=True)
    process = subprocess.Popen(container(inputs, out, "bridge"), stdin=subprocess.PIPE, stdout=sys.stdout, stderr=subprocess.STDOUT,
                               env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    try:
        frame = bytearray(b'{"arkApiKey":"') + key + b'"}\n'
        process.stdin.write(bytes(frame)); process.stdin.close()
    finally:
        key[:] = b"\0" * len(key)
        frame[:] = b"\0" * len(frame)
    try:
        code = process.wait(timeout=8400)
    except subprocess.TimeoutExpired:
        docker("kill", NAME); code = process.wait(timeout=60)
    require((out / "results.json").exists(), "RESULTS_MISSING_EXIT_" + str(code))
    with tarfile.open(RESULT, "x:gz") as archive:
        for path in sorted(out.iterdir()):
            require(path.is_file() and not path.is_symlink(), "RESULT_FILE_UNEXPECTED")
            archive.add(path, arcname=NAME + "/" + path.name)
    os.chown(RESULT, 1000, 1000); os.chmod(RESULT, 0o640)
    summary = json.loads((out / "results.json").read_text(encoding="utf-8"))
    print(json.dumps({"status": "model-comparison-finished", "exit": code, "result": str(RESULT), "resultSha256": sha(RESULT.read_bytes()),
        "calls": {pair["pair"]["id"]: pair["calls"] for pair in summary["pairs"]},
        "unresolved": {pair["pair"]["id"]: len(pair["unresolved"]) for pair in summary["pairs"]}}), flush=True)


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
