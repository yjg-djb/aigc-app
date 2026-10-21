"""Sealed R11 engine app-tree proof and offline synthetic smoke, never a deployment gate.

The caller pins the image ID and runs the original R9 proof on the parent first.
No image ID, physical production, paid model or database acceptance is inferred here.
"""

import asyncio
import base64
import contextlib
import copy
import hashlib
import importlib.metadata
import io
import json
import os
import platform
import re
import stat
import sys
from functools import partial
from pathlib import Path, PurePosixPath

ROOT = Path("/app")
MANIFEST = None
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
PARENT_SOURCE = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
PARENT_IMAGE = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
FORMAT = "ido-review11-engine-image-proof-v2"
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
REPLACED = frozenset(
    {
        "app/agents/image.py",
        "app/agents/image_composition.py",
        "app/agents/visual_review.py",
        "app/composition/render.py",
        "app/composition/zones.py",
        "app/schemas/composition.py",
    }
)
ADDED = "app/agents/design_quality_review.py"
DEPENDENCIES = {"python": "3.12.14", "Pillow": "12.3.0", "pydantic": "2.13.4"}
SMOKE_CHECKS = dict(
    processContracts=True,
    boundedComposition=True,
    sourceColorRefusal=True,
    syntheticAgentQuality=True,
    hardReviewGates=True,
    repairExcludesAdvice=True,
    physicalProductionVerified=False,
    realModelQualityVerified=False,
)
NEW_PROCESSES = ("UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案")
OLD_PROCESSES = ("数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜")


class ProofError(ValueError):
    def __init__(self, code, counts=None):
        super().__init__(code)
        self.counts = counts or {}


def require(ok, code):
    if not ok:
        raise ProofError("CREATION_REVIEW11_ENGINE_" + code)


def valid_pins(pins):
    require(isinstance(pins, list) and 1 <= len(pins) <= 2, "PIN_FORMAT")
    for pin in pins:
        require(
            isinstance(pin, dict)
            and set(pin) == {"bytes", "sha256"}
            and type(pin["bytes"]) is int
            and 0 <= pin["bytes"] <= 16 * 1024 * 1024
            and isinstance(pin["sha256"], str)
            and re.fullmatch(r"[a-f0-9]{64}", pin["sha256"]) is not None,
            "PIN_FORMAT",
        )
    require(len({(p["bytes"], p["sha256"]) for p in pins}) == len(pins), "PIN_FORMAT")


def sealed_files():
    require(
        isinstance(MANIFEST, dict)
        and set(MANIFEST)
        == {"format", "sourceCommit", "parentSourceCommit", "parentImage", "sourcePolicy", "files"}
        and MANIFEST["format"] == FORMAT
        and MANIFEST["sourceCommit"] == SOURCE
        and MANIFEST["parentSourceCommit"] == PARENT_SOURCE
        and MANIFEST["parentImage"] == PARENT_IMAGE,
        "UNSEALED",
    )
    require(MANIFEST["sourcePolicy"] == SOURCE_POLICY, "SOURCE_POLICY")
    files = MANIFEST["files"]
    require(isinstance(files, dict) and len(files) == 166, "FILE_SCOPE")
    overrides = set(SOURCE_POLICY["inheritedSourceOverrides"])
    text_exceptions = set(SOURCE_POLICY["lfOrCrlfTextExceptions"])
    require(REPLACED | {ADDED} | overrides | text_exceptions <= files.keys(), "FILE_SCOPE")
    require(not set(SOURCE_POLICY["expectedAbsentBoth"]) & files.keys(), "DEFERRED_SCOPE")
    for name, entry in files.items():
        require(
            isinstance(name, str)
            and name.startswith("app/")
            and PurePosixPath(name).as_posix() == name
            and ".." not in PurePosixPath(name).parts
            and not any(c in name for c in ("\\", ":", "\0", "\r", "\n"))
            and not name.endswith((".pyc", ".pyo"))
            and "__pycache__" not in PurePosixPath(name).parts,
            "PATH",
        )
        require(
            isinstance(entry, dict)
            and set(entry) == {"parent", "successor", "lineEnding"}
            and entry["lineEnding"] in ("exact", "lf-or-crlf"),
            "PIN_FORMAT",
        )
        valid_pins(entry["successor"])
        if name == ADDED:
            require(entry["parent"] is None and entry["lineEnding"] == "exact", "ADDED_PIN")
        else:
            valid_pins(entry["parent"])
        if name in REPLACED or name == ADDED:
            require(len(entry["successor"]) == 1 and entry["lineEnding"] == "exact", "OVERLAY_PIN")
        else:
            require(entry["parent"] == entry["successor"], "INHERITED_PIN")
        if entry["lineEnding"] == "exact":
            require(len(entry["successor"]) == 1, "EXACT_PIN")
            require(
                name in REPLACED or entry["parent"] is None or len(entry["parent"]) == 1,
                "EXACT_PIN",
            )
        else:
            require(name.endswith(".py") or name in text_exceptions, "TEXT_PIN")
    return files


