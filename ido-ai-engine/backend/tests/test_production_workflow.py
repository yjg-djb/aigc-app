from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.image import IMAGE_AGENT_NAME, ImageAgent
from app.agents.intent import IntentRoutingAgent
from app.agents.manager import AgentManager
from app.agents.presentation import PRESENTATION_AGENT_NAME, PresentationAgent
from app.agents.runtime.framework_agent import FrameworkAgent
from app.agents.validation import DesignValidationAgent
from app.main import app
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.tasks import CreateTaskRequest
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import InMemoryTaskStore
from app.workflows.creative_workflow import (
    CREATIVE_AGENT,
    CREATIVE_PRODUCTION_CATEGORY,
    INTENT_AGENT,
    VALIDATION_AGENT,
)
from app.workflows.engine import WorkflowEngine
from tests.test_presentation_capture import reference_capture


class ProductionImageProvider(ModelProvider):
    def __init__(self) -> None:
        self.calls: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "production-image"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        kind = request.metadata.get("asset_kind", "design")
        return ModelResponse(
            provider=self.provider_id,
            model="production-test",
            capability=request.capability,
            output={
                "images": [
                    {
                        "url": (
                            f"https://assets.example/{request.parameters.get('width', 1024)}"
                            f"x{request.parameters.get('height', 1024)}/{kind}.png"
                        ),
                        "width": request.parameters.get("width", 1024),
                        "height": request.parameters.get("height", 1024),
                    }
                ]
            },
        )


class ProductionVisionProvider(ModelProvider):
    def __init__(self, *, passed: bool = True, score: float = 0.96) -> None:
        self.passed = passed
        self.score = score

    @property
    def provider_id(self) -> str:
        return "production-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": self.passed,
                "score": self.score,
                "core_intent_preserved": self.passed,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.95,
                "hard_constraints_satisfied": self.passed,
                "concept_translation_valid": self.passed,
                "literal_resemblance_score": 0 if self.passed else 0.8,
                "manufacturing_plausible": True,
                "user_intent_score": self.score,
                "category_fit_score": 0.95,
                "presentation_intent_satisfied": self.passed,
                "scene_compliance_score": self.score,
                "product_fidelity_score": self.score,
                "missing_requirements": [] if self.passed else ["core motif"],
                "violations": [],
                "strengths": ["core design is visible"],
                "recommendations": [],
                "rationale": "candidate satisfies the design spec",
                "unavailable_reason": None,
            },
        )


def build_production_engine() -> tuple[WorkflowEngine, ProductionImageProvider]:
    provider = ProductionImageProvider()
    vision = ProductionVisionProvider()
    gateway = ModelGateway()
    gateway.register(provider)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, provider.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=reference_capture()))
    manager.register(PresentationAgent(gateway))
    manager.register(DesignValidationAgent(gateway))
    return WorkflowEngine(manager), provider


def build_unconfigured_production_engine() -> WorkflowEngine:
    gateway = ModelGateway()
    manager = AgentManager()
    manager.register(FrameworkAgent(INTENT_AGENT, "intent", gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=reference_capture()))
    manager.register(PresentationAgent(gateway))
    manager.register(FrameworkAgent(VALIDATION_AGENT, "validation", gateway))
    return WorkflowEngine(manager)


def build_rejected_production_engine() -> WorkflowEngine:
    image = ProductionImageProvider()
    vision = ProductionVisionProvider(passed=False, score=0.6)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=reference_capture()))
    manager.register(PresentationAgent(gateway))
    manager.register(DesignValidationAgent(gateway))
    return WorkflowEngine(manager)


def build_source_rejected_engine() -> tuple[WorkflowEngine, ProductionImageProvider]:
    image = ProductionImageProvider()
    vision = ProductionVisionProvider(passed=False, score=0.6)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=reference_capture()))
    manager.register(PresentationAgent(gateway))
    manager.register(DesignValidationAgent(gateway))
    return WorkflowEngine(manager), image


def production_input() -> dict[str, object]:
    return {
        "creative": {
            "text": "未来感蓝色智能首饰，面向城市通勤人群",
            "preferences": {"materials": ["titanium"]},
        },
        "image": {"width": 768, "height": 768},
        "presentation": {
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
                "headline": "Future in motion",
            }
        },
    }


@pytest.mark.asyncio
async def test_production_workflow_runs_three_business_agents_in_sequence() -> None:
    engine, provider = build_production_engine()
    task_id = uuid4()
    context = AgentContext(
        task_id=task_id,
        project_id=uuid4(),
        user_id=uuid4(),
        category=CREATIVE_PRODUCTION_CATEGORY,
        input=production_input(),
    )

    result = await engine.run(context, str(task_id))

    assert [entry.node for entry in result.trace] == [
        "intent",
        "creative",
        "image",
        "presentation",
        "validation",
    ]
    assert CREATIVE_AGENT in result.context.intermediate_results
    assert IMAGE_AGENT_NAME in result.context.intermediate_results
    assert PRESENTATION_AGENT_NAME in result.context.intermediate_results
    assert len(provider.calls) == 2
    assert result.context.input == production_input()


