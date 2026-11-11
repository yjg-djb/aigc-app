"""Render the additive API entry only. Never reads keys, edits nginx, or reloads services."""
import argparse
import hashlib
import json
import re
from pathlib import Path, PurePosixPath

API_HOST = "api.fcztcx.com"
LEGACY_HOST = "staging.fcztcx.com"
UPSTREAM = "https://127.0.0.1:18443"
PREFIX = "/mobile-candidate/app-api"
ACME_WEBROOT = "/var/lib/letsencrypt/ido-production-api"


def certificate_path(value):
    # References only. nginx metacharacters, substitutions and traversal are not inputs.
    if not isinstance(value, str) or not re.fullmatch(r"/etc/nginx/[A-Za-z0-9_./-]+", value):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    if str(PurePosixPath(value)) != value or any(p in (".", "..") for p in value.split("/")):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    if not value.endswith(".pem"):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    return value


def render(certificate, private_key, authority):
    paths = [certificate_path(p) for p in (certificate, private_key, authority)]
    if len(set(paths)) != 3:
        raise ValueError("ENTRY_CERTIFICATE_PATH_COLLISION")
    text = (Path(__file__).parent / "entry.conf.in").read_text(encoding="utf-8")
    for key, value in zip(("CERTIFICATE", "PRIVATE_KEY", "AUTHORITY"), paths):
        text = text.replace("@@" + key + "@@", value)
    if "@@" in text:
        raise ValueError("ENTRY_TEMPLATE_UNRESOLVED")
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--certificate", required=True)
    parser.add_argument("--private-key", required=True)
    parser.add_argument("--authority", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    raw = render(args.certificate, args.private_key, args.authority).encode()
    # No overwrite or installation behavior. The caller chooses a new local review file.
    with args.output.open("xb") as stream:
        stream.write(raw)
    print(json.dumps({"status": "entry-rendered-not-installed", "sha256": hashlib.sha256(raw).hexdigest(),
                      "apiBaseUrl": "https://" + API_HOST, "upstream": UPSTREAM, "acmeWebroot": ACME_WEBROOT,
                      "certificateIssued": False, "renewalInstalled": False,
                      "legacyIssuerChanged": False, "notifyUrlChanged": False,
                      "servicesChanged": False, "publicAdmissionApproved": False}))


if __name__ == "__main__":
    main()
