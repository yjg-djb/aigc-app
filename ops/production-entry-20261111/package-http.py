"""Build the reviewed HTTP-only installer as one uploadable Python file. No server calls."""
import ast
import hashlib
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DESTINATION = ROOT / "deliverables/production-api-http-20261111-v1"
NAME = "ido-api-http-bootstrap-20261111-v1.py"
SOURCES = ("install-http.py", "http-entry.conf.in", "package-http.py")


def package(destination=DESTINATION):
    paths = [HERE / name for name in SOURCES]
    for path in paths:
        if not path.is_file(): raise RuntimeError("PACKAGE_SOURCE_MISSING: " + path.name)
    relative = [path.relative_to(ROOT).as_posix() for path in paths]
    subprocess.run(["git", "diff", "--exit-code", "HEAD", "--", *relative], cwd=ROOT, check=True, capture_output=True)
    for path in relative:
        subprocess.run(["git", "ls-files", "--error-unmatch", path], cwd=ROOT, check=True, capture_output=True)
    commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    source = paths[0].read_bytes().decode("utf-8")
    template = paths[1].read_bytes()
    bindings = {}
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in ("HTTP_TEMPLATE", "HTTP_TEMPLATE_SHA256"):
                bindings[node.targets[0].id] = ast.literal_eval(node.value)
    digest = hashlib.sha256(template).hexdigest()
    if bindings != {"HTTP_TEMPLATE": None, "HTTP_TEMPLATE_SHA256": digest}:
        raise RuntimeError("PACKAGE_TEMPLATE_BINDING_CHANGED")
    marker = "HTTP_TEMPLATE = None"
    if source.count(marker) != 1: raise RuntimeError("PACKAGE_TEMPLATE_MARKER_CHANGED")
    raw = ("# Review source commit: " + commit + "\n" + source.replace(marker, "HTTP_TEMPLATE = " + repr(template), 1)).encode("utf-8")
    compile(raw, NAME, "exec")
    evidence = json.loads((HERE / "http-install-validation-v1.json").read_text(encoding="utf-8"))
    if evidence.get("status") != "passed": raise RuntimeError("PACKAGE_INSTALL_VALIDATION_MISSING")
    required = {"install-http.py", "http-entry.conf.in", "test_install_http.py", "rehearse_install_http.py"}
    if set(evidence.get("sourceFiles", {})) != required:
        raise RuntimeError("PACKAGE_VALIDATION_SCOPE_CHANGED")
    for name, expected in evidence["sourceFiles"].items():
        if hashlib.sha256((HERE / name).read_bytes()).hexdigest() != expected:
            raise RuntimeError("PACKAGE_VALIDATION_SOURCE_CHANGED: " + name)
    destination.mkdir(parents=True, exist_ok=False)
    with (destination / NAME).open("xb") as stream: stream.write(raw)
    receipt = {
        "format": "ido-api-http-bootstrap-package-v1", "sourceCommit": commit,
        "artifact": NAME, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
        "sources": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
        "templateSha256": digest,
        "validationSha256": hashlib.sha256((HERE / "http-install-validation-v1.json").read_bytes()).hexdigest(),
        "scope": "new HTTP challenge entry only; API HTTPS and certificate issuance are separate",
        "status": "prepared-not-executed", "serverCommandsByAssistant": 0,
        "dnsChanged": False, "certificateIssued": False, "mobileBuilds": 0,
    }
    # Verify and execute the same bounded bytes; no shell checksum/run file race.
    program = f"""import hashlib, os, stat
from pathlib import Path
p = Path('/home/ecs-user/{NAME}')
fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
with os.fdopen(fd, 'rb') as stream:
    info = os.fstat(stream.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_size != {len(raw)}:
        raise SystemExit('STOP: wrong file size or type')
    data = stream.read({len(raw) + 1})
if hashlib.sha256(data).hexdigest() != '{receipt['sha256']}':
    raise SystemExit('STOP: uploaded file does not match')
exec(compile(data, str(p), 'exec'), {{'__name__': '__main__', '__file__': str(p)}})
"""
    compile(program, "verified-command", "exec")
    execute = "sudo -n python3 -I -B - <<'IDO_API_HTTP'\n" + program + "IDO_API_HTTP\n"
    (destination / "01-install.txt").write_text(execute, encoding="utf-8", newline="\n")
    receipt["commandSha256"] = hashlib.sha256(execute.encode()).hexdigest()
    (destination / "package.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(receipt, ensure_ascii=False))
    return receipt


if __name__ == "__main__":
    package()
