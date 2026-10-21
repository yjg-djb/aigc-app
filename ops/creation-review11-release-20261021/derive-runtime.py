"""Pure, reversible R11 runtime derivation; returned bytes may contain private configuration.

No filesystem, environment, process, service or database access. Callers must keep the
returned runtime in private memory; only digests and release metadata are public.
"""

import ast
import copy
import hashlib
import io
import json
import re
import tarfile
from pathlib import PurePosixPath

SPEC = None
BEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"
AFTER = "/srv/ido-mobile-candidate-v1/creation-review11-20261021-v1"
PARENT = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"
OLD_TEMPLATE = "bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6"
OLD_IMAGE = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"
OLD_AGENT_IMAGE = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
OLD_WEB = "1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
IMAGE_TOOL = "0980bcc4c075ef2a8be096bd0fa19a23123359bd"
ID = "34bcd68236c945dcaa6c181b1d505867"
EDGE = "release/" + ID + "/remote-edge.mjs"
WEB_ARCHIVE = {
    "bytes": 272815,
    "sha256": "11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172",
}
WEB_BUILT = {
    "bytes": 14191,
    "sha256": "07dace223116d24961b7449da187faf3a32d9e5cc8cc4e3f81a89eb9f85446a2",
}
WEB_SERVED = {
    "bytes": 10700,
    "sha256": "7f193b8a7dbeb60fc201d467d7cf910533a0bfe114b2470449685a35efff9cbd",
}
WEB_SOURCE = "40c3171f11f94341e6fa1559bab3c68e9c58a71434aed6726ea2fc96df6a5c17"
WEB_MANIFEST = "management-web-manifest.json"
MANIFEST = "ai-deployment-manifest.json"
TEMPLATE = "runtime/linux-runtime-template.json"
SOURCE_POLICY = {
    "kind": "reviewed-overlay-on-historical-runtime",
    "expectedAbsentBoth": [
        "app/api/routes/image_validation.py",
        "app/image_generation/validation_owner.py",
    ],
    "inheritedSourceOverrides": {
        "app/api/router.py": "277bd84b02adfa2719cbadf9a448665c9f24b8bd",
        "app/main.py": "277bd84b02adfa2719cbadf9a448665c9f24b8bd",
    },
    "lfOrCrlfTextExceptions": ["app/mobile_contract/capability_manifest.v1.json"],
}
SPEC_KEYS = {
    "format",
    "sourceCommit",
    "imageToolCommit",
    "imageInputsSha256",
    "imageReceiptSha256",
    "apiImage",
    "agentImage",
    "engineSourcePolicy",
}


class DerivationError(ValueError):
    """Closed public refusal code; never embeds runtime values."""


def require(ok, code):
    if ok is not True:
        raise DerivationError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


def safe(name):
    require(isinstance(name, str) and 0 < len(name) <= 512, "REVIEW11_RUNTIME_PATH")
    path = PurePosixPath(name)
    require(
        not path.is_absolute()
        and path.as_posix() == name
        and name != "."
        and ".." not in path.parts
        and "\\" not in name
        and ":" not in name
        and all(ord(c) >= 32 for c in name),
        "REVIEW11_RUNTIME_PATH",
    )


def decode_json(raw):
    try:
        value = json.loads(raw)
    except (ValueError, UnicodeError):
        raise DerivationError("REVIEW11_RUNTIME_JSON") from None
    require(isinstance(value, dict), "REVIEW11_RUNTIME_JSON")
    return value


def validated_spec(spec):
    require(isinstance(spec, dict) and set(spec) == SPEC_KEYS, "REVIEW11_RUNTIME_SPEC")
    require(
        spec["format"] == "ido-review11-runtime-derivation-v1"
        and spec["sourceCommit"] == SOURCE
        and spec["imageToolCommit"] == IMAGE_TOOL
        and spec["engineSourcePolicy"] == SOURCE_POLICY,
        "REVIEW11_RUNTIME_SPEC",
    )
    for name in ("imageInputsSha256", "imageReceiptSha256"):
        require(
            isinstance(spec[name], str) and bool(re.fullmatch("[0-9a-f]{64}", spec[name])),
            "REVIEW11_RUNTIME_SPEC",
        )
    for name in ("apiImage", "agentImage"):
        require(
            isinstance(spec[name], str) and bool(re.fullmatch("sha256:[0-9a-f]{64}", spec[name])),
            "REVIEW11_RUNTIME_SPEC",
        )
    require(
        spec["apiImage"] != OLD_IMAGE
        and spec["agentImage"] != OLD_AGENT_IMAGE
        and spec["apiImage"] != spec["agentImage"],
        "REVIEW11_RUNTIME_SPEC",
    )
    return copy.deepcopy(spec)


