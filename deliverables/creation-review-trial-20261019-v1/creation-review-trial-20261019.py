"""IDO creation-review trial 2026-10-19 (host side). Upload to /home/ecs-user/ and run as root.

  check    zero cost: verifies host, runtime and the new engine image, reads the two failed creations (read-only),
           runs the harness offline inside the new image, proves the key is readable as the service user, then
           wipes it unsent.
  launch   one shot: starts the paid trial as a transient systemd unit; refuses if it ever ran before.
  status   prints the unit state and the last progress lines.
Paid calls are hard-capped inside the harness (8 images, 4 reviews). The Ark key is read only from the runtime's
protected credential, passed once on the container's stdin and never logged. Nothing is written to the catalog, the
business database, live tasks or live configuration; the live services keep running unchanged; no mobile build.
"""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tarfile
import time

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
RUNTIME = Path("/srv/ido-mobile-candidate-v1/creation-review-20261019-v1")
RUNTIME_MANIFEST = "46fc24236ba3c175acf49d3158e9a3ef0e13b5a93d24b6783267baeb5e879cce"
AGENT_IMAGE = "sha256:bf4ebb4f1c10d1bff83d2ca2241166ee573a8dfb767410bee1f9347f3183e886"  # Built 2026-10-19, not yet live.
CASES = {"4b908a2c": "gorilla-front-print", "ea49f486": "grassland-chest-embroidery"}  # The creations that failed live.
NAME = "ido-creation-review-trial-20261019"
PRIVATE = Path("/var/lib/" + NAME)
RESULT = Path("/home/ecs-user/creation-review-trial-20261019-results.tar.gz")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
HARNESS_SHA = "2312acc7af6e5d99c573dc941a6891010c2da927046994b96dd6fbfe7a6ed7f4"
HARNESS = gzip.decompress(base64.b64decode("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"))


def stop(code):
    print(json.dumps({"status": "creation-review-trial-refused", "code": code}), flush=True)
    raise SystemExit(1)


def require(ok, code):
    if ok is not True: stop(code)


def sha(data): return hashlib.sha256(data).hexdigest()


def docker(*args, timeout=60):
    return subprocess.run([*DOCKER, *args], capture_output=True, timeout=timeout, env=ENV)


def verify():
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    require(sha(HARNESS) == HARNESS_SHA, "PACKAGE_CHANGED")
    require(sha((RUNTIME / "ai-deployment-manifest.json").read_bytes()) == RUNTIME_MANIFEST, "RUNTIME_CHANGED")
    image = docker("image", "inspect", "--format", "{{.Id}}", AGENT_IMAGE)
    require(image.returncode == 0 and image.stdout.decode().strip() == AGENT_IMAGE, "AGENT_IMAGE_MISSING")
    running = docker("ps", "--filter", "name=^/" + NAME + "$", "--format", "{{.ID}}")
    require(running.returncode == 0 and not running.stdout.strip(), "TRIAL_CONTAINER_EXISTS")


def sql(statement):
    r = subprocess.run([*DOCKER, "exec", "-i", "ido-mobile-candidate-v1-" + ID + "-app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB,
                        "-v", "ON_ERROR_STOP=1"], input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(),
                       capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    require(r.returncode == 0 and bool(out), "CASE_QUERY_FAILED")
    return json.loads(out.splitlines()[-1])


def cases():
    """The two failed creations' own brief and composition, read-only."""
    schema = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
    require(isinstance(schema, list) and len(schema) == 1, "TASK_TABLE_AMBIGUOUS")
    where = " OR ".join(f"id::text LIKE '{prefix}%'" for prefix in CASES)
    rows = sql(f"""SELECT coalesce(json_agg(json_build_object('id', id::text,
        'brief', snapshot #> '{{context,intermediate_results,creative_agent,design_brief}}',
        'composition', jsonb_path_query_first(snapshot->'context'->'input', '$.**.composition')) ORDER BY id),'[]'::json)
        FROM {schema[0]}.agent_runtime_tasks WHERE status='failed' AND ({where})""")
    found = [{"key": CASES[row["id"][:8]], "brief": row["brief"], "composition": row["composition"]} for row in rows if row["id"][:8] in CASES]
    require(len(found) == 2 and all(row["brief"] and row["composition"] for row in found), "CASES_NOT_FOUND")
    return json.dumps(sorted(found, key=lambda row: row["key"]), ensure_ascii=False).encode()


def stage(folder):
    """Readable-by-container copies of the inputs (container runs as uid 1000)."""
    for name, data in (("harness.py", HARNESS), ("cases.json", cases())):
        path = folder / name
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444), "wb") as out:
            out.write(data); out.flush(); os.fsync(out.fileno())
        os.chmod(path, 0o444)


