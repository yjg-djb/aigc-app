import json
from datetime import UTC, datetime
from pathlib import Path

from app.config.ai_service_admission import current_ai_service_admission
from app.config.settings import get_settings
from app.schemas.mobile_contract import (
    CategoryCapabilityManifest,
    FeatureAvailability,
    MobileErrorCode,
    MobileTaskStatus,
)

_CAPABILITY_MANIFEST_PATH = Path(__file__).with_name("capability_manifest.v1.json")


def load_capabilities() -> CategoryCapabilityManifest:
    raw = json.loads(_CAPABILITY_MANIFEST_PATH.read_text(encoding="utf-8"))
    return CategoryCapabilityManifest.model_validate(raw)


def build_mobile_integration_manifest() -> dict[str, object]:
    """Return a non-secret hand-off descriptor for mobile pre-integration work."""

    capabilities = load_capabilities()
    admission = current_ai_service_admission(require_current=False)
    public_allowed = admission["mode"] == "public" and datetime.fromisoformat(
        str(admission["expires_at"]).replace("Z", "+00:00")
    ) > datetime.now(UTC)
    return {
        "contract_version": "1.0.0",
        "release_scope": "pre_integration_only",
        "real_user_traffic_allowed": public_allowed,
        "managed_service_admission": admission,
        "creative_submission_lookup": {
            "version": "1.0.0",
            "durable": get_settings().task_store_backend == "postgres",
            "request_digest": "sha256_raw_http_body",
        },
        "presentation_submission_lookup": {
            "version": "1.0.0",
            "durable": get_settings().task_store_backend == "postgres",
            "request_digest": "sha256_raw_http_body",
        },
        "vehicle_transfer": {
            "version": "vehicle_transfer_v1",
            "available": bool(
                get_settings().direct_ark_enabled
                and get_settings().direct_ark_policy_version in (5, 6)
            ),
        },
        "task_statuses": [status.value for status in MobileTaskStatus],
        "internal_status_mapping": {
            "queued": "queued",
            "running": "running",
            "completed": "succeeded",
            "failed": "failed",
            "cancel_requested": "cancelling",
            "cancelled": "cancelled",
        },
        "task_controls": {
            "cancel": {
                "availability": FeatureAvailability.CONTRACT_ONLY.value,
                "semantics": "cooperative_checkpoint",
            },
            "resume": {
                "availability": FeatureAvailability.CONTRACT_ONLY.value,
                "semantics": "create_new_task_from_last_safe_checkpoint",
                "source_task_is_immutable": True,
                "new_task_id_required": True,
            },
        },
        "idempotency": {
            "required": True,
            "scope": "authenticated_user+operation+idempotency_key",
            "same_key_same_body": "return_original_task",
            "same_key_different_body": MobileErrorCode.IDEMPOTENCY_CONFLICT.value,
            "minimum_retention_hours": 24,
            "must_not_double_charge": True,
        },
        "billing": {
            "availability": FeatureAvailability.CONTRACT_ONLY.value,
            "authoritative_owner": "app_account_service",
            "currency": "IDO_CREDIT",
            "engine_must_not_self_charge": True,
        },
        "asset_policy": {
            "result_reference_scheme": "https_only",
            "inline_data_allowed": False,
            "client_must_refresh_expired_reference": True,
        },
        "error_codes": [code.value for code in MobileErrorCode],
        "orchestration": {
            "creative_to_display": [
                "creative_task",
                "visual_review_gate",
                "design_confirmation_record",
                "display_task",
                "presentation_fidelity_gate",
            ],
            "display_requires_confirmed_design": True,
            "display_requires_identity_fingerprint": True,
            "prompt_only_display_forbidden": True,
        },
        "capabilities": capabilities.model_dump(mode="json"),
    }
