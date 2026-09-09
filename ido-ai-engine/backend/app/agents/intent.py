from typing import cast

from pydantic import JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentInput, IntentAnalysis
from app.schemas.production import CreativeProductionInput
from app.skills.base import SkillContext
from app.skills.creative import (
    IntentAnchorSkill,
    IntentAnchorSkillInput,
    IntentSkill,
    InteractionPolicySkill,
    NaturalLanguageConstraintSkill,
)

INTENT_AGENT_NAME = "intent_agent"


class IntentRoutingAgent(BaseAgent):
    """Selects a hidden collaboration policy and anchors intent before ideation."""

    def __init__(self, gateway: ModelGateway) -> None:
        super().__init__(gateway)
        self._policy = InteractionPolicySkill()
        self._intent = IntentSkill()
        self._constraints = NaturalLanguageConstraintSkill()
        self._anchor = IntentAnchorSkill()

    @property
    def name(self) -> str:
        return INTENT_AGENT_NAME

    def _creative_input(self, context: AgentContext) -> CreativeAgentInput:
        if context.category == "creative_production":
            return CreativeProductionInput.model_validate(context.input).creative
        return CreativeAgentInput.model_validate(context.input)

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        creative_input = self._creative_input(context)
        skill_context = SkillContext(
            request_id=str(context.task_id),
            metadata={"project_id": str(context.project_id), "user_id": str(context.user_id)},
        )
        intent: IntentAnalysis = await self._intent.execute(creative_input, skill_context)
        policy = await self._policy.execute(creative_input, skill_context)
        constraints = await self._constraints.execute(creative_input, skill_context)
        design_spec = await self._anchor.execute(
            IntentAnchorSkillInput(creative_input, constraints), skill_context
        )
        return cast(
            dict[str, JsonValue],
            {
                "stage": "intent",
                "intent": intent.model_dump(mode="json"),
                "interaction_policy": policy.model_dump(mode="json"),
                "constraint_analysis": constraints.model_dump(mode="json"),
                "design_spec": design_spec.model_dump(mode="json"),
                "requires_question": policy.question_budget > 0,
            },
        )
