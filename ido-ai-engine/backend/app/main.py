from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.cache.redis import close_redis
from app.config.ai_service_admission import current_ai_service_admission
from app.config.settings import get_settings
from app.database.session import close_database
from app.image_generation.validation_owner import ImageValidationOwner
from app.schemas.health import ServiceStatus
from app.tasks.queue import configured_task_queues


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    current_ai_service_admission(require_current=False)
    if get_settings().ai_isolated_database_role:
        from app.database.session import engine
        from sqlalchemy import text
        settings = get_settings()
        async with engine.connect() as connection:
            verified = await connection.scalar(text("""
                SELECT current_user=session_user AND session_user=CAST(:role AS name)
                    AND ido_agent_python.ready(:scope,:signature)
            """), {"role": settings.ai_isolated_database_role, "scope": settings.direct_ark_allowance_id,
                   "signature": settings.ai_operations_schema_sha256})
            if verified is not True:
                raise RuntimeError("AGENT_PYTHON_DB_BINDING_REQUIRED")
    validation_owner = ImageValidationOwner()
    application.state.image_validation_owner = validation_owner
    try:
        async with configured_task_queues():
            yield
    finally:
        try:
            await validation_owner.close()
        finally:
            await close_redis()
            await close_database()


settings = get_settings()
app = FastAPI(
    title=settings.service_name,
    version=settings.service_version,
    description=(
        "IDO 平台 AI 创意引擎：Creative、Image、Presentation Agents 与 Knowledge/Prompt API"
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.get("/", response_model=ServiceStatus, tags=["service"])
async def service_status() -> ServiceStatus:
    return ServiceStatus(
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.environment,
        status="running",
    )
