"""IDO paid model comparison 2026-10-17 (host side). Upload to /home/ecs-user/ and run as root.

  check    zero cost: verifies host, runtime, images and the embedded harness inside the live agent image
           with no network; proves the key is readable as the service user, then wipes it unsent.
  launch   one shot: starts the paid run as a transient systemd unit; refuses if it ever ran before.
  status   prints the unit state and the last progress lines.
Paid calls are capped inside the harness (per model pair: 24 images, 30 visual checks). The Ark key is read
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
NAME = "ido-model-comparison-20261017"
PRIVATE = Path("/var/lib/" + NAME)
RESULT = Path("/home/ecs-user/model-comparison-20261017-results.tar.gz")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
HARNESS_SHA = "c2a983b989ba41fded1edfeb5301b38396d0b102a3cbab8190c7507f4b58d1f0"
CASES_SHA = "b429fbbbf396298d8ca5a6d5953bf95f6ac61bb1ab5d07014f8c762e136088fa"
HARNESS = gzip.decompress(base64.b64decode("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"))
CASES = gzip.decompress(base64.b64decode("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"))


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
