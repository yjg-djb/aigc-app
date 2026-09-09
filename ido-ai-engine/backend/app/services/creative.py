from uuid import uuid4

from app.agents.context import AgentContext
from app.agents.creative import CREATIVE_AGENT_NAME
from app.agents.manager import AgentManager
from app.schemas.creative import CreativeAgentOutput, CreativeBriefRequest, CreativeBriefResponse


class CreativeService:
    def __init__(self, agent_manager: AgentManager) -> None:
        self._agent_manager = agent_manager

    async def create_brief(self, request: CreativeBriefRequest) -> CreativeBriefResponse:
        task_id = uuid4()
        context = AgentContext(
            task_id=task_id,
            project_id=request.project_id,
            user_id=request.user_id,
            category="creative_brief",
            input=request.model_dump(
                mode="json", exclude={"project_id", "user_id"}, exclude_none=True
            ),
            metadata={"phase": 2},
        )
        execution = await self._agent_manager.execute(CREATIVE_AGENT_NAME, context)
        output = CreativeAgentOutput.model_validate(execution.output)
        return CreativeBriefResponse(
            task_id=task_id,
            project_id=request.project_id,
            output=output,
        )
