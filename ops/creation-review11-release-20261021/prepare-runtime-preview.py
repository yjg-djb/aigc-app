"""Export a public, read-only runtime preview from committed evidence and tools.

The exported code derives bytes in memory on the server, reports only fingerprints,
and never stages, switches, builds images, queries a database or runs maintenance.
No private local runtime copy is read or included in this delivery.
"""

import argparse
import ast
import hashlib
import io
import json
import re
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
IMAGE_TOOL = "0980bcc4c075ef2a8be096bd0fa19a23123359bd"
IMAGE_DELIVERY = "582b490fb954fe0dd4cb340a0393dc7bfd2e26cc"
IMAGE_ARCHIVE = (
    "deliverables/creation-review11-release-20261021-images-v2/"
    "creation-review11-images-20261021-v2.tar.gz"
)
IMAGE_PIN = {
    "bytes": 146756,
    "sha256": "891ec64274a5a79171a9ec3b4b6c7907b66a69d89d2b59acf2734f430b772e52",
}
INPUTS_SHA = "9dda1e8ded00b15210a2444ba020ddb039a6b9ec2759a29e91c0ca2812d9242b"
OBSERVATION_COMMIT = "2d0da250b6cffe02993d63fde89bdb8e98a91b5f"
OBSERVATION_PIN = {
    "bytes": 8399,
    "sha256": "c83a85fe10c80ddd03e8112933db74b914d6a3d39348331441f5fd540f5a485e",
}
RECEIPT_SHA = "17e5ef00fd4467fcacde990f91d5e8bdecb6f87ae51eb9e16336d1d1fb9e0072"
API_IMAGE = "sha256:43d08c995d2c296b7a14b089159aa1fbbfb50ee68f40f5450a34aca64ac65715"
AGENT_IMAGE = "sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d"
WEB_DELIVERY = "48a055b2c19d3e2f1e4945a1dc6b5d3bd4a5471c"
WEB_FILENAME = "creation-review11-management-web-20261021-v1.tar.gz"
WEB_ARCHIVE = "deliverables/creation-review11-release-20261021-web-v1/" + WEB_FILENAME
WEB_PIN = {
    "bytes": 272815,
    "sha256": "11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172",
}
FILENAME = "creation-review11-runtime-preview-v1.py"
OWN = ("prepare-runtime-preview.py", "derive-runtime.py", "runtime-preview.py")


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


class Repository:
    def blob(self, commit, name):
        require(re.fullmatch("[a-f0-9]{40}", commit) is not None, "RUNTIME_PREVIEW_COMMIT")
        return subprocess.check_output(["git", "show", commit + ":" + name], cwd=ROOT)

    def resolve(self, commit):
        require(re.fullmatch("[a-f0-9]{40}", commit) is not None, "RUNTIME_PREVIEW_COMMIT")
        actual = (
            subprocess.check_output(
                ["git", "rev-parse", "--verify", commit + "^{commit}"], cwd=ROOT
            )
            .decode()
            .strip()
        )
        require(actual == commit, "RUNTIME_PREVIEW_COMMIT")
        return actual


def fixed(repo, commit, name, expected):
    raw = repo.blob(commit, name)
    require(pin(raw) == expected, "RUNTIME_PREVIEW_SOURCE_CHANGED")
    return raw


def evidence(repo):
    observation = json.loads(
        fixed(repo, OBSERVATION_COMMIT, HERE + "observed-image-receipt.json", OBSERVATION_PIN)
    )
    receipt = observation["receipt"]
    require(
        pin(canonical(receipt))["sha256"] == observation["canonicalReceiptSha256"] == RECEIPT_SHA,
        "RUNTIME_PREVIEW_RECEIPT_CHANGED",
    )
    packed = fixed(repo, IMAGE_DELIVERY, IMAGE_ARCHIVE, IMAGE_PIN)
    with tarfile.open(fileobj=io.BytesIO(packed), mode="r:gz") as archive:
        members = [m for m in archive.getmembers() if m.name == "context/inputs.json"]
        require(len(members) == 1 and members[0].isfile(), "RUNTIME_PREVIEW_INPUTS_MEMBER")
        inputs_raw = archive.extractfile(members[0]).read()
    require(pin(inputs_raw)["sha256"] == INPUTS_SHA, "RUNTIME_PREVIEW_INPUTS_CHANGED")
    inputs = json.loads(inputs_raw)
    require(
        receipt["sourceCommit"] == inputs["sourceCommit"] == SOURCE
        and receipt["toolCommit"] == inputs["toolCommit"] == IMAGE_TOOL
        and receipt["apiImage"] == API_IMAGE
        and receipt["agentImage"] == AGENT_IMAGE
        and receipt["apiProof"] == inputs["api"]["successorProof"]
        and receipt["agentProof"] == inputs["agent"]["successorProof"]
        and receipt["engineFullParentProof"] == inputs["agent"]["parentProof"]
        and receipt["status"] == "creation-review11-images-built-not-deployed"
        and receipt["imagesBuilt"] == 2
        and receipt["servicesChanged"] is False
        and receipt["rolloutReady"] is False,
        "RUNTIME_PREVIEW_EVIDENCE_SCOPE",
    )
    spec = {
        "format": "ido-review11-runtime-derivation-v1",
        "sourceCommit": SOURCE,
        "imageToolCommit": IMAGE_TOOL,
        "imageInputsSha256": INPUTS_SHA,
        "imageReceiptSha256": RECEIPT_SHA,
        "apiImage": API_IMAGE,
        "agentImage": AGENT_IMAGE,
        "engineSourcePolicy": receipt["agentProof"]["sourcePolicy"],
    }
    return spec, receipt


