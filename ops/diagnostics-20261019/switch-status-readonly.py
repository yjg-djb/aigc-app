"""Read-only: did the photos-fix switch complete, and which images do the live containers run? Prints statuses only."""
import json, os, socket, subprocess
from pathlib import Path

ID = "34bcd68236c945dcaa6c181b1d505867"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
folder = Path("/var/lib/ido-ai-deployment-" + ID) / "photos-fix-switch-20261018-v1"
report = {"switchFolder": folder.is_dir(), "records": sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []}
complete = folder / "complete.json"
if complete.is_file(): report["complete"] = {k: v for k, v in json.loads(complete.read_bytes()).items() if k in ("runtime", "manifestSha256", "photosFixLive", "retentionOwner")}
for name in ("failure.json", "recovered-old.json", "recovery-required.json"):
    if (folder / name).is_file(): report[name] = json.loads((folder / name).read_bytes())
for role in ("api", "agent"):
    r = subprocess.run(["/usr/bin/docker", "inspect", "--type", "container", "--format", "{{.Image}} {{.State.Running}} {{.State.StartedAt}}",
                        "ido-mobile-candidate-v1-" + ID + "-" + role], capture_output=True, timeout=30, env=ENV)
    report[role] = r.stdout.decode().strip()[:120]
print(json.dumps(report, ensure_ascii=False, indent=1))
