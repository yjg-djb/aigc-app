"""Pure v4 runtime derivation from a pinned historical parent, never live discovery."""
import ast
import copy
import hashlib
import json
import re
from pathlib import PurePosixPath

BEFORE = "/srv/ido-mobile-candidate-v1/native-admission-20260927-v1"
PARENT = "3e75f106b4aea03c3322acdfa2389c1cba0cf65675a719d4527edd1ae8bad3da"
OLD_TEMPLATE = "7c52d60d4b46dea47055b843247855bcda93d4a35a889eb67a53d34c72877824"
SOURCE = "506ab690849f9ce87f118867e36e54a111862da8"
ID = "34bcd68236c945dcaa6c181b1d505867"
SCHEMA = "cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd"
OLD_IMAGES = {
    "api": "sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe",
    "agent": "sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626",
}
BASES = {
    "api": "sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d",
    "agent": "sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c",
}


def require(value, code="REVIEW_DELIVERY_REFUSED"):
    if value is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


def parent_files(read):
    raw = read("ai-deployment-manifest.json")
    require(sha(raw) == PARENT, "REVIEW_PARENT_MANIFEST_CHANGED")
    parent = json.loads(raw)
    require(parent["destination"] == BEFORE and parent["newTemplateSha256"] == OLD_TEMPLATE)
    files = {}
    for name, expected in parent["files"].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and ".." not in path.parts and path.as_posix() == name
                and re.fullmatch(r"[A-Za-z0-9_./-]+", name) is not None)
        content = read(name)
        require(pin(content) == expected, "REVIEW_PARENT_FILE_CHANGED")
        files[name] = content
    require(sha(files["runtime/linux-runtime-template.json"]) == OLD_TEMPLATE)
    return parent, files


def verify_proof(role, proof):
    require(type(proof) is dict and proof.get("status") == "offline-image-verified"
            and proof.get("sourceCommit") == SOURCE and proof.get("role") == role,
            "REVIEW_IMAGE_SOURCE_PROOF_REQUIRED")
    require(type(proof.get("files")) is int and proof["files"] > 0
            and type(proof.get("paidCalls")) is int and proof["paidCalls"] == 0
            and proof.get("runtimeStarted") is False)
    if role == "api":
        require(proof.get("schemaChecksum") == SCHEMA and type(proof.get("databaseWrites")) is int
                and proof["databaseWrites"] == 0)


