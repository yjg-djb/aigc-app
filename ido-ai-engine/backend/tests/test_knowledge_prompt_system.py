from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.image import ImageAgent
from app.knowledge.service import EmbeddingService, KnowledgeService
from app.knowledge.store import InMemoryKnowledgeStore
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.providers.hash_embedding import HashEmbeddingProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.prompts.manager import PromptManager
from app.prompts.store import InMemoryPromptStore
from app.schemas.knowledge import CreateKnowledgeRequest, KnowledgeSearchRequest
from app.schemas.prompts import (
    CreatePromptRequest,
    CreatePromptVersionRequest,
    RenderPromptRequest,
)


class CapturingImageProvider(ModelProvider):
    def __init__(self) -> None:
        self.last_prompt = ""

    @property
    def provider_id(self) -> str:
        return "capturing-image"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.last_prompt = request.prompt
        return ModelResponse(
            provider=self.provider_id,
            model="flux-knowledge-test",
            capability=request.capability,
            output={"images": [{"url": "https://assets.example/knowledge.png"}]},
        )


def build_phase5_services() -> tuple[ModelGateway, KnowledgeService, PromptManager]:
    gateway = ModelGateway()
    embedding = HashEmbeddingProvider(64)
    gateway.register(embedding)
    gateway.route(ModelCapability.EMBEDDING, embedding.provider_id)
    knowledge = KnowledgeService(InMemoryKnowledgeStore(), EmbeddingService(gateway))
    prompts = PromptManager(InMemoryPromptStore(), knowledge)
    return gateway, knowledge, prompts


@pytest.mark.asyncio
async def test_knowledge_retrieval_and_prompt_versioning() -> None:
    _, knowledge, prompts = build_phase5_services()
    await knowledge.create(
        CreateKnowledgeRequest(
            category="material",
            title="Recycled gold",
            content="Recycled gold supports a premium ring with lower virgin material demand.",
            tags=["gold", "ring", "sustainable"],
        )
    )
    await knowledge.create(
        CreateKnowledgeRequest(
            category="brand_visual",
            title="Studio background",
            content="Use a neutral white studio background for catalog imagery.",
            tags=["catalog"],
        )
    )

    search = await knowledge.search(KnowledgeSearchRequest(query="gold ring material", limit=1))
    assert search.hits[0].item.title == "Recycled gold"

    definition = await prompts.create(
        CreatePromptRequest(
            key="image.design",
            name="Design image prompt",
            template="Create {product_type}.\n{knowledge_context}",
            variables=["product_type"],
        )
    )
    updated = await prompts.add_version(
        definition.prompt_id,
        CreatePromptVersionRequest(
            template="Commercial {product_type}.\n{knowledge_context}",
            variables=["product_type"],
            change_note="Commercial framing",
        ),
    )
    assert updated.versions[-1].status == "draft"
    activated = await prompts.activate(definition.prompt_id, 2)
    assert activated.active_version == 2

    rendered = await prompts.render(
        definition.prompt_id,
        RenderPromptRequest(
            variables={"product_type": "ring"},
            knowledge_query="gold ring material",
        ),
    )
    assert rendered.version == 2
    assert "Recycled gold" in rendered.content


@pytest.mark.asyncio
async def test_knowledge_search_keeps_project_records_isolated() -> None:
    _, knowledge, _ = build_phase5_services()
    project_a = uuid4()
    project_b = uuid4()
    for project_id, title in (
        (None, "Global guidance"),
        (project_a, "Project A private guidance"),
        (project_b, "Project B private guidance"),
    ):
        await knowledge.create(
            CreateKnowledgeRequest(
                project_id=project_id,
                category="design_rule",
                title=title,
                content="shared searchable guidance",
            )
        )

    global_results = await knowledge.search(
        KnowledgeSearchRequest(query="shared searchable guidance", limit=10)
    )
    project_a_results = await knowledge.search(
        KnowledgeSearchRequest(query="shared searchable guidance", project_id=project_a, limit=10)
    )

    assert {hit.item.title for hit in global_results.hits} == {"Global guidance"}
    assert {hit.item.title for hit in project_a_results.hits} == {
        "Global guidance",
        "Project A private guidance",
    }


@pytest.mark.asyncio
async def test_image_agent_can_render_versioned_prompt_with_knowledge() -> None:
    gateway, knowledge, prompts = build_phase5_services()
    image_provider = CapturingImageProvider()
    gateway.register(image_provider)
    gateway.route(ModelCapability.IMAGE, image_provider.provider_id)
    await knowledge.create(
        CreateKnowledgeRequest(
            category="design_rule",
            title="Focal point rule",
            content="Keep one dominant focal point and preserve generous negative space.",
            tags=["minimal", "composition"],
        )
    )
    definition = await prompts.create(
        CreatePromptRequest(
            key="image.knowledge-aware",
            name="Knowledge-aware image",
            template="{product_type}, {style_keywords}. {knowledge_context}",
            variables=["product_type", "style_keywords"],
        )
    )
    agent = ImageAgent(gateway, prompts)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image_generation",
        input={
            "design_brief": {
                "title": "Minimal object",
                "user_request": "minimal composition focal point",
                "product_type": "ring",
                "style_keywords": ["minimal"],
            },
            "prompt_id": str(definition.prompt_id),
        },
    )

    await agent.execute(context)

    assert "ring, minimal" in image_provider.last_prompt
    assert "Focal point rule" in image_provider.last_prompt
