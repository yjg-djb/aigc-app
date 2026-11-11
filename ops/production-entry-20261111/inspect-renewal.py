"""Read only selected Certbot renewal fields; never prints credentials or hook commands."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat


def project(data):
    fields = {}
    for line in data.decode("utf-8").splitlines():
        key, sep, value = line.strip().partition("=")
        key, value = key.strip(), value.strip()
        if not sep:
            continue
        if key in ("authenticator", "installer"):
            fields[key] = value if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value) else "omitted"
        elif key == "webroot_path" or key in ("staging.fcztcx.com", "fcztcx.com", "www.fcztcx.com"):
            fields[key] = value if re.fullmatch(r"/[A-Za-z0-9_./-]+,?", value) and ".." not in value.split("/") else "omitted"
        elif key in ("pre_hook", "post_hook", "renew_hook", "deploy_hook"):
            fields[key] = {"configured": bool(value), "commandSha256": hashlib.sha256(value.encode()).hexdigest()}
    return fields


def main():
    assert os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER"
    for name in ("staging.fcztcx.com", "fcztcx-official"):
        path = Path("/etc/letsencrypt/renewal") / (name + ".conf")
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(stream.fileno())
                assert stat.S_ISREG(info.st_mode) and info.st_size <= 65536, "RENEWAL_FILE_INVALID"
                data = stream.read(65537)
            assert len(data) <= 65536, "RENEWAL_FILE_TOO_LARGE"
            print(json.dumps({"certificate": name, "sha256": hashlib.sha256(data).hexdigest(), "fields": project(data)}))
        except Exception as error:
            print(json.dumps({"certificate": name, "status": "read-failed", "errorType": type(error).__name__}))


if __name__ == "__main__":
    main()
