import hashlib
import json
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api import task_access
from app.config import ai_service_admission as admission
from app.config.settings import Settings
from app.mobile_contract import manifest


def fixture():
    now = datetime.now(UTC).replace(microsecond=0)
    evidence = b"SYNTHETIC TEST ONLY: not a registration or public approval"
    bindings = {
        "releaseSha": "a" * 40,
        "schemaVersion": "0148_display_payload_erasure_candidate",
        "appOrigin": "https://app.example.test",
        "image": "synthetic-image-v1",
        "vision": "synthetic-vision-v1",
        "text": "synthetic-text-v1",
    }
    document = {
        "format": "ido-public-ai-readiness-v1",
        **{key: bindings[key] for key in ("releaseSha", "schemaVersion", "appOrigin")},
        "approvedAt": (now - timedelta(seconds=1))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
        "expiresAt": (now + timedelta(days=1))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
        "models": {
            "provider": "direct-ark",
            **{key: bindings[key] for key in ("image", "vision", "text")},
        },
        "requirements": {
            key: {
                "status": "verified",
                "reference": "synthetic-only",
                "file": key.lower() + ".txt",
                "sha256": hashlib.sha256(evidence).hexdigest(),
            }
            for key in admission.REQUIREMENTS
        },
    }
    return bindings, document, evidence, now.timestamp()


def encode(document):
    data = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()
    return data, hashlib.sha256(data).hexdigest()


def install(tmp_path, monkeypatch):
    bindings, document, evidence, _ = fixture()
    folder = tmp_path / "evidence"
    folder.mkdir()
    for item in document["requirements"].values():
        path = folder / item["file"]
        path.write_bytes(evidence)
        path.chmod(0o444)
    data, digest = encode(document)
    path = tmp_path / "readiness.json"
    path.write_bytes(data)
    path.chmod(0o444)
    settings = Settings(
        _env_file=None,
        environment="test",
        ai_service_mode="public",
        ai_service_readiness_path=str(path),
        ai_service_readiness_sha256=digest,
        ai_service_release_sha=bindings["releaseSha"],
        ai_service_schema_version=bindings["schemaVersion"],
        ai_service_app_origin=bindings["appOrigin"],
        ai_service_text_model=bindings["text"],
        direct_ark_enabled=True,
        direct_ark_image_model=bindings["image"],
        direct_ark_vision_model=bindings["vision"],
        task_store_backend="postgres",
        task_queue_enabled=True,
        task_service_token="synthetic-only-service-token" * 2,
        ai_operations_enabled=True,
        visual_review_required=True,
        presentation_review_required=True,
    )
    monkeypatch.setattr(admission, "get_settings", lambda: settings)
    monkeypatch.setattr(manifest, "get_settings", lambda: settings)
    admission._load.cache_clear()
    return settings, document


def test_internal_mode_is_unchanged_but_cannot_ignore_public_artifacts(monkeypatch):
    settings = Settings(_env_file=None, environment="test")
    monkeypatch.setattr(admission, "get_settings", lambda: settings)
    assert admission.current_ai_service_admission() == {"mode": "internal-test"}
    settings.ai_service_readiness_sha256 = "a" * 64
    with pytest.raises(admission.PublicAiAdmissionError, match="MODE_CONFIGURATION_INVALID"):
        admission.current_ai_service_admission()


@pytest.mark.parametrize("name", admission.REQUIREMENTS)
def test_each_public_requirement_must_be_verified_with_actual_bytes(name):
    bindings, document, evidence, now = fixture()
    document["requirements"][name]["status"] = "not-submitted"
    data, digest = encode(document)
    with pytest.raises(admission.PublicAiAdmissionError, match="EVIDENCE_REQUIRED"):
        admission.verify_public_readiness(data, digest, bindings, lambda _: evidence, now)
    document["requirements"][name]["status"] = "verified"
    data, digest = encode(document)
    with pytest.raises(admission.PublicAiAdmissionError, match="EVIDENCE_DIGEST_MISMATCH"):
        admission.verify_public_readiness(data, digest, bindings, lambda _: b"modified", now)


def test_version_model_expiry_and_digest_are_bound():
    bindings, document, evidence, now = fixture()
    data, digest = encode(document)
    for field in bindings:
        with pytest.raises(admission.PublicAiAdmissionError):
            admission.verify_public_readiness(
                data, digest, {**bindings, field: "DO_NOT_LEAK"}, lambda _: evidence, now
            )
    with pytest.raises(admission.PublicAiAdmissionError, match="READINESS_EXPIRED"):
        admission.verify_public_readiness(data, digest, bindings, lambda _: evidence, now + 86401)
    with pytest.raises(admission.PublicAiAdmissionError, match="DIGEST_MISMATCH"):
        admission.verify_public_readiness(data, "b" * 64, bindings, lambda _: evidence, now)


