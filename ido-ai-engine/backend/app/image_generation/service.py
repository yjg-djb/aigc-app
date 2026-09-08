from datetime import UTC, datetime
from uuid import UUID

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.image import IMAGE_AGENT_NAME
from app.agents.manager import AgentManager
from app.image_generation.store import ImageTaskStore
from app.schemas.image_generation import (
    CreateImageGenerationRequest,
    GenerationStatus,
    ImageAgentOutput,
    ImageGenerationTask,
)


class ImageGenerationService:
    def __init__(self, agent_manager: AgentManager, store: ImageTaskStore) -> None:
        self._agent_manager = agent_manager
        self._store = store

    async def submit(self, request: CreateImageGenerationRequest) -> ImageGenerationTask:
        task = ImageGenerationTask(request=request)
        await self._store.create(task)
        return task.model_copy(deep=True)

    async def execute(self, task_id: UUID) -> ImageGenerationTask:
        task = await self._store.get(task_id)
        if task.status in {GenerationStatus.RUNNING, GenerationStatus.COMPLETED}:
            return task
        task = task.model_copy(
            update={"status": GenerationStatus.RUNNING, "updated_at": datetime.now(UTC)}
        )
        await self._store.save(task)
        request = task.request
        context = AgentContext(
            task_id=task.task_id,
            project_id=request.project_id,
            user_id=request.user_id,
            category="image_generation",
            input=request.model_dump(
                mode="json", exclude={"project_id", "user_id"}, exclude_none=True
            ),
            metadata={"phase": 3},
        )
        try:
            execution = await self._agent_manager.execute(IMAGE_AGENT_NAME, context)
            result = ImageAgentOutput.model_validate(execution.output)
            if not result.images:
                task = task.model_copy(
                    update={
                        "status": GenerationStatus.FAILED,
                        "result": result,
                        "error": "ImageGenerationEmptyResult",
                        "updated_at": datetime.now(UTC),
                    },
                    deep=True,
                )
            elif not result.quality.passed:
                task = task.model_copy(
                    update={
                        "status": GenerationStatus.FAILED,
                        "result": result,
                        "error": "ImageQualityCheckFailed",
                        "updated_at": datetime.now(UTC),
                    },
                    deep=True,
                )
            elif not result.visual_review.reviewed or not result.visual_review.passed:
                task = task.model_copy(
                    update={
                        "status": GenerationStatus.FAILED,
                        "result": result,
                        "error": "ImageVisualReviewRequired",
                        "updated_at": datetime.now(UTC),
                    },
                    deep=True,
                )
            else:
                task = task.model_copy(
                    update={
                        "status": GenerationStatus.COMPLETED,
                        "result": result,
                        "updated_at": datetime.now(UTC),
                    },
                    deep=True,
                )
        except AgentExecutionError as exc:
            cause = exc.__cause__
            task = task.model_copy(
                update={
                    "status": GenerationStatus.FAILED,
                    "error": type(cause).__name__ if cause else type(exc).__name__,
                    "updated_at": datetime.now(UTC),
                }
            )
        await self._store.save(task)
        return task.model_copy(deep=True)

    async def get(self, task_id: UUID) -> ImageGenerationTask:
        return await self._store.get(task_id)
