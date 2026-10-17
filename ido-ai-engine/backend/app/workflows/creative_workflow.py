from collections.abc import Callable
from operator import add
from typing import Annotated, Literal, NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import JsonValue

from app.agents.base import AgentExecutionResult
from app.agents.context import AgentContext
from app.agents.image import IMAGE_AGENT_NAME
from app.agents.intent import INTENT_AGENT_NAME
from app.agents.manager import AgentManager
from app.agents.presentation import PRESENTATION_AGENT_NAME
from app.agents.validation import VALIDATION_AGENT_NAME
from app.models.gateway import model_failure_details, safe_review_failure_code
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput
from app.schemas.presentation import DesignAssetInput, PresentationAgentInput
from app.schemas.production import CreativeProductionInput
from app.schemas.validation import DesignValidationReport
from app.workflows.base import BaseWorkflow
from app.workflows.progress import emit_progress
from app.workflows.types import WorkflowTraceEntry

INTENT_AGENT = INTENT_AGENT_NAME
CREATIVE_AGENT = "creative_agent"
VALIDATION_AGENT = VALIDATION_AGENT_NAME
CREATIVE_PRODUCTION_CATEGORY = "creative_production"


class ProductionWorkflowError(RuntimeError):
    def __init__(
        self,
        message: str,
        code: Literal[
            "production_blocked",
            "image_missing",
            "image_quality_failed",
            "image_reviews_missing",
            "image_asset_review_failed",
            "image_visual_review_missing",
            "image_visual_review_failed",
        ] = "production_blocked",
    ) -> None:
        super().__init__(message)
        self.code = code
        self.diagnostics: dict[str, JsonValue] = {}


def ensure_image_output_deliverable(result: ImageAgentOutput) -> None:
    """Block presentation and delivery when the creative image did not pass its own gate."""

    if not result.images:
        raise ProductionWorkflowError("Image Agent produced no assets", "image_missing")
    if not result.quality.passed:
        raise ProductionWorkflowError(
            "Image Agent output failed the quality gate", "image_quality_failed"
        )
    if len(result.images) > 1 and not result.asset_reviews:
        raise ProductionWorkflowError(
            "Multiple image assets require individual reviews", "image_reviews_missing"
        )
    for item in result.asset_reviews:
        if (
            not item.quality.passed
            or not item.visual_review.reviewed
            or not item.visual_review.passed
        ):
            raise ProductionWorkflowError(
                "Image asset failed its individual review gate", "image_asset_review_failed"
            )
    if not result.visual_review.reviewed:
        raise ProductionWorkflowError(
            "Image Agent output was not visually reviewed", "image_visual_review_missing"
        )
    if not result.visual_review.passed:
        raise ProductionWorkflowError(
            "Image Agent output failed the visual review gate", "image_visual_review_failed"
        )


class CreativeWorkflowState(TypedDict):
    context: AgentContext
    trace: Annotated[list[WorkflowTraceEntry], add]
    current_node: NotRequired[str]


