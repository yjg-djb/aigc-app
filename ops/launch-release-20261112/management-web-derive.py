"""Bind the reviewed management website to an already derived launch0149 runtime.

Pure byte transformation: no build, network, service change or policy publication.
Pins belong to the fixed 1cce4e0 website build, not to an installed server.
"""
import ast
import copy
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import stat

SOURCE_COMMIT = "6c474a247a4690e383f73e8df2844ef631fd7fb5"
SOURCE_SHA256 = "5e95f87e53b55d258d16217f1e4db836c5cf07ba978c8ce742351396e344c49e"
BUILD_MANIFEST_SHA256 = "24fe9e1a4348f191909b189b55c0b59984f66d006e7ab4c1643a97f9ecbb51dd"
ID = "34bcd68236c945dcaa6c181b1d505867"
DESTINATION = "/srv/ido-mobile-candidate-v1/launch-readiness-20261112-v1"
ORIGIN = "https://staging.fcztcx.com"
MANIFEST = "ai-deployment-manifest.json"
TEMPLATE = "runtime/linux-runtime-template.json"
WEB_MANIFEST = "management-web-manifest.json"
PREFIX = "release/" + ID + "/"
EDGE = PREFIX + "remote-edge.mjs"
START = "runtime/linux-start.py"
READER = "runtime/linux-runtime.py"
ENVIRONMENT = {
    "VITE_STORE_OIDC_URL": ORIGIN + "/mobile-candidate/auth",
    "VITE_STORE_OIDC_REALM": "ido-store", "VITE_STORE_OIDC_CLIENT_ID": "ido-store",
    "VITE_PLATFORM_OIDC_URL": ORIGIN + "/mobile-candidate/auth",
    "VITE_PLATFORM_OIDC_REALM": "ido-platform", "VITE_PLATFORM_OIDC_CLIENT_ID": "ido-platform",
    "VITE_API_BASE_URL": ORIGIN + "/mobile-candidate/app-api",
    "VITE_APP_RUNTIME_MODE": "staging",
}


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "WEB_BIND_DUPLICATE_JSON_KEY")
            result[key] = value
        return result
    def invalid(_):
        raise ValueError("WEB_BIND_INVALID_JSON")
    return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)


def safe_name(name):
    require(isinstance(name, str), "WEB_BIND_PATH")
    p = PurePosixPath(name)
    require(bool(name) and not p.is_absolute() and p.as_posix() == name and ".." not in p.parts
            and "\\" not in name and ":" not in name, "WEB_BIND_PATH")


def verify_files(files):
    require(type(files) is dict and 1 <= len(files) <= 4096, "WEB_BIND_FILE_SET")
    for name, raw in files.items():
        safe_name(name)
        require(type(raw) is bytes and len(raw) <= 8 * 1024 * 1024, "WEB_BIND_FILE_BYTES")


def replace_once(raw, old, new, code):
    require(raw.count(old) == 1, code)
    return raw.replace(old, new, 1)


def replace_node(raw, node, value):
    # AST columns are UTF-8 byte offsets, not Python string offsets.
    lines = raw.splitlines(keepends=True)
    start = sum(map(len, lines[:node.lineno - 1])) + node.col_offset
    end = sum(map(len, lines[:node.end_lineno - 1])) + node.end_col_offset
    return raw[:start] + repr(value).encode() + raw[end:]


