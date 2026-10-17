"""Rehearse the sealed host launcher in a disposable Linux container (never the server).

  docker run --rm --hostname ido-staging-app-01 -v <this folder>:/harness:ro python:3.12-slim-bookworm \
      python3 -I -B /harness/test_host.py
Docker, systemd and the credential reader are stand-ins; the launcher bytes are the packaged ones with only the
runtime manifest and photo digests re-pinned to the fixture.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

assert Path("/.dockerenv").exists(), "NEVER_RUN_ON_SERVER"
spec = importlib.util.spec_from_file_location("package", "/harness/prepare-package.py")
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
KEY = "synthetic_Key-0123456789abcdef"
RUNTIME = Path("/srv/ido-mobile-candidate-v1/mainline-ai-20261017-v1")
LOG = Path("/tmp/fake-calls.log")


def write(path, text, mode=0o755):
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True); path.write_text(text); path.chmod(mode)


def setup():
    subprocess.run(["useradd", "-m", "-u", "1000", "ecs-user"], check=False, capture_output=True)
    (RUNTIME / "operations").mkdir(parents=True, exist_ok=True)
    (RUNTIME / "ai-deployment-manifest.json").write_bytes(b'{"fixture":true}')
    (RUNTIME / "operations/ai-digital-model-v1.png").write_bytes(b"\x89PNG fixture person")
    write("/usr/sbin/runuser", "#!/bin/sh\n[ \"$2\" = ecs-user ] || exit 9\nprintf '%s' '" + KEY + "'\n")
    write("/usr/bin/systemd-run", "#!/bin/sh\necho \"systemd-run $*\" >> " + str(LOG) + "\n")
    write("/usr/bin/systemctl", "#!/bin/sh\necho \"systemctl $*\" >> " + str(LOG) + "\n[ \"$1\" = is-active ] && echo inactive\n"
          "[ \"$1\" = show ] && echo ActiveState=inactive\nexit 0\n")
    write("/usr/bin/docker", '''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
open("/tmp/fake-calls.log", "a").write("docker " + " ".join(a for a in args if "arkApiKey" not in a) + "\\n")
if args[2:4] == ["image", "inspect"]: print(args[-1]); sys.exit(0)
if args[2] == "ps" or args[2] == "kill": sys.exit(0)
assert args[2] == "run" and "--read-only" in args and "--cap-drop" in args and args[args.index("--user") + 1] == "1000:1000"
mounts = dict(reversed(args[i + 1].split(":")[:2]) for i, a in enumerate(args) if a == "-v")
for name in ("/harness/harness.py", "/inputs/cases.json", "/inputs/person.png"):
    assert os.stat(mounts[name]).st_mode & 0o444 == 0o444, name
frame = json.loads(sys.stdin.readline())
if frame == {"mode": "check"}:
    assert args[args.index("--network") + 1] == "none"
    print(json.dumps({"status": "model-comparison-check-passed", "pairs": ["A", "B", "C"], "cases": 6})); sys.exit(0)
assert set(frame) == {"arkApiKey"} and args[args.index("--network") + 1] == "bridge"
open("/tmp/fake-received-key", "w").write(frame["arkApiKey"])
out = mounts["/out"]
print(json.dumps({"status": "model-comparison-progress", "pair": "A", "case": "tshirt"}), flush=True)
open(out + "/A-tshirt-creation.png", "wb").write(b"png")
json.dump({"pairs": [{"pair": {"id": p}, "calls": {"image": 12, "vision": 12}, "unresolved": []} for p in "ABC"]}, open(out + "/results.json", "w"))
''')


def run(action, digest):
    text = P.command(digest, action, "#").splitlines()[1].removeprefix("sudo -n ")
    return subprocess.run(["sh", "-c", text], capture_output=True, text=True, timeout=120)


def main():
    setup()
    raw = P.build().decode()
    for old, new in (("645b42082864fbae73ded5fa16f42358b54bcfb1663c002df2cb13bc42c76c2e", hashlib.sha256(b'{"fixture":true}').hexdigest()),
                     ("079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847", hashlib.sha256(b"\x89PNG fixture person").hexdigest())):
        assert raw.count(old) == 1; raw = raw.replace(old, new)
    path = Path("/home/ecs-user/" + P.NAME); path.write_text(raw)
    digest = hashlib.sha256(raw.encode()).hexdigest()

    checked = run("check", digest)
    result = json.loads(checked.stdout.strip().splitlines()[-1])
    assert result["status"] == "model-comparison-check-passed" and result["credentialReadable"] is True and result["credentialSent"] is False, checked
    assert KEY not in checked.stdout + checked.stderr and not Path("/run/ido-model-comparison-20261017-v2-check").exists()

    launched = run("launch", digest)
    assert json.loads(launched.stdout.strip().splitlines()[-1])["status"] == "model-comparison-launched", launched
    private = Path("/var/lib/ido-model-comparison-20261017-v2")
    assert (private / "run.py").read_text() == raw and oct((private / "run.py").stat().st_mode & 0o777) == "0o400"
    calls = LOG.read_text()
    assert "systemd-run --unit=ido-model-comparison-20261017-v2" in calls and str(private / "run.py") + " execute" in calls

    # What the transient unit runs.
    executed = subprocess.run(["python3", "-I", "-B", "-u", str(private / "run.py"), "execute"], capture_output=True, text=True, timeout=120)
    final = json.loads(executed.stdout.strip().splitlines()[-1])
    assert final["status"] == "model-comparison-finished" and final["calls"]["B"] == {"image": 12, "vision": 12}, executed
    assert Path("/tmp/fake-received-key").read_text() == KEY  # Delivered once on stdin.
    assert KEY not in executed.stdout + executed.stderr + LOG.read_text()
    result_path = Path("/home/ecs-user/model-comparison-20261017-v2-results.tar.gz")
    assert result_path.stat().st_uid == 1000 and oct(result_path.stat().st_mode & 0o777) == "0o640"
    with tarfile.open(result_path) as archive:
        assert sorted(archive.getnames()) == ["ido-model-comparison-20261017-v2/A-tshirt-creation.png", "ido-model-comparison-20261017-v2/results.json"]

    again = run("launch", digest)
    assert "ALREADY_RAN_NO_RETRY" in again.stdout and again.returncode != 0  # Never a second paid run.
    tampered = run("check", "0" * 64)
    assert "upload changed" in tampered.stderr

    # An unpaid failure (key unreadable) must leave the one real attempt available.
    shutil.rmtree(private); result_path.unlink(); Path("/tmp/fake-received-key").unlink()
    write("/usr/sbin/runuser", "#!/bin/sh\nexit 1\n")
    assert json.loads(run("launch", digest).stdout.strip().splitlines()[-1])["status"] == "model-comparison-launched"
    failed = subprocess.run(["python3", "-I", "-B", "-u", str(private / "run.py"), "execute"], capture_output=True, text=True, timeout=60)
    assert "CREDENTIAL_READ_FAILED" in failed.stdout and not (private / "out").exists() and not Path("/tmp/fake-received-key").exists()
    write("/usr/sbin/runuser", "#!/bin/sh\nprintf '%s' '" + KEY + "'\n")
    relaunched = run("launch", digest)
    assert json.loads(relaunched.stdout.strip().splitlines()[-1])["status"] == "model-comparison-launched", relaunched
    assert any(p.name.startswith("ido-model-comparison-20261017-v2-unpaid-") for p in Path("/var/lib").iterdir())
    print(json.dumps({"status": "host-rehearsal-passed", "checks": 14}))


if __name__ == "__main__":
    main()
