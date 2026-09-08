import pytest
from fastapi import HTTPException
from pydantic import SecretStr

from app.api import task_access
from app.config.settings import Settings
from app.tasks import dependencies
from app.tasks.postgres_store import PostgresTaskStore


@pytest.mark.parametrize("key", [None, "short", "bad key" * 4])
def test_durable_task_requests_require_valid_keys(
    key: str | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        task_access, "get_settings", lambda: Settings(_env_file=None, task_store_backend="postgres")
    )
    with pytest.raises(HTTPException) as exc:
        task_access.require_submission_key(key)
    assert exc.value.status_code == 422


@pytest.mark.parametrize("token", [None, SecretStr("short")])
def test_durable_task_access_fails_closed_without_service_credentials(
    token: SecretStr | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        task_access,
        "get_settings",
        lambda: Settings(_env_file=None, task_store_backend="postgres", task_service_token=token),
    )
    with pytest.raises(HTTPException) as exc:
        task_access.require_task_service("Bearer synthetic")
    assert exc.value.status_code == 503


def test_deployed_runtime_cannot_fall_back_to_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    dependencies.get_task_store.cache_clear()
    try:
        monkeypatch.setattr(
            dependencies,
            "get_settings",
            lambda: Settings(_env_file=None, environment="staging", task_store_backend="memory"),
        )
        with pytest.raises(RuntimeError, match="PostgreSQL"):
            dependencies.get_task_store()
        monkeypatch.setattr(
            dependencies,
            "get_settings",
            lambda: Settings(_env_file=None, task_store_backend="postgres"),
        )
        assert isinstance(dependencies.get_task_store(), PostgresTaskStore)
    finally:
        dependencies.get_task_store.cache_clear()
