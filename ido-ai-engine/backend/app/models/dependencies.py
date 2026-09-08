from functools import lru_cache

from app.config.settings import Settings, get_settings
from app.models.gateway import ModelGateway
from app.models.providers.app_image import AppImageProvider
from app.models.providers.app_vision import AppVisionProvider
from app.models.providers.hash_embedding import HashEmbeddingProvider
from app.models.providers.http_image import HttpImageProvider
from app.models.types import ModelCapability


def build_model_gateway(settings: Settings) -> ModelGateway:
    gateway = ModelGateway()
    embedding_provider = HashEmbeddingProvider(settings.embedding_dimensions)
    gateway.register(embedding_provider)
    gateway.route(ModelCapability.EMBEDDING, embedding_provider.provider_id)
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
