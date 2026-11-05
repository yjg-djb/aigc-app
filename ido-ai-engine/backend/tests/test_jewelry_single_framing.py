import pytest

from app.schemas.creative import CategoryCapability, DesignBrief
from app.schemas.presentation import (
    DesignAssetInput,
    PresentationAssetKind,
    PresentationOptions,
    PresentationPlan,
)
from app.skills.base import SkillContext
from app.skills.presentation import PresentationSkillInput, VirtualTryOnSkill


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("category", "expected"),
    [
        ("ring", "ring-wearing hand"),
        ("wedding_ring", "ring-wearing hand"),
        ("earwear", "ear and earrings"),
        ("necklace", "neck and necklace"),
    ],
)
async def test_single_jewelry_emphasizes_correct_wearing_area(
    category: str, expected: str
) -> None:
    capability = CategoryCapability(
        family="jewelry", product_form=category, subcategory=category,
        specialist_skill_id=f"category.jewelry.{category}",
    )
    brief = DesignBrief(title="product", user_request="display", category_capability=capability)
    plan = PresentationPlan(
        product_family="jewelry", output_kinds=[PresentationAssetKind.MODEL_DISPLAY],
        primary_kind=PresentationAssetKind.MODEL_DISPLAY, scene_direction="scene",
        model_display_direction="wearing", poster_direction="poster", fidelity_rules=["fidelity"],
    )
    value = PresentationSkillInput(
        design_asset=DesignAssetInput(url="https://assets.example/item.png"),
        design_brief=brief,
        options=PresentationOptions(model_reference_url="https://assets.example/person.png"),
        design_summary="jewelry", plan=plan,
    )
    prompt = await VirtualTryOnSkill().execute(value, SkillContext(request_id="test"))
    assert expected in prompt.prompt
    assert "face visible and recognizable" in prompt.prompt
    assert prompt.reference_urls == [
        "https://assets.example/person.png", "https://assets.example/item.png"
    ]
