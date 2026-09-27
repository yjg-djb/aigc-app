import base64

import pytest

from app.agents.base import AgentExecutionError
from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.models.gateway import ModelInvocationError
from app.models.types import ModelRequest, ModelResponse
from app.presentation.diagnostics import failure_diagnostic
from app.schemas.presentation import PresentationAgentOutput
from tests.image_fixtures import generated_png_bytes
from tests.test_presentation_agent import build_review_sequence_gateway
from tests.test_presentation_capture import context, reference_capture


async def test_selected_person_is_the_edit_base_through_refinement_and_review() -> None:
    gateway, images, vision = build_review_sequence_gateway([False, True])
    value = context()
    value.input["options"]["generate_scene"] = False
    value.input["design_asset"]["description"] = (
        "Approved product board, flat-lay, no-person; engraved 520zz"
    )
    output = PresentationAgentOutput.model_validate(
        (
            await PresentationAgent(gateway, reference_capture=reference_capture()).execute(value)
        ).output
    )
    assert output.generated_assets and len(images.calls) == len(vision.calls) == 2
    for call in images.calls:
        person, product = call.parameters["reference_images"]
        assert base64.b64decode(person.split(",")[1]) == generated_png_bytes(
            "https://assets.example/model.png"
        )
        assert base64.b64decode(product.split(",")[1]) == generated_png_bytes(
            "https://assets.example/source.png"
        )
        assert "Edit the FIRST reference image" in call.prompt
        assert "520zz" in call.prompt
        assert "not this requested presentation" in call.prompt
        assert "removed or changed source engraving" in call.parameters["negative_prompt"]
    for call in vision.calls:
        requirements = call.parameters["requirements"]
        assert (
            requirements["person_reference_url"]
            == images.calls[0].parameters["reference_images"][0]
        )
        assert (
            requirements["reference_image_url"] == images.calls[0].parameters["reference_images"][1]
        )
        assert requirements["output_stage"] == "approved_product_presentation"
        assert "missing wearing interaction" in requirements["stage_policy"]


@pytest.mark.parametrize(
    "code",
    [
        "MODEL_RESPONSE_INVALID",
        "MODEL_RESPONSE_TRUNCATED",
        "MODEL_RESPONSE_JSON_INVALID",
        "MODEL_REVIEW_SCHEMA_INVALID",
        "MODEL_TIMEOUT",
        "MODEL_HTTP_FAILED",
    ],
)
async def test_review_failure_keeps_safe_api_reason_without_repainting(code: str) -> None:
    gateway, images, vision = build_review_sequence_gateway([])

    async def fail(_request: ModelRequest) -> ModelResponse:
        raise ModelInvocationError("private response https://private.invalid", code=code)

    vision.generate = fail
    with pytest.raises(AgentExecutionError) as caught:
        await PresentationAgent(gateway).execute(context(scene_only=True))
    error = caught.value.__cause__
    assert isinstance(error, PresentationQualityError)
    result = failure_diagnostic(error)
    assert len(images.calls) == 1
    assert result.failures[0].code == "PRESENTATION_REVIEW_UNAVAILABLE"
    assert result.reviews[0].review_failure_code == code
    assert "private" not in result.model_dump_json()
    assert result.reviews[0].reviewed is False
