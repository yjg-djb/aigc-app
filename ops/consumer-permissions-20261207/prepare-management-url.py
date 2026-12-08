"""Install the systemd-provided management URL on the service's volatile mount."""
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path


RUNTIME = Path("/run/ido-independent-b5edd609-runtime")
DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
MANAGER_UID = 1000


def prepare(source, runtime):
    if os.geteuid() != 0 or subprocess.check_output(
        ["findmnt", "-n", "-o", "FSTYPE", "-T", str(runtime.parent)], text=True
    ).strip() != "tmpfs":
        raise ValueError("Management material requires root and a volatile filesystem")
    runtime.mkdir(mode=0o700, exist_ok=True)
    if runtime.is_symlink() or runtime.stat().st_uid != 0 or runtime.stat().st_mode & 0o077:
        raise ValueError("Invalid runtime directory")
    with source.open("rb") as stream:
        value = stream.read(512)
        if stream.read(1) or not re.fullmatch(
            rb"postgresql://ido_management_operations:[a-f0-9]{64}@app-db:5432/" + DATABASE.encode() + rb"\n?", value
        ):
            raise ValueError("Management credential has the wrong service binding")
    path = runtime / "management-operations.url"
    if path.is_symlink():
        raise ValueError("Unexpected management credential target")
    if path.exists() and path.stat().st_uid == MANAGER_UID and path.stat().st_mode & 0o777 == 0o400 and path.read_bytes() == value:
        return
    fd, filename = tempfile.mkstemp(prefix=".management-operations-", dir=runtime)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(value)
            stream.flush()
            os.fchown(stream.fileno(), MANAGER_UID, MANAGER_UID)
            os.fchmod(stream.fileno(), 0o400)
            os.fsync(stream.fileno())
        os.replace(filename, path)
    finally:
        Path(filename).unlink(missing_ok=True)


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), RUNTIME)
