"""Package only the reviewed public login theme, deterministically."""
import hashlib
import json
import stat
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "ops/mobile-login-theme"
DESTINATION = ROOT / ".tmp/login-theme-20260909/delivery"
FILES = [
    "ido-consumer/login/theme.properties",
    "ido-consumer/login/login.ftl",
    "ido-consumer/login/messages/messages_en.properties",
    "ido-consumer/login/messages/messages_zh_CN.properties",
    "ido-consumer/login/resources/css/ido-login.css",
    "ido-consumer/login/resources/js/ido-login.js",
    "ido-consumer/login/resources/img/login-reference.png",
    "README.md",
    "LICENSE-Keycloak.txt",
]
DESTINATION.mkdir(parents=True, exist_ok=True)
archive = DESTINATION / "ido-consumer-login-theme-26.7.0.zip"
manifest = {"format": "ido-login-theme-v1", "keycloakVersion": "26.7.0", "files": {}}
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as output:
    for name in FILES:
        path = SOURCE / name
        if path.is_symlink() or not path.is_file():
            raise ValueError("Unexpected public theme file: " + name)
        data = path.read_bytes()
        info = zipfile.ZipInfo(name, date_time=(2026, 9, 9, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (stat.S_IFREG | 0o644) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        output.writestr(info, data)
        manifest["files"][name] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
data = archive.read_bytes()
manifest["archive"] = {"name": archive.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
manifest["publicServerChanged"] = False
(DESTINATION / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"status": "public-login-theme-packaged", **manifest["archive"], "publicServerChanged": False}))
