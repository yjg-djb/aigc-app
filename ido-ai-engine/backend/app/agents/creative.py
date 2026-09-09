from typing import cast

from pydantic import JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.memory.creative_profiles import (
    CreativeProfileService,
    InMemoryCreativeProfileStore,
)
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentInput, CreativeAgentOutput, ProductRiskTier
from app.skills.base import SkillContext
from app.skills.creative import (
    AdaptiveInterpretationSkill,
    AdaptiveInterpretationSkillInput,
    CategoryCapabilitySkill,
    ConceptGraphSkill,
    ConceptGraphSkillInput,
    ConceptTranslationSkill,
    CreativeDirectorSkill,
    CreativeDirectorSkillInput,
    DesignBriefSkill,
    DesignBriefSkillInput,
    DesignRevisionSkill,
    DesignRevisionSkillInput,
    IntentAnchorSkill,
    IntentAnchorSkillInput,
    IntentSkill,
    InteractionPolicySkill,
    NaturalLanguageConstraintSkill,
    PromptPreparationSkill,
    PromptPreparationSkillInput,
    SemanticProductMappingSkill,
    SemanticProductMappingSkillInput,
    StyleAnalysisSkill,
    StyleAnalysisSkillInput,
)
from app.skills.creative_invention import (
    CreativeExpressionRoutingSkill,
    CreativeExpressionRoutingSkillInput,
    CreativeMechanismPlanningSkill,
    CreativeMechanismPlanningSkillInput,
)

CREATIVE_AGENT_NAME = "creative_agent"


