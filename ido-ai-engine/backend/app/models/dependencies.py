from functools import lru_cache

import httpx

from app.config.settings import Settings, get_settings
from app.models.gateway import ModelGateway
from app.models.invocations import PostgresModelJournal
from app.models.providers.app_image import AppImageProvider
from app.models.providers.app_vision import AppVisionProvider
from app.models.providers.ark import ArkModelProvider
from app.models.providers.hash_embedding import HashEmbeddingProvider
from app.models.providers.http_image import HttpImageProvider
from app.models.types import ModelCapability


def build_model_gateway(
    settings: Settings,
    *,
    model_journal: PostgresModelJournal | None = None,
    model_transport: httpx.AsyncBaseTransport | None = None,
) -> ModelGateway:
    gateway = ModelGateway()
    embedding_provider = HashEmbeddingProvider(settings.embedding_dimensions)
    gateway.register(embedding_provider)
    gateway.route(ModelCapability.EMBEDDING, embedding_provider.provider_id)
    if settings.direct_ark_enabled:
        if (
            settings.app_image_api_url
            or settings.image_model_api_url
            or settings.task_store_backend != "postgres"
            or settings.task_service_token is None
            or len(settings.task_service_token.get_secret_value()) < 32
            or not settings.image_capture_enabled
            or not settings.image_capture_allowed_origins
            or not settings.visual_review_required
            or not settings.presentation_review_required
            or not settings.direct_ark_api_key
            or not settings.direct_ark_image_model
            or not settings.direct_ark_vision_model
            or not settings.direct_ark_allowance_id
        ):
            raise ValueError(
                "direct Ark requires exclusive routes, durable tasks, capture and review"
            )
        if model_journal is None:
            from app.database.session import SessionFactory

            model_journal = PostgresModelJournal(
                SessionFactory, settings.direct_ark_allowance_id,
                operations_checksum=settings.ai_operations_schema_sha256 if settings.ai_operations_enabled else None,
                isolated=bool(settings.ai_isolated_database_role),
            )
        if settings.ai_operations_enabled and not settings.ai_operations_schema_sha256:
            raise ValueError("continuous AI operations requires an explicit schema checksum")
        if model_journal.operations_checksum != (settings.ai_operations_schema_sha256 if settings.ai_operations_enabled else None):
            raise ValueError("direct Ark journal accounting mode differs from configuration")
        if model_journal.allowance_id != settings.direct_ark_allowance_id:
            raise ValueError("direct Ark journal scope differs from configuration")
        provider = ArkModelProvider(
            api_key=settings.direct_ark_api_key.get_secret_value(),
            image_model=settings.direct_ark_image_model,
            vision_model=settings.direct_ark_vision_model,
            journal=model_journal,
            reference_origins=settings.direct_ark_reference_origins,
            image_origins=settings.image_capture_allowed_origins,
            vision_max_output_tokens=settings.direct_ark_vision_max_output_tokens,
            policy_version=settings.direct_ark_policy_version,
            timeout_seconds=settings.model_request_timeout_seconds,
            image_timeout_seconds=settings.model_image_request_timeout_seconds,
            transport=model_transport,
        )
        gateway.register(provider)
        gateway.route(ModelCapability.IMAGE, provider.provider_id)
        gateway.route(ModelCapability.VISION, provider.provider_id)
        return gateway
    if settings.app_image_api_url:
        app_image_api_token = (
            settings.app_image_api_token.get_secret_value()
            if settings.app_image_api_token
            else None
        )
        app_image_provider = AppImageProvider(
            base_url=settings.app_image_api_url,
            api_token=app_image_api_token,
            provider_id=settings.app_image_provider_id,
            default_model=settings.app_image_default_model,
            poll_interval_seconds=settings.app_image_poll_interval_seconds,
            poll_timeout_seconds=settings.app_image_poll_timeout_seconds,
        )
        gateway.register(app_image_provider)
        gateway.route(ModelCapability.IMAGE, app_image_provider.provider_id)
        app_vision_provider = AppVisionProvider(
            base_url=settings.app_image_api_url,
            api_token=app_image_api_token,
            provider_id=settings.app_vision_provider_id,
            default_model=settings.app_vision_default_model,
            timeout_seconds=min(settings.model_request_timeout_seconds, 90),
        )
        gateway.register(app_vision_provider)
        gateway.route(ModelCapability.VISION, app_vision_provider.provider_id)
    if settings.image_model_api_url and settings.image_model_api_key:
        http_image_provider = HttpImageProvider(
            provider_id=settings.image_model_provider,
            endpoint=settings.image_model_api_url,
            api_key=settings.image_model_api_key.get_secret_value(),
            default_model=settings.image_model_default_model,
            timeout_seconds=settings.model_request_timeout_seconds,
        )
        gateway.register(http_image_provider)
        if not settings.app_image_api_url:
            gateway.route(ModelCapability.IMAGE, http_image_provider.provider_id)
    return gateway


@lru_cache
def get_model_gateway() -> ModelGateway:
    return build_model_gateway(get_settings())