def served_web(web):
    """Validate all built assets, then change only the existing served-manifest contract."""
    require(isinstance(web, dict) and len(web) == 52, "REVIEW11_WEB_MEMBERSHIP")
    for name, raw in web.items():
        safe(name)
        require(type(raw) is bytes, "REVIEW11_WEB_BYTES")
    require(
        WEB_MANIFEST in web and pin(web[WEB_MANIFEST]) == WEB_BUILT, "REVIEW11_WEB_MANIFEST_CHANGED"
    )
    built = decode_json(web[WEB_MANIFEST])
    require(
        built.get("format") == "ido-purchase-management-web-v1"
        and built.get("sourceManifestSha256") == WEB_SOURCE
        and built.get("sourceCommits") == {"baseline": SOURCE, "pricing": SOURCE}
        and built.get("basePath") == "/manage/"
        and isinstance(built.get("environment"), dict)
        and built["environment"].get("VITE_APP_RUNTIME_MODE") == "staging"
        and isinstance(built.get("files"), list)
        and len(built["files"]) == 51,
        "REVIEW11_WEB_SCOPE",
    )
    names = {WEB_MANIFEST}
    for row in built["files"]:
        require(
            isinstance(row, dict) and set(row) == {"path", "bytes", "sha256"}, "REVIEW11_WEB_ROW"
        )
        name = row["path"]
        safe(name)
        require(name not in names and name in web, "REVIEW11_WEB_MEMBERSHIP")
        require(
            type(row["bytes"]) is int
            and pin(web[name])
            == {
                "bytes": row["bytes"],
                "sha256": row["sha256"],
            },
            "REVIEW11_WEB_CHANGED",
        )
        names.add(name)
    require(names == set(web), "REVIEW11_WEB_MEMBERSHIP")
    served = copy.deepcopy(built)
    served.update(format="ido-management-web-v1", origin="https://staging.fcztcx.com")
    result = dict(web)
    result[WEB_MANIFEST] = canonical(served)
    require(pin(result[WEB_MANIFEST]) == WEB_SERVED, "REVIEW11_WEB_SERVED_CHANGED")
    return result


def web_from_archive(raw):
    """Read only the fixed public tar archive in memory; never extract paths to disk."""
    require(type(raw) is bytes and pin(raw) == WEB_ARCHIVE, "REVIEW11_WEB_ARCHIVE_CHANGED")
    web = {}
    try:
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
            for member in archive:
                require(
                    len(web) < 52 and member.name.startswith("web/"), "REVIEW11_WEB_ARCHIVE_MEMBER"
                )
                name = member.name.removeprefix("web/")
                safe(name)
                require(
                    member.isreg()
                    and member.type == tarfile.REGTYPE
                    and not member.linkname
                    and not member.pax_headers
                    and member.mode == 0o644
                    and member.uid == member.gid == member.mtime == 0
                    and not member.uname
                    and not member.gname
                    and 0 <= member.size <= 8 * 1024 * 1024
                    and name not in web,
                    "REVIEW11_WEB_ARCHIVE_MEMBER",
                )
                stream = archive.extractfile(member)
                require(stream is not None, "REVIEW11_WEB_ARCHIVE_MEMBER")
                web[name] = stream.read()
                require(len(web[name]) == member.size, "REVIEW11_WEB_ARCHIVE_MEMBER")
    except (tarfile.TarError, OSError, EOFError):
        raise DerivationError("REVIEW11_WEB_ARCHIVE_INVALID") from None
    served_web(web)
    return web


def replace_once(raw, old, new, code):
    require(old != new and raw.count(old) == 1 and new not in raw, code)
    changed = raw.replace(old, new)
    require(changed.replace(new, old) == raw, "REVIEW11_RUNTIME_REVERSE")
    return changed


