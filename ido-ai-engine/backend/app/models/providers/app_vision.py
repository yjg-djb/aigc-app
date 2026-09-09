from typing import Any
from urllib.parse import urlsplit

import httpx

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class AppVisionProviderError(RuntimeError):
    pass


class AppVisionProvider(ModelProvider):
    """Governed adapter for the IDO APP multimodal design-review endpoint."""

    def __init__(
        self,
        *,
        base_url: str,
        api_token: str | None = None,
        provider_id: str = "ido-app-vision",
        default_model: str = "app-managed",
        timeout_seconds: float = 90,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._local_development_api = urlsplit(self._base_url).hostname in {
            "127.0.0.1",
            "localhost",
        }
        self._api_token = api_token
        self._provider_id = provider_id
        self._default_model = default_model
        self._timeout_seconds = timeout_seconds
        self._transport = transport

    @property
    def provider_id(self) -> str:
        return self._provider_id

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self._api_token:
            headers["Authorization"] = f"Bearer {self._api_token}"
        elif self._local_development_api:
            headers["X-Zdy-Presentation-Demo"] = "1"
        return headers

    def _error_message(self, payload: object, status_code: int) -> str:
        if isinstance(payload, dict):
            for key in ("errorMessage", "message", "detail", "error"):
                value = payload.get(key)
                if isinstance(value, str) and value.strip():
                    return value
        return f"IDO APP visual review API failed with HTTP {status_code}"

    async def generate(self, request: ModelRequest) -> ModelResponse:
        image_url = request.parameters.get("image_url")
        requirements = request.parameters.get("requirements", {})
        if not isinstance(image_url, str) or not image_url.strip():
            raise AppVisionProviderError("Visual review requires an image_url")
        review_input: dict[str, Any] = {
            "image_url": image_url,
            "review_prompt": request.prompt,
        }
        if isinstance(requirements, dict):
            review_input.update(requirements)
        review_input["review_prompt"] = request.prompt
        reference_image_url = review_input.get("reference_image_url")
        if isinstance(reference_image_url, str) and reference_image_url.strip():
            review_input["reference_image_url"] = reference_image_url
        try:
            async with httpx.AsyncClient(
                base_url=self._base_url,
                timeout=self._timeout_seconds,
                transport=self._transport,
            ) as client:
                response = await client.post(
                    "/api/ai/review",
                    json=review_input,
                    headers=self._headers(),
                )
                payload = response.json()
                if not response.is_success:
                    raise AppVisionProviderError(self._error_message(payload, response.status_code))
                if not isinstance(payload, dict):
                    raise AppVisionProviderError("IDO APP returned an invalid review response")
                return ModelResponse(
                    provider=self.provider_id,
                    model=str(payload.get("model") or request.model or self._default_model),
                    capability=ModelCapability.VISION,
                    output=payload,
                )
        except httpx.HTTPError as exc:
            raise AppVisionProviderError("IDO APP visual review API is unavailable") from exc
        except ValueError as exc:
            raise AppVisionProviderError("IDO APP returned invalid review JSON") from exc

    async def health(self) -> ProviderHealth:
        try:
            async with httpx.AsyncClient(
                base_url=self._base_url,
                timeout=5,
                transport=self._transport,
            ) as client:
                response = await client.get("/api/health")
                payload = response.json()
                configured = bool(
                    isinstance(payload, dict)
                    and isinstance(payload.get("configured"), dict)
                    and payload["configured"].get("language")
                )
                detail = (
                    f"model={payload.get('languageModel')}" if isinstance(payload, dict) else None
                )
                return ProviderHealth(
                    provider=self.provider_id,
                    status="configured" if response.is_success and configured else "unconfigured",
                    detail=detail,
                )
        except (httpx.HTTPError, ValueError):
            return ProviderHealth(
                provider=self.provider_id,
                status="unavailable",
                detail=f"base_url={self._base_url}",
            )