def identity(info):
    return tuple(
        getattr(info, key)
        for key in (
            "st_dev",
            "st_ino",
            "st_mode",
            "st_nlink",
            "st_size",
            "st_mtime_ns",
            "st_ctime_ns",
        )
    )


def read_pin(path, maximum, exact_lf):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1, "FILE_TYPE")
        require(before.st_size <= maximum, "FILE_CHANGED")
        digest, size = hashlib.sha256(), 0
        while raw := os.read(fd, 65536):
            size += len(raw)
            require(size <= maximum, "FILE_CHANGED")
            require(not exact_lf or b"\r" not in raw, "OVERLAY_EOL")
            digest.update(raw)
        require(identity(before) == identity(os.fstat(fd)), "FILE_RACE")
        return {"bytes": size, "sha256": digest.hexdigest()}
    finally:
        os.close(fd)


def tree_names(root):
    require(root.is_dir() and not root.is_symlink(), "ROOT")
    app = root / "app"
    require(app.is_dir() and not app.is_symlink(), "ROOT")
    found, pending, entries = set(), [app], 0
    while pending:
        directory = pending.pop()
        with os.scandir(directory) as children:
            for child in children:
                entries += 1
                require(entries <= 2048, "TREE_LIMIT")
                info = child.stat(follow_symlinks=False)
                if stat.S_ISDIR(info.st_mode):
                    pending.append(Path(child.path))
                else:
                    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "FILE_TYPE")
                    found.add(Path(child.path).relative_to(root).as_posix())
    return found


def check_tree(mode, root=ROOT):
    require(mode in ("parent", "successor"), "MODE")
    files = sealed_files()
    expected = set(files) - ({ADDED} if mode == "parent" else set())
    found = tree_names(root)
    counts = dict(
        observedFiles=len(found),
        expectedFiles=len(expected),
        unknownFiles=len(found - expected),
        missingFiles=len(expected - found),
    )
    if found != expected:
        raise ProofError("CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP", counts)
    for name in sorted(expected):
        pins = files[name][mode]
        actual = read_pin(
            root / name,
            max(pin["bytes"] for pin in pins),
            mode == "successor" and (name in REPLACED or name == ADDED),
        )
        require(actual in pins, "FILE_CHANGED")
    return len(found)


def dependency_versions():
    try:
        versions = {
            "python": platform.python_version(),
            "Pillow": importlib.metadata.version("Pillow"),
            "pydantic": importlib.metadata.version("pydantic"),
        }
    except importlib.metadata.PackageNotFoundError:
        raise ProofError("CREATION_REVIEW11_ENGINE_DEPENDENCY_MISSING") from None
    require(versions == DEPENDENCIES, "DEPENDENCY_VERSION")
    return versions


def refusal(call, error_type, expected=None):
    try:
        call()
    except error_type as error:
        require(expected is None or getattr(error, "code", None) == expected, "SMOKE_ERROR_CODE")
        return
    raise ProofError("CREATION_REVIEW11_ENGINE_SMOKE_EXPECTED_REFUSAL")


def area_data(process, **updates):
    return dict(
        kind="area",
        option="synthetic measured surface",
        view="front",
        center_x=400,
        center_y=400,
        max_width_cm=8,
        max_height_cm=6,
        px_per_cm=14,
        processes=[process],
        max_colors=3,
        **updates,
    )


