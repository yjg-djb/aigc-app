"""Export a one-character inspect-template repair; the uploaded baseline stays unchanged."""

import argparse
import ast
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
PARENT_SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
PARENT_ARTIFACT = "fc9cdb3904f5fd5cfcc9247e397691eece023ef5"
OLD_NAME = "creation-review11-host-baseline-v2.py"
NEW_NAME = "creation-review11-host-baseline-inspect-fixed.py"
SEALED_PATH = "deliverables/creation-review11-release-20261021-preflight-v2/" + OLD_NAME
UPLOAD = "/home/ecs-user/display-repair-20260923-v1/" + OLD_NAME
SIZE = 33459
BEFORE_SHA = "869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385"
AFTER_SHA = "5f36e10b5fce2b677f9e3812d1bb89d9de9711af8effcac5ef6315a1cedbd5e5"
BEFORE = b'"id":{{json .Id}}'
AFTER = b'"id":{{json .ID}}'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def blob(commit, name):
    return git("show", commit + ":" + name)


def replace_one(raw, before, after):
    require(raw.count(before) == 1, "INSPECT_FIX_MARKER")
    return raw.replace(before, after, 1)


def transform(original):
    require(len(original) == SIZE and sha(original) == BEFORE_SHA, "INSPECT_FIX_PARENT_PROBE")
    fixed = replace_one(original, BEFORE, AFTER)
    require(len(fixed) == SIZE and sha(fixed) == AFTER_SHA, "INSPECT_FIX_OUTPUT_PROBE")
    compile(fixed, "reviewed-inspect-fix", "exec")
    return fixed


def launch(launcher, original, fixed):
    wrapper = launcher(original)
    wrapper = replace_one(
        wrapper, ('"$HOME/' + OLD_NAME + '"').encode(), ('"' + UPLOAD + '"').encode()
    )
    marker = b"exec(compile(raw,'sealed-review11-readonly','exec'),{'__name__':'__main__'})\n"
    insertion = (
        "before=" + repr(BEFORE) + "\nafter=" + repr(AFTER) + "\n"
        "if raw.count(before)!=1:\n"
        "    raise SystemExit('INSPECT_FIX_MARKER')\n"
        "raw=raw.replace(before,after,1)\n"
        "if hashlib.sha256(raw).hexdigest()!=" + repr(sha(fixed)) + ":\n"
        "    raise SystemExit('INSPECT_FIX_OUTPUT_PROBE')\n"
    ).encode()
    wrapper = replace_one(wrapper, marker, insertion + marker)
    return (
        "# 使用已上传的原文件，仅在内存修正核验器；不改服务、不写回文件。\n".encode()
        + wrapper.split(b"\n", 1)[1]
    )


def assemble(commit):
    commit = git("rev-parse", "--verify", commit + "^{commit}").decode().strip()
    require(re.fullmatch(r"[a-f0-9]{40}", commit) is not None, "INSPECT_FIX_SOURCE_COMMIT")
    parent = blob(PARENT_SOURCE, HERE + "host-probe.py")
    updated = blob(commit, HERE + "host-probe.py")
    require(updated == replace_one(parent, BEFORE, AFTER), "INSPECT_FIX_SOURCE_SCOPE")
    loader = blob(commit, HERE + "prepare-readiness.py")
    require(
        loader == blob(PARENT_SOURCE, HERE + "prepare-readiness.py"), "INSPECT_FIX_LOADER_SCOPE"
    )
    namespace = {
        "__name__": "reviewed_inspect_launcher",
        "__file__": str(ROOT / HERE / "prepare-readiness.py"),
    }
    exec(compile(loader, "reviewed-inspect-launcher", "exec"), namespace)
    original = blob(PARENT_ARTIFACT, SEALED_PATH)
    fixed = transform(original)
    expected = [
        ast.literal_eval(n.value)
        for n in ast.parse(original).body
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "EXPECTED" for t in n.targets)
    ]
    require(
        len(expected) == 1 and expected[0]["candidateCommit"] == PARENT_SOURCE,
        "INSPECT_FIX_PARENT_SOURCE",
    )
    files = {
        NEW_NAME: fixed,
        "01内存修正并只读核对.txt": launch(namespace["launch_command"], original, fixed),
    }
    report = dict(
        format="ido-inspect-template-fix-v1",
        status="prepared-readonly-probe-repair",
        sourceCommit=commit,
        parentProbeCommit=PARENT_SOURCE,
        parentArtifactCommit=PARENT_ARTIFACT,
        baselineCandidateCommit=expected[0]["candidateCommit"],
        sourceRepair=".Id -> .ID",
        before=dict(
            filename=OLD_NAME, bytes=len(original), sha256=sha(original), uploadedPath=UPLOAD
        ),
        after=dict(filename=NEW_NAME, bytes=len(fixed), sha256=sha(fixed)),
        hostSourceBeforeSha256=sha(parent),
        hostSourceAfterSha256=sha(updated),
        userUploadRequired=False,
        uploadedFileChanged=False,
        serverFileWrites=0,
        servicesChanged=False,
        databaseWrites=0,
        paidCalls=0,
        imagesBuilt=0,
        rolloutReady=False,
        files={name: dict(bytes=len(raw), sha256=sha(raw)) for name, raw in sorted(files.items())},
    )
    files["inspect-fix-manifest.json"] = (
        json.dumps(report, sort_keys=True, indent=2) + "\n"
    ).encode()
    return files, report


def export(commit, destination):
    files, report = assemble(commit)
    destination = Path(destination)
    require(not destination.is_symlink(), "INSPECT_FIX_EXPORT_LINK")
    destination.mkdir(parents=True, exist_ok=True)
    for name, raw in files.items():
        path = destination / name
        require(
            not path.is_symlink()
            and (not path.exists() or path.is_file() and path.read_bytes() == raw),
            "INSPECT_FIX_EXPORT_EXISTS",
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
    print(json.dumps(export(args.commit, args.destination), sort_keys=True, indent=2))
