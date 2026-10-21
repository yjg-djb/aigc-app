"""Sealed R11 runtime derivation preview; reads private inputs, emits only public digests.

This is NOT a switch preflight. The entry never stages files, invokes runtime code,
Docker/systemd/database commands, decrypts credentials, closes admission or switches
services. Runtime configuration is held only in memory and must never be printed.
"""

import gc
import hashlib
import json
import os
import re
import socket
import stat
import sys
import types
from pathlib import PurePosixPath

DERIVATION_SOURCE = '"""Pure, reversible R11 runtime derivation; returned bytes may contain private configuration.\n\nNo filesystem, environment, process, service or database access. Callers must keep the\nreturned runtime in private memory; only digests and release metadata are public.\n"""\n\nimport ast\nimport copy\nimport hashlib\nimport io\nimport json\nimport re\nimport tarfile\nfrom pathlib import PurePosixPath\n\nSPEC = None\nBEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"\nAFTER = "/srv/ido-mobile-candidate-v1/creation-review11-20261021-v1"\nPARENT = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"\nOLD_TEMPLATE = "bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6"\nOLD_IMAGE = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"\nOLD_AGENT_IMAGE = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"\nOLD_WEB = "1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1"\nSOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"\nIMAGE_TOOL = "0980bcc4c075ef2a8be096bd0fa19a23123359bd"\nID = "34bcd68236c945dcaa6c181b1d505867"\nEDGE = "release/" + ID + "/remote-edge.mjs"\nWEB_ARCHIVE = {\n    "bytes": 272815,\n    "sha256": "11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172",\n}\nWEB_BUILT = {\n    "bytes": 14191,\n    "sha256": "07dace223116d24961b7449da187faf3a32d9e5cc8cc4e3f81a89eb9f85446a2",\n}\nWEB_SERVED = {\n    "bytes": 10700,\n    "sha256": "7f193b8a7dbeb60fc201d467d7cf910533a0bfe114b2470449685a35efff9cbd",\n}\nWEB_SOURCE = "40c3171f11f94341e6fa1559bab3c68e9c58a71434aed6726ea2fc96df6a5c17"\nWEB_MANIFEST = "management-web-manifest.json"\nMANIFEST = "ai-deployment-manifest.json"\nTEMPLATE = "runtime/linux-runtime-template.json"\nSOURCE_POLICY = {\n    "kind": "reviewed-overlay-on-historical-runtime",\n    "expectedAbsentBoth": [\n        "app/api/routes/image_validation.py",\n        "app/image_generation/validation_owner.py",\n    ],\n    "inheritedSourceOverrides": {\n        "app/api/router.py": "277bd84b02adfa2719cbadf9a448665c9f24b8bd",\n        "app/main.py": "277bd84b02adfa2719cbadf9a448665c9f24b8bd",\n    },\n    "lfOrCrlfTextExceptions": ["app/mobile_contract/capability_manifest.v1.json"],\n}\nSPEC_KEYS = {\n    "format",\n    "sourceCommit",\n    "imageToolCommit",\n    "imageInputsSha256",\n    "imageReceiptSha256",\n    "apiImage",\n    "agentImage",\n    "engineSourcePolicy",\n}\n\n\nclass DerivationError(ValueError):\n    """Closed public refusal code; never embeds runtime values."""\n\n\ndef require(ok, code):\n    if ok is not True:\n        raise DerivationError(code)\n\n\ndef sha(raw):\n    return hashlib.sha256(raw).hexdigest()\n\n\ndef canonical(value):\n    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()\n\n\ndef pin(raw):\n    return {"bytes": len(raw), "sha256": sha(raw)}\n\n\ndef safe(name):\n    require(isinstance(name, str) and 0 < len(name) <= 512, "REVIEW11_RUNTIME_PATH")\n    path = PurePosixPath(name)\n    require(\n        not path.is_absolute()\n        and path.as_posix() == name\n        and name != "."\n        and ".." not in path.parts\n        and "\\\\" not in name\n        and ":" not in name\n        and all(ord(c) >= 32 for c in name),\n        "REVIEW11_RUNTIME_PATH",\n    )\n\n\ndef decode_json(raw):\n    try:\n        value = json.loads(raw)\n    except (ValueError, UnicodeError):\n        raise DerivationError("REVIEW11_RUNTIME_JSON") from None\n    require(isinstance(value, dict), "REVIEW11_RUNTIME_JSON")\n    return value\n\n\ndef validated_spec(spec):\n    require(isinstance(spec, dict) and set(spec) == SPEC_KEYS, "REVIEW11_RUNTIME_SPEC")\n    require(\n        spec["format"] == "ido-review11-runtime-derivation-v1"\n        and spec["sourceCommit"] == SOURCE\n        and spec["imageToolCommit"] == IMAGE_TOOL\n        and spec["engineSourcePolicy"] == SOURCE_POLICY,\n        "REVIEW11_RUNTIME_SPEC",\n    )\n    for name in ("imageInputsSha256", "imageReceiptSha256"):\n        require(\n            isinstance(spec[name], str) and bool(re.fullmatch("[0-9a-f]{64}", spec[name])),\n            "REVIEW11_RUNTIME_SPEC",\n        )\n    for name in ("apiImage", "agentImage"):\n        require(\n            isinstance(spec[name], str) and bool(re.fullmatch("sha256:[0-9a-f]{64}", spec[name])),\n            "REVIEW11_RUNTIME_SPEC",\n        )\n    require(\n        spec["apiImage"] != OLD_IMAGE\n        and spec["agentImage"] != OLD_AGENT_IMAGE\n        and spec["apiImage"] != spec["agentImage"],\n        "REVIEW11_RUNTIME_SPEC",\n    )\n    return copy.deepcopy(spec)\n\n\ndef served_web(web):\n    """Validate all built assets, then change only the existing served-manifest contract."""\n    require(isinstance(web, dict) and len(web) == 52, "REVIEW11_WEB_MEMBERSHIP")\n    for name, raw in web.items():\n        safe(name)\n        require(type(raw) is bytes, "REVIEW11_WEB_BYTES")\n    require(\n        WEB_MANIFEST in web and pin(web[WEB_MANIFEST]) == WEB_BUILT, "REVIEW11_WEB_MANIFEST_CHANGED"\n    )\n    built = decode_json(web[WEB_MANIFEST])\n    require(\n        built.get("format") == "ido-purchase-management-web-v1"\n        and built.get("sourceManifestSha256") == WEB_SOURCE\n        and built.get("sourceCommits") == {"baseline": SOURCE, "pricing": SOURCE}\n        and built.get("basePath") == "/manage/"\n        and isinstance(built.get("environment"), dict)\n        and built["environment"].get("VITE_APP_RUNTIME_MODE") == "staging"\n        and isinstance(built.get("files"), list)\n        and len(built["files"]) == 51,\n        "REVIEW11_WEB_SCOPE",\n    )\n    names = {WEB_MANIFEST}\n    for row in built["files"]:\n        require(\n            isinstance(row, dict) and set(row) == {"path", "bytes", "sha256"}, "REVIEW11_WEB_ROW"\n        )\n        name = row["path"]\n        safe(name)\n        require(name not in names and name in web, "REVIEW11_WEB_MEMBERSHIP")\n        require(\n            type(row["bytes"]) is int\n            and pin(web[name])\n            == {\n                "bytes": row["bytes"],\n                "sha256": row["sha256"],\n            },\n            "REVIEW11_WEB_CHANGED",\n        )\n        names.add(name)\n    require(names == set(web), "REVIEW11_WEB_MEMBERSHIP")\n    served = copy.deepcopy(built)\n    served.update(format="ido-management-web-v1", origin="https://staging.fcztcx.com")\n    result = dict(web)\n    result[WEB_MANIFEST] = canonical(served)\n    require(pin(result[WEB_MANIFEST]) == WEB_SERVED, "REVIEW11_WEB_SERVED_CHANGED")\n    return result\n\n\ndef web_from_archive(raw):\n    """Read only the fixed public tar archive in memory; never extract paths to disk."""\n    require(type(raw) is bytes and pin(raw) == WEB_ARCHIVE, "REVIEW11_WEB_ARCHIVE_CHANGED")\n    web = {}\n    try:\n        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:\n            for member in archive:\n                require(\n                    len(web) < 52 and member.name.startswith("web/"), "REVIEW11_WEB_ARCHIVE_MEMBER"\n                )\n                name = member.name.removeprefix("web/")\n                safe(name)\n                require(\n                    member.isreg()\n                    and member.type == tarfile.REGTYPE\n                    and not member.linkname\n                    and not member.pax_headers\n                    and member.mode == 0o644\n                    and member.uid == member.gid == member.mtime == 0\n                    and not member.uname\n                    and not member.gname\n                    and 0 <= member.size <= 8 * 1024 * 1024\n                    and name not in web,\n                    "REVIEW11_WEB_ARCHIVE_MEMBER",\n                )\n                stream = archive.extractfile(member)\n                require(stream is not None, "REVIEW11_WEB_ARCHIVE_MEMBER")\n                web[name] = stream.read()\n                require(len(web[name]) == member.size, "REVIEW11_WEB_ARCHIVE_MEMBER")\n    except (tarfile.TarError, OSError, EOFError):\n        raise DerivationError("REVIEW11_WEB_ARCHIVE_INVALID") from None\n    served_web(web)\n    return web\n\n\ndef replace_once(raw, old, new, code):\n    require(old != new and raw.count(old) == 1 and new not in raw, code)\n    changed = raw.replace(old, new)\n    require(changed.replace(new, old) == raw, "REVIEW11_RUNTIME_REVERSE")\n    return changed\n\n\ndef replace_literal(raw, node, replacement):\n    text = raw.decode()\n    segment = ast.get_source_segment(text, node)\n    require(segment is not None, "REVIEW11_RUNTIME_LITERAL")\n    return replace_once(\n        raw, segment.encode(), repr(replacement).encode(), "REVIEW11_RUNTIME_LITERAL"\n    )\n\n\ndef _derive(read, web, spec):\n    raw = read(MANIFEST)\n    require(type(raw) is bytes and sha(raw) == PARENT, "REVIEW11_PARENT_MANIFEST_CHANGED")\n    parent = decode_json(raw)\n    require(\n        parent["destination"] == BEFORE\n        and parent["executionId"] == ID\n        and parent["newTemplateSha256"] == OLD_TEMPLATE\n        and isinstance(parent["files"], dict)\n        and len(parent["files"]) == 100\n        and MANIFEST not in parent["files"]\n        and "creationReview11Release" not in parent,\n        "REVIEW11_PARENT_SCOPE",\n    )\n    current = {}\n    for name, expected in parent["files"].items():\n        safe(name)\n        content = read(name)\n        require(\n            type(content) is bytes\n            and isinstance(expected, dict)\n            and set(expected) == {"bytes", "sha256"}\n            and type(expected["bytes"]) is int\n            and pin(content) == expected,\n            "REVIEW11_PARENT_FILE_CHANGED",\n        )\n        current[name] = content\n    require(\n        sha(current["management-web/" + WEB_MANIFEST]) == OLD_WEB, "REVIEW11_PARENT_WEB_CHANGED"\n    )\n    previous = parent["creationReview10Release"]\n    require(\n        previous["image"] == OLD_IMAGE\n        and previous["agentImage"] == OLD_AGENT_IMAGE\n        and previous["servedWebManifestSha256"] == OLD_WEB\n        and previous["viewingHistoryEnabled"] is True,\n        "REVIEW11_PARENT_RELEASE_CHANGED",\n    )\n    web = served_web(web)\n    files = {}\n    for name, content in current.items():\n        if not name.startswith("management-web/"):\n            require(AFTER.encode() not in content, "REVIEW11_RUNTIME_ROOT_AMBIGUOUS")\n            relocated = content.replace(BEFORE.encode(), AFTER.encode())\n            require(\n                relocated.replace(AFTER.encode(), BEFORE.encode()) == content,\n                "REVIEW11_RUNTIME_REVERSE",\n            )\n            files[name] = relocated\n    relocated = dict(files)\n    files.update({"management-web/" + name: content for name, content in web.items()})\n    new_web = sha(web[WEB_MANIFEST])\n    files[EDGE] = replace_once(\n        files[EDGE], OLD_WEB.encode(), new_web.encode(), "REVIEW11_EDGE_WEB_PIN"\n    )\n\n    name = "runtime/linux-release.py"\n    nodes = [\n        n.value\n        for n in ast.walk(ast.parse(files[name]))\n        if isinstance(n, ast.Assign)\n        and any(isinstance(t, ast.Name) and t.id == "ROOT_PARTS" for t in n.targets)\n    ]\n    require(\n        len(nodes) == 1\n        and ast.literal_eval(nodes[0])\n        == (\n            "srv",\n            "ido-mobile-candidate-v1",\n            PurePosixPath(BEFORE).name,\n            "release",\n        ),\n        "REVIEW11_RELEASE_ROOT",\n    )\n    files[name] = replace_literal(\n        files[name],\n        nodes[0],\n        (\n            "srv",\n            "ido-mobile-candidate-v1",\n            PurePosixPath(AFTER).name,\n            "release",\n        ),\n    )\n\n    name = "runtime/linux-start.py"\n    old_web_pins = {\n        n.removeprefix("management-web/"): pin(b)\n        for n, b in current.items()\n        if n.startswith("management-web/")\n    }\n    nodes = []\n    for node in ast.walk(ast.parse(files[name])):\n        if isinstance(node, ast.Dict):\n            try:\n                if ast.literal_eval(node) == old_web_pins:\n                    nodes.append(node)\n            except (ValueError, TypeError):\n                continue\n    require(len(nodes) == 1, "REVIEW11_MOUNTED_WEB_PINS")\n    files[name] = replace_literal(\n        files[name], nodes[0], {n: pin(b) for n, b in sorted(web.items())}\n    )\n\n    require(sha(current[TEMPLATE]) == OLD_TEMPLATE, "REVIEW11_TEMPLATE_CHANGED")\n    original = decode_json(relocated[TEMPLATE])\n    require(canonical(original) == relocated[TEMPLATE], "REVIEW11_TEMPLATE_CANONICAL")\n    template = copy.deepcopy(original)\n    services = template["compose"]["services"]\n    require(\n        services["api"]["image"] == OLD_IMAGE\n        and services["agent"]["image"] == OLD_AGENT_IMAGE\n        and services["api"]["environment"].get("VIEWING_HISTORY_ENABLED") == "true",\n        "REVIEW11_TEMPLATE_SCOPE",\n    )\n    services["api"]["image"], services["agent"]["image"] = spec["apiImage"], spec["agentImage"]\n    edge_launchers = 0\n    names = set()\n    for launcher in template["launchers"]:\n        name = launcher["name"]\n        safe(name)\n        require("/" not in name and name not in names, "REVIEW11_LAUNCHER_SCOPE")\n        names.add(name)\n        path = "release/" + ID + "/" + name\n        require(\n            pin(current[path]) == {k: launcher[k] for k in ("bytes", "sha256")},\n            "REVIEW11_LAUNCHER_CHANGED",\n        )\n        if name == "remote-edge.mjs":\n            edge_launchers += 1\n            launcher.update(pin(files[EDGE]))\n        require(\n            pin(files[path]) == {k: launcher[k] for k in ("bytes", "sha256")},\n            "REVIEW11_LAUNCHER_CHANGED",\n        )\n    require(edge_launchers == 1, "REVIEW11_EDGE_LAUNCHER")\n    restored = copy.deepcopy(template)\n    restored["compose"]["services"]["api"]["image"] = OLD_IMAGE\n    restored["compose"]["services"]["agent"]["image"] = OLD_AGENT_IMAGE\n    for launcher in restored["launchers"]:\n        if launcher["name"] == "remote-edge.mjs":\n            launcher.update(pin(current[EDGE]))\n    require(\n        canonical(restored) == relocated[TEMPLATE]\n        and canonical(restored).replace(AFTER.encode(), BEFORE.encode()) == current[TEMPLATE],\n        "REVIEW11_TEMPLATE_REVERSE",\n    )\n    files[TEMPLATE] = canonical(template)\n    new_template = sha(files[TEMPLATE])\n    name = "runtime/linux-runtime.py"\n    files[name] = replace_once(\n        files[name], OLD_TEMPLATE.encode(), new_template.encode(), "REVIEW11_TEMPLATE_BINDING"\n    )\n    changed = {EDGE, TEMPLATE, name, "runtime/linux-release.py", "runtime/linux-start.py"}\n    require(\n        all(files[n] == b for n, b in relocated.items() if n not in changed),\n        "REVIEW11_RUNTIME_UNEXPECTED_CHANGE",\n    )\n    manifest = copy.deepcopy(parent)\n    manifest.update(\n        destination=AFTER,\n        parentManifestSha256=PARENT,\n        oldTemplateSha256=OLD_TEMPLATE,\n        newTemplateSha256=new_template,\n    )\n    manifest["creationReview11Release"] = dict(\n        spec,\n        image=spec["apiImage"],\n        previousImage=OLD_IMAGE,\n        previousAgentImage=OLD_AGENT_IMAGE,\n        previousServedWebManifestSha256=OLD_WEB,\n        builtWebManifestSha256=WEB_BUILT["sha256"],\n        webSourceManifestSha256=WEB_SOURCE,\n        servedWebManifestSha256=new_web,\n        sourceScope=SOURCE_POLICY["kind"],\n        webChanged=True,\n        edgeChanged=True,\n        agentChanged=True,\n        viewingHistoryEnabled=True,\n        databaseSchemaChanges=0,\n        paidCalls=0,\n        mobileBuilds=0,\n        rolloutReady=False,\n    )\n    manifest["files"] = {n: pin(b) for n, b in sorted(files.items())}\n    files[MANIFEST] = canonical(manifest)\n    for name, content in files.items():\n        if name.endswith(".py"):\n            compile(content, name, "exec")\n        if not name.startswith("management-web/") and name != MANIFEST:\n            require(BEFORE.encode() not in content, "REVIEW11_STALE_RUNTIME_ROOT")\n    return files\n\n\ndef derive(read, web, spec=None):\n    """Read parent relative paths with read(name); return full private runtime bytes mapping.\n\n    `web` is the complete built-web mapping from web_from_archive (no `web/` prefix).\n    The caller seals SPEC from the independently verified image receipt; no receipt is\n    inferred or accepted from runtime contents. This function neither writes nor deploys.\n    """\n    effective = validated_spec(SPEC if spec is None else spec)\n    try:\n        return _derive(read, web, effective)\n    except DerivationError:\n        raise\n    except (KeyError, TypeError, ValueError, UnicodeError, SyntaxError, OSError):\n        raise DerivationError("REVIEW11_RUNTIME_INVALID") from None\n'
SPEC = {'format': 'ido-review11-runtime-derivation-v1', 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'imageToolCommit': '0980bcc4c075ef2a8be096bd0fa19a23123359bd', 'imageInputsSha256': '9dda1e8ded00b15210a2444ba020ddb039a6b9ec2759a29e91c0ca2812d9242b', 'imageReceiptSha256': '17e5ef00fd4467fcacde990f91d5e8bdecb6f87ae51eb9e16336d1d1fb9e0072', 'apiImage': 'sha256:43d08c995d2c296b7a14b089159aa1fbbfb50ee68f40f5450a34aca64ac65715', 'agentImage': 'sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d', 'engineSourcePolicy': {'expectedAbsentBoth': ['app/api/routes/image_validation.py', 'app/image_generation/validation_owner.py'], 'inheritedSourceOverrides': {'app/api/router.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd', 'app/main.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd'}, 'kind': 'reviewed-overlay-on-historical-runtime', 'lfOrCrlfTextExceptions': ['app/mobile_contract/capability_manifest.v1.json']}}
EXPECTED_RECEIPT = {'agentImage': 'sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d', 'agentParentImage': 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49', 'agentProof': {'addedFiles': 1, 'databaseWrites': 0, 'dependencyVersions': {'Pillow': '12.3.0', 'pydantic': '2.13.4', 'python': '3.12.14'}, 'expectedParentImage': 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49', 'format': 'ido-review11-engine-image-proof-v2', 'inheritedFiles': 159, 'paidCalls': 0, 'parentSourceCommit': '72f56d825eb9724bd47c2dcf6f92e37c156c98a2', 'replacedFiles': 6, 'rolloutReady': False, 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'sourcePolicy': {'expectedAbsentBoth': ['app/api/routes/image_validation.py', 'app/image_generation/validation_owner.py'], 'inheritedSourceOverrides': {'app/api/router.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd', 'app/main.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd'}, 'kind': 'reviewed-overlay-on-historical-runtime', 'lfOrCrlfTextExceptions': ['app/mobile_contract/capability_manifest.v1.json']}, 'sourceScope': 'reviewed-overlay-on-historical-runtime', 'filesVerified': 166, 'mode': 'successor', 'semanticSmoke': True, 'smokeChecks': {'boundedComposition': True, 'hardReviewGates': True, 'physicalProductionVerified': False, 'processContracts': True, 'realModelQualityVerified': False, 'repairExcludesAdvice': True, 'sourceColorRefusal': True, 'syntheticAgentQuality': True}, 'status': 'creation-review11-engine-successor-verified'}, 'apiImage': 'sha256:43d08c995d2c296b7a14b089159aa1fbbfb50ee68f40f5450a34aca64ac65715', 'apiParentImage': 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37', 'apiProof': {'addedServerFiles': 0, 'agentImageValidation': 'disabled', 'aiWorkerNotGating': True, 'artworkStyleByProcess': True, 'bootstrap': {'database': False, 'externalNetwork': False, 'gracefulShutdown': True, 'httpStartup': True, 'moduleGraph': True, 'payment': False, 'profile': 'isolated-development'}, 'changedServerFiles': 2, 'contract': 'commerce-checkout-v2', 'darkMotifOnWhite': True, 'databaseWrites': 0, 'designDirections': True, 'designStyles': True, 'designZones': True, 'designerPosition': True, 'designerSizeLimits': True, 'deviationDelivery': True, 'manufacturingBoundary': True, 'modelCards': True, 'passCausesLogged': True, 'paymentCalled': False, 'processContracts': {'addedAreaProcesses': 5, 'aestheticAcceptance': False, 'colorAndStyleConflictsRefused': True, 'databaseWrites': 0, 'explicitProcessMismatchRefused': True, 'explicitSevenColorGradientPreserved': True, 'legacyAreaProcesses': 5, 'letteringPreserved': True, 'measuredCategoryProcessCases': 15, 'measuredGeometryPreserved': True, 'modelCalls': 0, 'networkCalls': 0, 'productionAcceptance': False, 'scope': 'synthetic-pure-module-contracts', 'textEffectsPreserved': True, 'unknownAndDuplicateProcessesRefused': True}, 'schemaChanges': 0, 'schemaHead': '0138_designer_order_intents', 'serverFiles': 586, 'smsAlertsEnabled': False, 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'status': 'review11-api-source-verified', 'storePhotos': True, 'typesetText': True, 'unlicensedCharactersDeclined': True, 'userColoursKept': True, 'viewingHistory': True}, 'databaseWrites': 0, 'engineFullParentProof': {'addedFiles': 1, 'databaseWrites': 0, 'dependencyVersions': {'Pillow': '12.3.0', 'pydantic': '2.13.4', 'python': '3.12.14'}, 'expectedParentImage': 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49', 'format': 'ido-review11-engine-image-proof-v2', 'inheritedFiles': 159, 'paidCalls': 0, 'parentSourceCommit': '72f56d825eb9724bd47c2dcf6f92e37c156c98a2', 'replacedFiles': 6, 'rolloutReady': False, 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'sourcePolicy': {'expectedAbsentBoth': ['app/api/routes/image_validation.py', 'app/image_generation/validation_owner.py'], 'inheritedSourceOverrides': {'app/api/router.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd', 'app/main.py': '277bd84b02adfa2719cbadf9a448665c9f24b8bd'}, 'kind': 'reviewed-overlay-on-historical-runtime', 'lfOrCrlfTextExceptions': ['app/mobile_contract/capability_manifest.v1.json']}, 'sourceScope': 'reviewed-overlay-on-historical-runtime', 'filesVerified': 165, 'mode': 'parent', 'semanticSmoke': False, 'smokeChecks': {}, 'status': 'creation-review11-engine-parent-verified'}, 'imagesBuilt': 2, 'mobileBuilds': 0, 'paidCalls': 0, 'rolloutReady': False, 'runtime': {'allRuntimeFilesVerified': False, 'credentialFilesRead': False, 'directory': '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1', 'manifestSha256': '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0', 'rawRuntimeConfigurationEmitted': False, 'servedWebManifestSha256': '1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1', 'templateSha256': 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6', 'verifiedPublicFiles': 58, 'verifiedWebFiles': 51}, 'servicesChanged': False, 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'status': 'creation-review11-images-built-not-deployed', 'toolCommit': '0980bcc4c075ef2a8be096bd0fa19a23123359bd', 'webBuiltByThisJob': False}

BEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"
RECEIPT = "/var/tmp/ido-creation-review11-images-0980bcc4c075/receipt.json"
WEB = "/home/ecs-user/creation-review11-management-web-20261021-v1.tar.gz"
MANIFEST = "ai-deployment-manifest.json"
TEMPLATE = "runtime/linux-runtime-template.json"
WEB_MANIFEST = "management-web/management-web-manifest.json"
PARENT_SHA = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"
INPUTS_SHA = "9dda1e8ded00b15210a2444ba020ddb039a6b9ec2759a29e91c0ca2812d9242b"
RECEIPT_SHA = "17e5ef00fd4467fcacde990f91d5e8bdecb6f87ae51eb9e16336d1d1fb9e0072"
WEB_SHA = "11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172"
WEB_BYTES = 272815
FILE_LIMIT = 8 * 1024 * 1024
TOTAL_LIMIT = 64 * 1024 * 1024
PENDING_CHECKS = [
    "current service selection, health, units, TLS and deployment lease",
    "database identity, recommendation/viewing-history catalogs and idle work",
    "closed-writer snapshot and old-version data compatibility",
    "encrypted backup and isolated restore rehearsal",
    "current retention execution and coordinated timer handover",
    "three-artifact switch and bounded recovery rehearsal",
    "authenticated product flows, browser acceptance and real model quality",
]


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def strict_json(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, "REVIEW11_PREVIEW_JSON")
            result[key] = value
        return result

    def constant(_value):
        raise ValueError("REVIEW11_PREVIEW_JSON")

    try:
        result = json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)
    except (ValueError, TypeError, UnicodeError):
        raise ValueError("REVIEW11_PREVIEW_JSON") from None
    require(type(result) is dict, "REVIEW11_PREVIEW_JSON")
    return result


