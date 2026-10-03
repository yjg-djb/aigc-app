import asyncio
from time import monotonic
from typing import Any
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, uuid5

import httpx

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class AppImageProviderError(RuntimeError):
    pass


class AppImageProvider(ModelProvider):
    """Adapter for the IDO APP governed, asynchronous image-generation API."""

    def __init__(
        self,
        *,
        base_url: str,
        api_token: str | None = None,
        provider_id: str = "ido-app-image",
        default_model: str = "app-managed",
        poll_interval_seconds: float = 0.8,
        poll_timeout_seconds: float = 180,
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
        self._poll_interval_seconds = poll_interval_seconds
        self._poll_timeout_seconds = poll_timeout_seconds
        self._transport = transport

    @property
    def provider_id(self) -> str:
        return self._provider_id

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    def _headers(self, idempotency_key: str | None = None) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self._api_token:
            headers["Authorization"] = f"Bearer {self._api_token}"
        elif self._local_development_api:
            headers["X-Zdy-Presentation-Demo"] = "1"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        return headers

    def _payload(self, request: ModelRequest, idempotency_key: str) -> dict[str, Any]:
        references = request.parameters.get("reference_images", [])
        reference_urls = (
            [str(value) for value in references] if isinstance(references, list) else []
        )
        payload: dict[str, Any] = {
            "title": request.metadata.get("title", "IDO Creative Asset"),
            "productType": request.metadata.get("product_type", "creative product"),
            "prompt": request.prompt,
            "idempotency_key": idempotency_key,
        }
        if reference_urls:
            payload["referenceImage"] = reference_urls[0]
            payload["productImageUrls"] = reference_urls
        return payload

    def _error_message(self, payload: object, status_code: int) -> str:
        if isinstance(payload, dict):
            for key in ("errorMessage", "message", "detail", "error"):
                value = payload.get(key)
                if isinstance(value, str) and value.strip():
                    return value
        return f"IDO APP image API failed with HTTP {status_code}"

    def _mime_type(self, image_url: str) -> str:
        if image_url.startswith("data:"):
            mime_type = image_url[5:].partition(";")[0]
            if mime_type in {"image/jpeg", "image/png", "image/webp"}:
                return mime_type
        return "image/png"

    async def generate(self, request: ModelRequest) -> ModelResponse:
        seed = ":".join(
            (
                request.metadata.get("task_id", request.prompt),
                request.metadata.get("asset_kind", "design"),
                request.metadata.get("generation_variant", "initial"),
            )
        )
        asset_index = request.metadata.get("asset_index", "0")
        if asset_index not in {"0", "1", "2", "3"}:
            raise AppImageProviderError("invalid image asset index")
        # Keep the existing first-output identity, but separate repairs of other
        # outputs within the same task/variant.
        if asset_index != "0":
            seed += ":asset-" + asset_index
        idempotency_key = str(uuid5(NAMESPACE_URL, seed))
        endpoint = "/api/ai/scenes" if request.metadata.get("asset_kind") else "/api/ai/generations"
        deadline = monotonic() + self._poll_timeout_seconds
        timeout = httpx.Timeout(min(30.0, self._poll_timeout_seconds))
        try:
            async with httpx.AsyncClient(
                base_url=self._base_url,
                timeout=timeout,
                transport=self._transport,
            ) as client:
                submitted = await client.post(
                    endpoint,
                    json=self._payload(request, idempotency_key),
                    headers=self._headers(idempotency_key),
                )
                submitted_payload = submitted.json()
                if not submitted.is_success:
                    raise AppImageProviderError(
                        self._error_message(submitted_payload, submitted.status_code)
                    )
                if not isinstance(submitted_payload, dict):
                    raise AppImageProviderError("IDO APP returned an invalid task response")
                generation_id = str(submitted_payload.get("generationId", ""))
                if not generation_id:
                    raise AppImageProviderError("IDO APP returned no generationId")

                current: dict[str, Any] = submitted_payload
                while str(current.get("status")) not in {"completed", "failed", "cancelled"}:
                    if monotonic() >= deadline:
                        raise AppImageProviderError("IDO APP image generation timed out")
                    if self._poll_interval_seconds:
                        await asyncio.sleep(self._poll_interval_seconds)
                    response = await client.get(
                        f"/api/ai/generations/{generation_id}",
                        headers=self._headers(),
                    )
                    payload = response.json()
                    if not response.is_success:
                        raise AppImageProviderError(
                            self._error_message(payload, response.status_code)
                        )
                    if not isinstance(payload, dict):
                        raise AppImageProviderError("IDO APP returned an invalid task status")
                    current = payload

                if current.get("status") != "completed":
                    raise AppImageProviderError(
                        str(current.get("errorMessage") or "IDO APP image generation failed")
                    )
                image_url = str(current.get("imageUrl", ""))
                if not image_url:
                    raise AppImageProviderError("IDO APP completed without an image URL")
                model = str(current.get("model") or request.model or self._default_model)
                return ModelResponse(
                    provider=self.provider_id,
                    model=model,
                    capability=ModelCapability.IMAGE,
                    output={
                        "images": [{"url": image_url, "mime_type": self._mime_type(image_url)}]
                    },
                    raw_id=generation_id,
                )
        except httpx.HTTPError as exc:
            raise AppImageProviderError("IDO APP image API is unavailable") from exc
        except ValueError as exc:
            raise AppImageProviderError("IDO APP returned invalid JSON") from exc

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
                    and payload["configured"].get("image")
                )
                detail = (
                    f"provider={payload.get('imageProvider')}; model={payload.get('imageModel')}"
                    if isinstance(payload, dict)
                    else None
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