class CreativeRuntimeWorkflow(BaseWorkflow[CreativeWorkflowState]):
    """Runtime graph with an optional Creative -> Image -> Presentation branch."""

    def __init__(self, agent_manager: AgentManager) -> None:
        self._agent_manager = agent_manager

    async def intent_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        return await self._execute_node("intent", INTENT_AGENT, state)

    async def creative_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        context = state["context"]
        if context.category == CREATIVE_PRODUCTION_CATEGORY:
            production = CreativeProductionInput.model_validate(context.input)
            creative_context = context.model_copy(
                update={"input": production.creative.model_dump(mode="json")}, deep=True
            )
            return await self._execute_node(
                "creative", CREATIVE_AGENT, state, agent_context=creative_context
            )
        return await self._execute_node("creative", CREATIVE_AGENT, state)

    async def image_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        context = state["context"]
        production = CreativeProductionInput.model_validate(context.input)
        creative = CreativeAgentOutput.model_validate(
            context.intermediate_results.get(CREATIVE_AGENT)
        )
        options = production.image
        image_input = ImageAgentInput(
            design_brief=creative.design_brief,
            prompt_id=options.prompt_id,
            prompt_version=options.prompt_version,
            prompt_variables=options.prompt_variables,
            provider=options.provider,
            model=options.model,
            count=options.count,
            width=options.width,
            height=options.height,
            max_auto_refine=creative.interaction_policy.max_auto_refine,
            reference_images=options.reference_images,
            composition=options.composition,
        )
        image_context = context.model_copy(
            update={"input": image_input.model_dump(mode="json", exclude_none=True)},
            deep=True,
        )
        return await self._execute_node(
            "image",
            IMAGE_AGENT_NAME,
            state,
            agent_context=image_context,
            validate_output=self._validate_image_output,
        )

    async def presentation_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        context = state["context"]
        production = CreativeProductionInput.model_validate(context.input)
        creative = CreativeAgentOutput.model_validate(
            context.intermediate_results.get(CREATIVE_AGENT)
        )
        image = ImageAgentOutput.model_validate(context.intermediate_results.get(IMAGE_AGENT_NAME))
        if not image.images:
            raise ProductionWorkflowError("Image Agent produced no presentation source")
        source = image.images[0]
        presentation_input = PresentationAgentInput(
            design_asset=DesignAssetInput(
                url=source.url,
                mime_type=source.mime_type,
                description=creative.design_brief.creative_direction,
            ),
            design_brief=creative.design_brief,
            options=production.presentation.options,
            provider=production.presentation.provider,
            model=production.presentation.model,
        )
        presentation_context = context.model_copy(
            update={"input": presentation_input.model_dump(mode="json", exclude_none=True)},
            deep=True,
        )
        return await self._execute_node(
            "presentation",
            PRESENTATION_AGENT_NAME,
            state,
            agent_context=presentation_context,
        )

    async def validation_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        return await self._execute_node("validation", VALIDATION_AGENT, state)

    async def blocked_delivery_node(self, state: CreativeWorkflowState) -> dict[str, object]:
        report = DesignValidationReport.model_validate(
            state["context"].intermediate_results.get(VALIDATION_AGENT)
        )
        detail = "; ".join(report.blockers) or "design validation failed"
        raise ProductionWorkflowError(f"Design delivery blocked: {detail}")

    async def _execute_node(
        self,
        node: str,
        agent_name: str,
        state: CreativeWorkflowState,
        *,
        agent_context: AgentContext | None = None,
        validate_output: Callable[[dict[str, JsonValue]], None] | None = None,
    ) -> dict[str, object]:
        original_context = state["context"]
        await emit_progress(
            "node_started",
            node,
            agent_name,
            {"message": self._progress_message(node, completed=False)},
        )
        try:
            execution: AgentExecutionResult = await self._agent_manager.execute(
                agent_name, agent_context or original_context
            )
            if validate_output is not None:
                validate_output(execution.output)
        except Exception as error:
            # Validation is part of this node. Its failure must be durably observable,
            # while rejected image bytes/URLs and provider prose stay out of traces.
            details: dict[str, JsonValue] = model_failure_details(error)
            if isinstance(error, ProductionWorkflowError):
                details = {"failure_code": error.code, **error.diagnostics}
            await emit_progress(
                "node_failed",
                node,
                agent_name,
                {"message": f"{self._progress_message(node, completed=False)}失败", **details},
            )
            raise
        next_context = execution.context
        if agent_context is not None:
            next_context = execution.context.model_copy(
                update={"input": original_context.input}, deep=True
            )
        trace = WorkflowTraceEntry(
            node=node,
            agent=agent_name,
            status="completed",
            details=execution.output,
        )
        await emit_progress(
            "node_completed",
            node,
            agent_name,
            {"message": self._progress_message(node, completed=True)},
        )
        return {"context": next_context, "current_node": node, "trace": [trace]}

    def _progress_message(self, node: str, *, completed: bool) -> str:
        labels = {
            "intent": ("正在理解你的创意", "已锁定核心创意"),
            "creative": ("正在形成设计方向", "已形成差异化设计方向"),
            "image": ("正在绘制候选方案", "已完成候选设计图"),
            "presentation": ("正在制作商品展示", "已完成商品展示素材"),
            "validation": ("正在检查设计质量", "已完成设计质量检查"),
        }
        messages = labels.get(node, (f"正在执行{node}", f"已完成{node}"))
        return messages[1 if completed else 0]

    def _validate_image_output(self, output: dict[str, JsonValue]) -> None:
        result = ImageAgentOutput.model_validate(output)
        try:
            ensure_image_output_deliverable(result)
        except ProductionWorkflowError as error:
            error.diagnostics = {
                "image_count": len(result.images),
                "quality_passed": result.quality.passed,
                "visual_reviewed": result.visual_review.reviewed,
                "visual_passed": result.visual_review.passed,
                "failed_asset_reviews": sum(
                    not item.quality.passed
                    or not item.visual_review.reviewed
                    or not item.visual_review.passed
                    for item in result.asset_reviews
                ),
                "missing_requirement_count": len(result.visual_review.missing_requirements),
                "violation_count": len(result.visual_review.violations),
                "review_failure_code": safe_review_failure_code(
                    result.visual_review.unavailable_reason
                ),
            }
            raise

    def route_after_creative(self, state: CreativeWorkflowState) -> str:
        if state["context"].category == CREATIVE_PRODUCTION_CATEGORY:
            return "image"
        return "validation"

    def route_after_image(self, state: CreativeWorkflowState) -> str:
        production = CreativeProductionInput.model_validate(state["context"].input)
        return "validation" if production.skip_presentation else "presentation"

    def route_after_validation(self, state: CreativeWorkflowState) -> str:
        if state["context"].category != CREATIVE_PRODUCTION_CATEGORY:
            return "end"
        report = DesignValidationReport.model_validate(
            state["context"].intermediate_results.get(VALIDATION_AGENT)
        )
        return "end" if report.passed else "blocked"

    def build(self) -> StateGraph[CreativeWorkflowState]:
        graph = StateGraph(CreativeWorkflowState)
        graph.add_node("intent", self.intent_node)
        graph.add_node("creative", self.creative_node)
        graph.add_node("image", self.image_node)
        graph.add_node("presentation", self.presentation_node)
        graph.add_node("validation", self.validation_node)
        graph.add_node("blocked_delivery", self.blocked_delivery_node)
        graph.add_edge(START, "intent")
        graph.add_edge("intent", "creative")
        graph.add_conditional_edges(
            "creative",
            self.route_after_creative,
            {"image": "image", "validation": "validation"},
        )
        graph.add_conditional_edges(
            "image",
            self.route_after_image,
            {"presentation": "presentation", "validation": "validation"},
        )
        graph.add_edge("presentation", "validation")
        graph.add_conditional_edges(
            "validation",
            self.route_after_validation,
            {"end": END, "blocked": "blocked_delivery"},
        )
        return graph
