import pytest

from app.models.gateway import ModelGateway, ProviderNotFoundError
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse


class FakeTextProvider(ModelProvider):
    @property
    def provider_id(self) -> str:
        return "fake"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.TEXT})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model=request.model or "fake-text-1",
            capability=request.capability,
            output=f"generated: {request.prompt}",
        )


@pytest.mark.asyncio
async def test_gateway_routes_through_registered_provider() -> None:
    gateway = ModelGateway(
        providers={"fake": FakeTextProvider()},
        routes={ModelCapability.TEXT: "fake"},
    )

    response = await gateway.generate(
        ModelRequest(capability=ModelCapability.TEXT, prompt="make a concept")
    )

    assert response.provider == "fake"
    assert response.output == "generated: make a concept"


@pytest.mark.asyncio
async def test_gateway_rejects_missing_route() -> None:
    gateway = ModelGateway()

    with pytest.raises(ProviderNotFoundError):
        await gateway.generate(
            ModelRequest(capability=ModelCapability.IMAGE, prompt="make an image")
        )
