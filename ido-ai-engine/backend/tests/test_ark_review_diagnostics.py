"""Distinguish review protocol failures without accepting or retrying bad output."""

import json

import httpx
import pytest

from app.models.gateway import model_failure_details, safe_review_failure_code
from app.models.providers.ark import ArkProviderError
from app.models.types import ModelCapability
from tests.ark_fixture import ArkFixture
from tests.test_generated_image_handoff import provider, request


@pytest.mark.parametrize(
    ("fault", "code"),
    [
        ("envelope_json", "MODEL_RESPONSE_JSON_INVALID"),
        ("review_json", "MODEL_RESPONSE_JSON_INVALID"),
        ("truncated", "MODEL_RESPONSE_TRUNCATED"),
        ("missing_field", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("wrong_type", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("out_of_range", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("extra_field", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("missing_person", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("missing_try_on", "MODEL_REVIEW_SCHEMA_INVALID"),
        ("envelope_shape", "MODEL_RESPONSE_INVALID"),
        ("unknown_finish", "MODEL_RESPONSE_INVALID"),
    ],
)
async def test_failed_review_has_safe_precise_code_and_no_receipt(fault: str, code: str) -> None:
    private = "private vendor text https://private.invalid/token"

    class BrokenReview(ArkFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            response = await super().handle(req)
            if fault == "envelope_json":
                return httpx.Response(
                    200, content=private, headers={"content-type": "application/json"}
                )
            data = response.json()
            choice = data["choices"][0]
            content = json.loads(choice["message"]["content"])
            if fault == "truncated":
                choice["finish_reason"] = "length"
            elif fault == "unknown_finish":
                choice["finish_reason"] = "unrecognized"
            elif fault == "missing_field":
                del content["passed"]
            elif fault == "wrong_type":
                content["passed"] = "true"
            elif fault == "out_of_range":
                content["score"] = 1.5
            elif fault == "extra_field":
                content["unexpected"] = private
            elif fault == "envelope_shape":
                data["usage"] = None
            choice["message"]["content"] = (
                private if fault == "review_json" else json.dumps(content)
            )
            return httpx.Response(200, json=data)

    fixture = BrokenReview()
    api, journal = provider(fixture)
    value = request().model_copy(
        update={
            "capability": ModelCapability.VISION,
            "parameters": {"image_url": "https://assets.example/candidate.png", "requirements": {}},
        }
    )
    if fault == "missing_person":
        value.parameters["requirements"] = {
            "review_mode": "presentation_fidelity",
            "presentation_kind": "model_display",
            "reference_image_url": "https://assets.example/source.png",
            "person_reference_url": "https://assets.example/person.png",
        }
    if fault == "missing_try_on":
        # Prepare normal transport input; exercise the strict nested parser separately.
        raw = await fixture.handle(
            httpx.Request(
                "POST",
                "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
                headers={"authorization": "Bearer synthetic-ark-key"},
                json={
                    "model": "synthetic-vision-model",
                    "thinking": {"type": "disabled"},
                    "n": 1,
                    "messages": [{"role": "system", "content": "Synthetic base review"}],
                },
            )
        )
        value.parameters["requirements"] = {"review_mode": "try_on_fidelity"}
        with pytest.raises(ArkProviderError) as caught:
            await api._parse(value, raw.content, None)
    else:
        with pytest.raises(ArkProviderError) as caught:
            await api.generate(value)
        journal.claim.assert_awaited_once()
    assert caught.value.code == code
    assert model_failure_details(caught.value) == {"failure_code": code}
    assert safe_review_failure_code(code) == code
    assert private not in str(caught.value)
    assert len(fixture.posts) == 1 and not fixture.images
    journal.complete.assert_not_awaited()


async def test_valid_quality_rejection_remains_a_completed_review() -> None:
    fixture = ArkFixture()
    fixture.fail_reviews = 1
    api, journal = provider(fixture)
    value = request().model_copy(
        update={
            "capability": ModelCapability.VISION,
            "parameters": {"image_url": "https://assets.example/candidate.png", "requirements": {}},
        }
    )
    result = await api.generate(value)
    assert result.output["reviewed"] is True and result.output["passed"] is False
    journal.complete.assert_awaited_once()
    assert len(fixture.posts) == 1
