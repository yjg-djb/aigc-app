"""Product lettering is product identity; only extra presentation copy is excluded."""

from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.agents.try_on import try_on_plan, try_on_prompt
from app.schemas.presentation import PresentationAgentInput
from tests.test_presentation_agent import build_review_sequence_gateway


def assert_only_extra_copy_is_excluded(negative: str) -> None:
    exclusions = {part.strip().casefold() for part in negative.split(",")}
    assert not exclusions.intersection({"text", "logo", "letters", "words", "typography"})
    assert "unrequested overlaid text" in exclusions
    assert "added captions" in exclusions


@pytest.mark.parametrize("kind", ["scene", "poster"])
async def test_product_engraving_survives_presentation_prompt(kind: str) -> None:
    gateway, images, _ = build_review_sequence_gateway([])
    await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/engraved-ring.png",
                    "description": "silver ring with A&B engraved inside",
                },
                "options": {
                    "auto_select_outputs": False,
                    "generate_model_display": False,
                    "generate_scene": kind == "scene",
                    "generate_poster": kind == "poster",
                },
            },
        )
    )

    assert len(images.calls) == 1
    sent = images.calls[0]
    assert "A&B" in sent.prompt
    assert "engraving, lettering and graphics" in sent.prompt
    assert "text-free" not in sent.prompt
    assert_only_extra_copy_is_excluded(str(sent.parameters["negative_prompt"]))
    assert sent.parameters["reference_images"] == ["https://assets.example/engraved-ring.png"]


def test_try_on_keeps_product_lettering_without_adding_presentation_copy() -> None:
    value = PresentationAgentInput.model_validate({
        "try_on": {
            "person": {
                "asset": {"url": "https://assets.example/person.png"},
                "content_sha256": "1" * 64,
            },
            "garments": [{
                "item_id": str(uuid4()),
                "slot": "top",
                "asset": {
                    "url": "https://assets.example/lettered-shirt.png",
                    "description": "T-shirt with embroidered A&B lettering",
                },
                "content_sha256": "2" * 64,
            }],
        },
    })

    prompt = try_on_prompt(value, try_on_plan(value, 0.80))
    assert "A&B" in prompt.prompt
    assert "engraving, lettering and graphics" in prompt.prompt
    assert_only_extra_copy_is_excluded(prompt.negative_prompt)
    assert prompt.reference_urls == [
        "https://assets.example/person.png",
        "https://assets.example/lettered-shirt.png",
    ]