def test_production_api_submits_typed_end_to_end_task() -> None:
    engine, _ = build_production_engine()
    orchestrator = TaskOrchestrator(engine, InMemoryTaskStore())
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        **production_input(),
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/production/tasks", json=payload)
            current = client.get(f"/api/v1/tasks/{created.json()['task_id']}")
            trace = client.get(f"/api/v1/tasks/{created.json()['task_id']}/trace")
    finally:
        app.dependency_overrides.clear()

    assert created.status_code == 202
    assert current.json()["status"] == "completed"
    assert [event["node"] for event in trace.json()["events"] if event["node"]] == [
        "intent",
        "creative",
        "image",
        "presentation",
        "validation",
    ]
    progress_messages = [
        event["data"].get("message")
        for event in trace.json()["events"]
        if event["event_type"] == "node_started"
    ]
    assert progress_messages == [
        "正在理解你的创意",
        "正在形成设计方向",
        "正在绘制候选方案",
        "正在制作商品展示",
        "正在检查设计质量",
    ]


def test_revision_api_inherits_previous_design_and_changes_only_requested_aspects() -> None:
    engine, provider = build_production_engine()
    orchestrator = TaskOrchestrator(engine, InMemoryTaskStore())
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    user_id = uuid4()
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(user_id),
        "creative": {
            "text": "帮我生成有老虎刺绣的滑雪服",
            "preferences": {"colors": ["哑光黑", "暗金"]},
        },
        "image": {"width": 768, "height": 768},
        "presentation": {
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
            }
        },
    }

    try:
        with TestClient(app) as client:
            initial = client.post("/api/v1/production/tasks", json=payload)
            assert initial.status_code == 202, initial.json()
            source_task_id = initial.json()["task_id"]
            revised = client.post(
                f"/api/v1/production/tasks/{source_task_id}/revisions",
                json={"instruction": "图案小一点，放到后背，保留版型，只改图案"},
            )
            current = client.get(f"/api/v1/tasks/{revised.json()['task_id']}")
    finally:
        app.dependency_overrides.clear()

    assert revised.status_code == 202
    assert current.json()["status"] == "completed"
    assert PRESENTATION_AGENT_NAME not in current.json()["result"]
    creative = current.json()["result"][CREATIVE_AGENT]
    patch = creative["revision_patch"]
    assert creative["interaction_policy"]["strategy"] == "result_collaboration"
    assert creative["interaction_policy"]["question_budget"] == 0
    assert patch["changed_aspects"] == ["图案尺寸", "图案位置", "图案语言"]
    assert "版型与功能结构" in patch["preserved_aspects"]
    assert creative["direction"]["placements"] == ["后背中央上部"]
    assert creative["directions"] == [creative["direction"]]
    assert creative["design_spec"]["current_revision"] == (
        "图案小一点，放到后背，保留版型，只改图案"
    )
    assert "CURRENT REVISION ONLY" in current.json()["result"][IMAGE_AGENT_NAME]["prompt"]["prompt"]
    assert (
        "remove it from the front" in current.json()["result"][IMAGE_AGENT_NAME]["prompt"]["prompt"]
    )
    revision_image_call = provider.calls[-1]
    assert revision_image_call.parameters["reference_images"] == [
        "https://assets.example/768x768/design.png"
    ]


def test_revision_api_rejects_unknown_source_task() -> None:
    engine, _ = build_production_engine()
    orchestrator = TaskOrchestrator(engine, InMemoryTaskStore())
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    try:
        with TestClient(app) as client:
            response = client.post(
                f"/api/v1/production/tasks/{uuid4()}/revisions",
                json={"instruction": "更简洁一点"},
            )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_failed_production_task_exposes_root_error_and_partial_trace() -> None:
    orchestrator = TaskOrchestrator(build_unconfigured_production_engine(), InMemoryTaskStore())
    submitted = await orchestrator.submit(
        CreateTaskRequest(
            project_id=uuid4(),
            user_id=uuid4(),
            category=CREATIVE_PRODUCTION_CATEGORY,
            input=production_input(),
        )
    )

    failed = await orchestrator.execute(submitted.task_id)
    trace = await orchestrator.trace(submitted.task_id)

    assert failed.status == "failed"
    assert failed.error == "ProviderNotFoundError"
    assert failed.result is not None
    assert CREATIVE_AGENT in failed.result
    assert [event.node for event in trace.events if event.node] == ["intent", "creative"]


@pytest.mark.asyncio
async def test_failed_visual_gate_blocks_before_validation_and_delivery() -> None:
    orchestrator = TaskOrchestrator(build_rejected_production_engine(), InMemoryTaskStore())
    submitted = await orchestrator.submit(
        CreateTaskRequest(
            project_id=uuid4(),
            user_id=uuid4(),
            category=CREATIVE_PRODUCTION_CATEGORY,
            input={**production_input(), "skip_presentation": True},
        )
    )

    failed = await orchestrator.execute(submitted.task_id)

    assert failed.status == "failed"
    assert failed.error == "ProductionWorkflowError"
    assert failed.result is not None
    assert VALIDATION_AGENT not in failed.result
    assert PRESENTATION_AGENT_NAME not in failed.result


@pytest.mark.asyncio
async def test_failed_source_visual_review_blocks_presentation_generation() -> None:
    engine, image_provider = build_source_rejected_engine()
    orchestrator = TaskOrchestrator(engine, InMemoryTaskStore())
    submitted = await orchestrator.submit(
        CreateTaskRequest(
            project_id=uuid4(),
            user_id=uuid4(),
            category=CREATIVE_PRODUCTION_CATEGORY,
            input=production_input(),
        )
    )

    failed = await orchestrator.execute(submitted.task_id)

    assert failed.status == "failed"
    assert failed.error == "ProductionWorkflowError"
    assert failed.result is not None
    assert PRESENTATION_AGENT_NAME not in failed.result
    assert len(image_provider.calls) == 2
