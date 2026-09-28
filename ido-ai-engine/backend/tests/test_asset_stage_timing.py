import asyncio
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from app.agents.base import AgentExecutionError
from app.agents.presentation import PresentationAgent
from app.agents.try_on import capture_try_on
from app.image_generation.capture import ImageAssetCapture
from app.models import stage_progress
from app.models.stage_progress import (
    StageEvidenceError,
    measure_asset_stage,
    record_model_stages,
)
from app.schemas.presentation import TryOnInput

from tests.image_fixtures import generated_png_bytes
from tests.test_model_stage_progress import Provider, gateway, request
from tests.test_presentation_agent import build_review_sequence_gateway
from tests.test_presentation_capture import context, reference_capture


async def test_asset_failure_records_monotonic_duration_without_private_error(monkeypatch):
    ticks = iter([10_000_000, 47_000_000])
    monkeypatch.setattr(stage_progress, "monotonic_ns", lambda: next(ticks))
    events = []

    async def write(event):
        events.append(event)
        return event

    task = uuid4()
    with record_model_stages(task, write), pytest.raises(ValueError):
        async with measure_asset_stage(task, "source_design"):
            raise ValueError("private source URL")
    assert [event.event_type for event in events] == ["asset_stage_started", "asset_stage_failed"]
    assert events[-1].data["duration_ms"] == 37
    assert events[0].data["stage_id"] == events[1].data["stage_id"]
    assert "private" not in "".join(event.model_dump_json() for event in events)


async def test_asset_cancellation_has_no_fabricated_end():
    events = []

    async def write(event):
        events.append(event)
        return event

    task = uuid4()
    with record_model_stages(task, write), pytest.raises(asyncio.CancelledError):
        async with measure_asset_stage(task, "selected_person"):
            raise asyncio.CancelledError()
    assert [event.event_type for event in events] == ["asset_stage_started"]


@pytest.mark.parametrize("fault", ["asset_stage_started", "asset_stage_completed"])
async def test_asset_evidence_failure_blocks_subsequent_paid_work(fault):
    provider = Provider()
    task = uuid4()
    captures = []

    async def write(event):
        if event.event_type == fault:
            raise OSError("trace storage unavailable")
        return event

    with pytest.raises(StageEvidenceError), record_model_stages(task, write):
        with pytest.raises(StageEvidenceError):
            async with measure_asset_stage(task, "source_design"):
                captures.append(True)
        with pytest.raises(StageEvidenceError):
            await gateway(provider).generate(request(str(task)))
    assert len(captures) == (1 if fault == "asset_stage_completed" else 0)
    assert provider.calls == 0


async def test_foreign_asset_context_does_not_write_or_read():
    async def write(event):
        pytest.fail("must not record a foreign task")

    with pytest.raises(StageEvidenceError), record_model_stages(uuid4(), write):
        async with measure_asset_stage(uuid4(), "source_design"):
            pytest.fail("must not read a foreign reference")


async def test_reference_failure_stops_before_model_and_records_failed_source():
    model, images, vision = build_review_sequence_gateway([])
    events = []

    async def write(event):
        events.append(event)
        return event

    value = context()
    capture = ImageAssetCapture(
        ["https://assets.example"], transport=httpx.MockTransport(lambda _: httpx.Response(403))
    )
    with record_model_stages(value.task_id, write), pytest.raises(AgentExecutionError):
        await PresentationAgent(model, reference_capture=capture).execute(value)
    assert not images.calls and not vision.calls
    assert [event.event_type for event in events] == ["asset_stage_started", "asset_stage_failed"]
    assert events[-1].data["role"] == "source_design"


async def test_reference_capture_once_but_each_refined_candidate_is_measured():
    model, images, vision = build_review_sequence_gateway([False, True])
    value = context(scene_only=True)
    events = []

    async def write(event):
        events.append(event)
        return event

    with record_model_stages(value.task_id, write):
        await PresentationAgent(
            model, reference_capture=reference_capture(), asset_capture=reference_capture()
        ).execute(value)
    starts = [event.data for event in events if event.event_type == "asset_stage_started"]
    assert [(item["role"], item["generation_variant"]) for item in starts] == [
        ("source_design", None), ("review_capture", "initial"), ("review_capture", "refine-1")
    ]
    assert len(images.calls) == len(vision.calls) == 2
    assert len([event for event in events if event.event_type == "asset_stage_completed"]) == 3
    assert "https:" not in "".join(event.model_dump_json() for event in events)


async def test_multigarment_capture_indices_and_concurrent_tasks_stay_separate():
    def reference(name):
        url = f"https://assets.example/{name}.png"
        return {
            "asset": {"url": url},
            "content_sha256": sha256(generated_png_bytes(url)).hexdigest(),
        }

    outfit = TryOnInput.model_validate({
        "person": reference("person"),
        "garments": [{**reference(slot), "item_id": uuid4(), "slot": slot}
                     for slot in ["top", "bottom", "outerwear"]],
    })

    async def run():
        task = uuid4()
        events = []

        async def write(event):
            await asyncio.sleep(0)
            events.append(event)
            return event

        with record_model_stages(task, write):
            captured = await capture_try_on(outfit, reference_capture(), task_id=task)
        assert all(item.asset.url.startswith("data:") for item in captured.garments)
        assert all(item.asset.url.startswith("https:") for item in outfit.garments)
        return events

    first, second = await asyncio.gather(run(), run())
    for events in [first, second]:
        starts = [event.data for event in events if event.event_type == "asset_stage_started"]
        assert [(item["role"], item["asset_index"]) for item in starts] == [
            ("selected_person", 0), ("garment", 0), ("garment", 1), ("garment", 2)
        ]
        assert len(events) == 8
    assert {event.data["stage_id"] for event in first}.isdisjoint(
        {event.data["stage_id"] for event in second}
    )
