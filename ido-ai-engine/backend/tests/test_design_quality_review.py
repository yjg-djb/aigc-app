"""Offline synthetic-provider checks of the real ImageAgent review and delivery paths.

These fixtures prove request/contract behavior, not real model quality or physical manufacturing.
"""

import json

import pytest
from PIL import Image, ImageDraw

from app.agents.visual_review import require_review_evidence
from app.workflows.creative_workflow import (
    ProductionWorkflowError,
    ensure_image_output_deliverable,
)
from tests.test_image_composition import (
    FakeImages,
    ScriptedVision,
    SequencedVision,
    brief,
    composition,
    run_design,
)
from tests.test_quality_advisory import evidence, generate_image
from tests.test_quality_advisory import previous_schemas as previous_schemas

OPTIONAL_ADVICE = "配色：深蓝区域与背景对比弱；可在不改变指定颜色的前提下调整相邻留白。"


def synthetic_surface() -> Image.Image:
    """A neutral synthetic flat surface; it is deliberately not a real product photograph."""
    photo = Image.new("RGB", (800, 800), (220, 220, 224))
    ImageDraw.Draw(photo).rounded_rectangle((200, 150, 650, 650), radius=35, fill=(236, 234, 228))
    return photo


def measured_spec(
    photo: Image.Image, process: str = "UV 打印", **extra: object
) -> dict[str, object]:
    zone = {
        "kind": "area",
        "option": "实测外侧区域",
        "view": "front",
        "center_x": 450,
        "center_y": 350,
        "max_width_cm": 8,
        "max_height_cm": 6,
        "px_per_cm": 14,
        "processes": [process],
        "max_colors": 3,
        "avoid": [{"left": 220, "top": 170, "right": 260, "bottom": 200}],
    }
    return composition(
        photo,
        process=process,
        zone=zone,
        artwork={
            "prompt": "PRIVATE_MOTIF_PROMPT navy mountain on white",
            "background": "white",
            "width_cm": 4,
        },
        **extra,
    )


@pytest.mark.parametrize(
    "product,category",
    [
        ("phone_case", "phone_case"),
        ("手机壳", "phone_case"),
        ("keycap", "keycap"),
        ("single_keycap", "keycap"),
        ("单颗键帽", "keycap"),
        ("键帽", "keycap"),
        ("earbud_case", "earbud_case"),
        ("耳机保护壳", "earbud_case"),
        ("耳机壳", "earbud_case"),
        ("保护壳", "generic"),
        ("外壳", "generic"),
        ("手机壳收纳盒", "generic"),
    ],
)
async def test_real_agent_attaches_scoped_quality_context_for_exact_categories(product, category):
    photo, images = synthetic_surface(), FakeImages()
    vision = ScriptedVision()
    design = await brief("在实测区域放偏右的复杂多彩图案，保留重复元素和主题", product)
    output = await run_design(images, vision, photo, measured_spec(photo), design)
    ensure_image_output_deliverable(output)
    requirements = vision.requests[0].parameters["requirements"]
    quality = requirements["quality_context"]
    assert quality["category"] == category
    assert {item["label"] for item in quality["dimensions"]} == {
        "构图",
        "焦点层次",
        "配色",
        "细节密度与克制",
        "产品适配",
    }
    assert quality["zone_limits"]["max_width_cm"] == 8
    assert quality["zone_limits"]["avoid"] == [
        {"left": 220, "top": 170, "right": 260, "bottom": 200}
    ]
    assert quality["requested_width_cm"] == 4
    assert quality["placement"]["width_cm"] == output.composition.width_cm == 4
    assert quality["placement"]["height_cm"] == output.composition.height_cm
    assert quality["placement"]["changed_box_px"] == list(output.composition.changed_box)
    assert "not actual artwork size" in quality["size_policy"]
    assert "fitted motif dimensions before rotation" in quality["size_policy"]
    assert "original store photo" in quality["size_policy"]
    assert "preview pixels as centimetres" in quality["size_policy"]
    assert "ONE design in ONE" in quality["scope"]
    assert "complete keyboard/set" in quality["scope"]
    assert (
        "complex, colourful, asymmetric/off-centre, repeated or dense" in quality["user_priority"]
    )
    assert "rationale" in quality["reporting_policy"]
    assert "unverified_details" not in json.dumps(quality)
    assert "PRIVATE_MOTIF_PROMPT" not in json.dumps(quality)
    assert "https://" not in json.dumps(quality)
    assert "sha256" not in json.dumps(quality)
    assert requirements["composition"] == {
        "position": "实测外侧区域",
        "view": "front",
        "process": "UV 打印",
    }
    assert len(images.requests) == len(vision.requests) == 1


