from typing import Any

import httpx
from pydantic import TypeAdapter

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class ImageProviderError(RuntimeError):
    pass


class HttpImageProvider(ModelProvider):
    """Generic JSON adapter for hosted Flux, SDXL and compatible image endpoints."""

    def __init__(
        self,
        *,
        provider_id: str,
        endpoint: str,
        api_key: str,
        default_model: str,
        timeout_seconds: float = 120,
    ) -> None:
        self._provider_id = provider_id
        self._endpoint = endpoint
        self._api_key = api_key
        self._default_model = default_model
        self._timeout_seconds = timeout_seconds

    @property
    def provider_id(self) -> str:
        return self._provider_id

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        payload: dict[str, Any] = {
            "model": request.model or self._default_model,
            "prompt": request.prompt,
            **request.parameters,
        }
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=self._timeout_seconds) as client:
                response = await client.post(self._endpoint, json=payload, headers=headers)
                response.raise_for_status()
        except httpx.HTTPError as exc:
            raise ImageProviderError(f"Image provider '{self.provider_id}' request failed") from exc

        output_adapter: TypeAdapter[dict[str, Any] | list[Any]] = TypeAdapter(
            dict[str, Any] | list[Any]
        )
        output = output_adapter.validate_python(response.json())
        return ModelResponse(
            provider=self.provider_id,
            model=request.model or self._default_model,
            capability=ModelCapability.IMAGE,
            output=output,
            raw_id=response.headers.get("x-request-id"),
        )

    async def health(self) -> ProviderHealth:
        return ProviderHealth(
            provider=self.provider_id,
            status="configured",
            detail=f"endpoint={self._endpoint}",
        )
