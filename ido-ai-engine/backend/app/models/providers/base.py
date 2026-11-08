from abc import ABC, abstractmethod

from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class ModelProvider(ABC):
    """Adapter contract implemented once per external model supplier."""

    @property
    @abstractmethod
    def provider_id(self) -> str:
        """Stable provider identifier used by routing configuration."""

    @property
    @abstractmethod
    def capabilities(self) -> frozenset[ModelCapability]:
        """Capabilities this adapter can execute."""

    @property
    def supports_vehicle_transfer(self) -> bool:
        """Explicit opt-in to both-image vehicle transfer generation/review."""
        return False

    @property
    def supports_wearable_display(self) -> bool:
        """Explicit opt-in to complete multi-item generation and review."""
        return False

    @abstractmethod
    async def generate(self, request: ModelRequest) -> ModelResponse:
        """Translate a gateway request into one provider API call."""

    async def health(self) -> ProviderHealth:
        return ProviderHealth(provider=self.provider_id, status="unknown")
