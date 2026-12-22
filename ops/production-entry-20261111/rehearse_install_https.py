"""Real Linux/Nginx 1.24 HTTPS activation rehearsal, isolated from all host services."""
import hashlib
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import sys
import uuid

HERE = Path(__file__).resolve().parent
BASE = "nginx@sha256:77e5d4a6ad906c5d3793764085706577fa705b1dc6f244ea0241c4b5e2155385"
IMAGE = "ido-api-http-installer-test:nginx124-python"
DOCKERFILE = "FROM " + BASE + "\nRUN apk add --no-cache python3 openssl\nLABEL io.ido.test-purpose=\"http-entry-installer-posix\"\n"
RUN = uuid.uuid4().hex
NAME = "ido-https-install-test-" + RUN[:12]
LABEL = "io.ido.https-installer-test"


def docker(*args, timeout=120, **kwargs):
    return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=timeout, **kwargs)


def main():
    detail = docker("image", "inspect", IMAGE)
    if detail.returncode != 0:
        built = docker("build", "--pull=false", "--tag", IMAGE, "-", input=DOCKERFILE, timeout=240)
        if built.returncode:
            print(built.stderr[-6000:], file=sys.stderr)
            raise RuntimeError("LOCAL_TEST_IMAGE_BUILD_FAILED")
        detail = docker("image", "inspect", IMAGE)
    detail.check_returncode()
    image = json.loads(detail.stdout)[0]
    assert image["Config"]["Labels"]["io.ido.test-purpose"] == "http-entry-installer-posix"
    base_result = docker("image", "inspect", BASE)
    base_result.check_returncode()
    base_layers = json.loads(base_result.stdout)[0]["RootFS"]["Layers"]
    assert image["RootFS"]["Layers"][:len(base_layers)] == base_layers, "TEST_IMAGE_BASE_CHANGED"
    source_names = ("install-http.py", "http-entry.conf.in", "install-https.py", "render.py", "entry.conf.in", "api-renewal-deploy-hook.sh.in", "test_install_http.py", "test_install_https.py", "rehearse_install_https.py", "package-https.py")
    before_sources = {name: hashlib.sha256((HERE/name).read_bytes()).hexdigest() for name in source_names}
    command = ["run", "--rm", "--pull=never", "--name", NAME, "--label", LABEL + "=" + RUN,
               "--network=none", "--read-only", "--cap-drop=ALL", "--cap-add=SETUID", "--cap-add=SETGID",
               "--security-opt=no-new-privileges", "--user=0:0", "--memory=256m", "--pids-limit=96",
               "--tmpfs", "/etc/nginx:rw,nosuid,size=8m,mode=755",
               "--tmpfs", "/etc/letsencrypt:rw,nosuid,size=8m,mode=755",
               "--tmpfs", "/var/lib:rw,nosuid,size=8m,mode=755",
               "--tmpfs", "/var/log/nginx:rw,nosuid,size=8m,mode=755",
               "--tmpfs", "/var/cache/nginx:rw,nosuid,size=8m,mode=755",
               "--tmpfs", "/tmp:rw,nosuid,size=16m,mode=1777",
               "--mount", "type=bind,source=" + str(HERE) + ",target=/workspace/ops/production-entry-20261111,readonly",
               "--env", "IDO_HTTP_INSTALL_ISOLATED=1", "--env", "IDO_HTTPS_INSTALL_ISOLATED=1", "--entrypoint", "python3", image["Id"],
               "-I", "-B", "/workspace/ops/production-entry-20261111/test_install_https.py"]
    result = docker(*command, timeout=240)
    for line in result.stdout.splitlines():
        if line.startswith("IDO_HTTPS_TEST_RESULT="):
            print(line)
    print(result.stderr, end="", file=sys.stderr)
    logdir = HERE.parents[1] / ".tmp"
    logdir.mkdir(exist_ok=True)
    (logdir / ("https-install-test-" + RUN + ".log")).write_text(result.stdout + result.stderr, encoding="utf-8")
    result.check_returncode()
    assert before_sources == {name: hashlib.sha256((HERE/name).read_bytes()).hexdigest() for name in source_names}, "SOURCES_CHANGED_DURING_REHEARSAL"
    records = [line.removeprefix("IDO_HTTPS_TEST_RESULT=") for line in result.stdout.splitlines() if line.startswith("IDO_HTTPS_TEST_RESULT=")]
    assert len(records) == 1
    proof = json.loads(records[0])
    assert proof["passed"] and proof["testsRun"] >= 10 and proof["skipped"] == 0
    proof.update({"observedAt": datetime.now(timezone.utc).isoformat(), "baseImage": BASE, "testImageId": image["Id"],
                  "dockerfileSha256": hashlib.sha256(DOCKERFILE.encode()).hexdigest(),
                  "sourceFiles": before_sources,
                  "network": "none", "hostPorts": 0, "onlineServicesChanged": False,
                  "certificateIssued": False, "mobileBuilds": 0,
                  "systemd": "isolated adapter: reload invokes actual fixture nginx -s reload; not host systemd",
                  "scope": "POSIX filesystem, HTTPS activation, real nginx client/upstream TLS and preserved HTTP/default sites; synthetic upstream, not real business acceptance"})
    target = HERE / "https-install-validation-v1.json"
    target.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("Evidence: " + str(target))


if __name__ == "__main__":
    try:
        main()
    finally:
        # A CLI timeout must not leave our isolated fixture container running.
        found = docker("inspect", NAME, timeout=20)
        if found.returncode == 0:
            item = json.loads(found.stdout)[0]
            if item["Config"].get("Labels", {}).get(LABEL) != RUN:
                raise RuntimeError("TEST_CONTAINER_OWNERSHIP_CHANGED")
            docker("rm", "-f", NAME, timeout=20).check_returncode()