class Derivation:
    BEFORE, PARENT, OLD_TEMPLATE, SOURCE, ID, SCHEMA = BEFORE, PARENT, OLD_TEMPLATE, SOURCE, ID, SCHEMA
    OLD_IMAGES, BASES = OLD_IMAGES, BASES
    IMAGE_SOURCES = dict.fromkeys(OLD_IMAGES, SOURCE)
    sha, canonical = staticmethod(sha), staticmethod(canonical)

    def __init__(self, candidate, operation):
        require(type(candidate) is dict and set(candidate) == {"directory", "images", "proofs"})
        self.candidate = copy.deepcopy(candidate)
        self.AFTER, self.IMAGES = candidate["directory"], copy.deepcopy(candidate["images"])
        require(type(self.AFTER) is str and re.fullmatch(
            r"/srv/ido-mobile-candidate-v1/review-policy-[a-z0-9-]{1,64}", self.AFTER) is not None)
        require(type(operation) is str and re.fullmatch(r"review-policy-[a-z0-9-]{1,80}", operation) is not None)
        self.OPERATION = operation
        require(set(self.IMAGES) == set(OLD_IMAGES) and set(candidate["proofs"]) == set(OLD_IMAGES))
        for role, image in self.IMAGES.items():
            require(type(image) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", image) is not None
                    and image not in {*OLD_IMAGES.values(), *BASES.values()}, "REVIEW_NEW_IMAGE_REQUIRED")
            verify_proof(role, candidate["proofs"][role])
        require(len(set(self.IMAGES.values())) == 2)

    def derive(self, read):
        parent, original_files = parent_files(read)
        files = {name: raw if name.startswith("management-web/") else
                 raw.replace(BEFORE.encode(), self.AFTER.encode()) for name, raw in original_files.items()}
        release = files["runtime/linux-release.py"].decode()
        nodes = [n for n in ast.walk(ast.parse(release)) if isinstance(n, ast.Assign)
                 and any(isinstance(t, ast.Name) and t.id == "ROOT_PARTS" for t in n.targets)]
        require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
                ("srv", "ido-mobile-candidate-v1", PurePosixPath(BEFORE).name, "release"))
        literal = ast.get_source_segment(release, nodes[0].value)
        require(release.count(literal) == 1)
        files["runtime/linux-release.py"] = release.replace(literal, repr(
            ("srv", "ido-mobile-candidate-v1", PurePosixPath(self.AFTER).name, "release"))).encode()
        template = json.loads(files["runtime/linux-runtime-template.json"])
        original = copy.deepcopy(template)
        services = template["compose"]["services"]
        require(services["agent"]["environment"].get("DIRECT_ARK_POLICY_VERSION", "3") == "3")
        for role, image in self.IMAGES.items():
            require(services[role]["image"] == OLD_IMAGES[role])
            services[role]["image"] = image
        services["agent"]["environment"]["DIRECT_ARK_POLICY_VERSION"] = "4"
        restored = copy.deepcopy(template)
        for role, image in OLD_IMAGES.items():
            restored["compose"]["services"][role]["image"] = image
        restored["compose"]["services"]["agent"]["environment"] = copy.deepcopy(
            original["compose"]["services"]["agent"]["environment"])
        require(restored == original, "REVIEW_UNEXPECTED_RUNTIME_CHANGE")
        for item in template["launchers"]:
            name = "release/" + ID + "/" + item["name"]
            require(files[name] == original_files[name] and pin(files[name]) ==
                    {key: item[key] for key in ("bytes", "sha256")}, "REVIEW_LAUNCHER_BYTES_CHANGED")
        files["runtime/linux-runtime-template.json"] = canonical(template)
        new_template = sha(files["runtime/linux-runtime-template.json"])
        require(files["runtime/linux-runtime.py"].count(OLD_TEMPLATE.encode()) == 1)
        files["runtime/linux-runtime.py"] = files["runtime/linux-runtime.py"].replace(
            OLD_TEMPLATE.encode(), new_template.encode())
        manifest = copy.deepcopy(parent)
        manifest.update(destination=self.AFTER, parentManifestSha256=PARENT,
                        oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
        manifest["reviewProtocolTransition"] = {
            "sourceCommit": SOURCE, "imageSources": self.IMAGE_SOURCES, "images": self.IMAGES,
            "buildBaseImages": BASES, "previousImages": OLD_IMAGES, "beforePolicyVersion": 3,
            "afterPolicyVersion": 4, "schemaChecksum": SCHEMA, "schemaChanges": 0,
            "imageProofs": self.candidate["proofs"], "requiresPausedPolicyPlan": True,
            "historicalParentOnly": True, "liveVerified": False,
        }
        manifest["files"] = {name: pin(raw) for name, raw in sorted(files.items())}
        files["ai-deployment-manifest.json"] = canonical(manifest)
        for name, raw in files.items():
            if name.endswith(".py"):
                compile(raw, name, "exec")
        return files

    def runtime(self, files):
        return {"before": {"directory": BEFORE, "manifest_sha256": PARENT,
                           "template_sha256": OLD_TEMPLATE, "policy_version": "3",
                           **{role + "_image": image for role, image in OLD_IMAGES.items()}},
                "after": {"directory": self.AFTER, "manifest_sha256": sha(files["ai-deployment-manifest.json"]),
                          "template_sha256": sha(files["runtime/linux-runtime-template.json"]),
                          "policy_version": "4", **{role + "_image": image for role, image in self.IMAGES.items()}}}
