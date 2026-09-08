from datetime import UTC, datetime
from uuid import UUID

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.manager import AgentManager
from app.agents.presentation import PRESENTATION_AGENT_NAME
from app.presentation.store import PresentationTaskStore
from app.schemas.presentation import (
    CreatePresentationRequest,
    PresentationAgentOutput,
    PresentationStatus,
    PresentationTask,
)


class PresentationService:
    def __init__(self, agent_manager: AgentManager, store: PresentationTaskStore) -> None:
        self._agent_manager = agent_manager
        self._store = store

    async def submit(self, request: CreatePresentationRequest) -> PresentationTask:
        task = PresentationTask(request=request)
        await self._store.create(task)
        return task.model_copy(deep=True)

    async def execute(self, task_id: UUID) -> PresentationTask:
        task = await self._store.get(task_id)
        if task.status in {PresentationStatus.RUNNING, PresentationStatus.COMPLETED}:
            return task
        task = task.model_copy(
            update={"status": PresentationStatus.RUNNING, "updated_at": datetime.now(UTC)}
        )
        await self._store.save(task)
        request = task.request
        context = AgentContext(
            task_id=task.task_id,
            project_id=request.project_id,
            user_id=request.user_id,
            category="presentation_generation",
            input=request.model_dump(
                mode="json", exclude={"project_id", "user_id"}, exclude_none=True
            ),
            metadata={"phase": 4},
        )
        try:
            execution = await self._agent_manager.execute(PRESENTATION_AGENT_NAME, context)
            result = PresentationAgentOutput.model_validate(execution.output)
            task = task.model_copy(
                update={
                    "status": PresentationStatus.COMPLETED,
                    "result": result,
                    "updated_at": datetime.now(UTC),
                },
                deep=True,
            )
        except AgentExecutionError as exc:
            cause = exc.__cause__
            task = task.model_copy(
                update={
                    "status": PresentationStatus.FAILED,
                    "error": type(cause).__name__ if cause else type(exc).__name__,
                    "updated_at": datetime.now(UTC),
                }
            )
        await self._store.save(task)
        return task.model_copy(deep=True)

    async def get(self, task_id: UUID) -> PresentationTask:
        return await self._store.get(task_id)
