"""Linux-only runner: mount fixtures over /etc and host-key store in private namespaces.

Only synthetic credentials; no host directory creation, key reads or service changes.
"""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]


def run(args):
    subprocess.run(args, check=True, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    assert sys.platform == "linux" and os.geteuid() == 0
    if sys.argv[1:] == ["--run"]:
        return subprocess.run(["/usr/bin/unshare", "--mount", "--net", "--uts", "--fork", "--kill-child",
                               "/usr/bin/python3", "-I", "-B", str(Path(__file__).resolve()), "--inside"],
                              timeout=180).returncode
    assert sys.argv[1:] == ["--inside"]
    for kind in ("mnt", "net", "uts"):
        assert os.readlink("/proc/self/ns/" + kind) != os.readlink("/proc/1/ns/" + kind)
    run(["/usr/bin/mount", "--make-rprivate", "/"])
    for path in ("/etc", "/var/lib/systemd"):
        run(["/usr/bin/mount", "-t", "tmpfs", "-o", "mode=755,nosuid,nodev,size=8m", "tmpfs", path])
    Path("/etc/machine-id").write_text("a" * 32 + "\n")
    Path("/etc/nginx").mkdir(mode=0o755)
    run(["/usr/bin/hostname", "ido-staging-app-01"])
    return subprocess.run(["/usr/bin/python3", "-I", "-B", "-m", "unittest", "discover", "-s",
                           str(ROOT / "tests/ops"), "-p", "test_mobile_candidate_linux_receive.py", "-v"],
                          env={"PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C", "IDO_RECEIVE_TEST": "1"},
                          timeout=150).returncode


if __name__ == "__main__":
    sys.exit(main())
