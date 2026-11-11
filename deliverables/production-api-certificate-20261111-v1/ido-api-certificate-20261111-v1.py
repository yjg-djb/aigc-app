# Review source commit: 5eb5263829267b80dfc6b04db3f7f6b653ddd7d3
"""Issue one independent API certificate. No installer, reload or old-lineage renewal."""
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import subprocess
import sys

DOMAIN = "api.fcztcx.com"
NAME = "ido-production-api"
SERVER = "https://acme-v02.api.letsencrypt.org/directory"
SAFE_KEYS = {"max-log-backups", "email", "rsa-key-size", "key-type", "elliptic-curve",
             "agree-tos", "non-interactive", "text", "quiet", "verbose", "preconfigured-renewal"}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def configuration_keys(raw):
    keys = set()
    for line in raw.decode("utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith(("#", ";")):
            continue
        match = re.fullmatch(r"([A-Za-z][A-Za-z0-9_-]*)(?:(?:\s*[=:]\s*|\s+).*)?", line)
        require(match is not None, "CONFIG_LINE_REQUIRES_REVIEW")
        key = match[1].lower().replace("_", "-")
        require(key in SAFE_KEYS, "CONFIG_KEY_REQUIRES_REVIEW:" + key)
        keys.add(key)
    return keys


def controlled_directory(path):
    require(path.is_absolute(), "DIRECTORY_NOT_ABSOLUTE")
    for directory in reversed((path, *path.parents)):
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
                and not info.st_mode & 0o022, "DIRECTORY_REQUIRES_REVIEW")


def prepare(binary, base, webroot, config_files):
    for path in config_files:
        if not os.path.lexists(path):
            continue
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
                    and not info.st_mode & 0o022 and info.st_size <= 65536,
                    "CONFIG_FILE_REQUIRES_REVIEW")
            raw = stream.read(65537)
        require(len(raw) <= 65536, "CONFIG_TOO_LARGE")
        configuration_keys(raw)
    for path in (base, webroot, webroot / ".well-known/acme-challenge"):
        controlled_directory(path)
    for path in (base / "live" / NAME, base / "archive" / NAME, base / "renewal" / (NAME + ".conf")):
        require(not os.path.lexists(path), "CERTIFICATE_PATH_ALREADY_EXISTS")
    accounts = base / "accounts/acme-v02.api.letsencrypt.org/directory"
    controlled_directory(accounts)
    entries = list(accounts.iterdir())
    require(len(entries) == 1 and re.fullmatch(r"[0-9a-f]{32}", entries[0].name),
            "EXPECTED_ONE_EXISTING_ACCOUNT")
    controlled_directory(entries[0])
    return [binary, "certonly", "--non-interactive", "--webroot", "--webroot-path", str(webroot),
            "--domain", DOMAIN, "--cert-name", NAME, "--server", SERVER,
            "--account", entries[0].name, "--config-dir", str(base),
            "--work-dir", "/var/lib/letsencrypt", "--logs-dir", "/var/log/letsencrypt",
            "--config", "/dev/null", "--no-directory-hooks", "--key-type", "rsa", "--rsa-key-size", "2048"]


def default_configuration_files(base):
    xdg = os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))
    require(bool(xdg) and Path(xdg).is_absolute() and not any(c in xdg for c in "~*?[]"),
            "XDG_CONFIG_PATH_REQUIRES_REVIEW")
    user_config = Path(xdg) / "letsencrypt/cli.ini"
    return (base / "cli.ini", user_config)


def main():
    require(len(sys.argv) == 1 and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_USER_OR_ARGUMENTS")
    binary = shutil.which("certbot")
    require(binary == "/usr/bin/certbot", "SYSTEM_CERTBOT_PATH_REQUIRES_REVIEW")
    base = Path("/etc/letsencrypt")
    command = prepare(binary, base, Path("/var/lib/letsencrypt/ido-production-api"),
                      default_configuration_files(base))
    subprocess.run([binary, "--version"], check=True)
    subprocess.run(command, check=True)
    certificate = base / "live" / NAME / "fullchain.pem"
    require(certificate.is_file(), "CERTBOT_RETURNED_WITHOUT_CERTIFICATE")
    subprocess.run(["/usr/bin/openssl", "x509", "-in", str(certificate), "-noout", "-dates", "-ext", "subjectAltName"], check=True)
    print("IDO_API_CERTIFICATE_ISSUED_HTTPS_PENDING", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("STOP: " + (str(error) if isinstance(error, RuntimeError) else type(error).__name__), flush=True)
        raise SystemExit(1)