def test_engine_manifest_uses_the_verified_public_binding_without_changing_submission_scope(
    tmp_path, monkeypatch
):
    settings, document = install(tmp_path, monkeypatch)
    result = manifest.build_mobile_integration_manifest()
    assert result["release_scope"] == "pre_integration_only"
    assert result["real_user_traffic_allowed"] is True
    assert result["managed_service_admission"] == {
        "mode": "public",
        "readiness_sha256": settings.ai_service_readiness_sha256,
        "release_sha": settings.ai_service_release_sha,
        "expires_at": document["expiresAt"],
        "models": document["models"],
    }
    assert result["creative_submission_lookup"]["durable"] is True
    assert result["presentation_submission_lookup"]["durable"] is True


def test_engine_requires_real_review_and_durable_authenticated_execution(tmp_path, monkeypatch):
    settings, _ = install(tmp_path, monkeypatch)
    for field, changed in (
        ("visual_review_required", False),
        ("presentation_review_required", False),
        ("task_store_backend", "memory"),
        ("task_queue_enabled", False),
        ("task_service_token", None),
        ("ai_operations_enabled", False),
    ):
        previous = getattr(settings, field)
        setattr(settings, field, changed)
        with pytest.raises(
            admission.PublicAiAdmissionError, match="MANAGED_CONFIGURATION_REQUIRED"
        ):
            admission.current_ai_service_admission()
        setattr(settings, field, previous)


@pytest.mark.asyncio
async def test_new_task_is_rejected_before_any_orchestrator_call_when_public_evidence_is_missing(
    monkeypatch,
):
    settings = Settings(_env_file=None, environment="test", ai_service_mode="public")
    monkeypatch.setattr(admission, "get_settings", lambda: settings)
    orchestrator = AsyncMock()
    with pytest.raises(HTTPException) as error:
        await task_access.submit_task(orchestrator, None, None, "production.create")
    assert error.value.status_code == 503
    orchestrator.submit.assert_not_called()


@pytest.mark.asyncio
async def test_presentation_is_rejected_before_any_service_call_when_public_evidence_is_missing(
    monkeypatch,
):
    from app.api.routes.presentations import create_presentation

    settings = Settings(_env_file=None, environment="test", ai_service_mode="public")
    monkeypatch.setattr(admission, "get_settings", lambda: settings)
    service = AsyncMock()
    with pytest.raises(HTTPException) as error:
        await create_presentation(None, None, None, service, None)
    assert error.value.status_code == 503
    service.submit.assert_not_called()


def test_invalid_file_permissions_do_not_become_public_ready(tmp_path, monkeypatch):
    settings, _ = install(tmp_path, monkeypatch)
    from pathlib import Path

    Path(settings.ai_service_readiness_path).chmod(0o644)
    with pytest.raises(admission.PublicAiAdmissionError, match="FILE_INVALID"):
        admission.current_ai_service_admission()


def test_receiver_refuses_stale_or_missing_digest_even_if_caller_previously_verified(
    tmp_path, monkeypatch
):
    settings, _ = install(tmp_path, monkeypatch)
    task_access.require_ai_submission_binding(settings.ai_service_readiness_sha256)
    for header in (
        None,
        "b" * 64,
        settings.ai_service_readiness_sha256 + "," + settings.ai_service_readiness_sha256,
    ):
        with pytest.raises(HTTPException) as error:
            task_access.require_ai_submission_binding(header)
        assert error.value.status_code == 503
    settings.ai_service_mode = "internal-test"
    for name in (
        "ai_service_readiness_path",
        "ai_service_readiness_sha256",
        "ai_service_release_sha",
        "ai_service_schema_version",
        "ai_service_app_origin",
        "ai_service_text_model",
    ):
        setattr(settings, name, None)
    task_access.require_ai_submission_binding(None)
    with pytest.raises(HTTPException):
        task_access.require_ai_submission_binding("b" * 64)


def test_expiry_blocks_new_admission_but_keeps_manifest_and_read_contract(tmp_path, monkeypatch):
    _, document = install(tmp_path, monkeypatch)
    admission.current_ai_service_admission()

    class Future(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(days=2)

    monkeypatch.setattr(admission, "datetime", Future)
    monkeypatch.setattr(manifest, "datetime", Future)
    assert admission.current_ai_service_admission(require_current=False)["mode"] == "public"
    descriptor = manifest.build_mobile_integration_manifest()
    assert descriptor["real_user_traffic_allowed"] is False
    assert descriptor["managed_service_admission"]["expires_at"] == document["expiresAt"]
    with pytest.raises(HTTPException) as error:
        task_access.require_ai_submission_admission()
    assert error.value.status_code == 503