@pytest.mark.parametrize(
    "process,phrase,color_limit",
    [
        ("UV 打印", "Opaque surface ink", None),
        ("热升华", "no opaque white", None),
        ("丝网印刷", "ink-colour limit", 3),
        ("电脑刺绣", "thread-colour limit", 3),
        ("贴片刺绣", "thread-colour limit", 3),
        ("烫金", "invented gold", 1),
        ("激光雕刻图案", "engraving mask", 1),
    ],
)
async def test_process_observations_follow_actual_process_without_claiming_physical_proof(
    process, phrase, color_limit
):
    photo, images, vision = synthetic_surface(), FakeImages(), ScriptedVision()
    output = await run_design(
        images,
        vision,
        photo,
        measured_spec(photo, process),
        await brief("实测区域放一个雪山图案", "手机壳"),
    )
    ensure_image_output_deliverable(output)
    quality = vision.requests[0].parameters["requirements"]["quality_context"]
    assert quality["process"] == process and phrase in quality["process_observation"]
    assert quality.get("color_limit") == color_limit
    assert "max_colors" not in quality["zone_limits"]
    if process in {"UV 打印", "热升华"}:
        assert "color_limit" not in quality
        assert "no configured ink-colour cap" in quality["color_policy"]
    assert "Never claim physical" in quality["verification_limit"]
    assert "manufacturing tests" in quality["verification_limit"]
    assert len(images.requests) == len(vision.requests) == 1


async def test_exact_text_context_keeps_color_effect_and_requested_width_without_image_generation():
    photo, images, vision = synthetic_surface(), FakeImages(), ScriptedVision()
    spec = measured_spec(photo)
    spec.update(
        {
            "artwork": None,
            "text": {
                "text": "77",
                "font": "inter",
                "color": [20, 40, 90],
                "effect": "offset",
                "effect_color": [180, 190, 210],
                "width_cm": 3,
            },
        }
    )
    output = await run_design(
        images, vision, photo, spec, await brief("偏右错位77，保留这两个数字", "键帽")
    )
    quality = vision.requests[0].parameters["requirements"]["quality_context"]
    assert quality["exact_text"] == spec["text"]
    assert quality["requested_width_cm"] == 3
    assert output.composition.text.text == "77"
    assert images.requests == [] and len(vision.requests) == 1


@pytest.mark.parametrize("diagnosis_present", [True, False])
async def test_low_quality_and_missing_optional_diagnosis_never_trigger_rejection_or_extra_calls(
    diagnosis_present,
):
    photo, images = synthetic_surface(), FakeImages()
    vision = ScriptedVision(
        passed=False,
        score=0.25,
        aesthetic_coherence=0.1,
        strengths=["构图：图案边缘保留可见留白。"] if diagnosis_present else [],
        recommendations=[OPTIONAL_ADVICE] if diagnosis_present else [],
        rationale="配色：深蓝图案与浅色底材清晰分离。" if diagnosis_present else "",
    )
    output = await run_design(
        images,
        vision,
        photo,
        measured_spec(photo),
        await brief("保留复杂的重复图案和多彩风格", "耳机保护壳"),
    )
    ensure_image_output_deliverable(output)
    assert output.visual_review.passed
    assert output.visual_review.score == 0.25 and output.visual_review.aesthetic_coherence == 0.1
    assert output.auto_refine_count == 0
    assert len(images.requests) == len(vision.requests) == 1
    if diagnosis_present:
        assert output.visual_review.recommendations == [OPTIONAL_ADVICE]
        assert output.visual_review.strengths == ["构图：图案边缘保留可见留白。"]
    else:
        assert output.visual_review.recommendations == []
        assert output.visual_review.strengths == []


