import asyncio
from uuid import uuid4

import pytest

from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.stage_progress import StageEvidenceError, record_model_stages
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.tasks import TaskTraceEvent


class Provider(ModelProvider):
    def __init__(self, error: Exception | None = None) -> None:
        self.calls = 0
        self.error = error

    @property
    def provider_id(self) -> str:
        return "stage-test"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE, ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls += 1
        await asyncio.sleep(0)
        if self.error:
            raise self.error
        return ModelResponse(
            provider=self.provider_id,
            model="test",
            capability=request.capability,
            output="private-output",
        )


def request(task_id: str) -> ModelRequest:
    return ModelRequest(
        capability=ModelCapability.IMAGE,
        prompt="private-prompt",
        parameters={"image": "https://private.invalid/signed"},
        metadata={
            "task_id": task_id,
            "asset_kind": "design",
            "generation_variant": "initial",
            "asset_index": "0",
            "extra": "private-metadata",
        },
    )


def gateway(provider: Provider) -> ModelGateway:
    return ModelGateway(
        providers={provider.provider_id: provider},
        routes={ModelCapability.IMAGE: provider.provider_id},
    )


async def test_stage_timing_uses_monotonic_clock_and_never_persists_private_payload(monkeypatch):
    from app.models import stage_progress

    ticks = iter([1_000_000, 126_000_000])
    monkeypatch.setattr(stage_progress, "monotonic_ns", lambda: next(ticks))
    provider = Provider(RuntimeError("private-provider-error"))
    events = []

    async def write(event):
        events.append(event)
        return event

    task_id = uuid4()
    with record_model_stages(task_id, write), pytest.raises(RuntimeError):
        await gateway(provider).generate(request(str(task_id)))
    assert provider.calls == 1
    assert [event.event_type for event in events] == ["model_stage_started", "model_stage_failed"]
    assert events[1].data["duration_ms"] == 125
    assert events[0].data["stage_id"] == events[1].data["stage_id"]
    assert "private" not in "".join(event.model_dump_json() for event in events)


@pytest.mark.parametrize("fail_at, expected_calls", [(1, 0), (2, 1)])
async def test_evidence_write_failure_blocks_further_calls_even_if_agent_catches_it(
    fail_at,
    expected_calls,
):
    provider = Provider()
    model = gateway(provider)
    writes = 0

    async def write(event):
        nonlocal writes
        writes += 1
        if writes == fail_at:
            raise RuntimeError("storage unavailable")
        return event

    task_id = uuid4()
    with pytest.raises(StageEvidenceError), record_model_stages(task_id, write):
        for _ in range(2):
            with pytest.raises(StageEvidenceError):
                await model.generate(request(str(task_id)))
    assert provider.calls == expected_calls
    assert writes == fail_at


async def test_concurrent_task_contexts_do_not_mix_and_scope_resets():
    provider = Provider()
    model = gateway(provider)

    async def run(kind):
        events = []
        task_id = uuid4()

        async def write(event):
            await asyncio.sleep(0)
            events.append(event)
            return event

        command = request(str(task_id))
        command.metadata["asset_kind"] = kind
        with record_model_stages(task_id, write):
            await model.generate(command)
        return events

    first, second = await asyncio.gather(run("design"), run("scene"))
    assert {event.data["asset_kind"] for event in first} == {"design"}
    assert {event.data["asset_kind"] for event in second} == {"scene"}
    assert first[0].data["stage_id"] != second[0].data["stage_id"]
    await model.generate(request(str(uuid4())))
    assert provider.calls == 3
    assert len(first) == len(second) == 2


async def test_cancelled_call_leaves_start_without_invented_completion():
    provider = Provider()
    events: list[TaskTraceEvent] = []

    async def write(event):
        events.append(event)
        return event

    task_id = uuid4()
    with record_model_stages(task_id, write), pytest.raises(asyncio.CancelledError):
        from app.models.stage_progress import measure_model_stage

        async with measure_model_stage(request(str(task_id))):
            raise asyncio.CancelledError()
    assert [event.event_type for event in events] == ["model_stage_started"]
    assert provider.calls == 0


async def test_mismatched_task_binding_never_invokes_provider():
    provider = Provider()

    async def write(event):
        pytest.fail("must not write evidence for a different task")

    with pytest.raises(StageEvidenceError), record_model_stages(uuid4(), write):
        await gateway(provider).generate(request(str(uuid4())))
    assert provider.calls == 0