def seal(raw, assignments):
    text = raw.decode("utf-8")
    for name, value in assignments.items():
        marker = re.compile(r"^" + re.escape(name) + r" = None(?=\r?$)", re.MULTILINE)
        require(len(marker.findall(text)) == 1, "RUNTIME_PREVIEW_SEAL_MARKER")
        replacement = name + " = " + repr(value)
        text = marker.sub(lambda _match, replacement=replacement: replacement, text, count=1)
    tree = ast.parse(text)
    for name, expected in assignments.items():
        matches = [
            node.value
            for node in tree.body
            if isinstance(node, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == name for t in node.targets)
        ]
        require(
            len(matches) == 1 and ast.literal_eval(matches[0]) == expected,
            "RUNTIME_PREVIEW_SEAL_VALUE",
        )
    compile(text, "sealed-runtime-preview", "exec")
    return text.encode()


def command(raw):
    return (
        "# 两个文件直接上传至 /home/ecs-user 后，在服务器 Bash 整段执行。\n"
        "sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_RUNTIME_PREVIEW'\n"
        "import hashlib,os,stat\n"
        f"path='/home/ecs-user/{FILENAME}'\n"
        "fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)\n"
        "with os.fdopen(fd,'rb') as stream:\n"
        "    info=os.fstat(stream.fileno())\n"
        "    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 "
        f"or info.st_size!={len(raw)}:\n"
        "        raise SystemExit('RUNTIME_PREVIEW_UPLOAD_FILE')\n"
        f"    raw=stream.read({len(raw) + 1})\n"
        f"if hashlib.sha256(raw).hexdigest()!='{pin(raw)['sha256']}':\n"
        "    raise SystemExit('RUNTIME_PREVIEW_UPLOAD_CHANGED')\n"
        "exec(compile(raw,'sealed-runtime-preview','exec'),{'__name__':'__main__'})\n"
        "IDO_REVIEW11_RUNTIME_PREVIEW\n"
    ).encode()


def assemble(repo, tool):
    require(re.fullmatch("[a-f0-9]{40}", tool) is not None, "RUNTIME_PREVIEW_COMMIT")
    own = {name: repo.blob(tool, HERE + name) for name in OWN}
    require(
        own["prepare-runtime-preview.py"] == Path(__file__).read_bytes(),
        "RUNTIME_PREVIEW_PREPARER_NOT_COMMITTED",
    )
    spec, receipt = evidence(repo)
    web = fixed(repo, WEB_DELIVERY, WEB_ARCHIVE, WEB_PIN)
    derive = own["derive-runtime.py"].decode("utf-8")
    compile(derive, "sealed-runtime-derivation", "exec")
    preview = seal(
        own["runtime-preview.py"],
        {"DERIVATION_SOURCE": derive, "SPEC": spec, "EXPECTED_RECEIPT": receipt},
    )
    files = {FILENAME: preview, WEB_FILENAME: web, "01只读预览运行目录.txt": command(preview)}
    report = {
        "format": "ido-review11-runtime-preview-delivery-v1",
        "toolCommit": tool,
        "sourceCommit": SOURCE,
        "imageToolCommit": IMAGE_TOOL,
        "observedImageReceipt": {"commit": OBSERVATION_COMMIT, **OBSERVATION_PIN},
        "imageInputsSha256": INPUTS_SHA,
        "canonicalTranscribedImageReceiptSha256": RECEIPT_SHA,
        "webDeliveryCommit": WEB_DELIVERY,
        "spec": spec,
        "tools": {name: pin(raw) for name, raw in own.items()},
        "files": {name: pin(raw) for name, raw in files.items()},
        "plannedScope": "runtime-derivation-preview",
        "completeDeploymentPreflight": False,
        "serverExecuted": False,
        "servicesChanged": False,
        "databaseWrites": 0,
        "mobileBuilds": 0,
        "paidCalls": 0,
        "rolloutReady": False,
    }
    files["runtime-preview-handoff.json"] = canonical(report) + b"\n"
    return files, report


def export(tool, destination):
    repo = Repository()
    files, report = assemble(repo, repo.resolve(tool))
    destination = Path(destination).absolute()
    require(
        not destination.exists() and not destination.is_symlink(), "RUNTIME_PREVIEW_OUTPUT_EXISTS"
    )
    require(
        all(p.is_dir() and not p.is_symlink() for p in destination.parents),
        "RUNTIME_PREVIEW_OUTPUT_PARENT",
    )
    destination.mkdir()
    for name, raw in files.items():
        with (destination / name).open("xb") as stream:
            stream.write(raw)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool_commit")
    parser.add_argument("destination")
    args = parser.parse_args()
    print(
        json.dumps(export(args.tool_commit, args.destination), ensure_ascii=False, sort_keys=True)
    )
