from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
from app.mobile_contract.adapters import (
    build_presentation_input,
    map_internal_task_status,
    progress_from_trace,
)
from app.mobile_contract.manifest import build_mobile_integration_manifest, load_capabilities
from app.schemas.creative import DesignBrief, ProductIdentityFingerprint
from app.schemas.mobile_contract import (
    ConfirmedDesignRecord,
    DesignConfirmationHandle,
    HttpsAssetReference,
    MobileAgentOperation,
    MobileCreateTaskRequest,
    MobileDisplayPayload,
    MobileTaskStatus,
    identity_fingerprint_sha256,
)
from app.schemas.tasks import TaskStatus, TaskTraceEvent
from app.skills.category_specialists.registry import build_category_specialist_registry


def _fingerprint() -> ProductIdentityFingerprint:
    return ProductIdentityFingerprint(
        specialist_skill_id="category.lighting.desk_lamp",
        product_form="台灯",
        locked_requirements=["black dragon-inspired lamp body", "warm task light"],
        silhouette_locks=["stable weighted base", "adjustable lighting head"],
        construction_locks=["continuous load path", "concealed safe cable route"],
        palette=["obsidian black", "ember orange"],
        materials=["cast metal", "diffusing glass"],
        design_elements=["layered scale rhythm"],
        placements=["warm light at task-light head"],
        protected_zones=["switch", "vent", "cable exit"],
        required_views=["desk_scene", "task_lighting", "adjustment_state"],
        allowed_presentation_changes=["camera", "lighting", "scene"],
        forbidden_presentation_changes=["product silhouette", "materials", "design placement"],
    )


def _confirmed_record() -> ConfirmedDesignRecord:
    fingerprint = _fingerprint()
    source_task_id = uuid4()
    handle = DesignConfirmationHandle(
        confirmation_id=uuid4(),
        source_task_id=source_task_id,
        source_task_version=1,
        identity_fingerprint_sha256=identity_fingerprint_sha256(fingerprint),
    )
    brief = DesignBrief(
        title="Dragon task lamp",
        user_request="Create a desk lamp from the supplied dragon reference.",
        product_type="台灯",
        creative_direction="Translate the dragon into category-native structure and light.",
        identity_fingerprint=fingerprint,
    )
    return ConfirmedDesignRecord(
        handle=handle,
        design_asset=HttpsAssetReference(
            url="https://assets.example.test/designs/dragon-lamp.png",
            mime_type="image/png",
        ),
        design_brief=brief,
        identity_fingerprint=fingerprint,
    )


def test_capability_manifest_is_honest_and_partitioned() -> None:
    manifest = load_capabilities()
    closed_beta = {item.category_id for item in manifest.closed_beta}
    concept_test = set(manifest.concept_test_category_ids)

    assert manifest.production_available is False
    assert manifest.app_ready_category_ids == []
    assert len(closed_beta) == 6
    assert len(concept_test) == 68
    assert closed_beta.isdisjoint(concept_test)
    assert "device_accessory.phone_case" in closed_beta
    assert "device_accessory.earbud_case" in concept_test
    assert all(item.trial_scope == "visual_concept_only" for item in manifest.closed_beta)
    assert all(item.exact_fit_or_engineering_claims is False for item in manifest.closed_beta)


def test_capability_manifest_covers_every_registered_specialist() -> None:
    manifest = load_capabilities()
    registered = {
        f"{skill.family}.{skill.subcategory}"
        for skill in build_category_specialist_registry().skills
    }
    declared = {
        *(item.category_id for item in manifest.closed_beta),
        *manifest.concept_test_category_ids,
        *manifest.app_ready_category_ids,
    }

    assert len(registered) == 74
    assert declared == registered


def test_reference_capability_does_not_claim_automatic_pixel_understanding() -> None:
    declaration = load_capabilities().reference_understanding

    assert declaration.creative_agent_mode.value == "presence_signal_only"
    assert declaration.image_agent_mode.value == "provider_render_passthrough"
    assert declaration.verified_semantic_vision_available is False
    assert declaration.manual_semantic_injection_is_automatic is False