def relative(name):
    require(type(name) is str and 0 < len(name) <= 512, "REVIEW11_PREVIEW_PATH")
    path = PurePosixPath(name)
    require(
        path.as_posix() == name
        and not path.is_absolute()
        and name != "."
        and ".." not in path.parts
        and "\\" not in name
        and ":" not in name
        and all(ord(c) >= 32 and ord(c) != 127 for c in name),
        "REVIEW11_PREVIEW_PATH",
    )
    return path.parts


def identity(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid)


def signature(info):
    return (*identity(info), info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def directory_policy(path, info, user_uid):
    require(stat.S_ISDIR(info.st_mode), "REVIEW11_PREVIEW_DIRECTORY")
    if path == "/home/ecs-user":
        require(
            info.st_uid in (0, user_uid) and not info.st_mode & 0o022,
            "REVIEW11_PREVIEW_UPLOAD_DIRECTORY",
        )
    elif path == "/var/tmp":
        require(
            info.st_uid == 0 and (not info.st_mode & 0o022 or bool(info.st_mode & stat.S_ISVTX)),
            "REVIEW11_PREVIEW_SHARED_DIRECTORY",
        )
    else:
        require(
            info.st_uid == 0 and not info.st_mode & 0o022,
            "REVIEW11_PREVIEW_DIRECTORY",
        )
    if path == str(PurePosixPath(RECEIPT).parent):
        require(stat.S_IMODE(info.st_mode) == 0o700, "REVIEW11_PREVIEW_RECEIPT_DIRECTORY")


def file_policy(kind, info, user_uid, limit):
    owners = (0, user_uid) if kind == "web" else (0,)
    require(
        stat.S_ISREG(info.st_mode)
        and info.st_uid in owners
        and not info.st_mode & 0o022
        and info.st_nlink == 1
        and 0 <= info.st_size <= limit,
        "REVIEW11_PREVIEW_FILE",
    )
    if kind == "receipt":
        require(
            stat.S_IMODE(info.st_mode) == 0o600 and info.st_size > 0,
            "REVIEW11_PREVIEW_RECEIPT_FILE",
        )


class Snapshot:
    """Bounded no-link reads through held directory/file FDs; no recursive discovery."""

    def __init__(self, user_uid):
        self.user_uid = user_uid
        self.descriptors = []
        self.directories = {}
        self.bindings = []
        self.files = {}
        self.total = 0

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        self.close()

    def close(self):
        for fd in reversed(self.descriptors):
            os.close(fd)
        self.descriptors.clear()
        self.files.clear()
        self.directories.clear()
        self.bindings.clear()

    def _directory(self, path):
        if path in self.directories:
            return self.directories[path]
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        if path == "/":
            fd = os.open("/", flags)
            parent, name = None, "/"
        else:
            p = PurePosixPath(path)
            parent, name = self._directory(str(p.parent)), p.name
            fd = os.open(name, flags, dir_fd=parent)
        self.descriptors.append(fd)
        info = os.fstat(fd)
        directory_policy(path, info, self.user_uid)
        self.directories[path] = fd
        self.bindings.append((parent, name, fd, identity(info)))
        return fd

    def _check_directories(self):
        for parent, name, fd, original in self.bindings:
            named = os.stat(name, dir_fd=parent, follow_symlinks=False)
            require(
                original == identity(os.fstat(fd)) == identity(named),
                "REVIEW11_PREVIEW_DIRECTORY_CHANGED",
            )

    def _read_fd(self, fd, size, limit):
        require(0 <= size <= limit, "REVIEW11_PREVIEW_FILE_LIMIT")
        os.lseek(fd, 0, os.SEEK_SET)
        chunks, remaining = [], size + 1
        while remaining:
            block = os.read(fd, min(remaining, 1024 * 1024))
            if not block:
                break
            chunks.append(block)
            remaining -= len(block)
        raw = b"".join(chunks)
        require(len(raw) == size, "REVIEW11_PREVIEW_FILE_CHANGED")
        return raw

    def read(self, path, kind, limit=FILE_LIMIT):
        require(
            (kind == "runtime" and path.startswith(BEFORE + "/"))
            or (kind == "receipt" and path == RECEIPT)
            or (kind == "web" and path == WEB),
            "REVIEW11_PREVIEW_INPUT_SCOPE",
        )
        relative(path[1:])
        if path in self.files:
            row = self.files[path]
            require(row["kind"] == kind, "REVIEW11_PREVIEW_INPUT_SCOPE")
            return row["raw"]
        require(len(self.files) < 103, "REVIEW11_PREVIEW_FILE_COUNT")
        p = PurePosixPath(path)
        parent = self._directory(str(p.parent))
        fd = os.open(
            p.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent
        )
        self.descriptors.append(fd)
        before = os.fstat(fd)
        file_policy(kind, before, self.user_uid, limit)
        require(self.total + before.st_size <= TOTAL_LIMIT, "REVIEW11_PREVIEW_TOTAL_LIMIT")
        raw = self._read_fd(fd, before.st_size, limit)
        original = signature(before)
        require(
            original
            == signature(os.fstat(fd))
            == signature(os.stat(p.name, dir_fd=parent, follow_symlinks=False)),
            "REVIEW11_PREVIEW_FILE_CHANGED",
        )
        self._check_directories()
        self.total += len(raw)
        self.files[path] = {
            "fd": fd,
            "parent": parent,
            "name": p.name,
            "kind": kind,
            "signature": original,
            "sha256": sha(raw),
            "raw": raw,
            "limit": limit,
        }
        return raw

    def verify(self):
        self._check_directories()
        for row in self.files.values():
            before = os.fstat(row["fd"])
            require(
                row["signature"]
                == signature(before)
                == signature(os.stat(row["name"], dir_fd=row["parent"], follow_symlinks=False)),
                "REVIEW11_PREVIEW_INPUT_CHANGED",
            )
            raw = self._read_fd(row["fd"], before.st_size, row["limit"])
            require(
                sha(raw) == row["sha256"]
                and row["signature"]
                == signature(os.fstat(row["fd"]))
                == signature(os.stat(row["name"], dir_fd=row["parent"], follow_symlinks=False)),
                "REVIEW11_PREVIEW_INPUT_CHANGED",
            )
        self._check_directories()


def load_derivation(source):
    require(type(source) is str and 0 < len(source.encode()) <= 128000, "REVIEW11_PREVIEW_UNSEALED")
    module = types.ModuleType("sealed_review11_derivation")
    module.__file__ = "<sealed-review11-derivation>"
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    require(module.BEFORE == BEFORE and module.PARENT == PARENT_SHA, "REVIEW11_PREVIEW_DERIVATION")
    return module


def validate_receipt(raw, expected, spec):
    observed = strict_json(raw)
    require(
        type(expected) is dict
        and sha(canonical(expected)) == spec["imageReceiptSha256"] == RECEIPT_SHA
        and spec["imageInputsSha256"] == INPUTS_SHA
        and canonical(observed) == canonical(expected),
        "REVIEW11_PREVIEW_RECEIPT_CHANGED",
    )
    require(
        observed["status"] == "creation-review11-images-built-not-deployed"
        and observed["sourceCommit"] == spec["sourceCommit"]
        and observed["toolCommit"] == spec["imageToolCommit"]
        and observed["apiImage"] == spec["apiImage"]
        and observed["agentImage"] == spec["agentImage"]
        and observed["servicesChanged"] is False
        and observed["rolloutReady"] is False
        and type(observed["imagesBuilt"]) is int
        and observed["imagesBuilt"] == 2,
        "REVIEW11_PREVIEW_RECEIPT_SCOPE",
    )


def collect(snapshot, source, spec, expected):
    """Testable orchestration; snapshot supplies only fixed-path reads and a final recheck."""
    module = load_derivation(source)
    effective = module.validated_spec(spec)
    web, candidate, parent = {}, {}, {}
    try:
        validate_receipt(snapshot.read(RECEIPT, "receipt", 32768), expected, effective)
        raw_web = snapshot.read(WEB, "web", WEB_BYTES)
        require(
            len(raw_web) == WEB_BYTES and sha(raw_web) == WEB_SHA, "REVIEW11_PREVIEW_WEB_CHANGED"
        )
        web = module.web_from_archive(raw_web)
        parent_raw = snapshot.read(BEFORE + "/" + MANIFEST, "runtime")
        require(sha(parent_raw) == PARENT_SHA, "REVIEW11_PREVIEW_PARENT_CHANGED")
        parent = strict_json(parent_raw)
        pins = parent.get("files")
        require(
            type(pins) is dict and len(pins) == 100 and MANIFEST not in pins,
            "REVIEW11_PREVIEW_PARENT_SCOPE",
        )
        for name, pin in pins.items():
            relative(name)
            require(
                type(pin) is dict
                and set(pin) == {"bytes", "sha256"}
                and type(pin["bytes"]) is int
                and 0 <= pin["bytes"] <= FILE_LIMIT
                and type(pin["sha256"]) is str
                and re.fullmatch("[a-f0-9]{64}", pin["sha256"]) is not None,
                "REVIEW11_PREVIEW_PARENT_SCOPE",
            )
        seen = set()

        def read_parent(name):
            require(name == MANIFEST or name in pins, "REVIEW11_PREVIEW_READ_SCOPE")
            seen.add(name)
            return snapshot.read(BEFORE + "/" + name, "runtime")

        candidate = module.derive(read_parent, web, effective)
        require(seen == set(pins) | {MANIFEST}, "REVIEW11_PREVIEW_PARENT_INCOMPLETE")
        require(type(candidate) is dict, "REVIEW11_PREVIEW_CANDIDATE")
        manifest = strict_json(candidate[MANIFEST])
        template = strict_json(candidate[TEMPLATE])
        release = manifest["creationReview11Release"]
        manifest_pins = manifest["files"]
        require(
            type(manifest_pins) is dict
            and set(candidate) == set(manifest_pins) | {MANIFEST}
            and len(manifest_pins) == 100 - sum(n.startswith("management-web/") for n in pins) + 52
            and manifest["parentManifestSha256"] == PARENT_SHA
            and manifest["newTemplateSha256"] == sha(candidate[TEMPLATE])
            and release["servedWebManifestSha256"] == sha(candidate[WEB_MANIFEST])
            and release["apiImage"] == effective["apiImage"]
            and release["agentImage"] == effective["agentImage"]
            and template["compose"]["services"]["api"]["image"] == effective["apiImage"]
            and template["compose"]["services"]["agent"]["image"] == effective["agentImage"],
            "REVIEW11_PREVIEW_CANDIDATE",
        )
        for name, raw in candidate.items():
            relative(name)
            require(type(raw) is bytes, "REVIEW11_PREVIEW_CANDIDATE")
            if name != MANIFEST:
                require(
                    manifest_pins[name] == {"bytes": len(raw), "sha256": sha(raw)},
                    "REVIEW11_PREVIEW_CANDIDATE",
                )
        snapshot.verify()
        validate_receipt(snapshot.read(RECEIPT, "receipt", 32768), expected, effective)
        # Whitelist only public IDs, hashes and counts; never return release/template objects.
        return {
            "format": "ido-review11-runtime-preview-v1",
            "status": "creation-review11-runtime-preview-passed",
            "partialScope": "runtime-derivation-preview",
            "sourceCommit": effective["sourceCommit"],
            "imageToolCommit": effective["imageToolCommit"],
            "imageInputsSha256": INPUTS_SHA,
            "imageReceiptCanonicalSha256": RECEIPT_SHA,
            "derivationSourceSha256": sha(source.encode()),
            "parentManifestSha256": PARENT_SHA,
            "candidate": {
                "apiImage": effective["apiImage"],
                "agentImage": effective["agentImage"],
                "templateSha256": sha(candidate[TEMPLATE]),
                "manifestSha256": sha(candidate[MANIFEST]),
                "builtWebManifestSha256": sha(web["management-web-manifest.json"]),
                "servedWebManifestSha256": sha(candidate[WEB_MANIFEST]),
                "webArchiveSha256": WEB_SHA,
            },
            "counts": {
                "parentManifestFiles": len(pins),
                "parentFilesRead": len(seen),
                "candidateManifestFiles": len(manifest_pins),
                "candidateFiles": len(candidate),
                "webFilesIncludingManifest": len(web),
            },
            "inspectionScope": "manifest-listed-files",
            "manifestScopedFilesVerified": True,
            "inputsStableDuringPreview": True,
            "runtimeConfigurationRead": True,
            "candidateRuntimeWritten": False,
            "credentialsDecrypted": False,
            "rawRuntimeConfigurationEmitted": False,
            "filesWritten": 0,
            "servicesChanged": False,
            "databaseWrites": 0,
            "paidCalls": 0,
            "mobileBuilds": 0,
            "imagesBuilt": 0,
            "formalPreflightPassed": False,
            "rolloutReady": False,
            "pendingChecks": list(PENDING_CHECKS),
        }
    finally:
        web.clear()
        candidate.clear()
        parent.clear()
        gc.collect()  # Drop references; immutable Python bytes are not a secure-erasure guarantee.


def main():
    try:
        require(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01",
            "REVIEW11_PREVIEW_WRONG_HOST",
        )
        import pwd
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(
            DERIVATION_SOURCE is not None and SPEC is not None and EXPECTED_RECEIPT is not None,
            "REVIEW11_PREVIEW_UNSEALED",
        )
        with Snapshot(pwd.getpwnam("ecs-user").pw_uid) as snapshot:
            result = collect(snapshot, DERIVATION_SOURCE, SPEC, EXPECTED_RECEIPT)
        print(json.dumps(result, sort_keys=True, ensure_ascii=False))
        return 0
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else ""
        if re.fullmatch("REVIEW11_[A-Z0-9_]{1,80}", code) is None:
            code = "REVIEW11_PREVIEW_REFUSED"
        print(
            json.dumps(
                {
                    "status": "creation-review11-runtime-preview-refused",
                    "code": code,
                    "partialScope": "runtime-derivation-preview",
                    "filesWritten": 0,
                    "servicesChanged": False,
                    "databaseWrites": 0,
                    "paidCalls": 0,
                    "mobileBuilds": 0,
                    "credentialsDecrypted": False,
                    "rawRuntimeConfigurationEmitted": False,
                    "candidateRuntimeWritten": False,
                    "formalPreflightPassed": False,
                    "rolloutReady": False,
                },
                sort_keys=True,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