def process_smoke():
    from app.composition import AreaZone, BandZone, CompositionError, PlateZone, compose_artwork
    from app.composition.render import validate_artwork_colors
    from app.schemas.composition import CompositionInput
    from PIL import Image, ImageChops, ImageDraw
    from pydantic import ValidationError

    zone = AreaZone.model_validate(
        {**area_data("UV 打印"), "processes": list(OLD_PROCESSES + NEW_PROCESSES)}
    )
    require(len(zone.processes) == 10, "SMOKE_PROCESS_SCOPE")
    for invalid in ("UV打印", "unknown", "激光刻字"):
        refusal(partial(AreaZone.model_validate, area_data(invalid)), ValidationError)
    refusal(
        lambda: AreaZone.model_validate({**area_data("烫金"), "processes": ["烫金"] * 2}),
        ValidationError,
    )
    band = dict(
        option="synthetic band",
        side="outer",
        center_x=400,
        center_y=400,
        radius_x=120,
        radius_y=30,
        letter_height_px=20,
        letter_height_mm=2,
        max_arc_degrees=80,
        max_characters=8,
        processes=["激光刻字"],
    )
    plate = dict(
        option="synthetic plate",
        view="front",
        center_x=400,
        center_y=400,
        width_px=120,
        height_px=40,
        letter_height_mm=2,
        max_characters=8,
        processes=["激光刻字"],
    )
    for cls, data in ((BandZone, band), (PlateZone, plate)):
        cls.model_validate(data)
        for process in NEW_PROCESSES:
            refusal(partial(cls.model_validate, {**data, "processes": [process]}), ValidationError)
    photo = Image.new("RGB", (800, 800), (180, 180, 180))
    art = Image.new("RGBA", (100, 50), (20, 60, 190, 255))
    colored = art.copy()
    colored.putpixel((49, 25), (220, 20, 20, 80))
    for process in NEW_PROCESSES:
        zone = AreaZone.model_validate(area_data(process))
        result = compose_artwork(photo, art, zone, process, width_cm=4)
        box = ImageChops.difference(photo, result.image).getbbox()
        require(
            box
            and all(
                (
                    box[0] >= result.changed_box[0],
                    box[1] >= result.changed_box[1],
                    box[2] <= result.changed_box[2],
                    box[3] <= result.changed_box[3],
                )
            ),
            "SMOKE_BOUNDS",
        )
        production = result.production["file"]
        require(
            abs(production.width - result.width_cm * 300 / 2.54) <= 2
            and abs(production.height - result.height_cm * 300 / 2.54) <= 2,
            "SMOKE_PRINT_SIZE",
        )
        blocked = AreaZone.model_validate(
            {**area_data(process), "avoid": [dict(left=390, top=390, right=410, bottom=410)]}
        )
        refusal(
            partial(compose_artwork, photo, art, blocked, process),
            CompositionError,
            "ZONE_OVERLAPS_STRUCTURE",
        )
        if process in ("烫金", "激光雕刻图案"):
            refusal(
                partial(validate_artwork_colors, colored, zone, process),
                CompositionError,
                "ARTWORK_REQUIRES_SINGLE_COLOR",
            )
            spec = dict(
                zone=zone.model_dump(),
                photo=dict(url="https://proof.invalid/photo.png", sha256="a" * 64),
                process=process,
                text=dict(text="77", font="inter", color=[20, 20, 20], effect="outline"),
            )
            refusal(partial(CompositionInput.model_validate, spec), ValidationError)
        elif process == "丝网印刷":
            limited = zone.model_copy(update={"max_colors": 1})
            refusal(
                partial(validate_artwork_colors, colored, limited, process),
                CompositionError,
                "ARTWORK_TOO_MANY_COLORS",
            )
        else:
            validate_artwork_colors(colored, zone.model_copy(update={"max_colors": 1}), process)
        if process == "激光雕刻图案":
            require(
                result.production["file_role"] == "engraving_mask"
                and result.production["color_is_material"] is False,
                "SMOKE_LASER_MASK",
            )
    # Source RGB differences may not be hidden by an explicit recolouring request.
    from uuid import uuid4

    from app.agents.context import AgentContext
    from app.agents.image_composition import _place_artwork

    raw = Image.new("RGB", (200, 200), "white")
    draw = ImageDraw.Draw(raw)
    draw.rectangle((30, 30, 70, 90), fill=(20, 40, 190))
    draw.rectangle((90, 30, 130, 90), fill=(190, 30, 30))
    zone = AreaZone.model_validate(area_data("烫金"))
    spec = CompositionInput.model_validate(
        dict(
            zone=zone.model_dump(),
            process="烫金",
            photo=dict(url="https://proof.invalid/photo.png", sha256="a" * 64),
            artwork=dict(prompt="synthetic two colors", background="white", ink=[10, 10, 10]),
        )
    )
    context = AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="image", input={}
    )
    refusal(
        lambda: _place_artwork(context, raw, photo, zone, spec),
        CompositionError,
        "ARTWORK_REQUIRES_SINGLE_COLOR",
    )


