"""Read-only: which version of the review/delivery/composition files the running engine image holds (sha256 per file, library versions).

Runs the running engine container's own image once, offline, read-only and unprivileged; reads files only. Prints
paths, sizes, digests and version numbers. No write, restart, network or paid call.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
FILES = ["app/agents/image.py", "app/agents/validation.py", "app/workflows/creative_workflow.py", "app/schemas/image_generation.py",
         "app/agents/image_composition.py", "app/composition/finish.py", "app/composition/zones.py", "app/schemas/composition.py"]
PROBE = r"""
import hashlib, json, sys
from importlib import metadata
from pathlib import Path
out = {}
for name in json.loads(sys.argv[1]):
    path = Path('/app') / name
    out[name] = {'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'bytes': path.stat().st_size} if path.is_file() else 'missing'
out['versions'] = {p: metadata.version(p) for p in ('Pillow', 'fastapi', 'starlette', 'pydantic')}
print(json.dumps(out))
"""
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
image = subprocess.run(["docker", "inspect", "--type", "container", "--format", "{{.Image}}", PREFIX + "agent"],
                       capture_output=True, timeout=30, env=ENV).stdout.decode().strip()
print("engine image:", image[7:19])
r = subprocess.run(["docker", "run", "--rm", "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
                    "--user=1000:1000", "--memory=256m", "--entrypoint=python", image, "-I", "-B", "-c", PROBE, json.dumps(FILES)],
                   capture_output=True, timeout=120, env=ENV)
try:
    result = json.loads(r.stdout.decode().strip().splitlines()[-1])
except (ValueError, IndexError):
    raise SystemExit("probe failed: " + r.stderr.decode("utf-8", "replace")[-200:])
for name in FILES:
    value = result[name]
    print(f"{name}: " + (value if isinstance(value, str) else f"{value['sha256']} ({value['bytes']} bytes)"))
print("versions:", result["versions"])