def replace_literal(raw, node, replacement):
    text = raw.decode()
    segment = ast.get_source_segment(text, node)
    require(segment is not None, "REVIEW11_RUNTIME_LITERAL")
    return replace_once(
        raw, segment.encode(), repr(replacement).encode(), "REVIEW11_RUNTIME_LITERAL"
    )


def _derive(read, web, spec):
    raw = read(MANIFEST)
    require(type(raw) is bytes and sha(raw) == PARENT, "REVIEW11_PARENT_MANIFEST_CHANGED")
    parent = decode_json(raw)
    require(
        parent["destination"] == BEFORE
        and parent["executionId"] == ID
        and parent["newTemplateSha256"] == OLD_TEMPLATE
        and isinstance(parent["files"], dict)
        and len(parent["files"]) == 100
        and MANIFEST not in parent["files"]
        and "creationReview11Release" not in parent,
        "REVIEW11_PARENT_SCOPE",
    )
    current = {}
    for name, expected in parent["files"].items():
        safe(name)
        content = read(name)
        require(
            type(content) is bytes
            and isinstance(expected, dict)
            and set(expected) == {"bytes", "sha256"}
            and type(expected["bytes"]) is int
            and pin(content) == expected,
            "REVIEW11_PARENT_FILE_CHANGED",
        )
        current[name] = content
    require(
        sha(current["management-web/" + WEB_MANIFEST]) == OLD_WEB, "REVIEW11_PARENT_WEB_CHANGED"
    )
    previous = parent["creationReview10Release"]
    require(
        previous["image"] == OLD_IMAGE
        and previous["agentImage"] == OLD_AGENT_IMAGE
        and previous["servedWebManifestSha256"] == OLD_WEB
        and previous["viewingHistoryEnabled"] is True,
        "REVIEW11_PARENT_RELEASE_CHANGED",
    )
    web = served_web(web)
    files = {}
    for name, content in current.items():
        if not name.startswith("management-web/"):
            require(AFTER.encode() not in content, "REVIEW11_RUNTIME_ROOT_AMBIGUOUS")
            relocated = content.replace(BEFORE.encode(), AFTER.encode())
            require(
                relocated.replace(AFTER.encode(), BEFORE.encode()) == content,
                "REVIEW11_RUNTIME_REVERSE",
            )
            files[name] = relocated
    relocated = dict(files)
    files.update({"management-web/" + name: content for name, content in web.items()})
    new_web = sha(web[WEB_MANIFEST])
    files[EDGE] = replace_once(
        files[EDGE], OLD_WEB.encode(), new_web.encode(), "REVIEW11_EDGE_WEB_PIN"
    )

    name = "runtime/linux-release.py"
    nodes = [
        n.value
        for n in ast.walk(ast.parse(files[name]))
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "ROOT_PARTS" for t in n.targets)
    ]
    require(
        len(nodes) == 1
        and ast.literal_eval(nodes[0])
        == (
            "srv",
            "ido-mobile-candidate-v1",
            PurePosixPath(BEFORE).name,
            "release",
        ),
        "REVIEW11_RELEASE_ROOT",
    )
    files[name] = replace_literal(
        files[name],
        nodes[0],
        (
            "srv",
            "ido-mobile-candidate-v1",
            PurePosixPath(AFTER).name,
            "release",
        ),
    )

    name = "runtime/linux-start.py"
    old_web_pins = {
        n.removeprefix("management-web/"): pin(b)
        for n, b in current.items()
        if n.startswith("management-web/")
    }
    nodes = []
    for node in ast.walk(ast.parse(files[name])):
        if isinstance(node, ast.Dict):
            try:
                if ast.literal_eval(node) == old_web_pins:
                    nodes.append(node)
            except (ValueError, TypeError):
                continue
    require(len(nodes) == 1, "REVIEW11_MOUNTED_WEB_PINS")
    files[name] = replace_literal(
        files[name], nodes[0], {n: pin(b) for n, b in sorted(web.items())}
    )

    require(sha(current[TEMPLATE]) == OLD_TEMPLATE, "REVIEW11_TEMPLATE_CHANGED")
    original = decode_json(relocated[TEMPLATE])
    require(canonical(original) == relocated[TEMPLATE], "REVIEW11_TEMPLATE_CANONICAL")
    template = copy.deepcopy(original)
    services = template["compose"]["services"]
    require(
        services["api"]["image"] == OLD_IMAGE
        and services["agent"]["image"] == OLD_AGENT_IMAGE
        and services["api"]["environment"].get("VIEWING_HISTORY_ENABLED") == "true",
        "REVIEW11_TEMPLATE_SCOPE",
    )
    services["api"]["image"], services["agent"]["image"] = spec["apiImage"], spec["agentImage"]
    edge_launchers = 0
    names = set()
    for launcher in template["launchers"]:
        name = launcher["name"]
        safe(name)
        require("/" not in name and name not in names, "REVIEW11_LAUNCHER_SCOPE")
        names.add(name)
        path = "release/" + ID + "/" + name
        require(
            pin(current[path]) == {k: launcher[k] for k in ("bytes", "sha256")},
            "REVIEW11_LAUNCHER_CHANGED",
        )
        if name == "remote-edge.mjs":
            edge_launchers += 1
            launcher.update(pin(files[EDGE]))
        require(
            pin(files[path]) == {k: launcher[k] for k in ("bytes", "sha256")},
            "REVIEW11_LAUNCHER_CHANGED",
        )
    require(edge_launchers == 1, "REVIEW11_EDGE_LAUNCHER")
    restored = copy.deepcopy(template)
    restored["compose"]["services"]["api"]["image"] = OLD_IMAGE
    restored["compose"]["services"]["agent"]["image"] = OLD_AGENT_IMAGE
    for launcher in restored["launchers"]:
        if launcher["name"] == "remote-edge.mjs":
            launcher.update(pin(current[EDGE]))
    require(
        canonical(restored) == relocated[TEMPLATE]
        and canonical(restored).replace(AFTER.encode(), BEFORE.encode()) == current[TEMPLATE],
        "REVIEW11_TEMPLATE_REVERSE",
    )
    files[TEMPLATE] = canonical(template)
    new_template = sha(files[TEMPLATE])
    name = "runtime/linux-runtime.py"
    files[name] = replace_once(
        files[name], OLD_TEMPLATE.encode(), new_template.encode(), "REVIEW11_TEMPLATE_BINDING"
    )
    changed = {EDGE, TEMPLATE, name, "runtime/linux-release.py", "runtime/linux-start.py"}
    require(
        all(files[n] == b for n, b in relocated.items() if n not in changed),
        "REVIEW11_RUNTIME_UNEXPECTED_CHANGE",
    )
    manifest = copy.deepcopy(parent)
    manifest.update(
        destination=AFTER,
        parentManifestSha256=PARENT,
        oldTemplateSha256=OLD_TEMPLATE,
        newTemplateSha256=new_template,
    )
    manifest["creationReview11Release"] = dict(
        spec,
        image=spec["apiImage"],
        previousImage=OLD_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE,
        previousServedWebManifestSha256=OLD_WEB,
        builtWebManifestSha256=WEB_BUILT["sha256"],
        webSourceManifestSha256=WEB_SOURCE,
        servedWebManifestSha256=new_web,
        sourceScope=SOURCE_POLICY["kind"],
        webChanged=True,
        edgeChanged=True,
        agentChanged=True,
        viewingHistoryEnabled=True,
        databaseSchemaChanges=0,
        paidCalls=0,
        mobileBuilds=0,
        rolloutReady=False,
    )
    manifest["files"] = {n: pin(b) for n, b in sorted(files.items())}
    files[MANIFEST] = canonical(manifest)
    for name, content in files.items():
        if name.endswith(".py"):
            compile(content, name, "exec")
        if not name.startswith("management-web/") and name != MANIFEST:
            require(BEFORE.encode() not in content, "REVIEW11_STALE_RUNTIME_ROOT")
    return files


def derive(read, web, spec=None):
    """Read parent relative paths with read(name); return full private runtime bytes mapping.

    `web` is the complete built-web mapping from web_from_archive (no `web/` prefix).
    The caller seals SPEC from the independently verified image receipt; no receipt is
    inferred or accepted from runtime contents. This function neither writes nor deploys.
    """
    effective = validated_spec(SPEC if spec is None else spec)
    try:
        return _derive(read, web, effective)
    except DerivationError:
        raise
    except (KeyError, TypeError, ValueError, UnicodeError, SyntaxError, OSError):
        raise DerivationError("REVIEW11_RUNTIME_INVALID") from None