def verify_runtime(files, expected_pins):
    verify_files(files)
    require(type(expected_pins) is dict and set(expected_pins) == {"manifest", "template"},
            "WEB_BIND_RUNTIME_PINS_REQUIRED")
    require({k: sha(files[n]) for k, n in (("manifest", MANIFEST), ("template", TEMPLATE))}
            == expected_pins, "WEB_BIND_RUNTIME_PIN")
    manifest, template = decode(files[MANIFEST]), decode(files[TEMPLATE])
    require(manifest.get("executionId") == ID and manifest.get("destination") == DESTINATION
            and manifest.get("schema") == "0149_ai_experience_admission"
            and manifest.get("newTemplateSha256") == expected_pins["template"]
            and manifest.get("deploymentReady") is False, "WEB_BIND_RUNTIME_SCOPE")
    require(manifest.get("files") == {n: pin(b) for n, b in files.items() if n != MANIFEST},
            "WEB_BIND_RUNTIME_FILES")
    require("launch0149ManagementWeb" not in manifest, "WEB_BIND_ALREADY_BOUND")
    require(template.get("executionId") == ID
            and template.get("releaseDirectory") == DESTINATION + "/release/" + ID,
            "WEB_BIND_TEMPLATE_SCOPE")
    names = []
    for row in template["launchers"]:
        name = row["name"]
        safe_name(name)
        names.append(name)
        require(pin(files[PREFIX + name]) == {k: row[k] for k in ("bytes", "sha256")},
                "WEB_BIND_LAUNCHER_PIN")
    require(len(names) == len(set(names)) and names.count("remote-edge.mjs") == 1,
            "WEB_BIND_LAUNCHERS")
    mounts = [m for m in template["compose"]["services"]["edge"]["volumes"]
              if m.get("target") == "/candidate-management-web"]
    require(len(mounts) == 1 and mounts[0] == {
        "type": "bind", "source": DESTINATION + "/management-web",
        "target": "/candidate-management-web", "read_only": True,
        "bind": {"create_host_path": False}}, "WEB_BIND_MOUNT")
    return manifest, template


def verify_web(web, source_manifest_raw, source_commit):
    verify_files(web)
    require(source_commit == SOURCE_COMMIT and sha(source_manifest_raw) == SOURCE_SHA256,
            "WEB_BIND_SOURCE_PIN")
    source = decode(source_manifest_raw)
    require(source.get("format") == "ido-purchase-source-delivery-v1"
            and all(source.get(k) == SOURCE_COMMIT for k in
                    ("baselineSourceCommit", "pricingSourceCommit", "mainlineSourceCommit"))
            and "shared/ai-experience-policy.ts" in source["files"], "WEB_BIND_SOURCE_SCOPE")
    raw = web[WEB_MANIFEST]
    require(sha(raw) == BUILD_MANIFEST_SHA256, "WEB_BIND_BUILD_PIN")
    manifest = decode(raw)
    require(manifest.get("format") == "ido-purchase-management-web-v1"
            and manifest.get("sourceManifestSha256") == SOURCE_SHA256
            and manifest.get("sourceCommits") == {"baseline": SOURCE_COMMIT, "pricing": SOURCE_COMMIT}
            and manifest.get("environment") == ENVIRONMENT and manifest.get("basePath") == "/manage/"
            and manifest.get("deploymentReady") is False and type(manifest.get("mobileBuilds")) is int
            and manifest["mobileBuilds"] == 0, "WEB_BIND_BUILD_SCOPE")
    expected = {}
    for row in manifest["files"]:
        name = row["path"]
        require(re.fullmatch(r"(?:index\.html|\.vite/manifest\.json|assets/[A-Za-z0-9_-]+\.[A-Za-z0-9]+)", name)
                is not None and name not in expected, "WEB_BIND_ASSET_PATH")
        expected[name] = {k: row[k] for k in ("bytes", "sha256")}
    require(set(web) == set(expected) | {WEB_MANIFEST}
            and sum(map(len, web.values())) <= 32 * 1024 * 1024, "WEB_BIND_WEB_MEMBERSHIP")
    require(all(pin(web[n]) == p for n, p in expected.items()), "WEB_BIND_WEB_BYTES")
    vite = decode(web[".vite/manifest.json"])
    require([k for k, v in vite.items() if v.get("isEntry")] == ["management.html"],
            "WEB_BIND_ENTRY")
    for entry in vite.values():
        require(entry["file"] in expected, "WEB_BIND_VITE_FILE")
        for name in entry.get("css", []) + entry.get("assets", []):
            require(name in expected, "WEB_BIND_VITE_ASSET")
        for name in entry.get("imports", []) + entry.get("dynamicImports", []):
            require(name in vite, "WEB_BIND_VITE_IMPORT")
    require(("/manage/" + vite["management.html"]["file"]).encode() in web["index.html"],
            "WEB_BIND_INDEX")
    return manifest


