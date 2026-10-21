"""Export a pinned, self-contained read-only host command and source inventory from Git.

This local preparer never connects to a host, builds, starts a container or deploys. It
reads committed blobs, not the working tree. Private live-runtime copies are not packaged.
"""

import argparse
import ast
import hashlib
import json
import re
import subprocess
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
OLD = "ops/creation-review10-release-20261020/"
AGENT_SOURCE = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
ENGINE = "ido-ai-engine/backend/"
REPLACED = (
    "app/agents/image.py",
    "app/agents/image_composition.py",
    "app/agents/visual_review.py",
    "app/composition/render.py",
    "app/composition/zones.py",
    "app/schemas/composition.py",
)
ADDED = "app/agents/design_quality_review.py"
REPAIR_ARTIFACT_COMMIT = "2695451d2af2965172b71cd4a7e2bb2618632dc0"
REPAIR_SOURCE = "39b09227d344c52cfb43e08d7da7980337dfce3c"
RELEASE_SOURCE = "6823496e2f3b1ec1ee3ce0a7c8b4da8cba8c740f"
REPAIR_SHA = "c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2"
REPAIR_MANIFEST_SHA = "019b0c6606d97658092c28579630da105a96baff9db5e4352b86ff12668d3ad8"
REPAIR_DELIVERY = "deliverables/creation-review11-release-20261021-retention-repair-v1/"
PROBE_FILENAME = "creation-review11-host-baseline-v2.py"


def require(value, code):
    if value is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def blob(commit, name):
    return git("show", commit + ":" + name)


def inject(source, values):
    text = source.decode()
    for key, value in values.items():
        marker = key + " = None"
        require(text.count(marker) == 1, "REVIEW11_TEMPLATE_MARKER")
        text = text.replace(marker, key + " = " + repr(value), 1)
    compile(text, "<sealed-readonly-probe>", "exec")
    return text


def repair_baseline(runner):
    """Pin public committed repair artifacts, never screenshot-derived code or a private runtime."""
    candidate = blob(REPAIR_ARTIFACT_COMMIT, REPAIR_DELIVERY + "maintenance.py")
    manifest_raw = blob(REPAIR_ARTIFACT_COMMIT, REPAIR_DELIVERY + "repair-manifest.json")
    require(sha(manifest_raw) == REPAIR_MANIFEST_SHA, "REVIEW11_REPAIR_MANIFEST_CHANGED")
    manifest = json.loads(manifest_raw)
    require(
        manifest["format"] == "ido-retention-tmpdir-repair-v1"
        and manifest["status"] == "creation-review10-retention-tmpdir-repair-prepared"
        and manifest["sourceCommit"] == REPAIR_SOURCE
        and manifest["parentSourceCommit"] == RELEASE_SOURCE
        and type(manifest["maintenanceBytes"]) is int
        and manifest["maintenanceBytes"] == len(candidate)
        and manifest["maintenanceSha256"] == sha(candidate) == REPAIR_SHA
        and manifest["changedBundleFiles"] == ["deployment-common.py"]
        and all(
            manifest[name] is False
            for name in (
                "installed",
                "rolloutReady",
                "unitChanged",
                "permissionsChanged",
                "sqlChanged",
                "servicesChanged",
                "retentionSqlExecuted",
            )
        ),
        "REVIEW11_REPAIR_ARTIFACT_MISMATCH",
    )
    sources = [
        ast.literal_eval(node.value)
        for node in ast.parse(candidate).body
        if isinstance(node, ast.Assign)
        and any(
            isinstance(target, ast.Name) and target.id == "SOURCE_COMMIT" for target in node.targets
        )
    ]
    require(sources == [manifest["sourceCommit"]], "REVIEW11_REPAIR_CONTROLLER_MISMATCH")
    return dict(
        path=runner,
        bytes=len(candidate),
        sha256=sha(candidate),
        sourceCommit=manifest["sourceCommit"],
        artifactCommit=REPAIR_ARTIFACT_COMMIT,
        repairManifestSha256=sha(manifest_raw),
    )


def launch_command(script):
    """Read the one uploaded public script once; hash and execute exactly those held bytes."""
    program = (
        "import hashlib,os,stat,sys\n"
        "try:\n"
        "    fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)\n"
        "except FileNotFoundError:\n"
        "    raise SystemExit('REVIEW11_UPLOADED_FILE_MISSING') from None\n"
        "except OSError:\n"
        "    raise SystemExit('REVIEW11_UPLOADED_FILE_UNSAFE') from None\n"
        "try:\n"
        "    with os.fdopen(fd,'rb') as stream:\n"
        "        before=os.fstat(stream.fileno())\n"
        "        if not stat.S_ISREG(before.st_mode) or before.st_nlink!=1:\n"
        "            raise SystemExit('REVIEW11_UPLOADED_FILE_UNSAFE')\n"
        "        if before.st_size!=" + str(len(script)) + ":\n"
        "            raise SystemExit('REVIEW11_UPLOADED_FILE_SIZE_MISMATCH')\n"
        "        raw=stream.read(" + str(len(script) + 1) + ")\n"
        "        identity=lambda m:(m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,"
        "m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)\n"
        "        if identity(before)!=identity(os.fstat(stream.fileno())) or "
        "identity(before)!=identity(os.stat(sys.argv[1],follow_symlinks=False)):\n"
        "            raise SystemExit('REVIEW11_UPLOADED_FILE_CHANGED')\n"
        "except OSError:\n"
        "    raise SystemExit('REVIEW11_UPLOADED_FILE_UNSAFE') from None\n"
        "if hashlib.sha256(raw).hexdigest()!=" + repr(sha(script)) + ":\n"
        "    raise SystemExit('REVIEW11_UPLOADED_FILE_MISMATCH')\n"
        "exec(compile(raw,'sealed-review11-readonly','exec'),{'__name__':'__main__'})\n"
    )
    return (
        "# 先上传 " + PROBE_FILENAME + " 到云终端家目录，再整段执行；只读、不发布。\n"
        'sudo -n /usr/bin/python3 -I -B - "$HOME/'
        + PROBE_FILENAME
        + "\" <<'IDO_REVIEW11_BASELINE'\n"
        + program
        + "IDO_REVIEW11_BASELINE\n"
    ).encode()


