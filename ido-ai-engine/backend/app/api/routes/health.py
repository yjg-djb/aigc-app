import asyncio

from fastapi import APIRouter, Response, status
from sqlalchemy import text

from app.cache.redis import get_redis
from app.config.settings import get_settings
from app.database.session import engine
from app.schemas.health import DependencyHealth, HealthReport

router = APIRouter()


@router.get("/live", response_model=HealthReport)
async def liveness() -> HealthReport:
    return HealthReport(status="ok", dependencies=[])


@router.get("/ready", response_model=HealthReport)
async def readiness(response: Response) -> HealthReport:
    dependencies: list[DependencyHealth] = []
    settings = get_settings()
    timeout_seconds = settings.healthcheck_timeout_seconds

    try:
        async with asyncio.timeout(timeout_seconds):
            async with engine.connect() as connection:
                await connection.execute(text("SELECT 1"))
        dependencies.append(DependencyHealth(name="postgres", status="ok"))
    except Exception as exc:  # readiness must report dependency failures without crashing
        dependencies.append(
            DependencyHealth(name="postgres", status="error", detail=type(exc).__name__)
        )

    if settings.redis_url is not None:
        try:
            async with asyncio.timeout(timeout_seconds):
                await get_redis().ping()
            dependencies.append(DependencyHealth(name="redis", status="ok"))
        except Exception as exc:  # configured cache failures must still fail readiness
            dependencies.append(
                DependencyHealth(name="redis", status="error", detail=type(exc).__name__)
            )

    is_ready = all(item.status == "ok" for item in dependencies)
    if not is_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return HealthReport(status="ok" if is_ready else "degraded", dependencies=dependencies)
