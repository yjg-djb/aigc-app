from collections.abc import Mapping

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class ModelGatewayError(RuntimeError):
    """Base error for gateway routing and provider failures."""


class ProviderNotFoundError(ModelGatewayError):
    pass


class CapabilityNotSupportedError(ModelGatewayError):
    pass


class ModelGateway:
    """The only model invocation boundary available to agents and workflows."""

    def __init__(
        self,
        providers: Mapping[str, ModelProvider] | None = None,
        routes: Mapping[ModelCapability, str] | None = None,
    ) -> None:
        self._providers = dict(providers or {})
        self._routes = dict(routes or {})

    def register(self, provider: ModelProvider, *, replace: bool = False) -> None:
        if provider.provider_id in self._providers and not replace:
            raise ModelGatewayError(f"Provider '{provider.provider_id}' is already registered")
        self._providers[provider.provider_id] = provider

    def route(self, capability: ModelCapability, provider_id: str) -> None:
        provider = self._require_provider(provider_id)
        if capability not in provider.capabilities:
            raise CapabilityNotSupportedError(
                f"Provider '{provider_id}' does not support '{capability.value}'"
            )
        self._routes[capability] = provider_id

    async def generate(self, request: ModelRequest) -> ModelResponse:
        provider_id = request.provider or self._routes.get(request.capability)
        if not provider_id:
            raise ProviderNotFoundError(
                f"No provider route configured for '{request.capability.value}'"
            )

        provider = self._require_provider(provider_id)
        if request.capability not in provider.capabilities:
            raise CapabilityNotSupportedError(
                f"Provider '{provider_id}' does not support '{request.capability.value}'"
            )
        return await provider.generate(request)

    async def health(self) -> list[ProviderHealth]:
        results: list[ProviderHealth] = []
        for provider in self._providers.values():
            try:
                results.append(await provider.health())
            except Exception as exc:
                results.append(
                    ProviderHealth(
                        provider=provider.provider_id,
                        status="error",
                        detail=type(exc).__name__,
                    )
                )
        return results

    def _require_provider(self, provider_id: str) -> ModelProvider:
        try:
            return self._providers[provider_id]
        except KeyError as exc:
            raise ProviderNotFoundError(f"Provider '{provider_id}' is not registered") from exc