def derive_management_web(runtime_files, web_files, source_manifest_raw, *,
                          source_commit, expected_runtime_pins):
    """Return a new complete runtime dictionary; inputs remain untouched."""
    manifest, template = verify_runtime(runtime_files, expected_runtime_pins)
    built = verify_web(web_files, source_manifest_raw, source_commit)
    old_web = {n.removeprefix("management-web/"): b for n, b in runtime_files.items()
               if n.startswith("management-web/")}
    require(WEB_MANIFEST in old_web, "WEB_BIND_OLD_MANIFEST")
    old_manifest = decode(old_web[WEB_MANIFEST])
    require(old_manifest.get("format") == "ido-management-web-v1"
            and old_manifest.get("origin") == ORIGIN and old_manifest.get("basePath") == "/manage/"
            and old_manifest.get("environment") == ENVIRONMENT, "WEB_BIND_OLD_ORIGIN")
    served = copy.deepcopy(built)
    served.update(format="ido-management-web-v1", origin=ORIGIN)
    web = {**web_files, WEB_MANIFEST: canonical(served)}
    after = {n: b for n, b in runtime_files.items() if not n.startswith("management-web/")}
    after.update({"management-web/" + n: b for n, b in web.items()})
    old_sha, new_sha = sha(old_web[WEB_MANIFEST]), sha(web[WEB_MANIFEST])
    after[EDGE] = replace_once(after[EDGE], old_sha.encode(), new_sha.encode(), "WEB_BIND_EDGE_ANCHOR")
    old_pins = {n: pin(b) for n, b in old_web.items()}
    nodes = []
    for node in ast.walk(ast.parse(after[START])):
        if isinstance(node, ast.Dict):
            try:
                if ast.literal_eval(node) == old_pins:
                    nodes.append(node)
            except (ValueError, TypeError):
                pass
    require(len(nodes) == 1, "WEB_BIND_START_ANCHOR")
    after[START] = replace_node(after[START], nodes[0], {n: pin(b) for n, b in sorted(web.items())})
    for row in template["launchers"]:
        if row["name"] == "remote-edge.mjs":
            row.update(pin(after[EDGE]))
    after[TEMPLATE] = canonical(template)
    after[READER] = replace_once(after[READER], expected_runtime_pins["template"].encode(),
                                sha(after[TEMPLATE]).encode(), "WEB_BIND_TEMPLATE_ANCHOR")
    manifest["newTemplateSha256"] = sha(after[TEMPLATE])
    manifest["launch0149ManagementWeb"] = {
        "sourceCommit": SOURCE_COMMIT, "sourceManifestSha256": SOURCE_SHA256,
        "builtManifestSha256": BUILD_MANIFEST_SHA256, "servedManifestSha256": new_sha,
        "previousServedManifestSha256": old_sha, "webFiles": len(web),
        "basePath": "/manage/", "origin": ORIGIN, "edgeBindingChanged": True,
        "edgeRoutesChanged": False, "identityChanged": False, "paymentChanged": False,
        "mobileBuilds": 0, "deployed": False, "browserAcceptance": False,
    }
    if "launch0149Release" in manifest:
        manifest["launch0149Release"].update(webChanged=True, edgeChanged=True, edgeRoutesChanged=False)
    manifest["files"] = {n: pin(b) for n, b in sorted(after.items()) if n != MANIFEST}
    after[MANIFEST] = canonical(manifest)
    non_web = {MANIFEST, TEMPLATE, EDGE, START, READER}
    require({n for n in after if not n.startswith("management-web/")} ==
            {n for n in runtime_files if not n.startswith("management-web/")}, "WEB_BIND_OUTPUT_MEMBERSHIP")
    require({n for n in after if not n.startswith("management-web/")
             and after[n] != runtime_files[n]} == non_web, "WEB_BIND_OUTPUT_DELTA")
    for name in (START, READER):
        compile(after[name], name, "exec")
    return after


def read_regular_tree(directory):
    """Read-only input adapter; never follow links or Windows reparse points."""
    root = Path(directory)
    result = {}
    def visit(path):
        info = path.lstat()
        require(not stat.S_ISLNK(info.st_mode)
                and not getattr(info, "st_file_attributes", 0) & 0x400, "WEB_BIND_INPUT_LINK")
        if stat.S_ISDIR(info.st_mode):
            for child in sorted(path.iterdir()):
                visit(child)
        else:
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "WEB_BIND_INPUT_REGULAR")
            name = path.relative_to(root).as_posix()
            safe_name(name)
            result[name] = path.read_bytes()
    # Validate every parent before descending into the directory.
    for parent in reversed((root.absolute(), *root.absolute().parents)):
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode)
                and not getattr(info, "st_file_attributes", 0) & 0x400, "WEB_BIND_INPUT_LINK")
    visit(root)
    verify_files(result)
    return result