async def quality_smoke():
    """Actual ImageAgent flow with explicitly synthetic providers and local MockTransport."""
    from uuid import uuid4

    import httpx
    from app.agents.context import AgentContext
    from app.agents.image import ImageAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.models.gateway import ModelGateway
    from app.models.providers.base import ModelProvider
    from app.models.types import ModelCapability, ModelResponse
    from app.schemas.creative import DesignBrief
    from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput
    from app.workflows.creative_workflow import (
        ProductionWorkflowError,
        ensure_image_output_deliverable,
    )
    from PIL import Image, ImageDraw

    def png(image):
        target = io.BytesIO()
        image.save(target, "PNG")
        return target.getvalue()

    evidence = dict(
        reviewed=True,
        passed=False,
        score=0.25,
        aesthetic_coherence=0.1,
        core_intent_preserved=True,
        product_structure_valid=True,
        hard_constraints_satisfied=True,
        concept_translation_valid=True,
        manufacturing_plausible=True,
        user_intent_score=0.93,
        category_fit_score=0.93,
        missing_requirements=[],
        violations=[],
        recommendations=[],
        strengths=[],
        rationale="",
        unavailable_reason=None,
    )
    advice = "配色：合成测试的可选建议，不得用于硬修复。"

    class SyntheticProvider(ModelProvider):
        provider_id = "offline-review11-synthetic"
        capabilities = frozenset({ModelCapability.IMAGE, ModelCapability.VISION})

        def __init__(self, reviews):
            self.reviews, self.images, self.vision = reviews, [], []

        async def generate(self, request):
            if request.capability == ModelCapability.IMAGE:
                self.images.append(request)
                size = (request.parameters["width"], request.parameters["height"])
                image = Image.new("RGB", size, "white")
                ImageDraw.Draw(image).polygon(
                    [
                        (size[0] // 4, size[1] * 3 // 4),
                        (size[0] // 2, size[1] // 4),
                        (size[0] * 3 // 4, size[1] * 3 // 4),
                    ],
                    fill=(27, 52, 84),
                )
                output = {
                    "images": [
                        {
                            "url": "data:image/png;base64," + base64.b64encode(png(image)).decode(),
                            "width": size[0],
                            "height": size[1],
                        }
                    ]
                }
            else:
                require(request.capability == ModelCapability.VISION, "SMOKE_CAPABILITY")
                self.vision.append(request)
                output = {
                    **evidence,
                    **self.reviews[min(len(self.vision) - 1, len(self.reviews) - 1)],
                }
            return ModelResponse(
                provider=self.provider_id,
                model="offline-synthetic",
                capability=request.capability,
                output=output,
            )

    photo = Image.new("RGB", (800, 800), (220, 220, 224))
    ImageDraw.Draw(photo).rectangle((200, 150, 650, 650), fill=(236, 234, 228))
    photo_bytes = png(photo)
    spec = dict(
        zone=area_data("UV 打印"),
        process="UV 打印",
        photo=dict(
            url="https://proof.invalid/photo.png", sha256=hashlib.sha256(photo_bytes).hexdigest()
        ),
        artwork=dict(
            prompt="SYNTHETIC_PRIVATE_PROMPT navy mountain", background="white", width_cm=4
        ),
    )

    async def run(product, reviews):
        provider = SyntheticProvider(reviews)
        gateway = ModelGateway(
            {provider.provider_id: provider},
            {cap: provider.provider_id for cap in provider.capabilities},
        )
        transport = httpx.MockTransport(
            lambda _: httpx.Response(
                200, content=photo_bytes, headers={"content-type": "image/png"}
            )
        )
        agent = ImageAgent(
            gateway,
            asset_capture=ImageAssetCapture(["https://proof.invalid"], transport=transport),
            reference_capture=ImageAssetCapture(["https://proof.invalid"], transport=transport),
        )
        brief = DesignBrief(
            title="offline synthetic",
            user_request="保留复杂重复图案与偏置布局",
            product_type=product,
        )
        context = AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image",
            input=ImageAgentInput(design_brief=brief, composition=spec).model_dump(mode="json"),
        )
        result = await agent.execute(context)
        return ImageAgentOutput.model_validate(result.output), provider

    for product, category in (
        ("手机壳", "phone_case"),
        ("单颗键帽", "keycap"),
        ("耳机壳", "earbud_case"),
    ):
        output, provider = await run(product, [{}])
        ensure_image_output_deliverable(output)
        require(
            output.visual_review.passed
            and output.visual_review.score == 0.25
            and output.visual_review.recommendations == []
            and output.auto_refine_count == 0
            and len(provider.images) == len(provider.vision) == 1,
            "SMOKE_QUALITY_ADVISORY",
        )
        quality = provider.vision[0].parameters["requirements"]["quality_context"]
        encoded = json.dumps(quality)
        require(
            quality["category"] == category
            and len(quality["dimensions"]) == 5
            and "color_limit" not in quality
            and "max_colors" not in quality["zone_limits"]
            and quality["placement"]["width_cm"] == 4
            and "SYNTHETIC_PRIVATE_PROMPT" not in encoded
            and "https://" not in encoded
            and "sha256" not in encoded,
            "SMOKE_QUALITY_CONTEXT",
        )
    hard_text = {"missing_requirements": ["文字错误：应为77而非78"], "recommendations": [advice]}
    for failure in (hard_text, {"product_structure_valid": False, "violations": ["开孔被封闭"]}):
        output, provider = await run("手机壳", [failure])
        require(
            not output.visual_review.passed and output.asset_reviews[0].delivery is None,
            "SMOKE_HARD_GATE",
        )
        refusal(partial(ensure_image_output_deliverable, output), ProductionWorkflowError)
    output, provider = await run("手机壳", [hard_text, {"recommendations": [advice]}])
    ensure_image_output_deliverable(output)
    require(
        len(provider.images) == len(provider.vision) == 2
        and output.auto_refine_count == 1
        and "文字错误：应为77而非78" in provider.images[1].prompt
        and advice not in provider.images[1].prompt
        and output.visual_review.recommendations == [advice],
        "SMOKE_REPAIR_SCOPE",
    )


def semantic_smoke():
    process_smoke()
    asyncio.run(quality_smoke())
    return dict(SMOKE_CHECKS)


def expected_receipt(mode):
    """Pure receipt interface for the sealing tool; no imports, filesystem or metadata calls."""
    require(mode in ("parent", "successor"), "MODE")
    sealed_files()
    return dict(
        format=FORMAT,
        status="creation-review11-engine-" + mode + "-verified",
        mode=mode,
        sourceCommit=SOURCE,
        parentSourceCommit=PARENT_SOURCE,
        expectedParentImage=PARENT_IMAGE,
        sourceScope=SOURCE_POLICY["kind"],
        sourcePolicy=copy.deepcopy(SOURCE_POLICY),
        filesVerified=165 if mode == "parent" else 166,
        inheritedFiles=159,
        replacedFiles=6,
        addedFiles=1,
        dependencyVersions=dict(DEPENDENCIES),
        semanticSmoke=mode == "successor",
        smokeChecks=dict(SMOKE_CHECKS) if mode == "successor" else {},
        paidCalls=0,
        databaseWrites=0,
        rolloutReady=False,
    )


def verify(mode, root=ROOT):
    """root is only a test seam; CLI has no root override."""
    expected = expected_receipt(mode)
    require(check_tree(mode, root) == expected["filesVerified"], "FILE_SCOPE")
    require(dependency_versions() == expected["dependencyVersions"], "DEPENDENCY_VERSION")
    if mode == "successor":
        sys.path.insert(0, str(root))
        try:
            require(semantic_smoke() == expected["smokeChecks"], "SMOKE_RESULT")
        finally:
            sys.path.pop(0)
        check_tree(mode, root)
    return expected


class DiscardOutput:
    def write(self, text):
        return len(text)

    def flush(self):
        pass


def main():
    try:
        require(len(sys.argv) == 2, "ARGUMENTS")
        with (
            contextlib.redirect_stdout(DiscardOutput()),
            contextlib.redirect_stderr(DiscardOutput()),
        ):
            result = verify(sys.argv[1])
    except Exception as error:
        code = (
            str(error) if isinstance(error, ProofError) else "CREATION_REVIEW11_ENGINE_CHECK_FAILED"
        )
        counts = error.counts if isinstance(error, ProofError) else {}
        result = dict(
            format=FORMAT,
            status="creation-review11-engine-refused",
            code=code,
            **counts,
            paidCalls=0,
            databaseWrites=0,
            rolloutReady=False,
        )
        print(json.dumps(result, sort_keys=True))
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
