"""Deployed Agent entry point. Configuration is checked before opening a listener."""

from fastapi import FastAPI

from app.config.settings import Settings, get_settings


def validate_runtime_settings(settings: Settings) -> None:
    if (
        settings.environment not in {"staging", "production"}
        or settings.debug
        or settings.api_v1_prefix != "/api/v1"
        or not settings.task_queue_enabled
        or settings.task_store_backend != "postgres"
        or settings.knowledge_store_backend != "postgres"
        or settings.creative_profile_store_backend != "postgres"
        or not settings.database_url.startswith("postgresql+asyncpg://")
        or not settings.direct_ark_enabled
        or not settings.direct_ark_reference_origins
    ):
        raise RuntimeError("AGENT_PYTHON_RUNTIME_CONFIGURATION_REQUIRED")


def create_runtime_app() -> FastAPI:
    try:
        settings = get_settings()
        validate_runtime_settings(settings)
        # Validates exclusive model routes, capture, visual review and durable allowance scope.
        # Constructors do not call a model or create database tables.
        from app.models.dependencies import get_model_gateway

        get_model_gateway()
    except Exception:
        # Pydantic/URL validation may include raw input. Never log deployment secrets.
        raise RuntimeError("AGENT_PYTHON_RUNTIME_CONFIGURATION_REQUIRED") from None

    from app.api.routes import health, mobile_contract, presentations, production, tasks
    from app.main import lifespan

    app = FastAPI(
        title=settings.service_name,
        version=settings.service_version,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    # Only the server-authenticated workflow routes and non-secret health/contracts are exposed.
    for router, prefix in [
        (health.router, "/health"),
        (mobile_contract.router, "/mobile-contract"),
        (production.router, "/production"),
        (tasks.router, "/tasks"),
        (presentations.router, "/presentations"),
    ]:
        app.include_router(router, prefix=settings.api_v1_prefix + prefix)
    return app