@pytest.mark.parametrize(
    "failure",
    [
        {"missing_requirements": ["文字错误：应为77而非78"]},
        {"product_structure_valid": False, "violations": ["充电开孔被错误封闭"]},
    ],
)
async def test_quality_diagnosis_never_weakens_hard_text_or_structure_rejection(failure):
    photo, images = synthetic_surface(), FakeImages()
    vision = ScriptedVision(
        score=0.99, aesthetic_coherence=0.99, recommendations=[OPTIONAL_ADVICE], **failure
    )
    output = await run_design(
        images,
        vision,
        photo,
        measured_spec(photo),
        await brief("外壳保留结构，在实测区放77", "耳机保护壳"),
    )
    assert not output.visual_review.passed
    assert output.asset_reviews[0].delivery is None
    with pytest.raises(ProductionWorkflowError):
        ensure_image_output_deliverable(output)


async def test_composition_hard_repair_keeps_optional_diagnosis_out_of_redraw_prompt():
    photo, images = synthetic_surface(), FakeImages()
    failure = {
        "missing_requirements": ["文字错误：应为77而非78"],
        "recommendations": [OPTIONAL_ADVICE],
        "rationale": "焦点层次：可选柔化次要细节。",
    }
    vision = SequencedVision(failure, {"recommendations": [OPTIONAL_ADVICE]})
    output = await run_design(
        images, vision, photo, measured_spec(photo), await brief("实测区放77", "手机壳")
    )
    ensure_image_output_deliverable(output)
    assert len(images.requests) == len(vision.requests) == 2 and output.auto_refine_count == 1
    assert "文字错误：应为77而非78" in images.requests[1].prompt
    assert OPTIONAL_ADVICE not in images.requests[1].prompt
    assert "可选柔化次要细节" not in images.requests[1].prompt


async def test_noncomposition_diagnosis_preserves_old_dto_and_does_not_require_new_fields(
    previous_schemas,
):
    raw = {
        **evidence(),
        "recommendations": [OPTIONAL_ADVICE],
        "strengths": ["构图：主体与边缘有清楚留白。"],
    }
    output, provider, _ = await generate_image([raw])
    legacy = previous_schemas["image_generation"].ImageAgentOutput.model_validate(
        output.model_dump(mode="json")
    )
    assert legacy.visual_review.score == raw["score"]
    assert legacy.visual_review.recommendations == output.visual_review.recommendations
    assert legacy.visual_review.strengths == raw["strengths"]
    assert len(provider.images) == len(provider.vision) == 1
    quality = provider.vision[0].parameters["requirements"]["quality_context"]
    assert "zone_limits" not in quality and "placement" not in quality
    assert "quality_context" not in output.model_dump(mode="json")


async def test_noncomposition_hard_repair_does_not_use_quality_advice_as_instruction():
    raw = {
        **evidence(),
        "missing_requirements": ["A&B engraving"],
        "recommendations": [OPTIONAL_ADVICE],
    }
    output, provider, _ = await generate_image([raw, evidence()])
    ensure_image_output_deliverable(output)
    assert len(provider.images) == len(provider.vision) == 2
    assert "restore visibly: A&B engraving" in provider.images[1].prompt
    assert OPTIONAL_ADVICE not in provider.images[1].prompt


@pytest.mark.parametrize(
    "invalid", [None, True, False, "0.9", float("nan"), float("inf"), -0.1, 1.1]
)
def test_hard_score_evidence_still_rejects_missing_boolean_nonfinite_or_out_of_range(invalid):
    raw = {**evidence(), "score": invalid}
    with pytest.raises(ValueError, match="score evidence"):
        require_review_evidence(raw, flags=(), scores=())
