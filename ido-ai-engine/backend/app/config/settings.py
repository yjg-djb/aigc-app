from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    service_name: str = "IDO AI Creative Engine"
    service_version: str = "0.5.0"
    environment: Literal["development", "test", "staging", "production"] = "development"
    ai_service_mode: Literal["internal-test", "public"] = "internal-test"
    ai_service_readiness_path: str | None = None
    ai_service_readiness_sha256: str | None = None
    ai_service_release_sha: str | None = None
    ai_service_schema_version: str | None = None
    ai_service_app_origin: str | None = None
    ai_service_text_model: str | None = None
    debug: bool = False
    api_v1_prefix: str = "/api/v1"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])

    database_url: str = "postgresql+asyncpg://ido:ido_dev_password@localhost:5432/ido_ai"
    # Agent queues and state are PostgreSQL-backed; Redis is only an explicitly configured cache.
    redis_url: str | None = None
    dependency_connect_timeout_seconds: float = Field(default=2.0, gt=0, le=30)
    task_store_backend: Literal["memory", "postgres"] = "memory"
    task_service_token: SecretStr | None = None
    task_queue_enabled: bool = False
    task_queue_poll_seconds: float = Field(default=1.0, ge=0.05, le=30)
    task_queue_concurrency: int = Field(default=1, ge=1, le=8)
    task_queue_shutdown_seconds: float = Field(default=10, ge=0, le=30)
    healthcheck_timeout_seconds: float = Field(default=3.0, gt=0, le=30)

    openai_api_key: SecretStr | None = None
    anthropic_api_key: SecretStr | None = None
    image_model_api_key: SecretStr | None = None
    image_model_api_url: str | None = None
    image_model_provider: str = "external-image"
    image_model_default_model: str = "flux-1.1-pro"
    direct_ark_enabled: bool = False
    direct_ark_api_key: SecretStr | None = None
    direct_ark_image_model: str | None = None
    direct_ark_vision_model: str | None = None
    direct_ark_allowance_id: str | None = None
    ai_operations_enabled: bool = False
    ai_isolated_database_role: str | None = None
    ai_operations_schema_sha256: str | None = None
    direct_ark_reference_origins: list[str] = Field(default_factory=list)
    direct_ark_vision_max_output_tokens: int = Field(default=4000, ge=1, le=4000)
    direct_ark_policy_version: Literal[3, 4, 5, 6] = 3
    model_request_timeout_seconds: float = Field(default=120, gt=0, le=600)
    model_image_request_timeout_seconds: float = Field(default=300, gt=0, le=600)
    app_image_api_url: str | None = None
    app_image_api_token: SecretStr | None = None
    app_image_provider_id: str = "ido-app-image"
    app_image_default_model: str = "app-managed"
    app_vision_provider_id: str = "ido-app-vision"
    app_vision_default_model: str = "app-managed"
    app_image_poll_interval_seconds: float = Field(default=1.5, ge=0, le=10)
    app_image_poll_timeout_seconds: float = Field(default=180, gt=0, le=900)
    visual_review_required: bool = True
    image_capture_enabled: bool = False
    image_capture_allowed_origins: list[str] = Field(default_factory=list)
    visual_review_min_score: float = Field(default=0.80, ge=0, le=1)
    visual_review_min_aesthetic: float = Field(default=0.80, ge=0, le=1)
    presentation_review_required: bool = True
    presentation_min_fidelity_score: float = Field(default=0.80, ge=0, le=1)
    presentation_min_aesthetic_score: float = Field(default=0.80, ge=0, le=1)
    embedding_dimensions: int = Field(default=256, ge=32, le=4_096)
    knowledge_store_backend: Literal["memory", "postgres"] = "memory"
    creative_profile_store_backend: Literal["memory", "postgres"] = "memory"

    @field_validator("direct_ark_policy_version", mode="before")
    @classmethod
    def explicit_policy_version(cls, value: object) -> object:
        # Environment values are strings; do not accept loose numeric coercion.
        if isinstance(value, str) and value in ("3", "4", "5", "6"):
            return int(value)
        if type(value) is not int:
            raise ValueError("explicit Ark policy version required")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