def container(folder, out, network):
    return [*DOCKER, "run", "--rm", "-i", "--name", NAME + ("-check" if network == "none" else ""), "--network", network,
        "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=268435456", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
        "--user", "1000:1000", "--memory", "1g", "--pids-limit", "256",
        "-v", f"{folder}/harness.py:/harness/harness.py:ro", "-v", f"{folder}/cases.json:/inputs/cases.json:ro",
        *(["-v", f"{out}:/out:rw"] if out else []),
        "--entrypoint", "python", AGENT_IMAGE, "-I", "-B", "/harness/harness.py"]


def check():
    verify()
    folder = Path("/run/" + NAME + "-check")
    if folder.exists(): shutil.rmtree(folder)
    folder.mkdir(mode=0o755)
    try:
        stage(folder)
        result = subprocess.run(container(folder, None, "none"), input=b'{"mode":"check"}\n', capture_output=True, timeout=180, env=ENV)
        lines = [line for line in result.stdout.decode(errors="replace").splitlines() if line.startswith("{")]
        require(result.returncode == 0 and bool(lines) and json.loads(lines[-1]).get("status") == "creation-review-trial-check-passed", "HARNESS_CHECK_FAILED")
        key = read_key(); readable = len(key) > 0; key[:] = b"\0" * len(key)  # Proven readable; never sent anywhere.
        print(json.dumps({"status": "creation-review-trial-check-passed", "agentImage": AGENT_IMAGE, "runtimeManifest": RUNTIME_MANIFEST,
                          "harness": json.loads(lines[-1]), "paidCalls": 0, "credentialReadable": readable, "credentialSent": False}, ensure_ascii=False))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def launch():
    verify()
    require(not (PRIVATE / "out").exists() and not RESULT.exists(), "ALREADY_RAN_NO_RETRY")  # One paid run only.
    if PRIVATE.exists():  # A previous launch stopped before any paid call; keep its log beside the new one.
        active = subprocess.run(["/usr/bin/systemctl", "is-active", NAME + ".service"], capture_output=True, timeout=10)
        require(active.stdout.strip() != b"active", "TRIAL_STILL_RUNNING")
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
    print(json.dumps({"status": "creation-review-trial-launched", "unit": NAME, "log": str(PRIVATE / "progress.log"), "expectedMinutes": "5-15"}))


def read_key():
    """As the service user, exactly like the supervisor: systemd grants only ecs-user the credential ACL."""
    program = ("import importlib.util,sys;from pathlib import Path;"
        "p=Path(" + repr(str(RUNTIME)) + ")/'runtime/linux-ai-credentials.py';"
        "s=importlib.util.spec_from_file_location('ido_trial_ai_credentials',p);"
        "m=importlib.util.module_from_spec(s);s.loader.exec_module(m);c=m.read_credentials(" + repr(ID) + ")\n"
        "try:sys.stdout.buffer.write(bytes(c.values['ARK_API_KEY']))\nfinally:c.close()")
    result = subprocess.run(["/usr/sbin/runuser", "-u", "ecs-user", "--", "/usr/bin/python3", "-I", "-B", "-c", program],
                            capture_output=True, timeout=30, env=ENV)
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
    print(json.dumps({"status": "creation-review-trial-started", "at": time.time()}), flush=True)
    process = subprocess.Popen(container(inputs, out, "bridge"), stdin=subprocess.PIPE, stdout=sys.stdout, stderr=subprocess.STDOUT, env=ENV)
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
    print(json.dumps({"status": "creation-review-trial-finished", "exit": code, "result": str(RESULT), "resultSha256": sha(RESULT.read_bytes()),
        "used": summary["used"], "unresolved": summary["unresolved"],
        "cases": {row["case"]: row["status"] for row in summary["cases"]}}, ensure_ascii=False), flush=True)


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
