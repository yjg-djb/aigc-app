import asyncio
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from app.agents.context import AgentContext
from app.agents.image import ImageAgent
from app.image_generation.capture import CapturedImage, ImageAssetCapture
from app.models.gateway import ModelGateway
from app.schemas.creative import DesignBrief
from app.schemas.image_generation import (
    ImageAgentInput,
    ImageAgentOutput,
    ImageAsset,
    ImagePrompt,
    VisualDesignReview,
)
from app.schemas.tasks import TaskResponse, TaskStatus
from app.tasks.store import InMemoryTaskStore, TaskVersionConflictError
from app.workflows.creative_workflow import ProductionWorkflowError, ensure_image_output_deliverable
from tests.image_fixtures import generated_png_bytes


class ReviewedBatchAgent(ImageAgent):
    def __init__(self, *, refine: bool = False) -> None:
        capture = ImageAssetCapture(
            ["https://synthetic.invalid"],
            transport=httpx.MockTransport(
                lambda request: httpx.Response(
                    200, content=generated_png_bytes(str(request.url)),
                    headers={"content-type": "image/png"},
                )
            ),
        )
        super().__init__(ModelGateway(), asset_capture=capture)
        self.visited: list[str] = []
        self.batch = 0
        self.refine = refine

    async def _generate(
        self,
        *,
        context: AgentContext,
        agent_input: ImageAgentInput,
        prompt: ImagePrompt,
        generation_variant: str,
        refinement_source: CapturedImage | None = None,
        asset_index: int = 0,
    ) -> list[ImageAsset]:
        self.batch += 1
        return [
            ImageAsset(
                url=f"https://synthetic.invalid/1024x1024/{self.batch}/{i}.png",
                width=1024,
                height=1024,
                provider="synthetic",
                model="offline",
            )
            for i in range(1 if refinement_source is not None else 2)
        ]

    async def _review(
        self,
        *,
        image: ImageAsset | None,
        agent_input: ImageAgentInput,
        context: AgentContext,
        generation_variant: str = "initial",
        asset_index: int = 0,
        composition_receipt: object = None,
    ) -> VisualDesignReview:
        assert image is not None
        self.visited.append(image.url)
        passed = asset_index == 0 or self.refine and generation_variant != "initial"
        return VisualDesignReview(
            reviewed=True,
            passed=passed,
            score=0.9 if passed else 0.3,
            core_intent_preserved=passed,
            product_structure_valid=True,
            aesthetic_coherence=0.9,
            hard_constraints_satisfied=passed,
            concept_translation_valid=passed,
        )


async def render(agent: ReviewedBatchAgent, refinements: int = 0) -> ImageAgentOutput:
    brief = DesignBrief(title="Ski", user_request="Blue ski apparel")
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image",
        input={
            "design_brief": brief.model_dump(mode="json"),
            "count": 2,
            "max_auto_refine": refinements,
        },
    )
    return ImageAgentOutput.model_validate((await agent.execute(context)).output)


@pytest.mark.asyncio
async def test_second_image_cannot_borrow_first_image_review() -> None:
    agent = ReviewedBatchAgent()
    output = await render(agent)
    assert len(agent.visited) == 2
    assert output.visual_review.passed is True
    assert [item.visual_review.passed for item in output.asset_reviews] == [True, False]
    assert len({item.review_id for item in output.asset_reviews}) == 2
    for asset, review in zip(output.images, output.asset_reviews, strict=True):
        assert review.asset_id == asset.asset_id
        assert review.reference_sha256 == sha256(asset.url.encode()).hexdigest()
    with pytest.raises(ProductionWorkflowError, match="individual review"):
        ensure_image_output_deliverable(output)


@pytest.mark.asyncio
async def test_refinement_keeps_passed_asset_and_its_original_review() -> None:
    agent = ReviewedBatchAgent(refine=True)
    output = await render(agent, 1)
    assert len(agent.visited) == 3
    assert output.auto_refine_count == 1
    assert [item.generation_variant for item in output.asset_reviews] == ["initial", "refine-1"]
    assert output.images[0].url == "https://synthetic.invalid/1024x1024/1/0.png"
    assert output.images[1].url == "https://synthetic.invalid/1024x1024/2/0.png"
    assert all(
        image.asset_id == review.asset_id
        for image, review in zip(output.images, output.asset_reviews, strict=True)
    )
    ensure_image_output_deliverable(output)


@pytest.mark.asyncio
async def test_review_records_cannot_be_rebound_or_omitted_for_multiple_images() -> None:
    output = await render(ReviewedBatchAgent(refine=True), 1)
    data = output.model_dump(mode="json")
    data["images"][1]["url"] = "https://synthetic.invalid/replaced.png"
    with pytest.raises(ValidationError, match="binding mismatch"):
        ImageAgentOutput.model_validate(data)
    with pytest.raises(ProductionWorkflowError, match="individual reviews"):
        ensure_image_output_deliverable(output.model_copy(update={"asset_reviews": []}))


@pytest.mark.asyncio
async def test_task_versions_are_atomic_and_terminal_results_are_immutable() -> None:
    store = InMemoryTaskStore()
    task = TaskResponse(task_id=uuid4(), workflow="synthetic", status=TaskStatus.QUEUED)
    await store.create(task)
    running = task.model_copy(update={"status": TaskStatus.RUNNING})
    results = await asyncio.gather(store.save(running), store.save(running), return_exceptions=True)
    assert sum(isinstance(item, TaskVersionConflictError) for item in results) == 1
    current = await store.get(task.task_id)
    assert current.task_version == 2
    completed = await store.save(current.model_copy(update={"status": TaskStatus.COMPLETED}))
    assert completed.task_version == 3
    with pytest.raises(TaskVersionConflictError, match="terminal"):
        await store.save(completed.model_copy(update={"result": {"replaced": True}}))
    assert (await store.get(task.task_id)).result is None
