from redis.asyncio import Redis

from app.config.settings import get_settings

_redis: Redis | None = None


def get_redis() -> Redis:
    global _redis
    if _redis is None:
        settings = get_settings()
        if settings.redis_url is None:
            raise RuntimeError("Redis cache is not configured")
        _redis = Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=settings.dependency_connect_timeout_seconds,
            socket_timeout=settings.dependency_connect_timeout_seconds,
        )
    return _redis


async def close_redis() -> None:
    global _redis
    if _redis is not None:
        await _redis.aclose()
        _redis = None