def assemble(commit):
    commit = git("rev-parse", "--verify", commit + "^{commit}").decode().strip()
    require(re.fullmatch("[a-f0-9]{40}", commit) is not None, "REVIEW11_SOURCE_COMMIT")
    module = types.ModuleType("review11_inventory")
    module.__file__ = str(ROOT / HERE / "source-inventory.py")
    exec(
        compile(blob(commit, HERE + "source-inventory.py"), module.__file__, "exec"),
        module.__dict__,
    )
    inventory = module.inventory(commit)
    images = json.loads(blob(commit, OLD + "observed-image-receipt.json"))
    live = json.loads(blob(commit, OLD + "observed-switch-live.json"))
    # Values are historical expectations only. Today’s host must independently match them.
    expected = dict(
        candidateCommit=commit,
        deploymentId="34bcd68236c945dcaa6c181b1d505867",
        apiImage=live["switch"]["image"],
        agentImage=live["switch"]["agentImage"],
        runtime=live["runtime"],
        apiSourceManifestSha256="cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d",
        apiProof=images["apiProof"],
        agentProof=images["agentProof"],
        agentSourceCommit=AGENT_SOURCE,
        servedWebManifestSha256=live["switch"]["servedWebManifestSha256"],
        webSourceCommits=dict(
            baseline="75bd8b5363382931c40561eaeac2661654f26ac7",
            pricing="75bd8b5363382931c40561eaeac2661654f26ac7",
        ),
        webSourceManifestSha256="3919457d780a7c310c5542baf0f412879b93b40863e5c241e22f00cd3ee27e4f",
        retentionUnit=live["switch"]["retentionTimer"].removesuffix(".timer"),
    )
    retained = types.ModuleType("review10_retention")
    exec(
        compile(blob(commit, OLD + "retention.py"), "<committed-retention>", "exec"),
        retained.__dict__,
    )
    private = "/var/lib/ido-ai-deployment-" + expected["deploymentId"]
    runner = private + "/creation-review10-switch-20261020-v1/maintenance.py"
    service, timer = retained.units(
        expected["retentionUnit"],
        "IDO recommendation session and viewing history retention (creation-review-10 runtime)",
        runner,
        "prune-creation-review10",
        private,
    )
    expected["retentionFiles"] = {
        name: dict(bytes=len(raw), sha256=sha(raw))
        for name, raw in (("service", service), ("timer", timer))
    }
    expected["retentionMaintenance"] = repair_baseline(runner)
    expected["releaseController"] = RELEASE_SOURCE
    expected["repairController"] = REPAIR_SOURCE
    pins = {}
    for name in REPLACED:
        raw = blob(AGENT_SOURCE, ENGINE + name)
        require(b"\r" not in raw, "REVIEW11_PARENT_SOURCE_EOL")
        pins[name] = {"parent": list(dict.fromkeys([sha(raw), sha(raw.replace(b"\n", b"\r\n"))]))}
    pins[ADDED] = {"parent": None}
    engine = inject(
        blob(commit, HERE + "engine-parent-probe.py"),
        dict(SOURCE_COMMIT=commit, FILES=pins),
    )
    script = inject(
        blob(commit, HERE + "host-probe.py"),
        dict(EXPECTED=expected, ENGINE_PROBE=engine),
    ).encode()
    wrapper = launch_command(script)
    report = dict(
        format="ido-review11-preparation-v2",
        sourceCommit=commit,
        status="awaiting-current-host-baseline",
        historicalEvidenceDate="2026-10-20",
        currentHostVerified=False,
        rolloutReady=False,
        probeSha256=sha(script),
        sourceInventorySha256=sha(canonical(inventory) + b"\n"),
        servicesChanged=False,
        databaseWrites=0,
        paidCalls=0,
        mobileBuilds=0,
        imagesBuilt=0,
    )
    files = {
        "01只读核对线上基线.txt": wrapper,
        PROBE_FILENAME: script,
        "source-inventory.json": canonical(inventory) + b"\n",
        "expected-parent.json": canonical(expected) + b"\n",
    }
    report["files"] = {n: dict(bytes=len(raw), sha256=sha(raw)) for n, raw in sorted(files.items())}
    files["preparation-handoff.json"] = canonical(report) + b"\n"
    return files, report


def export(commit, destination):
    files, report = assemble(commit)
    destination = Path(destination)
    require(not destination.is_symlink(), "REVIEW11_EXPORT_LINK")
    destination.mkdir(parents=True, exist_ok=True)
    # Preflight all outputs before writing; never overwrite a differing delivery.
    for name, raw in files.items():
        path = destination / name
        require(
            not path.is_symlink()
            and (not path.exists() or path.is_file() and path.read_bytes() == raw),
            "REVIEW11_EXPORT_EXISTS",
        )
    for name, raw in files.items():
        path = destination / name
        if not path.exists():
            with path.open("xb") as stream:
                stream.write(raw)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("commit")
    parser.add_argument("destination")
    args = parser.parse_args()
    print(json.dumps(export(args.commit, args.destination), ensure_ascii=False, sort_keys=True))