def test_mobile_contract_manifest_is_safe_for_ui_handoff() -> None:
    manifest = build_mobile_integration_manifest()

    assert manifest["real_user_traffic_allowed"] is False
    assert manifest["task_statuses"] == [
        "queued",
        "running",
        "succeeded",
        "failed",
        "cancelling",
        "cancelled",
    ]
    assert manifest["asset_policy"] == {
        "result_reference_scheme": "https_only",
        "inline_data_allowed": False,
        "client_must_refresh_expired_reference": True,
    }
    assert manifest["orchestration"]["prompt_only_display_forbidden"] is True
    assert manifest["billing"]["availability"] == "contract_only"


def test_mobile_contract_manifest_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/mobile-contract/manifest")

    assert response.status_code == 200
    assert response.json()["contract_version"] == "1.0.0"
    assert response.json()["capabilities"]["app_ready_category_ids"] == []


def test_mobile_contract_schema_endpoint_exposes_frozen_request_and_response() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/mobile-contract/schemas")

    assert response.status_code == 200
    body = response.json()
    assert body["contract_version"] == "1.0.0"
    assert body["create_task_request"]["title"] == "MobileCreateTaskRequest"
    assert body["task_snapshot"]["title"] == "MobileTaskSnapshot"
    assert body["confirmed_design_record_internal"]["title"] == "ConfirmedDesignRecord"


@pytest.mark.parametrize(
    "url",
    [
        "http://assets.example.test/design.png",
        "data:image/png;base64,AA==",
    ],
)
def test_mobile_assets_reject_non_https_references(url: str) -> None:
    with pytest.raises(ValidationError):
        HttpsAssetReference(url=url, mime_type="image/png")


def test_display_adapter_requires_confirmed_asset_brief_and_fingerprint() -> None:
    record = _confirmed_record()
    payload = MobileDisplayPayload(
        confirmed_design=record.handle,
        requested_outputs=["scene", "poster"],
        scene_hint="A believable contemporary study at night.",
    )

    agent_input = build_presentation_input(record, payload)

    assert str(agent_input.design_asset.url).startswith("https://")
    assert agent_input.design_brief is not None
    assert agent_input.design_brief.identity_fingerprint == record.identity_fingerprint
    assert agent_input.options.generate_scene is True
    assert agent_input.options.generate_poster is True
    assert agent_input.options.generate_model_display is False


def test_confirmed_design_rejects_fingerprint_tampering() -> None:
    record = _confirmed_record()
    changed = record.identity_fingerprint.model_copy(update={"palette": ["white"]})

    with pytest.raises(ValidationError, match="differs from the design brief"):
        ConfirmedDesignRecord(
            handle=record.handle,
            design_asset=record.design_asset,
            design_brief=record.design_brief,
            identity_fingerprint=changed,
        )


def test_create_display_request_cannot_be_prompt_only() -> None:
    with pytest.raises(ValidationError, match="create_display requires only the display payload"):
        MobileCreateTaskRequest(
            project_id=uuid4(),
            operation=MobileAgentOperation.CREATE_DISPLAY,
            idempotency_key="mobile-request-0001",
        )


def test_status_and_progress_mapping_matches_mobile_model() -> None:
    now = datetime.now(UTC)
    events = [
        TaskTraceEvent(
            sequence=1,
            event_type="node_started",
            status="running",
            node=None,
            agent="creative_agent",
            data={"stage": "creative"},
            occurred_at=now,
        ),
        TaskTraceEvent(
            sequence=2,
            event_type="node_completed",
            status="completed",
            node="creative",
            agent="creative_agent",
            data={"stage": "creative"},
            occurred_at=now,
        ),
    ]

    assert map_internal_task_status(TaskStatus.COMPLETED) is MobileTaskStatus.SUCCEEDED
    assert map_internal_task_status("cancel_requested") is MobileTaskStatus.CANCELLING
    assert map_internal_task_status("cancelled") is MobileTaskStatus.CANCELLED
    progress = progress_from_trace(events, TaskStatus.RUNNING)
    assert progress.stage.value == "designing"
    assert progress.percent == 35
    assert progress.sequence == 2
