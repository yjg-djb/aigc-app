import json
from pathlib import Path
from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.evaluation.creative_acceptance import (
    CreativeAcceptanceCase,
    evaluate_creative_case,
    summarize_creative_acceptance,
)
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput


def cases() -> list[CreativeAcceptanceCase]:
    path = Path(__file__).parent / "fixtures" / "creative_acceptance_cases.json"
    return [
        CreativeAcceptanceCase.model_validate(item)
        for item in json.loads(path.read_text(encoding="utf-8"))
    ]


@pytest.mark.asyncio
async def test_creative_agent_meets_cross_category_acceptance_thresholds() -> None:
    agent = CreativeAgent(ModelGateway())
    results = []
    for case in cases():
        execution = await agent.execute(
            AgentContext(
                task_id=uuid4(),
                project_id=uuid4(),
                user_id=uuid4(),
                category="creative_acceptance",
                input=case.input,
            )
        )
        output = CreativeAgentOutput.model_validate(execution.output)
        results.append(evaluate_creative_case(case, output))

    report = summarize_creative_acceptance(results)

    assert report.passed, report.model_dump(mode="json")
    assert report.case_pass_rate >= 0.95
    assert report.core_anchor_retention_rate >= 0.95
    assert report.zero_forced_question_rate == 1
