from collections.abc import Mapping
from typing import Literal

from pydantic import JsonValue

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class ModelGatewayError(RuntimeError):
    """Base error for gateway routing and provider failures."""


class ModelInvocationError(ModelGatewayError):
    """Safe diagnostics: never persist vendor prose, credentials or request bodies."""

    def __init__(
        self,
        message: str,
        *,
        code: Literal[
            "MODEL_PROVIDER_FAILED",
            "MODEL_TIMEOUT",
            "MODEL_TRANSPORT_FAILED",
            "MODEL_HTTP_FAILED",
            "MODEL_RESPONSE_INVALID",
            "MODEL_RESPONSE_TRUNCATED",
            "MODEL_RESPONSE_JSON_INVALID",
            "MODEL_REVIEW_SCHEMA_INVALID",
            "IMAGE_DOWNLOAD_TIMEOUT",
            "IMAGE_DOWNLOAD_FAILED",
            "IMAGE_CONTENT_INVALID",
            "IMAGE_REFINEMENT_SOURCE_UNAVAILABLE",
            "IMAGE_REFINEMENT_REFERENCE_LIMIT",
        ] = "MODEL_PROVIDER_FAILED",
        http_status: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.http_status = http_status if http_status and 100 <= http_status <= 599 else None


def safe_review_failure_code(value: str | None) -> str | None:
    return (
        value
        if value
        in {
            "MODEL_PROVIDER_FAILED",
            "MODEL_TIMEOUT",
            "MODEL_TRANSPORT_FAILED",
            "MODEL_HTTP_FAILED",
            "MODEL_RESPONSE_INVALID",
            "MODEL_RESPONSE_TRUNCATED",
            "MODEL_RESPONSE_JSON_INVALID",
            "MODEL_REVIEW_SCHEMA_INVALID",
            "IMAGE_DOWNLOAD_TIMEOUT",
            "IMAGE_DOWNLOAD_FAILED",
            "IMAGE_CONTENT_INVALID",
            "IMAGE_REFINEMENT_SOURCE_UNAVAILABLE",
            "IMAGE_REFINEMENT_REFERENCE_LIMIT",
        }
        else None
    )


def model_failure_details(error: BaseException) -> dict[str, JsonValue]:
    """Unwrap the Agent lifecycle error, without serializing the exception itself."""
    current: BaseException | None = error
    for _ in range(4):
        if isinstance(current, ModelInvocationError):
            result: dict[str, JsonValue] = {"failure_code": current.code}
            if current.http_status is not None:
                result["http_status"] = current.http_status
            return result
        if current is None:
            break
        current = current.__cause__
    return {}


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

    def supports_vehicle_transfer(self) -> bool:
        """Both routed adapters must support the versioned contract before generation."""
        for capability in (ModelCapability.IMAGE, ModelCapability.VISION):
            provider_id = self._routes.get(capability)
            if not provider_id:
                return False
            provider = self._require_provider(provider_id)
            if capability not in provider.capabilities or not provider.supports_vehicle_transfer:
                return False
        return True

    def supports_wearable_display(self) -> bool:
        """Both routed providers must support the complete wearable contract."""
        for capability in (ModelCapability.IMAGE, ModelCapability.VISION):
            provider_id = self._routes.get(capability)
            if not provider_id:
                return False
            provider = self._require_provider(provider_id)
            if capability not in provider.capabilities or not provider.supports_wearable_display:
                return False
        return True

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
        # Lazy import avoids the existing schema/agent barrel import cycle.
        from app.models.stage_progress import measure_model_stage

        async with measure_model_stage(request):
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
