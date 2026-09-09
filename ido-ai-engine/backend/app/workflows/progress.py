from collections.abc import Awaitable, Callable
from contextvars import ContextVar, Token

from pydantic import JsonValue

ProgressCallback = Callable[[str, str, str, dict[str, JsonValue]], Awaitable[None]]

_progress_callback: ContextVar[ProgressCallback | None] = ContextVar(
    "workflow_progress_callback", default=None
)


def set_progress_callback(callback: ProgressCallback) -> Token[ProgressCallback | None]:
    return _progress_callback.set(callback)


def reset_progress_callback(token: Token[ProgressCallback | None]) -> None:
    _progress_callback.reset(token)


async def emit_progress(
    event_type: str,
    node: str,
    agent: str,
    data: dict[str, JsonValue] | None = None,
) -> None:
    callback = _progress_callback.get()
    if callback is not None:
        await callback(event_type, node, agent, data or {})