class CreativeAgent(BaseAgent):
    """Phase 2 business agent: input understanding to a structured Design Brief."""

    def __init__(
        self,
        gateway: ModelGateway,
        profile_service: CreativeProfileService | None = None,
    ) -> None:
        super().__init__(gateway)
        self._profiles = profile_service or CreativeProfileService(InMemoryCreativeProfileStore())
        self._policy = InteractionPolicySkill()
        self._intent = IntentSkill()
        self._constraints = NaturalLanguageConstraintSkill()
        self._interpretation = AdaptiveInterpretationSkill()
        self._creative_expression = CreativeExpressionRoutingSkill()
        self._anchor = IntentAnchorSkill()
        self._translation = ConceptTranslationSkill()
        self._category = CategoryCapabilitySkill()
        self._creative_mechanisms = CreativeMechanismPlanningSkill()
        self._concept_graph = ConceptGraphSkill()
        self._semantic_mapping = SemanticProductMappingSkill()
        self._style = StyleAnalysisSkill()
        self._director = CreativeDirectorSkill()
        self._revision = DesignRevisionSkill()
        self._brief = DesignBriefSkill()
        self._prompt = PromptPreparationSkill()

    @property
    def name(self) -> str:
        return CREATIVE_AGENT_NAME

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        creative_input = await self._profiles.prepare_input(
            context.user_id, CreativeAgentInput.model_validate(context.input)
        )
        skill_context = SkillContext(
            request_id=str(context.task_id),
            metadata={"project_id": str(context.project_id), "user_id": str(context.user_id)},
        )
        policy = await self._policy.execute(creative_input, skill_context)
        intent = await self._intent.execute(creative_input, skill_context)
        constraints = await self._constraints.execute(creative_input, skill_context)
        interpretation = await self._interpretation.execute(
            AdaptiveInterpretationSkillInput(creative_input, constraints), skill_context
        )
        creative_expression = await self._creative_expression.execute(
            CreativeExpressionRoutingSkillInput(
                creative_input, constraints, interpretation
            ),
            skill_context,
        )
        if interpretation.mode == "direct":
            policy = policy.model_copy(
                update={
                    "candidate_count": 1,
                    "explanation_level": "minimal",
                    "max_auto_refine": min(policy.max_auto_refine, 1),
                    "signals": [*policy.signals, "simple request uses direct expression"],
                },
                deep=True,
            )
        elif interpretation.mode == "high_concept":
            policy = policy.model_copy(
                update={
                    "candidate_count": 3,
                    "max_auto_refine": 2,
                    "signals": [*policy.signals, "advanced concept translation enabled"],
                },
                deep=True,
            )
        design_spec = await self._anchor.execute(
            IntentAnchorSkillInput(creative_input, constraints), skill_context
        )
        if interpretation.mode == "high_concept":
            design_spec = design_spec.model_copy(
                update={
                    "assumptions": {
                        **design_spec.assumptions,
                        "interpretation_mode": ["high_concept"],
                    }
                },
                deep=True,
            )
        design_spec, translation = await self._translation.execute(design_spec, skill_context)
        if translation.strategy == "abstract_required" and policy.max_auto_refine < 2:
            policy = policy.model_copy(
                update={
                    "max_auto_refine": 2,
                    "signals": [
                        *policy.signals,
                        "abstract concept receives an extra silent refinement budget",
                    ],
                },
                deep=True,
            )
        design_spec, category = await self._category.execute(design_spec, skill_context)
        creative_mechanism_plan = await self._creative_mechanisms.execute(
            CreativeMechanismPlanningSkillInput(
                creative_input,
                design_spec,
                creative_expression,
                category,
            ),
            skill_context,
        )
        contract = category.professional_contract
        if (
            contract
            and contract.risk_tier is ProductRiskTier.HIGH_SAFETY
            and policy.max_auto_refine < 2
        ):
            policy = policy.model_copy(
                update={
                    "max_auto_refine": 2,
                    "signals": [
                        *policy.signals,
                        "high-safety category receives an extra silent refinement budget",
                    ],
                },
                deep=True,
            )
        if (
            category.subcategory in {"phone_case", "earbud_case"}
            and policy.max_auto_refine < 2
        ):
            policy = policy.model_copy(
                update={
                    "max_auto_refine": 2,
                    "signals": [
                        *policy.signals,
                        "device-case topology receives an extra silent refinement budget",
                    ],
                },
                deep=True,
            )
        concept_graph = await self._concept_graph.execute(
            ConceptGraphSkillInput(design_spec, interpretation), skill_context
        )
        semantic_mapping = await self._semantic_mapping.execute(
            SemanticProductMappingSkillInput(concept_graph, category, interpretation),
            skill_context,
        )
        style = await self._style.execute(
            StyleAnalysisSkillInput(creative_input, design_spec, interpretation),
            skill_context,
        )
        directions = await self._director.execute(
            CreativeDirectorSkillInput(
                design_spec,
                style,
                translation,
                category,
                interpretation,
                concept_graph,
                semantic_mapping,
                creative_expression,
                creative_mechanism_plan,
            ),
            skill_context,
        )
        design_spec, style, directions, revision_patch = await self._revision.execute(
            DesignRevisionSkillInput(creative_input, design_spec, style, directions),
            skill_context,
        )
        brief, direction = await self._brief.execute(
            DesignBriefSkillInput(
                creative_input=creative_input,
                intent=intent,
                interaction_policy=policy,
                constraint_analysis=constraints,
                interpretation_policy=interpretation,
                creative_expression_policy=creative_expression,
                creative_mechanism_plan=creative_mechanism_plan,
                concept_graph=concept_graph,
                semantic_mapping=semantic_mapping,
                design_spec=design_spec,
                concept_translation=translation,
                category_capability=category,
                style=style,
                directions=directions,
            ),
            skill_context,
        )
        prompt = await self._prompt.execute(
            PromptPreparationSkillInput(brief, direction), skill_context
        )
        output = CreativeAgentOutput(
            intent=intent,
            interaction_policy=policy,
            constraint_analysis=constraints,
            interpretation_policy=interpretation,
            creative_expression_policy=creative_expression,
            creative_mechanism_plan=creative_mechanism_plan,
            concept_graph=concept_graph,
            semantic_mapping=semantic_mapping,
            design_spec=design_spec,
            concept_translation=translation,
            category_capability=category,
            style=style,
            design_brief=brief,
            direction=direction,
            directions=directions,
            prompt_preparation=prompt,
            profile_used=creative_input.profile,
            revision_patch=revision_patch,
        )
        learned = await self._profiles.learn(context.user_id, creative_input, output)
        output = output.model_copy(update={"profile_used": learned.profile}, deep=True)
        return cast(dict[str, JsonValue], output.model_dump(mode="json"))
