"""Render the additive API entry only. Never reads keys, edits nginx, or reloads services."""
import argparse
import hashlib
import ipaddress
import json
import os
import re
from pathlib import Path, PurePosixPath

API_HOST = "api.fcztcx.com"
LEGACY_HOST = "staging.fcztcx.com"
UPSTREAM = "https://127.0.0.1:18443"
REVOKE_UPSTREAM_ENV = "IDO_KEYCLOAK_REVOKE_UPSTREAM"
PRIVATE_NETWORKS = tuple(ipaddress.IPv4Network(cidr) for cidr in
                         ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
PREFIX = "/mobile-candidate/app-api"
ACME_WEBROOT = "/var/lib/letsencrypt/ido-production-api"
CERTIFICATE_LINEAGE = "/etc/letsencrypt/live/ido-production-api"
LINEAGE_PATHS = {"CERTIFICATE": CERTIFICATE_LINEAGE + "/fullchain.pem",
                 "PRIVATE_KEY": CERTIFICATE_LINEAGE + "/privkey.pem"}


def certificate_path(value, role=None):
    # References only. nginx metacharacters, substitutions and traversal are not inputs.
    if role in LINEAGE_PATHS and value == LINEAGE_PATHS[role]:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"/etc/nginx/[A-Za-z0-9_./-]+", value):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    if str(PurePosixPath(value)) != value or any(p in (".", "..") for p in value.split("/")):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    if not value.endswith(".pem"):
        raise ValueError("ENTRY_CERTIFICATE_PATH_INVALID")
    return value


def revoke_upstream():
    """Only a canonical RFC 1918 IPv4:port. Scheme, path and headers stay in the template."""
    value = os.environ.get(REVOKE_UPSTREAM_ENV)
    if not value:
        raise ValueError("ENTRY_REVOKE_UPSTREAM_REQUIRED")
    match = re.fullmatch(r"([0-9]{1,3}(?:\.[0-9]{1,3}){3}):([1-9][0-9]{0,4})", value)
    if not match or int(match[2]) > 65535:
        raise ValueError("ENTRY_REVOKE_UPSTREAM_INVALID")
    try:
        address = ipaddress.IPv4Address(match[1])
    except ipaddress.AddressValueError:
        raise ValueError("ENTRY_REVOKE_UPSTREAM_INVALID") from None
    if str(address) != match[1] or not any(address in network for network in PRIVATE_NETWORKS):
        raise ValueError("ENTRY_REVOKE_UPSTREAM_INVALID")
    return value


def render_https(text, certificate, private_key, authority):
    roles = ("CERTIFICATE", "PRIVATE_KEY", "AUTHORITY")
    paths = [certificate_path(p, role) for p, role in zip((certificate, private_key, authority), roles)]
    if (certificate == LINEAGE_PATHS["CERTIFICATE"]) != (private_key == LINEAGE_PATHS["PRIVATE_KEY"]):
        raise ValueError("ENTRY_CERTIFICATE_LINEAGE_PAIR_REQUIRED")
    if len(set(paths)) != 3:
        raise ValueError("ENTRY_CERTIFICATE_PATH_COLLISION")
    marker = "@@REVOKE_UPSTREAM@@"
    if text.count(marker) != 1 or "proxy_pass http://" + marker + ";" not in text:
        raise ValueError("ENTRY_REVOKE_TEMPLATE_INVALID")
    text = text.replace(marker, revoke_upstream())
    for key, value in zip(roles, paths):
        text = text.replace("@@" + key + "@@", value)
    if "@@" in text:
        raise ValueError("ENTRY_TEMPLATE_UNRESOLVED")
    return text


def render(certificate, private_key, authority):
    template = (Path(__file__).parent / "entry.conf.in").read_text(encoding="utf-8")
    return render_bootstrap() + "\n" + render_https(template, certificate, private_key, authority)


def render_bootstrap():
    text = (Path(__file__).parent / "http-entry.conf.in").read_text(encoding="utf-8")
    if "@@" in text:
        raise ValueError("ENTRY_TEMPLATE_UNRESOLVED")
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("bootstrap", "full"), default="full")
    parser.add_argument("--certificate")
    parser.add_argument("--private-key")
    parser.add_argument("--authority")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    paths = (args.certificate, args.private_key, args.authority)
    if args.mode == "bootstrap":
        if any(p is not None for p in paths):
            parser.error("bootstrap accepts no certificate, private key or authority")
        raw = render_bootstrap().encode()
    else:
        if not all(paths):
            parser.error("full requires certificate, private key and authority")
        try:
            raw = render(*paths).encode()
        except ValueError as error:
            parser.error(str(error))
    # No overwrite or installation behavior. The caller chooses a new local review file.
    with args.output.open("xb") as stream:
        stream.write(raw)
    print(json.dumps({"status": "entry-rendered-not-installed", "sha256": hashlib.sha256(raw).hexdigest(),
                      "mode": args.mode, "apiBaseUrl": "https://" + API_HOST, "upstream": UPSTREAM, "acmeWebroot": ACME_WEBROOT,
                      "certificateIssued": False, "renewalInstalled": False,
                      "legacyIssuerChanged": False, "notifyUrlChanged": False,
                      "servicesChanged": False, "publicAdmissionApproved": False}))


if __name__ == "__main__":
    main()
