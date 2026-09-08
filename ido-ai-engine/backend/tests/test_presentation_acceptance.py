import json
from pathlib import Path
from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.evaluation.presentation_acceptance import (
    PresentationAcceptanceCase,
    evaluate_presentation_case,
    summarize_presentation_acceptance,
)
from app.schemas.presentation import PresentationAgentOutput
from tests.test_presentation_agent import (
    TrackingPresentationProvider,
    TrackingPresentationVisionProvider,
    build_review_sequence_gateway,
)

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "presentation_acceptance_cases.json"


@pytest.mark.asyncio
async def test_presentation_agent_cross_category_acceptance_suite() -> None:
    raw_cases = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    cases = [PresentationAcceptanceCase.model_validate(item) for item in raw_cases]
    results = []

    for case in cases:
        gateway, image, vision = build_review_sequence_gateway([])
        assert isinstance(image, TrackingPresentationProvider)
        assert isinstance(vision, TrackingPresentationVisionProvider)
        execution = await PresentationAgent(gateway).execute(
            AgentContext(
                task_id=uuid4(),
                project_id=uuid4(),
                user_id=uuid4(),
                category="presentation_acceptance",
                input=case.input.model_dump(mode="json", exclude_none=True),
            )
        )
        output = PresentationAgentOutput.model_validate(execution.output)
        results.append(evaluate_presentation_case(case, output, image.calls, vision.calls))

    report = summarize_presentation_acceptance(results)

    assert report.passed, report.model_dump(mode="json")
    assert report.case_pass_rate == 1
    assert report.source_reference_rate == 1
    assert report.visual_review_pass_rate == 1
